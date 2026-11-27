import express, { type Request, type Response, type Router } from 'express';
import { registrarErroApiIntegracao } from './apiErrorLogger.ts';
import { createMemoryRateGuard, getClientIp } from './rateLimit.ts';
import {
  atualizarStatusTransacaoFirestore,
  emitirSessaoAdminPorFirebaseIdToken,
  emitirSessaoAdminWebhook,
  getConfiguredWebhookHmacSecret,
  getConfiguredWebhookToken,
  listarEventosWebhookCentral,
  processarWebhookCentralizado,
  reprocessarEventoWebhookCentral,
  verificarSessaoAdminWebhook,
  verificarWebhookToken,
  type RawBodyRequest,
  type WebhookProvedor,
  type WebhookStatusTransacao,
} from './webhookManager.ts';

export {
  atualizarStatusTransacaoFirestore,
  getConfiguredWebhookToken,
  verificarWebhookToken,
  type WebhookStatusTransacao,
};

async function processWebhookCallback(
  req: RawBodyRequest,
  res: Response,
  forcedProvider?: WebhookProvedor
): Promise<void> {
  const startedAt = Date.now();
  const canalRota = forcedProvider
    ? `/api/webhooks/${forcedProvider}`
    : '/api/webhooks/pagamentos';
  const inferredProvider: WebhookProvedor =
    forcedProvider ??
    (req.body &&
    typeof req.body === 'object' &&
    !Array.isArray(req.body) &&
    (Array.isArray((req.body as Record<string, unknown>).pix) ||
      typeof (req.body as Record<string, unknown>).txid === 'string')
      ? 'pix'
      : 'cielo');

  const authResult = verificarWebhookToken(req);
  if (!authResult.ok) {
    const status = authResult.httpStatus ?? 401;
    void registrarErroApiIntegracao({
      provedor: inferredProvider,
      origem: 'webhook',
      operacao: 'webhook_autenticacao',
      metodoHttp: 'WEBHOOK',
      endpoint: canalRota,
      httpStatus: status,
      codigoErro: status === 503 ? 'WEBHOOK_SECRET_NAO_CONFIGURADO' : 'WEBHOOK_AUTH_INVALIDA',
      mensagem: authResult.error ?? 'Falha de autenticação no recebimento do webhook.',
      duracaoMs: Date.now() - startedAt,
      requestPayload:
        req.body && typeof req.body === 'object' ? req.body : { aviso: 'Corpo ausente' },
      responsePayload: { ok: false, error: authResult.error },
    });
    res.status(status).json({
      ok: false,
      error: authResult.error,
    });
    return;
  }

  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    void registrarErroApiIntegracao({
      provedor: inferredProvider,
      origem: 'webhook',
      operacao: 'webhook_validacao_json',
      metodoHttp: 'WEBHOOK',
      endpoint: canalRota,
      httpStatus: 400,
      codigoErro: 'WEBHOOK_JSON_INVALIDO',
      mensagem: 'Corpo da requisição JSON inválido no callback do webhook.',
      duracaoMs: Date.now() - startedAt,
      responsePayload: { ok: false, error: 'Corpo da requisição JSON inválido.' },
    });
    res.status(400).json({
      ok: false,
      error: 'Corpo da requisição JSON inválido.',
    });
    return;
  }

  const result = await processarWebhookCentralizado({
    body: req.body as Record<string, unknown>,
    canalRota,
    forcedProvider,
  });

  res.status(result.httpStatus).json(result);
}

export function handleCieloWebhookCallback(req: Request, res: Response): void {
  void processWebhookCallback(req as RawBodyRequest, res, 'cielo');
}

export function handlePixWebhookCallback(req: Request, res: Response): void {
  void processWebhookCallback(req as RawBodyRequest, res, 'pix');
}

export function handleUnifiedWebhookCallback(req: Request, res: Response): void {
  void processWebhookCallback(req as RawBodyRequest, res);
}

