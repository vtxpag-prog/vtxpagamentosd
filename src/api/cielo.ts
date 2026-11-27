import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { doc, getDoc, getFirestore, type Firestore } from 'firebase/firestore';
import { registrarErroApiIntegracao } from './apiErrorLogger.ts';
import { createMemoryRateGuard, getClientIp } from './rateLimit.ts';
import { atualizarStatusTransacaoFirestore } from './webhookManager.ts';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
}

type CieloBrand =
  | 'Visa'
  | 'Master'
  | 'Amex'
  | 'Elo'
  | 'Hipercard'
  | 'Diners'
  | 'Discover'
  | 'JCB';

const PLACEHOLDER_MERCHANT_IDS = new Set([
  '',
  'SEU_CIELO_MERCHANT_ID',
  'MY_CIELO_MERCHANT_ID',
]);
const PLACEHOLDER_MERCHANT_KEYS = new Set([
  '',
  'SUA_CIELO_MERCHANT_KEY',
  'MY_CIELO_MERCHANT_KEY',
]);

let cachedDb: Firestore | null = null;

function getCieloFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const appName = 'vortex-cielo-api';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);

  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

export function getCieloConfig() {
  const merchantId = process.env.CIELO_MERCHANT_ID?.trim() ?? '';
  const merchantKey = process.env.CIELO_MERCHANT_KEY?.trim() ?? '';
  const rawUrl =
    process.env.CIELO_API_URL?.trim() || 'https://api.cieloecommerce.cielo.com.br';
  const baseUrl = rawUrl
    .replace(/\/+$/, '')
    .replace('://apiquerysandbox.', '://apisandbox.')
    .replace('://apiquery.', '://api.');

  const isConfigured =
    !PLACEHOLDER_MERCHANT_IDS.has(merchantId) &&
    !PLACEHOLDER_MERCHANT_KEYS.has(merchantKey);

  const sandboxApprovalEnabled =
    process.env.ALLOW_SANDBOX_CIELO_APPROVAL === 'true';

  return {
    merchantId,
    merchantKey,
    baseUrl,
    isConfigured,
    sandboxApprovalEnabled,
  };
}

