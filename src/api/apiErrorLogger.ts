import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
  type QueryConstraint,
} from 'firebase/firestore';
import { dispararPushFalhaCriticaApiServidor } from './notifications.ts';
import { createMemoryRateGuard } from './rateLimit.ts';
import { verificarSessaoAdminWebhook } from './webhookManager.ts';

export type ApiErroProvedor = 'cielo' | 'pix';
export type ApiErroOrigem = 'backend_api' | 'webhook' | 'frontend_client';
export type ApiErroMetodoHttp = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'WEBHOOK';
export type ApiErroSeveridade = 'critico' | 'alto' | 'medio';
export type ApiErroStatusResolucao = 'aberto' | 'investigando' | 'resolvido';

export interface ErroApiRegistro {
  id: string;
  provedor: ApiErroProvedor;
  origem: ApiErroOrigem;
  operacao: string;
  metodo_http: ApiErroMetodoHttp;
  endpoint: string;
  http_status: number;
  codigo_erro: string;
  mensagem: string;
  severidade: ApiErroSeveridade;
  transacao_id: string;
  txid: string;
  duracao_ms: number;
  request_resumo: string;
  response_resumo: string;
  stack_resumo: string;
  status_resolucao: ApiErroStatusResolucao;
  resolucao_nota: string;
  resolvido_por: string;
  criado_em: string | null;
  atualizado_em: string | null;
}

export interface ApiErrosResumo {
  total: number;
  abertos: number;
  investigando: number;
  resolvidos: number;
  criticosAbertos: number;
  cielo: number;
  pix: number;
  ultimoErroEm: string | null;
}

export interface RegistrarErroApiParams {
  provedor: ApiErroProvedor;
  origem: ApiErroOrigem;
  operacao: string;
  metodoHttp: ApiErroMetodoHttp;
  endpoint: string;
  httpStatus: number;
  codigoErro: string;
  mensagem: string;
  severidade?: ApiErroSeveridade;
  transacaoId?: string;
  txid?: string;
  duracaoMs?: number;
  requestPayload?: unknown;
  responsePayload?: unknown;
  error?: unknown;
}

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
}

const SENSITIVE_KEYS = new Set([
  'authorization',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'client_secret',
  'clientsecret',
  'password',
  'senha',
  'senha_hash',
  'merchantkey',
  'merchant_key',
  'merchantid',
  'merchant_id',
  'api_key',
  'apikey',
  'webhook_token',
  'x-webhook-token',
  'x-vortex-webhook-token',
  'x-cielo-token',
  'x-pix-token',
  'x-webhook-signature',
  'cvv',
  'securitycode',
  'cardnumber',
  'numero_cartao',
  'rawbody',
  'cookie',
]);

let cachedDb: Firestore | null = null;

function getErrorLoggerFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const appName = 'vortex-api-errors-monitor';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);

  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

function redactTextSecrets(text: string): string {
  return text
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[oculto]')
    .replace(/(Basic\s+)[A-Za-z0-9+/=]+/gi, '$1[oculto]')
    .replace(/(MerchantKey["']?\s*[:=]\s*["']?)[^"',\s}]+/gi, '$1[oculto]')
    .replace(/(client_secret["']?\s*[:=]\s*["']?)[^"',\s}]+/gi, '$1[oculto]')
    .replace(/\b(\d{4})[\s-]?\d{4,11}[\s-]?(\d{4})\b/g, '$1********$2');
}

function sanitizeValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return '';
  if (depth > 4) return '[truncado]';
  if (Array.isArray(val)) {
    return val.slice(0, 12).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = '[oculto]';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof val === 'string') {
    const clean = redactTextSecrets(val);
    return clean.length > 350 ? `${clean.slice(0, 350)}...` : clean;
  }
  return val;
}

function serializeResumo(val: unknown, maxLen = 1480): string {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'string') {
    return redactTextSecrets(val).slice(0, maxLen);
  }
  try {
    const sanitized = sanitizeValue(val);
    return JSON.stringify(sanitized).slice(0, maxLen);
  } catch {
    return '[payload não serializável]';
  }
}

