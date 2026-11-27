import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request } from 'express';
import {
  cert,
  getApps as getAdminApps,
  initializeApp as initializeAdminApp,
  type App as AdminApp,
  type ServiceAccount,
} from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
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
import { avaliarAlertasCriticosServidorPorParceiro } from './alerts.ts';
import { registrarErroApiIntegracao } from './apiErrorLogger.ts';
import { emitirNotificacoesTransacaoAprovadaServidor } from './notifications.ts';

export type WebhookStatusTransacao = 'pendente' | 'aprovada' | 'cancelada';
export type WebhookProvedor = 'cielo' | 'pix';
export type WebhookSituacao = 'processado' | 'idempotente' | 'erro';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
}

export interface AtualizarTransacaoFirestoreParams {
  transacaoId: string;
  status: WebhookStatusTransacao;
  codigoAutorizacao: string;
  provedorOrigem?: WebhookProvedor;
}

export interface AtualizarTransacaoFirestoreResult {
  ok: boolean;
  httpStatus: number;
  idempotent?: boolean;
  transacaoId: string;
  status?: WebhookStatusTransacao;
  statusAnterior?: WebhookStatusTransacao;
  codigoAutorizacao?: string;
  error?: string;
}

export interface NormalizedWebhookEvent {
  provedor: WebhookProvedor;
  transacaoId: string;
  referenciaExterna: string;
  status: WebhookStatusTransacao;
  codigoAutorizacao: string;
}

export interface WebhookEventoRegistro {
  id: string;
  provedor: WebhookProvedor;
  canal_rota: string;
  transacao_id: string;
  referencia_externa: string;
  status_anterior: WebhookStatusTransacao | 'desconhecido';
  status_novo: WebhookStatusTransacao | 'desconhecido';
  codigo_autorizacao: string;
  situacao: WebhookSituacao;
  http_status: number;
  mensagem_erro: string;
  payload_resumo: string;
  tentativas: number;
  recebido_em: string | null;
  atualizado_em: string | null;
}

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

const PLACEHOLDER_TOKENS = new Set([
  '',
  'SEU_TOKEN_SECRETO_WEBHOOK',
  'MY_WEBHOOK_SECRET_TOKEN',
]);

const SENSITIVE_KEYS = new Set([
  'token',
  'secret',
  'password',
  'senha',
  'authorization',
  'merchantkey',
  'client_secret',
]);

let cachedDb: Firestore | null = null;
const SESSION_SIGNING_KEY = crypto.randomBytes(32);

export function getWebhookFirestore(): Firestore {
  if (cachedDb) return cachedDb;

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const appName = 'vortex-webhooks-api';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);

  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

export function getConfiguredWebhookToken(): string | null {
  const raw = process.env.WEBHOOK_SECRET_TOKEN?.trim() ?? '';
  if (PLACEHOLDER_TOKENS.has(raw)) {
    return null;
  }
  return raw;
}

export function getConfiguredWebhookHmacSecret(): string | null {
  const raw = process.env.WEBHOOK_HMAC_SECRET?.trim() ?? '';
  return raw.length >= 8 ? raw : null;
}

function extractRequestToken(req: Request): string {
  const authHeader = req.header('authorization') ?? '';
  if (authHeader.toLowerCase().startsWith('bearer ')) {
    return authHeader.slice(7).trim();
  }

  const headerToken =
    req.header('x-webhook-token') ??
    req.header('x-vortex-webhook-token') ??
    req.header('x-cielo-token') ??
    req.header('x-pix-token') ??
    '';

  return headerToken.trim();
}