function isValidLuhn(digits: string): boolean {
  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i--) {
    let digit = Number(digits[i]);
    if (!Number.isFinite(digit)) return false;
    if (shouldDouble) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

function parseCardExpiry(validade: string): { mm: string; yyyy: string } | null {
  const match = validade.trim().match(/^(0[1-9]|1[0-2])\/(\d{2})$/);
  if (!match) return null;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;

  if (year < currentYear || (year === currentYear && month < currentMonth)) {
    return null;
  }
  return { mm: match[1], yyyy: String(year) };
}

function detectarBandeiraCartao(digits: string): CieloBrand {
  if (/^3[47]/.test(digits)) return 'Amex';
  if (
    /^(401178|401179|431274|438935|451416|457393|457631|457632|504175|627780|636297|636368|650|6516|6550)/.test(
      digits
    )
  ) {
    return 'Elo';
  }
  if (/^(606282|384100|384140|384160)/.test(digits)) return 'Hipercard';
  if (/^4/.test(digits)) return 'Visa';
  if (/^(5[1-5]|222[1-9]|22[3-9]\d|2[3-6]\d\d|27[01]\d|2720)/.test(digits)) {
    return 'Master';
  }
  if (/^3(?:0[0-5]|[68])/.test(digits)) return 'Diners';
  if (/^6(?:011|5)/.test(digits)) return 'Discover';
  if (/^(?:2131|1800|35\d{3})/.test(digits)) return 'JCB';
  return 'Visa';
}

const cieloPaymentsRateGuard = createMemoryRateGuard({
  windowMs: 60 * 1000,
  max: 15,
  keyPrefix: 'cielo-payments',
  errorMessage:
    'Muitas tentativas de pagamento por cartão em sequência. Aguarde 1 minuto e tente novamente.',
});

export function createCieloRouter(): Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    const cfg = getCieloConfig();
    res.json({
      ok: true,
      cieloConfigured: cfg.isConfigured,
      sandboxApprovalEnabled: cfg.sandboxApprovalEnabled,
      apiUrlConfigured: cfg.baseUrl,
    });
  });

  router.post(
    '/payments',
    cieloPaymentsRateGuard.middleware,
    async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = (req.body ?? {}) as Record<string, unknown>;
    const transacaoId = String(body.transacaoId ?? '').trim().toUpperCase();
    const codigoUsuario = String(body.codigoUsuario ?? '').trim().toUpperCase();
    const cardRaw = (body.cartao ?? {}) as Record<string, unknown>;

    if (!/^TRX-\d{6}$/.test(transacaoId)) {
      res.status(400).json({
        ok: false,
        error: 'Identificador de transação inválido (esperado TRX-000001).',
      });
      return;
    }

    if (!/^VTX-\d{6}$/.test(codigoUsuario)) {
      res.status(400).json({
        ok: false,
        error: 'Código de cliente inválido (esperado VTX-000001).',
      });
      return;
    }

    const digits = String(cardRaw.numero ?? '').replace(/\D/g, '');
    if (digits.length < 13 || digits.length > 19 || !isValidLuhn(digits)) {
      res.status(400).json({
        ok: false,
        error: 'Número do cartão inválido (verifique os dígitos informados).',
      });
      return;
    }

    const expiry = parseCardExpiry(String(cardRaw.validade ?? ''));
    if (!expiry) {
      res.status(400).json({
        ok: false,
        error: 'Validade do cartão inválida ou expirada (use MM/AA).',
      });
      return;
    }

    const cvvDigits = String(cardRaw.cvv ?? '').replace(/\D/g, '');
    if (cvvDigits.length < 3 || cvvDigits.length > 4) {
      res.status(400).json({
        ok: false,
        error: 'CVV inválido (informe 3 ou 4 dígitos).',
      });
      return;
    }

    const nomeTitular = String(cardRaw.nomeTitular ?? '')
      .trim()
      .slice(0, 80);
    if (nomeTitular.length < 3) {
      res.status(400).json({
        ok: false,
        error: 'Informe o nome completo impresso no cartão.',
      });
      return;
    }

    const brand = detectarBandeiraCartao(digits);
    const cardLast4 = digits.slice(-4);

    try {
      const db = getCieloFirestore();
      const trxSnap = await getDoc(doc(db, 'transacoes', transacaoId));
      if (!trxSnap.exists()) {
        res.status(404).json({
          ok: false,
          error: `Transação ${transacaoId} não encontrada no Firestore.`,
        });
        return;
      }

      const trxData = trxSnap.data();
      if (String(trxData.codigo_usuario ?? '').toUpperCase() !== codigoUsuario) {
        res.status(403).json({
          ok: false,
          error: 'Transação não pertence ao código de cliente informado.',
        });
        return;
      }

      const formaPagamento = String(trxData.forma_pagamento ?? '');
      if (formaPagamento !== 'credito' && formaPagamento !== 'debito') {
        res.status(400).json({
          ok: false,
          error: 'Esta transação não corresponde a pagamento via cartão.',
        });
        return;
      }

      const statusAtual = String(trxData.status ?? 'pendente');
      if (statusAtual !== 'pendente') {
        res.status(409).json({
          ok: false,
          error: `Transação ${transacaoId} já está com status "${statusAtual}".`,
        });
        return;
      }

      const valorFinal = Number(trxData.valor_final ?? 0);
      if (!Number.isFinite(valorFinal) || valorFinal <= 0) {
        res.status(400).json({
          ok: false,
          error: 'Valor final da transação inválido para captura na adquirente.',
        });
        return;
      }

      const amountCents = Math.round(valorFinal * 100);
      const parcelas =
        formaPagamento === 'credito'
          ? Math.min(12, Math.max(1, Number(trxData.parcelas ?? 1)))
          : 1;

      const safeRequestSummary = {
        merchantOrderId: transacaoId,
        codigoUsuario,
        formaPagamento,
        amountCents,
        parcelas,
        brand,
        cardLast4,
        clientIp: getClientIp(req),
      };

      const cfg = getCieloConfig();

      if (!cfg.isConfigured) {
        if (!cfg.sandboxApprovalEnabled) {
          void registrarErroApiIntegracao({
            provedor: 'cielo',
            origem: 'backend_api',
            operacao: 'cielo_criar_transacao_cartao',
            metodoHttp: 'POST',
            endpoint: '/api/cielo/payments',
            httpStatus: 503,
            codigoErro: 'CIELO_NOT_CONFIGURED',
            mensagem:
              'Credenciais CIELO_MERCHANT_ID e CIELO_MERCHANT_KEY não configuradas e ALLOW_SANDBOX_CIELO_APPROVAL está desabilitado.',
            transacaoId,
            duracaoMs: Date.now() - startedAt,
            requestPayload: safeRequestSummary,
          });
          res.status(503).json({
            ok: false,
            cieloConfigured: false,
            sandboxBlocked: true,
            status: 'pendente',
            error:
              'Gateway Cielo ainda não configurado neste ambiente. Configure CIELO_MERCHANT_ID e CIELO_MERCHANT_KEY no servidor (ou habilite ALLOW_SANDBOX_CIELO_APPROVAL=true em homologação).',
          });
          return;
        }

        const authCode = `CIELO-SBX-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
        const upd = await atualizarStatusTransacaoFirestore({
          transacaoId,
          status: 'aprovada',
          codigoAutorizacao: authCode,
          provedorOrigem: 'cielo',
        });

        if (!upd.ok) {
          res.status(upd.httpStatus).json({
            ok: false,
            error: upd.error ?? 'Falha ao atualizar transação aprovada em sandbox.',
          });
          return;
        }

        res.json({
          ok: true,
          provedor: 'cielo_sandbox',
          transacaoId,
          status: 'aprovada',
          codigoAutorizacao: authCode,
          brand,
          cardLast4,
        });
        return;
      }

      // Chamada real à API Cielo E-Commerce v1 (/1/sales/)
      const endpointCielo = `${cfg.baseUrl}/1/sales/`;
      const appUrl = (process.env.APP_URL?.trim() || 'https://vortexpag.com.br').replace(
        /\/+$/,
        ''
      );
      const cardDetails = {
        CardNumber: digits,
        Holder: nomeTitular,
        ExpirationDate: `${expiry.mm}/${expiry.yyyy}`,
        SecurityCode: cvvDigits,
        Brand: brand,
      };

      const cieloBody = {
        MerchantOrderId: transacaoId,
        Customer: {
          Name: nomeTitular,
        },
        Payment:
          formaPagamento === 'debito'
            ? {
                Type: 'DebitCard',
                Amount: amountCents,
                Installments: 1,
                Capture: true,
                Authenticate: false,
                ReturnUrl: appUrl,
                SoftDescriptor: 'VORTEXPAG',
                DebitCard: cardDetails,
              }
            : {
                Type: 'CreditCard',
                Amount: amountCents,
                Installments: parcelas,
                Capture: true,
                SoftDescriptor: 'VORTEXPAG',
                CreditCard: cardDetails,
              },
      };

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      let resp: globalThis.Response;
      try {
        resp = await fetch(endpointCielo, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            MerchantId: cfg.merchantId,
            MerchantKey: cfg.merchantKey,
          },
          body: JSON.stringify(cieloBody),
          signal: controller.signal,
        });
      } catch (networkErr) {
        const msg =
          networkErr instanceof Error
            ? networkErr.message
            : 'Falha de conexão com a API Cielo E-Commerce.';
        void registrarErroApiIntegracao({
          provedor: 'cielo',
          origem: 'backend_api',
          operacao: 'cielo_criar_transacao_cartao',
          metodoHttp: 'POST',
          endpoint: endpointCielo,
          httpStatus: 502,
          codigoErro: 'CIELO_API_NETWORK_ERROR',
          mensagem: msg,
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: safeRequestSummary,
        });
        res.status(502).json({
          ok: false,
          error: 'Não foi possível conectar à adquirente Cielo no momento. Tente novamente.',
        });
        return;
      } finally {
        clearTimeout(timeout);
      }

      let cieloData: Record<string, unknown> = {};
      try {
        cieloData = (await resp.json()) as Record<string, unknown>;
      } catch {
        cieloData = {};
      }

      if (!resp.ok) {
        void registrarErroApiIntegracao({
          provedor: 'cielo',
          origem: 'backend_api',
          operacao: 'cielo_criar_transacao_cartao',
          metodoHttp: 'POST',
          endpoint: endpointCielo,
          httpStatus: resp.status,
          codigoErro: `CIELO_API_HTTP_${resp.status}`,
          mensagem: `Erro HTTP ${resp.status} ao processar pagamento na Cielo.`,
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: safeRequestSummary,
          responsePayload: cieloData,
        });
        res.status(502).json({
          ok: false,
          error:
            'A adquirente Cielo recusou ou não conseguiu processar a requisição no momento.',
        });
        return;
      }

      const paymentObj = (cieloData.Payment ?? {}) as Record<string, unknown>;
      const cieloStatus = Number(paymentObj.Status ?? -1);
      const paymentId = String(paymentObj.PaymentId ?? '');
      const returnCode = String(paymentObj.ReturnCode ?? '');
      const returnMessage = String(paymentObj.ReturnMessage ?? '');
      const authCodeRaw = String(
        paymentObj.AuthorizationCode ??
          paymentObj.ProofOfSale ??
          (paymentId ? `CIELO-${paymentId.slice(0, 12)}` : '')
      );
      const authCode = authCodeRaw || `CIELO-${transacaoId}`;

      if (cieloStatus === 1 || cieloStatus === 2) {
        await atualizarStatusTransacaoFirestore({
          transacaoId,
          status: 'aprovada',
          codigoAutorizacao: authCode,
          provedorOrigem: 'cielo',
        });

        res.json({
          ok: true,
          provedor: 'cielo',
          transacaoId,
          paymentId,
          status: 'aprovada',
          codigoAutorizacao: authCode,
          brand,
          cardLast4,
        });
        return;
      }

      if (cieloStatus === 3 || cieloStatus === 10 || cieloStatus === 11 || cieloStatus === 13) {
        await atualizarStatusTransacaoFirestore({
          transacaoId,
          status: 'cancelada',
          codigoAutorizacao: returnCode ? `NEGADA-${returnCode}` : 'CIELO-NEGADA',
          provedorOrigem: 'cielo',
        });

        void registrarErroApiIntegracao({
          provedor: 'cielo',
          origem: 'backend_api',
          operacao: 'cielo_criar_transacao_cartao',
          metodoHttp: 'POST',
          endpoint: endpointCielo,
          httpStatus: 402,
          codigoErro: `CIELO_PAYMENT_DENIED_${returnCode || cieloStatus}`,
          mensagem: returnMessage || 'Pagamento não autorizado pela emissora do cartão.',
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: safeRequestSummary,
          responsePayload: {
            PaymentId: paymentId,
            Status: cieloStatus,
            ReturnCode: returnCode,
            ReturnMessage: returnMessage,
          },
        });

        res.status(402).json({
          ok: false,
          provedor: 'cielo',
          transacaoId,
          paymentId,
          status: 'cancelada',
          returnCode,
          returnMessage,
          error:
            returnMessage ||
            'Pagamento não autorizado pelo banco emissor do cartão. Verifique os dados ou tente outro cartão.',
        });
        return;
      }

      // Status 0 (NotFinished) / 12 (Pending / 3DS)
      const authUrl = String(paymentObj.AuthenticationUrl ?? '');
      res.status(202).json({
        ok: true,
        pending: true,
        provedor: 'cielo',
        transacaoId,
        paymentId,
        status: 'pendente',
        authenticationUrl: authUrl || undefined,
        message:
          'Pagamento registrado na Cielo e aguardando confirmação/autenticação do emissor.',
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : 'Erro interno ao processar Cielo.';
      void registrarErroApiIntegracao({
        provedor: 'cielo',
        origem: 'backend_api',
        operacao: 'cielo_criar_transacao_cartao',
        metodoHttp: 'POST',
        endpoint: '/api/cielo/payments',
        httpStatus: 500,
        codigoErro: 'CIELO_INTERNAL_ERROR',
        mensagem: msg,
        transacaoId,
        duracaoMs: Date.now() - startedAt,
      });
      res.status(500).json({
        ok: false,
        error: 'Erro interno ao comunicar com o processamento Cielo.',
      });
    }
  });

  return router;
}