function extractStackResumo(error: unknown): string {
  if (!error) return '';
  if (error instanceof Error) {
    const raw = error.stack || `${error.name}: ${error.message}`;
    return redactTextSecrets(raw)
      .split('\n')
      .slice(0, 8)
      .join('\n')
      .slice(0, 1480);
  }
  if (typeof error === 'string') {
    return redactTextSecrets(error).slice(0, 1480);
  }
  return '';
}

export function classificarSeveridadeErro(
  httpStatus: number,
  codigoErro: string
): ApiErroSeveridade {
  const code = codigoErro.toUpperCase();
  if (
    httpStatus === 0 ||
    httpStatus >= 500 ||
    code.startsWith('OAUTH_') ||
    code.startsWith('NETWORK_') ||
    code.startsWith('CIELO_API_') ||
    code.startsWith('PSP_DOWN')
  ) {
    return 'critico';
  }
  if (
    httpStatus === 401 ||
    httpStatus === 403 ||
    httpStatus === 404 ||
    httpStatus === 409 ||
    httpStatus === 422 ||
    httpStatus === 429
  ) {
    return 'alto';
  }
  return 'medio';
}

function sanitizeIdPart(raw: string, maxLen: number): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
}

/**
 * Registra centralizadamente uma falha de chamada de API ou webhook (Cielo/Pix) no Firestore.
 * Nunca propaga exceções para não impactar o fluxo principal da requisição.
 */
export async function registrarErroApiIntegracao(
  params: RegistrarErroApiParams
): Promise<string | null> {
  try {
    const db = getErrorLoggerFirestore();
    const erroId = `ERR_${params.provedor.toUpperCase()}_${Date.now()}_${crypto
      .randomBytes(3)
      .toString('hex')}`.slice(0, 64);

    const httpStatus = Number.isFinite(params.httpStatus)
      ? Math.max(0, Math.min(599, Math.round(params.httpStatus)))
      : 500;
    const duracaoMs = Number.isFinite(params.duracaoMs)
      ? Math.max(0, Math.min(300_000, Math.round(params.duracaoMs ?? 0)))
      : 0;

    const codigoErro =
      sanitizeIdPart(params.codigoErro || `HTTP_${httpStatus}`, 80) ||
      `HTTP_${httpStatus}`;
    const operacao = (params.operacao || 'chamada_api').trim().slice(0, 80);
    const endpoint = redactTextSecrets((params.endpoint || '/api').trim()).slice(0, 200);
    const rawMsg = redactTextSecrets(
      (params.mensagem || 'Falha não especificada na integração de API.').trim()
    );
    const mensagem =
      rawMsg.length >= 3 ? rawMsg.slice(0, 500) : 'Falha na chamada de API.';
    const severidade =
      params.severidade ?? classificarSeveridadeErro(httpStatus, codigoErro);

    await setDoc(doc(db, 'erros_api', erroId), {
      id: erroId,
      provedor: params.provedor,
      origem: params.origem,
      operacao: operacao.length >= 2 ? operacao : 'api',
      metodo_http: params.metodoHttp,
      endpoint: endpoint.length >= 2 ? endpoint : '/api',
      http_status: httpStatus,
      codigo_erro: codigoErro,
      mensagem,
      severidade,
      transacao_id: (params.transacaoId ?? '').trim().slice(0, 20),
      txid: (params.txid ?? '').trim().slice(0, 40),
      duracao_ms: duracaoMs,
      request_resumo: serializeResumo(params.requestPayload, 1480),
      response_resumo: serializeResumo(params.responsePayload, 1480),
      stack_resumo: extractStackResumo(params.error),
      status_resolucao: 'aberto',
      resolucao_nota: '',
      resolvido_por: '',
      criado_em: serverTimestamp(),
      atualizado_em: serverTimestamp(),
    });

    if (severidade === 'critico' || severidade === 'alto') {
      void dispararPushFalhaCriticaApiServidor({
        erroId,
        provedor: params.provedor,
        origem: params.origem,
        operacao: operacao.length >= 2 ? operacao : 'api',
        httpStatus,
        codigoErro,
        mensagem,
        severidade,
        transacaoId: (params.transacaoId ?? '').trim().slice(0, 20),
      }).catch(() => undefined);
    }

    return erroId;
  } catch (err) {
    console.warn('Aviso: falha ao gravar erro centralizado em erros_api:', err);
    return null;
  }
}