function safeCompareStrings(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf-8');
  const b = Buffer.from(expected, 'utf-8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifica com segurança o WEBHOOK_SECRET_TOKEN e, quando configurado,
 * valida a assinatura HMAC-SHA256 em tempo constante.
 */
export function verificarWebhookToken(req: RawBodyRequest): {
  ok: boolean;
  httpStatus?: number;
  error?: string;
} {
  const expectedToken = getConfiguredWebhookToken();
  if (!expectedToken) {
    return {
      ok: false,
      httpStatus: 503,
      error: 'WEBHOOK_SECRET_TOKEN não configurado no arquivo .env do servidor.',
    };
  }

  const providedToken = extractRequestToken(req);
  if (!providedToken || !safeCompareStrings(providedToken, expectedToken)) {
    return {
      ok: false,
      httpStatus: 401,
      error:
        'Não autorizado: cabeçalho Authorization Bearer ou x-webhook-token ausente/inválido.',
    };
  }

  const hmacSecret = getConfiguredWebhookHmacSecret();
  if (hmacSecret) {
    const rawSig =
      req.header('x-webhook-signature') ??
      req.header('x-hub-signature-256') ??
      '';
    const providedHex = rawSig.replace(/^sha256=/i, '').trim().toLowerCase();
    const bodyBuffer =
      req.rawBody ?? Buffer.from(JSON.stringify(req.body ?? {}), 'utf-8');
    const expectedHex = crypto
      .createHmac('sha256', hmacSecret)
      .update(bodyBuffer)
      .digest('hex')
      .toLowerCase();

    if (!providedHex || !safeCompareStrings(providedHex, expectedHex)) {
      return {
        ok: false,
        httpStatus: 401,
        error: 'Assinatura HMAC-SHA256 do webhook ausente ou inválida.',
      };
    }
  }

  return { ok: true };
}

function sanitizePayloadValue(val: unknown, depth = 0): unknown {
  if (depth > 4) return '[truncado]';
  if (Array.isArray(val)) {
    return val.slice(0, 10).map((item) => sanitizePayloadValue(item, depth + 1));
  }
  if (val && typeof val === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = '[oculto]';
      } else {
        out[k] = sanitizePayloadValue(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof val === 'string' && val.length > 300) {
    return `${val.slice(0, 300)}...`;
  }
  return val;
}

function serializePayloadResumo(body: Record<string, unknown>): string {
  try {
    const sanitized = sanitizePayloadValue(body);
    return JSON.stringify(sanitized).slice(0, 1950);
  } catch {
    return '{}';
  }
}

async function registrarAuditoriaWebhookServidor(params: {
  provedor: WebhookProvedor;
  transacaoId: string;
  statusAnterior: WebhookStatusTransacao;
  statusNovo: WebhookStatusTransacao;
  codigoAutorizacao: string;
}): Promise<void> {
  try {
    const db = getWebhookFirestore();
    const auditId = `AUD_WH_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`.slice(
      0,
      64
    );
    await setDoc(doc(db, 'audit_logs', auditId), {
      id: auditId,
      acao: 'WEBHOOK_TRANSACAO_ATUALIZADA',
      categoria: 'transacoes',
      entidade: 'transacao',
      entidade_id: params.transacaoId,
      ator_usuario: `webhook-${params.provedor}`,
      ator_perfil: 'sistema',
      descricao: `Webhook ${params.provedor.toUpperCase()} alterou ${params.transacaoId} de ${params.statusAnterior} para ${params.statusNovo}.`,
      detalhes: JSON.stringify({
        provedor: params.provedor,
        status_anterior: params.statusAnterior,
        status_novo: params.statusNovo,
        codigo_autorizacao: params.codigoAutorizacao,
      }).slice(0, 1950),
      criado_em: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Aviso: falha ao gravar audit_logs de webhook:', err);
  }
}

/**
 * Atualiza o status da transação correspondente no Firestore utilizando o ID (TRX-000001),
 * sincroniza cobranças Pix associadas, registra auditoria e dispara push FCM.
 */
export async function atualizarStatusTransacaoFirestore(
  params: AtualizarTransacaoFirestoreParams
): Promise<AtualizarTransacaoFirestoreResult> {
  const transacaoId = params.transacaoId.trim().toUpperCase();
  if (!/^TRX-\d{6}$/.test(transacaoId)) {
    return {
      ok: false,
      httpStatus: 400,
      transacaoId,
      error: 'Identificador de transação inválido. Esperado formato TRX-000001.',
    };
  }

  const db = getWebhookFirestore();
  const docRef = doc(db, 'transacoes', transacaoId);
  const snap = await getDoc(docRef);

  if (!snap.exists()) {
    return {
      ok: false,
      httpStatus: 404,
      transacaoId,
      error: `Transação ${transacaoId} não encontrada no Firestore.`,
    };
  }

  const existing = snap.data();
  const statusAtual = String(existing.status ?? 'pendente') as WebhookStatusTransacao;
  const authAtual = String(existing.codigo_autorizacao ?? '');
  const authNovo = params.codigoAutorizacao.trim().slice(0, 80) || authAtual;

  if (statusAtual === 'cancelada' && params.status !== 'cancelada') {
    return {
      ok: false,
      httpStatus: 409,
      transacaoId,
      status: statusAtual,
      statusAnterior: statusAtual,
      error: 'Transação já cancelada não pode ter o status alterado.',
    };
  }

  if (
    statusAtual === params.status &&
    (!params.codigoAutorizacao.trim() || authAtual === authNovo)
  ) {
    return {
      ok: true,
      httpStatus: 200,
      idempotent: true,
      transacaoId,
      status: statusAtual,
      statusAnterior: statusAtual,
      codigoAutorizacao: authAtual,
    };
  }

  const comprovanteUrl =
    params.status === 'aprovada' ? `#comprovante/${transacaoId}` : '';

  await updateDoc(docRef, {
    status: params.status,
    codigo_autorizacao: authNovo,
    comprovante_url: comprovanteUrl,
  });

  if (existing.forma_pagamento === 'pix' && params.status !== 'pendente') {
    try {
      const cobSnap = await getDocs(
        query(collection(db, 'pix_cobrancas'), where('transacao_id', '==', transacaoId))
      );
      const novoStatusPsp =
        params.status === 'aprovada' ? 'CONCLUIDA' : 'REMOVIDA_PELO_USUARIO_RECEBEDOR';
      for (const cobDoc of cobSnap.docs) {
        if (cobDoc.data().status_psp !== novoStatusPsp) {
          await updateDoc(doc(db, 'pix_cobrancas', cobDoc.id), {
            status_psp: novoStatusPsp,
            e2e_id: params.status === 'aprovada' ? authNovo.slice(0, 80) : '',
            atualizado_em: serverTimestamp(),
          });
        }
      }
    } catch (syncError) {
      console.warn(
        `Aviso: falha ao sincronizar pix_cobrancas para ${transacaoId}:`,
        syncError
      );
    }
  }

  if (params.provedorOrigem) {
    await registrarAuditoriaWebhookServidor({
      provedor: params.provedorOrigem,
      transacaoId,
      statusAnterior: statusAtual,
      statusNovo: params.status,
      codigoAutorizacao: authNovo,
    });
  }

  if (params.status === 'aprovada' && statusAtual !== 'aprovada') {
    try {
      await emitirNotificacoesTransacaoAprovadaServidor({
        transacaoId,
        codigoUsuario: String(existing.codigo_usuario ?? ''),
        nomeParceiro: String(existing.nome_parceiro ?? 'Parceiro Vortex'),
        valorFinal: Number(existing.valor_final ?? 0),
        formaPagamento: String(existing.forma_pagamento ?? 'pix'),
        finalidade: String(existing.finalidade ?? 'pagamento_produto'),
        pontosComprados: Number(existing.pontos_comprados ?? 0),
      });
      if (typeof existing.codigo_parceiro === 'string') {
        await avaliarAlertasCriticosServidorPorParceiro(existing.codigo_parceiro);
      }
    } catch (notifyError) {
      console.warn(
        `Aviso: pagamento ${transacaoId} aprovado, falha ao enfileirar push FCM:`,
        notifyError
      );
    }
  }

  return {
    ok: true,
    httpStatus: 200,
    idempotent: false,
    transacaoId,
    status: params.status,
    statusAnterior: statusAtual,
    codigoAutorizacao: authNovo,
  };
}

function normalizeTextStatus(raw: unknown): WebhookStatusTransacao | null {
  if (typeof raw !== 'string') return null;
  const s = raw.trim().toLowerCase();

  if (
    [
      'aprovada',
      'aprovado',
      'approved',
      'paid',
      'pago',
      'confirmed',
      'confirmada',
      'concluida',
      'liquidada',
      'liquidado',
      'captured',
      'authorized',
    ].includes(s)
  ) {
    return 'aprovada';
  }

  if (
    [
      'cancelada',
      'cancelado',
      'cancelled',
      'canceled',
      'denied',
      'negada',
      'voided',
      'refunded',
      'estornada',
      'devolvida',
      'rejected',
      'expired',
      'aborted',
      'removida_pelo_usuario_recebedor',
    ].includes(s)
  ) {
    return 'cancelada';
  }

  if (['pendente', 'pending', 'ativa', 'waiting', 'scheduled'].includes(s)) {
    return 'pendente';
  }

  return null;
}

function mapCieloNumericStatus(code: number): WebhookStatusTransacao | null {
  // 1 = Authorized, 2 = PaymentConfirmed, 3 = Denied, 10 = Voided, 11 = Refunded, 12 = Pending, 13 = Aborted, 20 = Scheduled
  if (code === 1 || code === 2) return 'aprovada';
  if ([3, 10, 11, 13].includes(code)) return 'cancelada';
  if ([0, 12, 20].includes(code)) return 'pendente';
  return null;
}

function extractTransacaoId(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const upper = raw.trim().toUpperCase();
  const matchWithDash = upper.match(/TRX-\d{6}/);
  if (matchWithDash) return matchWithDash[0];
  const matchCompact = upper.match(/TRX(\d{6})/);
  if (matchCompact) return `TRX-${matchCompact[1]}`;
  return '';
}

export function resolveCieloQueryBaseUrl(rawUrl?: string): string {
  const cleaned =
    rawUrl?.trim().replace(/\/+$/, '') || 'https://apiquery.cieloecommerce.cielo.com.br';

  // Na API Cielo E-Commerce v1, a criação de vendas (POST /1/sales/) usa api.cieloecommerce
  // ou apisandbox.cieloecommerce, porém a consulta por PaymentId (GET /1/sales/{PaymentId})
  // exige obrigatoriamente o host de leitura apiquery.cieloecommerce ou apiquerysandbox.cieloecommerce.
  return cleaned
    .replace('api.cieloecommerce', 'apiquery.cieloecommerce')
    .replace('apisandbox.cieloecommerce', 'apiquerysandbox.cieloecommerce');
}

async function resolveCieloOrderByPaymentId(paymentId: string): Promise<{
  transacaoId: string;
  status: WebhookStatusTransacao;
  codigoAutorizacao: string;
} | null> {
  const merchantId = process.env.CIELO_MERCHANT_ID?.trim() ?? '';
  const merchantKey = process.env.CIELO_MERCHANT_KEY?.trim() ?? '';
  const baseUrl = resolveCieloQueryBaseUrl(process.env.CIELO_API_URL);

  if (
    !merchantId ||
    !merchantKey ||
    merchantId === 'SEU_CIELO_MERCHANT_ID' ||
    merchantKey === 'SUA_CIELO_MERCHANT_KEY'
  ) {
    return null;
  }

  const startedAt = Date.now();
  const endpoint = `${baseUrl}/1/sales/${encodeURIComponent(paymentId)}`;
  let resp: globalThis.Response;
  try {
    resp = await fetch(endpoint, {
      method: 'GET',
      headers: {
        MerchantId: merchantId,
        MerchantKey: merchantKey,
        'Content-Type': 'application/json',
      },
    });
  } catch (networkErr) {
    void registrarErroApiIntegracao({
      provedor: 'cielo',
      origem: 'backend_api',
      operacao: 'cielo_query_payment_id',
      metodoHttp: 'GET',
      endpoint,
      httpStatus: 0,
      codigoErro: 'CIELO_API_NETWORK_ERROR',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : `Falha de rede ao consultar PaymentId ${paymentId} na API Cielo.`,
      duracaoMs: Date.now() - startedAt,
      requestPayload: { paymentId },
      error: networkErr,
    });
    throw networkErr;
  }

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    const msg = `Falha ao consultar PaymentId ${paymentId} na API Cielo (${resp.status}).`;
    void registrarErroApiIntegracao({
      provedor: 'cielo',
      origem: 'backend_api',
      operacao: 'cielo_query_payment_id',
      metodoHttp: 'GET',
      endpoint,
      httpStatus: resp.status,
      codigoErro: `CIELO_API_HTTP_${resp.status}`,
      mensagem: msg,
      duracaoMs: Date.now() - startedAt,
      requestPayload: { paymentId },
      responsePayload: errBody,
    });
    throw new Error(msg);
  }

  const data = (await resp.json()) as {
    MerchantOrderId?: string;
    Payment?: {
      Status?: number;
      AuthorizationCode?: string;
      ProofOfSale?: string;
      Tid?: string;
    };
  };

  const transacaoId = extractTransacaoId(data.MerchantOrderId);
  const status =
    typeof data.Payment?.Status === 'number'
      ? mapCieloNumericStatus(data.Payment.Status)
      : null;

  if (!transacaoId || !status) return null;

  const codigoAutorizacao =
    data.Payment?.AuthorizationCode ||
    data.Payment?.ProofOfSale ||
    data.Payment?.Tid ||
    `CIELO-${paymentId.slice(0, 12)}`;

  return {
    transacaoId,
    status,
    codigoAutorizacao,
  };
}

async function parseCieloPayload(
  body: Record<string, unknown>
): Promise<NormalizedWebhookEvent> {
  const paymentObj =
    body.Payment && typeof body.Payment === 'object'
      ? (body.Payment as Record<string, unknown>)
      : null;

  let transacaoId = extractTransacaoId(
    String(
      body.transacao_id ??
        body.MerchantOrderId ??
        body.ClientOrderId ??
        body.id ??
        ''
    )
  );

  let status: WebhookStatusTransacao | null = null;
  const rawStatus = paymentObj?.Status ?? body.status ?? body.Status;
  if (typeof rawStatus === 'number') {
    status = mapCieloNumericStatus(rawStatus);
  } else {
    status = normalizeTextStatus(rawStatus);
  }

  let codigoAutorizacao = String(
    body.codigo_autorizacao ??
      paymentObj?.AuthorizationCode ??
      paymentObj?.ProofOfSale ??
      paymentObj?.Tid ??
      ''
  ).trim();

  const paymentId = typeof body.PaymentId === 'string' ? body.PaymentId.trim() : '';
  if ((!transacaoId || !status) && paymentId) {
    const resolved = await resolveCieloOrderByPaymentId(paymentId);
    if (resolved) {
      transacaoId = transacaoId || resolved.transacaoId;
      status = status ?? resolved.status;
      codigoAutorizacao = codigoAutorizacao || resolved.codigoAutorizacao;
    }
  }

  if (!transacaoId) {
    throw new Error(
      'Payload Cielo sem identificador da transação (informe transacao_id / MerchantOrderId ou configure CIELO_MERCHANT_ID e CIELO_MERCHANT_KEY para consulta por PaymentId).'
    );
  }

  if (!status) {
    throw new Error(
      'Payload Cielo sem status reconhecido (Status numérico 1,2,3,10,11,12,13 ou aprovada/cancelada/pendente).'
    );
  }

  return {
    provedor: 'cielo',
    transacaoId,
    referenciaExterna: (paymentId || codigoAutorizacao || transacaoId).slice(0, 100),
    status,
    codigoAutorizacao:
      codigoAutorizacao || (paymentId ? `CIELO-${paymentId.slice(0, 16)}` : ''),
  };
}

async function parsePixPayload(
  body: Record<string, unknown>
): Promise<NormalizedWebhookEvent> {
  const pixArray = Array.isArray(body.pix) ? body.pix : null;
  const item =
    pixArray &&
    pixArray.length > 0 &&
    typeof pixArray[0] === 'object' &&
    pixArray[0] !== null
      ? (pixArray[0] as Record<string, unknown>)
      : body;

  const rawTxid = String(
    item.txid ?? body.txid ?? item.transacao_id ?? body.transacao_id ?? item.id ?? ''
  ).trim();

  let transacaoId = extractTransacaoId(
    String(
      item.transacao_id ??
        item.txid ??
        item.id ??
        body.transacao_id ??
        body.txid ??
        ''
    )
  );

  // Caso o PSP envie txid dinâmico sem prefixo TRX, resolve via coleção pix_cobrancas
  if (!transacaoId && /^[a-zA-Z0-9]{26,35}$/.test(rawTxid)) {
    const cobSnap = await getDoc(doc(getWebhookFirestore(), 'pix_cobrancas', rawTxid));
    if (cobSnap.exists()) {
      transacaoId = extractTransacaoId(String(cobSnap.data().transacao_id ?? ''));
    }
  }

  if (!transacaoId) {
    throw new Error(
      'Payload Pix sem identificador da transação (informe txid ou transacao_id no formato TRX-000001).'
    );
  }

  const endToEndId = String(
    item.endToEndId ??
      item.codigo_autorizacao ??
      body.endToEndId ??
      body.codigo_autorizacao ??
      ''
  ).trim();

  const temDevolucao =
    Array.isArray(item.devolucoes) && item.devolucoes.length > 0;
  const rawStatus = item.status ?? body.status;
  let status = temDevolucao ? 'cancelada' : normalizeTextStatus(rawStatus);

  if (!status && pixArray && pixArray.length > 0 && endToEndId) {
    status = 'aprovada';
  }

  if (!status) {
    throw new Error(
      'Payload Pix sem status válido (ex.: CONCLUIDA, LIQUIDADA, DEVOLVIDA, aprovada, cancelada).'
    );
  }

  return {
    provedor: 'pix',
    transacaoId,
    referenciaExterna: (rawTxid || endToEndId || transacaoId).slice(0, 100),
    status,
    codigoAutorizacao: endToEndId || `PIX-E2E-${transacaoId}`,
  };
}

export function detectarProvedorWebhook(
  body: Record<string, unknown>,
  forcedProvider?: WebhookProvedor
): WebhookProvedor {
  if (forcedProvider) return forcedProvider;
  const explicitProvider = String(body.provedor ?? body.provider ?? '')
    .trim()
    .toLowerCase();
  if (explicitProvider === 'cielo') return 'cielo';
  if (explicitProvider === 'pix') return 'pix';

  const looksLikePix =
    Array.isArray(body.pix) ||
    typeof body.txid === 'string' ||
    typeof body.endToEndId === 'string';
  return looksLikePix ? 'pix' : 'cielo';
}

export interface ProcessarWebhookCentralResult {
  ok: boolean;
  httpStatus: number;
  eventoId: string;
  provedor: WebhookProvedor;
  situacao: WebhookSituacao;
  idempotent?: boolean;
  transacaoId?: string;
  status?: WebhookStatusTransacao;
  codigoAutorizacao?: string;
  error?: string;
}

/**
 * Pipeline centralizado do Gerenciador de Webhooks:
 * 1) Normaliza payload Cielo ou PSP Pix
 * 2) Atualiza transacoes/{TRX-XXXXXX} e pix_cobrancas no Firestore
 * 3) Registra trilha em webhook_eventos para auditoria e reprocessamento
 */
export async function processarWebhookCentralizado(params: {
  body: Record<string, unknown>;
  canalRota: string;
  forcedProvider?: WebhookProvedor;
  eventoIdExistente?: string;
  tentativasAnteriores?: number;
}): Promise<ProcessarWebhookCentralResult> {
  const startedAt = Date.now();
  const provedor = detectarProvedorWebhook(params.body, params.forcedProvider);
  const eventoId =
    params.eventoIdExistente ||
    `WH_${provedor.toUpperCase()}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
  const tentativas = (params.tentativasAnteriores ?? 0) + 1;
  const payloadResumo = serializePayloadResumo(params.body);

  let event: NormalizedWebhookEvent;
  try {
    event =
      provedor === 'pix'
        ? await parsePixPayload(params.body)
        : await parseCieloPayload(params.body);
  } catch (parseErr) {
    const errMsg =
      parseErr instanceof Error ? parseErr.message : 'Payload de webhook inválido.';
    await salvarOuAtualizarWebhookEvento({
      eventoId,
      isRetry: Boolean(params.eventoIdExistente),
      provedor,
      canalRota: params.canalRota,
      transacaoId: 'N/A',
      referenciaExterna: '',
      statusAnterior: 'desconhecido',
      statusNovo: 'desconhecido',
      codigoAutorizacao: '',
      situacao: 'erro',
      httpStatus: 400,
      mensagemError: errMsg,
      payloadResumo,
      tentativas,
    });
    void registrarErroApiIntegracao({
      provedor,
      origem: 'webhook',
      operacao: `webhook_${provedor}_parse`,
      metodoHttp: 'WEBHOOK',
      endpoint: params.canalRota,
      httpStatus: 400,
      codigoErro: `WEBHOOK_${provedor.toUpperCase()}_PAYLOAD_INVALIDO`,
      mensagem: errMsg,
      duracaoMs: Date.now() - startedAt,
      requestPayload: params.body,
      responsePayload: { ok: false, eventoId, error: errMsg },
      error: parseErr,
    });
    return {
      ok: false,
      httpStatus: 400,
      eventoId,
      provedor,
      situacao: 'erro',
      error: errMsg,
    };
  }

  try {
    const txResult = await atualizarStatusTransacaoFirestore({
      transacaoId: event.transacaoId,
      status: event.status,
      codigoAutorizacao: event.codigoAutorizacao,
      provedorOrigem: provedor,
    });

    const situacao: WebhookSituacao = !txResult.ok
      ? 'erro'
      : txResult.idempotent
        ? 'idempotente'
        : 'processado';

    await salvarOuAtualizarWebhookEvento({
      eventoId,
      isRetry: Boolean(params.eventoIdExistente),
      provedor,
      canalRota: params.canalRota,
      transacaoId: event.transacaoId,
      referenciaExterna: event.referenciaExterna,
      statusAnterior: txResult.statusAnterior ?? 'desconhecido',
      statusNovo: txResult.status ?? event.status,
      codigoAutorizacao: txResult.codigoAutorizacao ?? event.codigoAutorizacao,
      situacao,
      httpStatus: txResult.httpStatus,
      mensagemError: txResult.error ?? '',
      payloadResumo,
      tentativas,
    });

    if (!txResult.ok) {
      void registrarErroApiIntegracao({
        provedor,
        origem: 'webhook',
        operacao: `webhook_${provedor}_atualizar_transacao`,
        metodoHttp: 'WEBHOOK',
        endpoint: params.canalRota,
        httpStatus: txResult.httpStatus,
        codigoErro: `WEBHOOK_${provedor.toUpperCase()}_HTTP_${txResult.httpStatus}`,
        mensagem: txResult.error ?? 'Falha ao aplicar atualização do webhook.',
        transacaoId: event.transacaoId,
        txid: provedor === 'pix' ? event.referenciaExterna : '',
        duracaoMs: Date.now() - startedAt,
        requestPayload: params.body,
        responsePayload: txResult,
      });
    }

    return {
      ok: txResult.ok,
      httpStatus: txResult.httpStatus,
      eventoId,
      provedor,
      situacao,
      idempotent: txResult.idempotent,
      transacaoId: event.transacaoId,
      status: txResult.status,
      codigoAutorizacao: txResult.codigoAutorizacao,
      error: txResult.error,
    };
  } catch (err) {
    const errMsg =
      err instanceof Error ? err.message : 'Erro interno ao atualizar transação.';
    await salvarOuAtualizarWebhookEvento({
      eventoId,
      isRetry: Boolean(params.eventoIdExistente),
      provedor,
      canalRota: params.canalRota,
      transacaoId: event.transacaoId,
      referenciaExterna: event.referenciaExterna,
      statusAnterior: 'desconhecido',
      statusNovo: event.status,
      codigoAutorizacao: event.codigoAutorizacao,
      situacao: 'erro',
      httpStatus: 500,
      mensagemError: errMsg,
      payloadResumo,
      tentativas,
    });
    void registrarErroApiIntegracao({
      provedor,
      origem: 'webhook',
      operacao: `webhook_${provedor}_erro_interno`,
      metodoHttp: 'WEBHOOK',
      endpoint: params.canalRota,
      httpStatus: 500,
      codigoErro: `WEBHOOK_${provedor.toUpperCase()}_INTERNAL_500`,
      mensagem: errMsg,
      transacaoId: event.transacaoId,
      txid: provedor === 'pix' ? event.referenciaExterna : '',
      duracaoMs: Date.now() - startedAt,
      requestPayload: params.body,
      responsePayload: { ok: false, eventoId, error: errMsg },
      error: err,
    });
    return {
      ok: false,
      httpStatus: 500,
      eventoId,
      provedor,
      situacao: 'erro',
      transacaoId: event.transacaoId,
      error: errMsg,
    };
  }
}

async function salvarOuAtualizarWebhookEvento(params: {
  eventoId: string;
  isRetry: boolean;
  provedor: WebhookProvedor;
  canalRota: string;
  transacaoId: string;
  referenciaExterna: string;
  statusAnterior: WebhookStatusTransacao | 'desconhecido';
  statusNovo: WebhookStatusTransacao | 'desconhecido';
  codigoAutorizacao: string;
  situacao: WebhookSituacao;
  httpStatus: number;
  mensagemError: string;
  payloadResumo: string;
  tentativas: number;
}): Promise<void> {
  try {
    const db = getWebhookFirestore();
    const docRef = doc(db, 'webhook_eventos', params.eventoId);
    if (params.isRetry) {
      await updateDoc(docRef, {
        transacao_id: params.transacaoId.slice(0, 20),
        referencia_externa: params.referenciaExterna.slice(0, 100),
        status_anterior: params.statusAnterior,
        status_novo: params.statusNovo,
        codigo_autorizacao: params.codigoAutorizacao.slice(0, 80),
        situacao: params.situacao,
        http_status: params.httpStatus,
        mensagem_erro: params.mensagemError.slice(0, 400),
        tentativas: Math.min(100, params.tentativas),
        atualizado_em: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: params.eventoId,
        provedor: params.provedor,
        canal_rota: params.canalRota.slice(0, 60),
        transacao_id: params.transacaoId.slice(0, 20),
        referencia_externa: params.referenciaExterna.slice(0, 100),
        status_anterior: params.statusAnterior,
        status_novo: params.statusNovo,
        codigo_autorizacao: params.codigoAutorizacao.slice(0, 80),
        situacao: params.situacao,
        http_status: params.httpStatus,
        mensagem_erro: params.mensagemError.slice(0, 400),
        payload_resumo: params.payloadResumo.slice(0, 2000),
        tentativas: Math.min(100, params.tentativas),
        recebido_em: serverTimestamp(),
        atualizado_em: serverTimestamp(),
      });
    }
  } catch (logErr) {
    console.warn('Aviso: falha ao persistir evento em webhook_eventos:', logErr);
  }
}

function mapWebhookEvento(data: Record<string, unknown>): WebhookEventoRegistro {
  const toIso = (val: unknown): string | null =>
    val instanceof Timestamp ? val.toDate().toISOString() : null;

  return {
    id: String(data.id ?? ''),
    provedor: (data.provedor as WebhookProvedor) ?? 'cielo',
    canal_rota: String(data.canal_rota ?? ''),
    transacao_id: String(data.transacao_id ?? ''),
    referencia_externa: String(data.referencia_externa ?? ''),
    status_anterior:
      (data.status_anterior as WebhookEventoRegistro['status_anterior']) ?? 'desconhecido',
    status_novo:
      (data.status_novo as WebhookEventoRegistro['status_novo']) ?? 'desconhecido',
    codigo_autorizacao: String(data.codigo_autorizacao ?? ''),
    situacao: (data.situacao as WebhookSituacao) ?? 'erro',
    http_status: Number(data.http_status ?? 200),
    mensagem_erro: String(data.mensagem_erro ?? ''),
    payload_resumo: String(data.payload_resumo ?? '{}'),
    tentativas: Number(data.tentativas ?? 1),
    recebido_em: toIso(data.recebido_em),
    atualizado_em: toIso(data.atualizado_em),
  };
}

export async function listarEventosWebhookCentral(options?: {
  limite?: number;
  cursorRecebidoEm?: string | null;
}): Promise<{
  eventos: WebhookEventoRegistro[];
  hasMore: boolean;
  nextCursor: string | null;
  resumo: {
    total: number;
    processados: number;
    idempotentes: number;
    sucessos: number;
    erros: number;
    taxaSucesso: number;
    cielo: number;
    cieloSucesso: number;
    cieloErros: number;
    pix: number;
    pixSucesso: number;
    pixErros: number;
    ultimaNotificacaoEm: string | null;
  };
}> {
  const db = getWebhookFirestore();
  const pageSize = Math.max(10, Math.min(200, Math.round(options?.limite ?? 50)));
  const constraints: QueryConstraint[] = [
    where('recebido_em', '>=', Timestamp.fromMillis(0)),
    orderBy('recebido_em', 'desc'),
  ];

  if (options?.cursorRecebidoEm) {
    const parsed = new Date(options.cursorRecebidoEm);
    if (!Number.isNaN(parsed.getTime())) {
      constraints.push(startAfter(Timestamp.fromDate(parsed)));
    }
  }
  constraints.push(limit(pageSize + 1));

  const snap = await getDocs(query(collection(db, 'webhook_eventos'), ...constraints));
  const hasMore = snap.docs.length > pageSize;
  const pageDocs = hasMore ? snap.docs.slice(0, pageSize) : snap.docs;
  const eventos = pageDocs.map((d) => mapWebhookEvento(d.data()));

  const total = eventos.length;
  const processados = eventos.filter((e) => e.situacao === 'processado').length;
  const idempotentes = eventos.filter((e) => e.situacao === 'idempotente').length;
  const sucessos = processados + idempotentes;
  const erros = eventos.filter((e) => e.situacao === 'erro').length;
  const taxaSucesso = total > 0 ? Number(((sucessos / total) * 100).toFixed(1)) : 100;

  const eventosCielo = eventos.filter((e) => e.provedor === 'cielo');
  const eventosPix = eventos.filter((e) => e.provedor === 'pix');
  const nextCursor =
    hasMore && eventos.length > 0 ? eventos[eventos.length - 1].recebido_em : null;

  return {
    eventos,
    hasMore,
    nextCursor,
    resumo: {
      total,
      processados,
      idempotentes,
      sucessos,
      erros,
      taxaSucesso,
      cielo: eventosCielo.length,
      cieloSucesso: eventosCielo.filter((e) => e.situacao !== 'erro').length,
      cieloErros: eventosCielo.filter((e) => e.situacao === 'erro').length,
      pix: eventosPix.length,
      pixSucesso: eventosPix.filter((e) => e.situacao !== 'erro').length,
      pixErros: eventosPix.filter((e) => e.situacao === 'erro').length,
      ultimaNotificacaoEm: eventos[0]?.recebido_em ?? null,
    },
  };
}

export async function reprocessarEventoWebhookCentral(
  eventoId: string
): Promise<ProcessarWebhookCentralResult> {
  const cleanId = eventoId.trim();
  if (!/^[a-zA-Z0-9_-]{8,64}$/.test(cleanId)) {
    throw new Error('Identificador de evento de webhook inválido.');
  }

  const db = getWebhookFirestore();
  const snap = await getDoc(doc(db, 'webhook_eventos', cleanId));
  if (!snap.exists()) {
    throw new Error(`Evento de webhook ${cleanId} não encontrado.`);
  }

  const evento = mapWebhookEvento(snap.data());
  let body: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(evento.payload_resumo);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = {};
  }

  return processarWebhookCentralizado({
    body,
    canalRota: evento.canal_rota || `/api/webhooks/${evento.provedor}`,
    forcedProvider: evento.provedor,
    eventoIdExistente: evento.id,
    tentativasAnteriores: evento.tentativas,
  });
}

// =========================================================================
// Autenticação de Sessão Administrativa & Firebase Custom Token (Homologação)
// =========================================================================
const ALL_ADMIN_PERMISSIONS_SERVER = [
  'crm_kanban',
  'parceiros',
  'clientes',
  'transacoes',
  'relatorios',
  'mensagens',
  'pacotes',
] as const;

let cachedFirebaseAdminApp: AdminApp | null = null;
let warnedMissingFirebaseAdminSa = false;

interface ParsedServiceAccountJson {
  project_id?: string;
  client_email?: string;
  private_key?: string;
}

function parseFirebaseAdminServiceAccount(): ParsedServiceAccountJson | null {
  const raw = process.env.FIREBASE_ADMIN_SERVICE_ACCOUNT?.trim() ?? '';
  if (!raw) return null;

  let jsonText = raw;
  if (!raw.startsWith('{')) {
    try {
      jsonText = Buffer.from(raw, 'base64').toString('utf-8').trim();
    } catch {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(jsonText) as ParsedServiceAccountJson;
    if (!parsed.client_email || !parsed.private_key) {
      return null;
    }
    return {
      ...parsed,
      private_key: parsed.private_key.replace(/\\n/g, '\n'),
    };
  } catch {
    return null;
  }
}

export function isFirebaseAdminServiceAccountConfigured(): boolean {
  return Boolean(parseFirebaseAdminServiceAccount());
}

function getFirebaseAdminCustomTokenApp(): AdminApp | null {
  if (cachedFirebaseAdminApp) return cachedFirebaseAdminApp;

  const sa = parseFirebaseAdminServiceAccount();
  if (!sa) {
    if (!warnedMissingFirebaseAdminSa) {
      warnedMissingFirebaseAdminSa = true;
      console.warn(
        '[Firebase Auth] Variável FIREBASE_ADMIN_SERVICE_ACCOUNT não configurada. ' +
          'O login local continuará emitindo apenas sessão de API, sem Custom Token do Firebase Auth (use Google Auth em produção).'
      );
    }
    return null;
  }

  let projectId = sa.project_id ?? '';
  if (!projectId) {
    try {
      const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
      projectId = cfg.projectId;
    } catch {
      projectId = '';
    }
  }

  const appName = 'vortex-custom-token-admin';
  const existing = getAdminApps().find((a) => a.name === appName) ?? null;
  cachedFirebaseAdminApp =
    existing ??
    initializeAdminApp(
      {
        credential: cert(sa as ServiceAccount),
        ...(projectId ? { projectId } : {}),
      },
      appName
    );
  warnedMissingFirebaseAdminSa = false;
  return cachedFirebaseAdminApp;
}

export async function gerarCustomTokenFirebaseAdmin(params: {
  usuario: string;
  role: 'master' | 'gestor';
  permissoes: string[];
}): Promise<{ customToken: string; uid: string } | null> {
  const adminApp = getFirebaseAdminCustomTokenApp();
  if (!adminApp) return null;

  const safeUserSlug = params.usuario
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 60);

  const uid =
    params.role === 'master'
      ? 'vortex_local_admin'
      : `vortex_local_gestor_${safeUserSlug || 'operador'}`;

  const claims = {
    vortex_custom_auth: true,
    vortex_usuario: params.usuario.trim().toLowerCase(),
    vortex_role: params.role,
    vortex_permissoes:
      params.role === 'master'
        ? [...ALL_ADMIN_PERMISSIONS_SERVER]
        : params.permissoes.slice(0, 10),
  };

  // Gera o Custom Token assinado localmente para o frontend autenticar via signInWithCustomToken(auth, token)
  const customToken = await getAdminAuth(adminApp).createCustomToken(uid, claims);
  return { customToken, uid };
}

export async function emitirSessaoAdminWebhook(
  usuarioRaw: string,
  senhaPlainRaw: string
): Promise<{
  ok: boolean;
  token?: string;
  usuario?: string;
  role?: 'master' | 'gestor';
  permissoes?: string[];
  firebaseCustomToken?: string;
  firebaseCustomTokenUid?: string;
  customTokenDisponivel?: boolean;
  avisoCustomToken?: string;
  error?: string;
}> {
  const usuario = usuarioRaw.trim();
  const senha = senhaPlainRaw.trim();
  if (!usuario || senha.length < 4 || senha.length > 128) {
    return { ok: false, error: 'Credenciais inválidas para sessão administrativa.' };
  }

  const senhaHash = crypto.createHash('sha256').update(senha, 'utf-8').digest('hex');
  const db = getWebhookFirestore();
  let autenticado = false;
  let role: 'master' | 'gestor' = 'gestor';
  let permissoes: string[] = [];

  if (usuario.toLowerCase() === 'admin') {
    const envMasterPass = process.env.ADMIN_MASTER_PASSWORD?.trim() ?? '';
    if (envMasterPass && safeCompareStrings(senha, envMasterPass)) {
      autenticado = true;
    } else {
      const cfgSnap = await getDoc(doc(db, 'configuracoes_sistema', 'geral'));
      if (cfgSnap.exists()) {
        const cfg = cfgSnap.data();
        const storedHash = String(cfg.admin_senha ?? '').trim().toLowerCase();
        if (storedHash && safeCompareStrings(senhaHash, storedHash)) {
          autenticado = true;
        }
      }
    }
    if (autenticado) {
      role = 'master';
      permissoes = [...ALL_ADMIN_PERMISSIONS_SERVER];
    }
  } else {
    const usuarioId = usuario.toLowerCase();
    const gestorSnap = await getDoc(doc(db, 'gestores_sistema', usuarioId));
    if (gestorSnap.exists()) {
      const g = gestorSnap.data();
      const storedHash = String(g.senha_hash ?? '').trim().toLowerCase();
      if (Boolean(g.ativo) && storedHash && safeCompareStrings(senhaHash, storedHash)) {
        autenticado = true;
        role = 'gestor';
        permissoes = Array.isArray(g.diretrizes_permissoes)
          ? g.diretrizes_permissoes.filter((p): p is string => typeof p === 'string')
          : ['crm_kanban'];
      }
    }
  }

  if (!autenticado) {
    return { ok: false, error: 'Usuário ou senha administrativa não conferem.' };
  }

  const exp = Date.now() + 4 * 60 * 60 * 1000;
  const payload = Buffer.from(
    JSON.stringify({ u: usuario, role, exp }),
    'utf-8'
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');

  let firebaseCustomToken: string | undefined;
  let firebaseCustomTokenUid: string | undefined;
  let avisoCustomToken: string | undefined;

  try {
    const customTokenRes = await gerarCustomTokenFirebaseAdmin({
      usuario,
      role,
      permissoes,
    });
    if (customTokenRes) {
      firebaseCustomToken = customTokenRes.customToken;
      firebaseCustomTokenUid = customTokenRes.uid;
    } else {
      avisoCustomToken =
        'FIREBASE_ADMIN_SERVICE_ACCOUNT não configurada no servidor. Recomenda-se login com Google Auth.';
    }
  } catch (err) {
    console.warn(
      '[Firebase Auth] Falha ao gerar Custom Token para login local:',
      err instanceof Error ? err.message : err
    );
    avisoCustomToken =
      'Não foi possível assinar o Custom Token Firebase no servidor. Verifique FIREBASE_ADMIN_SERVICE_ACCOUNT.';
  }

  return {
    ok: true,
    usuario,
    role,
    permissoes,
    token: `${payload}.${sig}`,
    ...(firebaseCustomToken ? { firebaseCustomToken, firebaseCustomTokenUid } : {}),
    customTokenDisponivel: Boolean(firebaseCustomToken),
    ...(avisoCustomToken ? { avisoCustomToken } : {}),
  };
}

const BOOTSTRAP_ADMIN_EMAIL = 'vtxtechnologia@gmail.com';

export async function emitirSessaoAdminPorFirebaseIdToken(
  idTokenRaw: string
): Promise<{ ok: boolean; token?: string; usuario?: string; role?: string; error?: string }> {
  const idToken = idTokenRaw.trim();
  if (idToken.length < 50 || idToken.length > 4096) {
    return { ok: false, error: 'Token Firebase inválido.' };
  }

  let apiKey = '';
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const cfg = JSON.parse(fs.readFileSync(configPath, 'utf-8')) as FirebaseAppletConfig;
    apiKey = cfg.apiKey;
  } catch {
    return { ok: false, error: 'Configuração Firebase ausente no servidor.' };
  }

  let userInfo: { localId?: string; email?: string; emailVerified?: boolean } | null = null;
  try {
    const verifyResp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!verifyResp.ok) {
      return { ok: false, error: 'Token Firebase expirado ou inválido.' };
    }
    const verifyData = (await verifyResp.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    userInfo = verifyData.users?.[0] ?? null;
  } catch {
    return { ok: false, error: 'Não foi possível validar o token junto ao Firebase Auth.' };
  }

  const uid = String(userInfo?.localId ?? '').trim();
  const email = String(userInfo?.email ?? '').trim().toLowerCase();
  const emailVerified = Boolean(userInfo?.emailVerified);

  if (!uid || !email || !emailVerified) {
    return {
      ok: false,
      error: 'Conta Google sem e-mail verificado no Firebase Auth.',
    };
  }

  let authorized = email === BOOTSTRAP_ADMIN_EMAIL;
  let role = authorized ? 'master' : 'gestor';

  if (!authorized) {
    try {
      const db = getWebhookFirestore();
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      if (adminSnap.exists() && Boolean(adminSnap.data().ativo)) {
        authorized = true;
        role = adminSnap.data().role === 'master' ? 'master' : 'gestor';
      }
    } catch {
      authorized = false;
    }
  }

  if (!authorized) {
    return {
      ok: false,
      error: `Conta ${email} não autorizada no RBAC administrativo.`,
    };
  }

  const exp = Date.now() + 4 * 60 * 60 * 1000;
  const payload = Buffer.from(JSON.stringify({ u: email, uid, role, exp }), 'utf-8').toString(
    'base64url'
  );
  const sig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payload)
    .digest('base64url');

  return {
    ok: true,
    usuario: email,
    role,
    token: `${payload}.${sig}`,
  };
}

export function verificarSessaoAdminWebhook(req: Request): {
  ok: boolean;
  usuario?: string;
  error?: string;
} {
  const auth = req.header('authorization') ?? '';
  if (!auth.toLowerCase().startsWith('bearer ')) {
    return { ok: false, error: 'Sessão administrativa ausente.' };
  }

  const token = auth.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 2) {
    return { ok: false, error: 'Token de sessão administrativa inválido.' };
  }

  const [payloadB64, providedSig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SIGNING_KEY)
    .update(payloadB64)
    .digest('base64url');

  if (!safeCompareStrings(providedSig, expectedSig)) {
    return { ok: false, error: 'Assinatura de sessão administrativa inválida.' };
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadB64, 'base64url').toString('utf-8')
    ) as { u?: string; exp?: number };
    if (!decoded.u || !decoded.exp || Date.now() > decoded.exp) {
      return { ok: false, error: 'Sessão administrativa expirada.' };
    }
    return { ok: true, usuario: decoded.u };
  } catch {
    return { ok: false, error: 'Sessão administrativa malformada.' };
  }
}