export function createWebhooksRouter(): Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    const tokenConfigured = Boolean(getConfiguredWebhookToken());
    const hmacConfigured = Boolean(getConfiguredWebhookHmacSecret());
    const cieloConfigured =
      Boolean(process.env.CIELO_MERCHANT_ID?.trim()) &&
      process.env.CIELO_MERCHANT_ID?.trim() !== 'SEU_CIELO_MERCHANT_ID';
    const pixConfigured =
      Boolean(process.env.PIX_PSP_CLIENT_ID?.trim()) &&
      process.env.PIX_PSP_CLIENT_ID?.trim() !== 'SEU_PIX_CLIENT_ID';

    res.json({
      ok: true,
      webhookTokenConfigured: tokenConfigured,
      hmacSignatureConfigured: hmacConfigured,
      cieloCredentialsConfigured: cieloConfigured,
      pixCredentialsConfigured: pixConfigured,
      endpoints: [
        'POST /api/webhooks/pagamentos',
        'POST /api/webhooks/cielo',
        'POST /api/webhooks/pix',
        'GET /api/webhooks/eventos',
        'POST /api/webhooks/eventos/:eventoId/reprocessar',
        'POST /api/webhooks/simular',
      ],
    });
  });

  const adminLoginRateGuard = createMemoryRateGuard({
    windowMs: 15 * 60 * 1000,
    max: 12,
    keyPrefix: 'admin-session-login',
    keyGenerator: (req) => {
      const u =
        typeof (req.body as { usuario?: unknown })?.usuario === 'string'
          ? (req.body as { usuario: string }).usuario.trim().toLowerCase().slice(0, 60)
          : 'anon';
      return `${getClientIp(req)}:${u}`;
    },
    errorMessage:
      'Muitas tentativas de autenticação administrativa. Aguarde 15 minutos antes de tentar novamente.',
  });

  // Emite sessão administrativa em memória para consulta e reprocessamento no Painel Admin
  router.post('/admin-session', adminLoginRateGuard.middleware, async (req: Request, res: Response) => {
    const body = req.body as { usuario?: unknown; senha?: unknown; senhaHash?: unknown };
    const usuario = typeof body?.usuario === 'string' ? body.usuario : '';
    const senha = typeof body?.senha === 'string' ? body.senha : '';

    if (!senha && typeof body?.senhaHash === 'string') {
      res.status(400).json({
        ok: false,
        error: 'Envie a senha em texto no campo "senha" para validação segura no servidor.',
      });
      return;
    }

    try {
      const sessao = await emitirSessaoAdminWebhook(usuario, senha);
      if (!sessao.ok) {
        res.status(401).json(sessao);
        return;
      }
      res.json(sessao);
    } catch (error) {
      console.error('Erro ao autenticar sessão de gerenciamento de webhooks:', error);
      res.status(500).json({
        ok: false,
        error: 'Falha ao validar sessão administrativa no Firestore.',
      });
    }
  });

  // Emite sessão administrativa a partir de um ID Token válido do Firebase Auth (Google)
  router.post(
    '/admin-firebase-session',
    adminLoginRateGuard.middleware,
    async (req: Request, res: Response) => {
      const idToken =
        typeof (req.body as { idToken?: unknown })?.idToken === 'string'
          ? (req.body as { idToken: string }).idToken
          : '';

      try {
        const sessao = await emitirSessaoAdminPorFirebaseIdToken(idToken);
        if (!sessao.ok) {
          res.status(401).json(sessao);
          return;
        }
        res.json(sessao);
      } catch (error) {
        console.error('Erro ao validar token Firebase no backend:', error);
        res.status(500).json({
          ok: false,
          error: 'Falha ao validar sessão Firebase Auth no servidor.',
        });
      }
    }
  );

  // Lista eventos centralizados de webhooks (Cielo e PSP Pix) com paginação por cursor
  router.get('/eventos', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const limiteParam = Number(req.query.limit ?? 50);
    const cursorParam =
      typeof req.query.cursor === 'string' ? req.query.cursor.trim() : null;

    try {
      const data = await listarEventosWebhookCentral({
        limite: Number.isFinite(limiteParam) ? limiteParam : 50,
        cursorRecebidoEm: cursorParam || null,
      });
      res.json({ ok: true, ...data });
    } catch (error) {
      console.error('Erro ao listar eventos de webhook:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível carregar o histórico de webhooks do Firestore.',
      });
    }
  });

  // Reprocessa manualmente um evento de webhook armazenado
  router.post('/eventos/:eventoId/reprocessar', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const eventoId = String(req.params.eventoId ?? '').trim();
    try {
      const result = await reprocessarEventoWebhookCentral(eventoId);
      res.status(result.httpStatus).json(result);
    } catch (error) {
      res.status(400).json({
        ok: false,
        error:
          error instanceof Error ? error.message : 'Falha ao reprocessar evento de webhook.',
      });
    }
  });

  // Dispara notificação controlada (Cielo ou PSP Pix) a partir do Painel Admin autenticado
  router.post('/simular', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const body = req.body as {
      provedor?: unknown;
      transacaoId?: unknown;
      status?: unknown;
      modo?: unknown;
    };
    const provedor: WebhookProvedor = body?.provedor === 'pix' ? 'pix' : 'cielo';
    const modo =
      body?.modo === 'falha_payload' || body?.modo === 'falha_nao_encontrada'
        ? body.modo
        : 'normal';

    if (modo === 'falha_payload') {
      const payloadInvalido: Record<string, unknown> =
        provedor === 'pix'
          ? {
              pix: [
                {
                  status: 'CONCLUIDA',
                },
              ],
            }
          : {
              PaymentId: `cielo-erro-${Date.now()}`,
              Payment: {
                Status: 2,
              },
            };

      const result = await processarWebhookCentralizado({
        body: payloadInvalido,
        canalRota: `/api/webhooks/${provedor} (teste-falha)`,
        forcedProvider: provedor,
      });
      res.status(result.httpStatus).json(result);
      return;
    }

    const transacaoId =
      modo === 'falha_nao_encontrada'
        ? 'TRX-999999'
        : typeof body?.transacaoId === 'string'
          ? body.transacaoId.trim().toUpperCase()
          : '';
    const status: WebhookStatusTransacao =
      body?.status === 'cancelada' ? 'cancelada' : 'aprovada';

    if (!/^TRX-\d{6}$/.test(transacaoId)) {
      res.status(400).json({
        ok: false,
        error: 'Informe um ID de transação válido no formato TRX-000001.',
      });
      return;
    }

    const payloadSimulado: Record<string, unknown> =
      provedor === 'pix'
        ? {
            pix: [
              {
                txid: transacaoId,
                endToEndId: `E53834080${Date.now()}SIM`,
                status: status === 'aprovada' ? 'CONCLUIDA' : 'DEVOLVIDA',
              },
            ],
          }
        : {
            MerchantOrderId: transacaoId,
            PaymentId: `cielo-sim-${Date.now()}`,
            Payment: {
              Status: status === 'aprovada' ? 2 : 10,
              AuthorizationCode: `CIELO-${Math.floor(100000 + Math.random() * 900000)}`,
            },
          };

    const result = await processarWebhookCentralizado({
      body: payloadSimulado,
      canalRota:
        modo === 'falha_nao_encontrada'
          ? `/api/webhooks/${provedor} (teste-falha)`
          : `/api/webhooks/${provedor} (painel)`,
      forcedProvider: provedor,
    });

    res.status(result.httpStatus).json(result);
  });

  // Endpoints públicos de recepção de webhooks externos (protegidos por WEBHOOK_SECRET_TOKEN + HMAC opcional)
  router.post('/pagamentos', handleUnifiedWebhookCallback);
  router.post('/cielo', handleCieloWebhookCallback);
  router.post('/pix', handlePixWebhookCallback);

  return router;
}