function mapErroApiDoc(data: Record<string, unknown>): ErroApiRegistro {
  const toIso = (val: unknown): string | null =>
    val instanceof Timestamp ? val.toDate().toISOString() : null;

  return {
    id: String(data.id ?? ''),
    provedor: (data.provedor as ApiErroProvedor) ?? 'pix',
    origem: (data.origem as ApiErroOrigem) ?? 'backend_api',
    operacao: String(data.operacao ?? ''),
    metodo_http: (data.metodo_http as ApiErroMetodoHttp) ?? 'POST',
    endpoint: String(data.endpoint ?? ''),
    http_status: Number(data.http_status ?? 500),
    codigo_erro: String(data.codigo_erro ?? ''),
    mensagem: String(data.mensagem ?? ''),
    severidade: (data.severidade as ApiErroSeveridade) ?? 'alto',
    transacao_id: String(data.transacao_id ?? ''),
    txid: String(data.txid ?? ''),
    duracao_ms: Number(data.duracao_ms ?? 0),
    request_resumo: String(data.request_resumo ?? ''),
    response_resumo: String(data.response_resumo ?? ''),
    stack_resumo: String(data.stack_resumo ?? ''),
    status_resolucao:
      (data.status_resolucao as ApiErroStatusResolucao) ?? 'aberto',
    resolucao_nota: String(data.resolucao_nota ?? ''),
    resolvido_por: String(data.resolvido_por ?? ''),
    criado_em: toIso(data.criado_em),
    atualizado_em: toIso(data.atualizado_em),
  };
}

export function calcularResumoErrosApi(erros: ErroApiRegistro[]): ApiErrosResumo {
  return {
    total: erros.length,
    abertos: erros.filter((e) => e.status_resolucao === 'aberto').length,
    investigando: erros.filter((e) => e.status_resolucao === 'investigando').length,
    resolvidos: erros.filter((e) => e.status_resolucao === 'resolvido').length,
    criticosAbertos: erros.filter(
      (e) => e.status_resolucao !== 'resolvido' && e.severidade === 'critico'
    ).length,
    cielo: erros.filter((e) => e.provedor === 'cielo').length,
    pix: erros.filter((e) => e.provedor === 'pix').length,
    ultimoErroEm: erros[0]?.criado_em ?? null,
  };
}

export async function listarErrosApiIntegracao(options?: {
  limite?: number;
  cursorCriadoEm?: string | null;
}): Promise<{
  erros: ErroApiRegistro[];
  hasMore: boolean;
  nextCursor: string | null;
  resumo: ApiErrosResumo;
}> {
  const db = getErrorLoggerFirestore();
  const pageSize = Math.max(10, Math.min(200, Math.round(options?.limite ?? 50)));
  const constraints: QueryConstraint[] = [
    where('criado_em', '>=', Timestamp.fromMillis(0)),
    orderBy('criado_em', 'desc'),
  ];

  if (options?.cursorCriadoEm) {
    const parsed = new Date(options.cursorCriadoEm);
    if (!Number.isNaN(parsed.getTime())) {
      constraints.push(startAfter(Timestamp.fromDate(parsed)));
    }
  }
  constraints.push(limit(pageSize + 1));

  const snap = await getDocs(query(collection(db, 'erros_api'), ...constraints));
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  const erros = pageDocs.map((d) => mapErroApiDoc(d.data()));
  const nextCursor =
    hasMore && erros.length > 0 ? erros[erros.length - 1].criado_em : null;

  return {
    erros,
    hasMore,
    nextCursor,
    resumo: calcularResumoErrosApi(erros),
  };
}

export async function atualizarStatusErroApiIntegracao(params: {
  erroId: string;
  statusResolucao: ApiErroStatusResolucao;
  resolucaoNota: string;
  resolvidoPor: string;
}): Promise<ErroApiRegistro> {
  const cleanId = params.erroId.trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleanId)) {
    throw new Error('Identificador de erro de API inválido.');
  }

  const db = getErrorLoggerFirestore();
  const ref = doc(db, 'erros_api', cleanId);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    throw new Error(`Log de erro ${cleanId} não encontrado.`);
  }

  const notaLimpa = params.resolucaoNota.trim().slice(0, 400);
  const atorLimpo = params.resolvidoPor.trim().slice(0, 60) || 'admin';

  await updateDoc(ref, {
    status_resolucao: params.statusResolucao,
    resolucao_nota: notaLimpa,
    resolvido_por: atorLimpo,
    atualizado_em: serverTimestamp(),
  });

  try {
    const auditId = `AUD_ERR_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`.slice(
      0,
      64
    );
    await setDoc(doc(db, 'audit_logs', auditId), {
      id: auditId,
      acao: 'ERRO_API_STATUS_ATUALIZADO',
      categoria: 'transacoes',
      entidade: 'erro_api',
      entidade_id: cleanId,
      ator_usuario: atorLimpo,
      ator_perfil: atorLimpo.toLowerCase() === 'admin' ? 'master' : 'gestor',
      descricao: `Status do erro de API ${cleanId} atualizado para "${params.statusResolucao}".`,
      detalhes: JSON.stringify({
        status_resolucao: params.statusResolucao,
        resolucao_nota: notaLimpa,
      }).slice(0, 1950),
      criado_em: serverTimestamp(),
    });
  } catch (auditErr) {
    console.warn('Aviso: falha ao gravar audit_logs para erro_api:', auditErr);
  }

  const updated = await getDoc(ref);
  return mapErroApiDoc(updated.data() ?? {});
}

export function createApiErrorsRouter(): Router {
  const router = express.Router();
  const clientErrorRateGuard = createMemoryRateGuard({
    windowMs: 60 * 1000,
    max: 20,
    keyPrefix: 'erros-api-client',
    errorMessage: 'Limite de envio de telemetria de erros atingido. Aguarde um minuto.',
  });

  // Lista paginada de falhas capturadas de Cielo e PSP Pix (somente sessão administrativa)
  router.get('/', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const limiteParam = Number(req.query.limit ?? 50);
    const cursorParam =
      typeof req.query.cursor === 'string' ? req.query.cursor.trim() : null;

    try {
      const data = await listarErrosApiIntegracao({
        limite: Number.isFinite(limiteParam) ? limiteParam : 50,
        cursorCriadoEm: cursorParam || null,
      });
      res.json({ ok: true, ...data });
    } catch (error) {
      console.error('Erro ao listar logs centralizados em erros_api:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível carregar os logs de erros de API do Firestore.',
      });
    }
  });

  // Atualiza status de triagem/resolução de um erro capturado
  router.patch('/:erroId/status', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const erroId = String(req.params.erroId ?? '').trim();
    const body = req.body as {
      statusResolucao?: unknown;
      resolucaoNota?: unknown;
    };

    const statusResolucao = body?.statusResolucao;
    if (
      statusResolucao !== 'aberto' &&
      statusResolucao !== 'investigando' &&
      statusResolucao !== 'resolvido'
    ) {
      res.status(400).json({
        ok: false,
        error: 'statusResolucao inválido. Use aberto, investigando ou resolvido.',
      });
      return;
    }

    const resolucaoNota =
      typeof body?.resolucaoNota === 'string' ? body.resolucaoNota : '';

    try {
      const erro = await atualizarStatusErroApiIntegracao({
        erroId,
        statusResolucao,
        resolucaoNota,
        resolvidoPor: auth.usuario ?? 'admin',
      });
      res.json({ ok: true, erro });
    } catch (error) {
      res.status(400).json({
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : 'Não foi possível atualizar o status do erro de API.',
      });
    }
  });

  // Dispara diagnóstico controlado de falha Cielo/Pix pelo Painel Admin autenticado
  router.post('/simular', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const body = req.body as { cenario?: unknown; transacaoId?: unknown };
    const cenario =
      typeof body?.cenario === 'string' ? body.cenario : 'pix_oauth_401';
    const transacaoIdRaw =
      typeof body?.transacaoId === 'string'
        ? body.transacaoId.trim().toUpperCase()
        : '';
    const transacaoId = /^TRX-\d{6}$/.test(transacaoIdRaw)
      ? transacaoIdRaw
      : 'TRX-000001';

    let erroId: string | null = null;

    if (cenario === 'cielo_gateway_422') {
      erroId = await registrarErroApiIntegracao({
        provedor: 'cielo',
        origem: 'backend_api',
        operacao: 'consultar_venda_cielo',
        metodoHttp: 'GET',
        endpoint: `https://apiquery.cieloecommerce.cielo.com.br/1/sales/cielo-diag-${Date.now()}`,
        httpStatus: 422,
        codigoErro: 'CIELO_INVALID_MERCHANT_ORDER',
        mensagem:
          'API Cielo rejeitou a consulta por divergência no MerchantOrderId informado (teste diagnóstico).',
        transacaoId,
        duracaoMs: 318,
        requestPayload: {
          MerchantOrderId: transacaoId,
          MerchantKey: 'SEGREDO_MASCARADO',
          simuladoPor: auth.usuario ?? 'admin',
        },
        responsePayload: {
          Code: 126,
          Message: 'MerchantOrderId length or format rejected by gateway.',
        },
        error: new Error('Cielo API 422: Unprocessable Entity (Simulação Diagnóstica)'),
      });
    } else if (cenario === 'cielo_query_502') {
      erroId = await registrarErroApiIntegracao({
        provedor: 'cielo',
        origem: 'webhook',
        operacao: 'webhook_cielo_consulta_payment_id',
        metodoHttp: 'WEBHOOK',
        endpoint: '/api/webhooks/cielo',
        httpStatus: 502,
        codigoErro: 'CIELO_API_BAD_GATEWAY',
        mensagem:
          'Gateway Cielo retornou HTTP 502 ao enriquecer PaymentId recebido via webhook (teste diagnóstico).',
        transacaoId,
        duracaoMs: 1420,
        requestPayload: {
          PaymentId: `cielo-pay-${Date.now()}`,
          ChangeType: 1,
          simuladoPor: auth.usuario ?? 'admin',
        },
        responsePayload: {
          upstreamStatus: 502,
          error: 'Bad Gateway from apiquery.cieloecommerce.cielo.com.br',
        },
        error: new Error('Bad Gateway (502) querying Cielo /1/sales'),
      });
    } else if (cenario === 'pix_psp_timeout_504') {
      const fakeTxid = `VTXDIAG${Date.now()}SIM`.slice(0, 30);
      erroId = await registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'criar_cobranca_psp_externo',
        metodoHttp: 'PUT',
        endpoint: `/api/pix/cobrancas -> /v2/cob/${fakeTxid}`,
        httpStatus: 504,
        codigoErro: 'PSP_DOWN_GATEWAY_TIMEOUT',
        mensagem:
          'Tempo limite excedido (504) ao aguardar resposta do PSP Pix externo para emissão do QR Code (teste diagnóstico).',
        transacaoId,
        txid: fakeTxid,
        duracaoMs: 10045,
        requestPayload: {
          transacaoId,
          txid: fakeTxid,
          valor: 150.0,
          simuladoPor: auth.usuario ?? 'admin',
        },
        responsePayload: {
          error: 'Gateway Timeout after 10000ms',
        },
        error: new Error('FetchError: PSP Pix upstream timed out after 10000ms'),
      });
    } else {
      erroId = await registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'oauth2_token_psp_pix',
        metodoHttp: 'POST',
        endpoint: 'https://pix.psp.vortex.local/oauth/token',
        httpStatus: 401,
        codigoErro: 'OAUTH_PSP_UNAUTHORIZED',
        mensagem:
          'PSP Pix recusou autenticação OAuth2 client_credentials (HTTP 401) — verifique PIX_PSP_CLIENT_ID e PIX_PSP_CLIENT_SECRET.',
        transacaoId,
        duracaoMs: 245,
        requestPayload: {
          grant_type: 'client_credentials',
          client_secret: 'SEGREDO_MASCARADO',
          simuladoPor: auth.usuario ?? 'admin',
        },
        responsePayload: {
          error: 'invalid_client',
          error_description: 'Client authentication failed',
        },
        error: new Error('Falha na autenticação OAuth2 do PSP Pix (401).'),
      });
    }

    if (!erroId) {
      res.status(500).json({
        ok: false,
        error: 'Falha ao persistir simulação diagnóstica em erros_api.',
      });
      return;
    }

    res.status(201).json({ ok: true, erroId, cenario });
  });

  // Telemetria controlada para falhas de chamada no cliente browser (rede/timeout/parse)
  router.post('/report-client', clientErrorRateGuard.middleware, async (req: Request, res: Response) => {
    const body = req.body as {
      provedor?: unknown;
      operacao?: unknown;
      metodoHttp?: unknown;
      endpoint?: unknown;
      httpStatus?: unknown;
      codigoErro?: unknown;
      mensagem?: unknown;
      transacaoId?: unknown;
      txid?: unknown;
      duracaoMs?: unknown;
      responsePayload?: unknown;
    };

    const provedor: ApiErroProvedor = body?.provedor === 'cielo' ? 'cielo' : 'pix';
    const endpoint = typeof body?.endpoint === 'string' ? body.endpoint.trim() : '';
    const allowedPrefixes = ['/api/pix/', '/api/webhooks/', '/api/cielo/'];
    if (!allowedPrefixes.some((prefix) => endpoint.startsWith(prefix))) {
      res.status(400).json({
        ok: false,
        error: 'Endpoint não permitido para reporte de telemetria de cliente.',
      });
      return;
    }

    const metodoRaw = typeof body?.metodoHttp === 'string' ? body.metodoHttp : 'POST';
    const metodoHttp: ApiErroMetodoHttp =
      metodoRaw === 'GET' ||
      metodoRaw === 'POST' ||
      metodoRaw === 'PUT' ||
      metodoRaw === 'PATCH' ||
      metodoRaw === 'DELETE'
        ? metodoRaw
        : 'POST';

    const rawTransacaoId =
      typeof body?.transacaoId === 'string' ? body.transacaoId.trim().toUpperCase() : '';
    const safeTransacaoId = /^TRX-\d{6}$/.test(rawTransacaoId) ? rawTransacaoId : '';
    const rawTxid = typeof body?.txid === 'string' ? body.txid.trim() : '';
    const safeTxid = /^[a-zA-Z0-9_-]{4,40}$/.test(rawTxid) ? rawTxid : '';

    const erroId = await registrarErroApiIntegracao({
      provedor,
      origem: 'frontend_client',
      operacao:
        typeof body?.operacao === 'string' && body.operacao.trim().length >= 2
          ? body.operacao.trim().slice(0, 80)
          : 'chamada_frontend_api',
      metodoHttp,
      endpoint: endpoint.slice(0, 200),
      httpStatus: Number(body?.httpStatus ?? 0),
      codigoErro:
        typeof body?.codigoErro === 'string' && body.codigoErro.trim()
          ? body.codigoErro.trim().slice(0, 80)
          : 'CLIENT_FETCH_ERROR',
      mensagem:
        typeof body?.mensagem === 'string' && body.mensagem.trim().length >= 3
          ? body.mensagem.trim().slice(0, 500)
          : 'Falha de comunicação do cliente com a API de pagamentos.',
      transacaoId: safeTransacaoId,
      txid: safeTxid,
      duracaoMs: Number(body?.duracaoMs ?? 0),
      responsePayload: body?.responsePayload,
    });

    res.status(201).json({ ok: true, erroId });
  });

  return router;
}
