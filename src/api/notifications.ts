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
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import { createMemoryRateGuard } from './rateLimit.ts';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
}

export type PushAlvoTipo = 'cliente' | 'admin';
export type PushTipoEvento =
  | 'pontos_vtxmais'
  | 'pagamento_recebido'
  | 'alerta_critico_parceiro'
  | 'comunicado_parceiros'
  | 'transacao_alto_valor'
  | 'falha_critica_api';

export interface PushDispatchParams {
  alvoTipo: PushAlvoTipo;
  codigoUsuario: string;
  tipo: PushTipoEvento;
  titulo: string;
  mensagem: string;
  transacaoId: string;
  valorFinal: number;
  pontosAcumulados: number;
  notificacaoId?: string;
}

export interface ConfigPushAdminServidor {
  id: 'padrao';
  ativo: boolean;
  alertar_alto_valor: boolean;
  limite_alto_valor_brl: number;
  incluir_pendentes_alto_valor: boolean;
  alertar_falhas_criticas: boolean;
  incluir_severidade_alta: boolean;
  atualizado_por: string;
}

export const DEFAULT_CONFIG_PUSH_ADMIN_SERVIDOR: ConfigPushAdminServidor = {
  id: 'padrao',
  ativo: true,
  alertar_alto_valor: true,
  limite_alto_valor_brl: 5000,
  incluir_pendentes_alto_valor: true,
  alertar_falhas_criticas: true,
  incluir_severidade_alta: false,
  atualizado_por: 'sistema',
};

export type AdminSessionVerifier = (req: Request) => {
  ok: boolean;
  usuario?: string;
  error?: string;
};

const FCM_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const FCM_TOKEN_SAFETY_MARGIN_MS = 5 * 60 * 1000; // 5 minutos de margem antes da expiração

let cachedConfig: FirebaseAppletConfig | null = null;
let cachedDb: Firestore | null = null;
let cachedFcmToken: { accessToken: string; expiresAtMs: number } | null = null;
let inflightFcmTokenPromise: Promise<string | null> | null = null;
let warnedMissingFcmServiceAccount = false;

function getServerConfig(): FirebaseAppletConfig {
  if (cachedConfig) return cachedConfig;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  cachedConfig = JSON.parse(raw) as FirebaseAppletConfig;
  return cachedConfig;
}

function getNotificationsFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const config = getServerConfig();
  const appName = 'vortex-notifications-api';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);
  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

function decodePrivateKeyPem(rawKey: string): string {
  const trimmed = rawKey.trim();
  if (trimmed.includes('-----BEGIN ')) {
    return trimmed.replace(/\\n/g, '\n');
  }
  const decoded = Buffer.from(trimmed, 'base64').toString('utf-8').trim();
  return decoded.replace(/\\n/g, '\n');
}

function getFcmServiceAccountCredentials(): {
  clientEmail: string;
  privateKey: string;
} | null {
  const clientEmail = process.env.FCM_SERVICE_ACCOUNT_EMAIL?.trim() ?? '';
  const rawKey = process.env.FCM_SERVICE_ACCOUNT_KEY?.trim() ?? '';

  if (clientEmail && rawKey) {
    const privateKey = decodePrivateKeyPem(rawKey);
    if (privateKey.includes('-----BEGIN ')) {
      return { clientEmail, privateKey };
    }
  }

  return null;
}

export function isFcmServiceAccountConfigured(): boolean {
  return Boolean(getFcmServiceAccountCredentials());
}

export function createSignedFcmJwt(
  clientEmail: string,
  privateKeyPem: string,
  nowSeconds = Math.floor(Date.now() / 1000)
): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' }), 'utf-8').toString(
    'base64url'
  );
  const payload = Buffer.from(
    JSON.stringify({
      iss: clientEmail,
      scope: FCM_SCOPE,
      aud: FCM_OAUTH_TOKEN_URL,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
    'utf-8'
  ).toString('base64url');

  const signingInput = `${header}.${payload}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = signer.sign(privateKeyPem).toString('base64url');

  return `${signingInput}.${signature}`;
}

/**
 * Retorna um access_token OAuth2 válido para a API FCM HTTP v1.
 * - Reaproveita o token em memória enquanto faltar mais de 5 min para expirar.
 * - Quando ausente ou próximo de expirar, assina um JWT RS256 com a Service Account
 *   (FCM_SERVICE_ACCOUNT_EMAIL + FCM_SERVICE_ACCOUNT_KEY) e troca por um novo token no Google.
 */
export async function getFreshFcmToken(): Promise<string | null> {
  if (
    cachedFcmToken &&
    Date.now() < cachedFcmToken.expiresAtMs - FCM_TOKEN_SAFETY_MARGIN_MS
  ) {
    return cachedFcmToken.accessToken;
  }

  const creds = getFcmServiceAccountCredentials();
  if (!creds) {
    if (!warnedMissingFcmServiceAccount) {
      warnedMissingFcmServiceAccount = true;
      console.warn(
        '[FCM Push] Service Account não configurada (FCM_SERVICE_ACCOUNT_EMAIL e FCM_SERVICE_ACCOUNT_KEY). ' +
          'Notificações serão gravadas apenas na fila interna do app (fila_app) sem disparo HTTP v1.'
      );
    }
    return null;
  }

  if (inflightFcmTokenPromise) {
    return inflightFcmTokenPromise;
  }

  inflightFcmTokenPromise = (async () => {
    try {
      const assertion = createSignedFcmJwt(creds.clientEmail, creds.privateKey);
      const body = new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion,
      });

      const response = await fetch(FCM_OAUTH_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => '');
        console.warn(
          `[FCM Push] Falha ao renovar access_token OAuth2 (${response.status}): ${errText.slice(
            0,
            240
          )}`
        );
        return null;
      }

      const data = (await response.json()) as {
        access_token?: string;
        expires_in?: number;
      };

      if (!data.access_token) {
        console.warn('[FCM Push] Resposta OAuth2 do Google sem access_token válido.');
        return null;
      }

      const ttlSeconds = Math.max(360, Number(data.expires_in ?? 3600));
      cachedFcmToken = {
        accessToken: data.access_token,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      };
      warnedMissingFcmServiceAccount = false;
      return cachedFcmToken.accessToken;
    } catch (err) {
      console.warn(
        '[FCM Push] Erro de rede ao renovar token OAuth2 da Service Account:',
        err instanceof Error ? err.message : err
      );
      return null;
    } finally {
      inflightFcmTokenPromise = null;
    }
  })();

  return inflightFcmTokenPromise;
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export async function obterConfigPushAdminServidor(): Promise<ConfigPushAdminServidor> {
  try {
    const db = getNotificationsFirestore();
    const snap = await getDoc(doc(db, 'config_push_admin', 'padrao'));
    if (!snap.exists()) {
      return DEFAULT_CONFIG_PUSH_ADMIN_SERVIDOR;
    }
    const d = snap.data();
    const limiteRaw = Number(d.limite_alto_valor_brl ?? 5000);
    return {
      id: 'padrao',
      ativo: d.ativo !== false,
      alertar_alto_valor: d.alertar_alto_valor !== false,
      limite_alto_valor_brl:
        Number.isFinite(limiteRaw) && limiteRaw >= 1 && limiteRaw <= 10_000_000
          ? Number(limiteRaw.toFixed(2))
          : 5000,
      incluir_pendentes_alto_valor: d.incluir_pendentes_alto_valor !== false,
      alertar_falhas_criticas: d.alertar_falhas_criticas !== false,
      incluir_severidade_alta: Boolean(d.incluir_severidade_alta),
      atualizado_por: String(d.atualizado_por ?? 'admin'),
    };
  } catch {
    return DEFAULT_CONFIG_PUSH_ADMIN_SERVIDOR;
  }
}

async function enviarMensagemFcmHttpV1(
  deviceToken: string,
  params: PushDispatchParams,
  notificacaoId: string
): Promise<boolean> {
  const accessToken = await getFreshFcmToken();
  if (!accessToken) return false;

  const { projectId } = getServerConfig();
  const endpoint = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/messages:send`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: deviceToken,
        notification: {
          title: params.titulo,
          body: params.mensagem,
        },
        data: {
          notificacao_id: notificacaoId,
          alvo_tipo: params.alvoTipo,
          codigo_usuario: params.codigoUsuario,
          tipo: params.tipo,
          transacao_id: params.transacaoId,
          valor_final: String(params.valorFinal),
          pontos_acumulados: String(params.pontosAcumulados),
        },
      },
    }),
  });

  if (response.status === 401) {
    // Limpa o cache em memória caso o Google invalide o token antecipadamente
    cachedFcmToken = null;
  }

  return response.ok;
}

export async function dispararPushFcmParaNotificacao(
  params: PushDispatchParams
): Promise<{
  notificacaoId: string;
  statusFcm: 'enviado_fcm' | 'fila_app' | 'sem_token';
  tokensEncontrados: number;
  tokensEnviados: number;
}> {
  const db = getNotificationsFirestore();
  const notificacaoId =
    params.notificacaoId?.trim() ||
    `NTF-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // Consulta tokens ativos registrados para o alvo (cliente VTX ou admin)
  const tokenConstraints = [
    where('alvo_tipo', '==', params.alvoTipo),
    where('ativo', '==', true),
  ];
  if (params.alvoTipo === 'cliente') {
    tokenConstraints.push(where('codigo_usuario', '==', params.codigoUsuario));
  }

  const tokensSnap = await getDocs(
    query(collection(db, 'fcm_tokens'), ...tokenConstraints)
  );

  const fcmTokens = tokensSnap.docs
    .map((d) => d.data())
    .filter(
      (d) =>
        String(d.canal ?? '') === 'fcm' &&
        typeof d.token === 'string' &&
        !String(d.token).startsWith('local-sw:')
    )
    .map((d) => String(d.token));

  let enviadosFcm = 0;
  for (const token of fcmTokens) {
    try {
      const ok = await enviarMensagemFcmHttpV1(token, params, notificacaoId);
      if (ok) enviadosFcm += 1;
    } catch {
      // Segue tentando os demais dispositivos registrados
    }
  }

  const statusFcm: 'enviado_fcm' | 'fila_app' | 'sem_token' =
    enviadosFcm > 0
      ? 'enviado_fcm'
      : tokensSnap.size > 0
        ? 'fila_app'
        : 'sem_token';

  const notifRef = doc(db, 'notificacoes_push', notificacaoId);
  if (params.notificacaoId) {
    try {
      await updateDoc(notifRef, {
        status_fcm: statusFcm,
      });
    } catch {
      // Documento recém-criado pelo cliente pode já conter status inicial válido
    }
  } else {
    await setDoc(notifRef, {
      id: notificacaoId,
      alvo_tipo: params.alvoTipo,
      codigo_usuario: params.codigoUsuario.slice(0, 60),
      tipo: params.tipo,
      titulo: params.titulo.slice(0, 120),
      mensagem: params.mensagem.slice(0, 400),
      transacao_id: params.transacaoId,
      valor_final: Number(params.valorFinal.toFixed(2)),
      pontos_acumulados: Math.max(0, Math.round(params.pontosAcumulados)),
      lida: false,
      status_fcm: statusFcm,
      criado_em: serverTimestamp(),
    });
  }

  return {
    notificacaoId,
    statusFcm,
    tokensEncontrados: tokensSnap.size,
    tokensEnviados: enviadosFcm,
  };
}

export async function avaliarEDispararPushAltoValorServidor(params: {
  transacaoId: string;
  codigoUsuario: string;
  nomeParceiro: string;
  valorFinal: number;
  formaPagamento: string;
  status: string;
}): Promise<{
  disparado: boolean;
  notificacaoId?: string;
  statusFcm?: 'enviado_fcm' | 'fila_app' | 'sem_token';
}> {
  if (params.status === 'cancelada') {
    return { disparado: false };
  }

  const config = await obterConfigPushAdminServidor();
  if (!config.ativo || !config.alertar_alto_valor) {
    return { disparado: false };
  }
  if (params.status === 'pendente' && !config.incluir_pendentes_alto_valor) {
    return { disparado: false };
  }
  if (params.valorFinal < config.limite_alto_valor_brl) {
    return { disparado: false };
  }

  const db = getNotificationsFirestore();
  if (/^TRX-\d{6}$/.test(params.transacaoId)) {
    const existingSnap = await getDocs(
      query(
        collection(db, 'notificacoes_push'),
        where('transacao_id', '==', params.transacaoId),
        where('tipo', '==', 'transacao_alto_valor')
      )
    );
    if (!existingSnap.empty) {
      return {
        disparado: false,
        notificacaoId: existingSnap.docs[0].id,
      };
    }
  }

  const valorFmt = formatBRL(params.valorFinal);
  const limiteFmt = formatBRL(config.limite_alto_valor_brl);
  const statusLabel = params.status === 'aprovada' ? 'Aprovada' : 'Pendente';

  const res = await dispararPushFcmParaNotificacao({
    alvoTipo: 'admin',
    codigoUsuario: 'admin',
    tipo: 'transacao_alto_valor',
    titulo: `Transação de alto valor (${statusLabel}) · ${valorFmt}`,
    mensagem: `${params.codigoUsuario} registrou ${valorFmt} via ${params.formaPagamento.toUpperCase()} para ${params.nomeParceiro} (${params.transacaoId}). Acima do limiar de ${limiteFmt}.`,
    transacaoId: /^TRX-\d{6}$/.test(params.transacaoId) ? params.transacaoId : '',
    valorFinal: params.valorFinal,
    pontosAcumulados: 0,
  });

  return {
    disparado: true,
    notificacaoId: res.notificacaoId,
    statusFcm: res.statusFcm,
  };
}

export async function dispararPushFalhaCriticaApiServidor(params: {
  erroId: string;
  provedor: 'cielo' | 'pix';
  origem: string;
  operacao: string;
  httpStatus: number;
  codigoErro: string;
  mensagem: string;
  severidade: 'critico' | 'alto' | 'medio';
  transacaoId?: string;
}): Promise<{
  disparado: boolean;
  notificacaoId?: string;
  statusFcm?: 'enviado_fcm' | 'fila_app' | 'sem_token';
}> {
  const config = await obterConfigPushAdminServidor();
  if (!config.ativo || !config.alertar_falhas_criticas) {
    return { disparado: false };
  }

  const deveDisparar =
    params.severidade === 'critico' ||
    (config.incluir_severidade_alta && params.severidade === 'alto');

  if (!deveDisparar) {
    return { disparado: false };
  }

  let verifiedTrxId = '';
  const candidateTrxId = (params.transacaoId ?? '').trim();
  if (/^TRX-\d{6}$/.test(candidateTrxId)) {
    try {
      const db = getNotificationsFirestore();
      const trxSnap = await getDoc(doc(db, 'transacoes', candidateTrxId));
      if (trxSnap.exists()) {
        verifiedTrxId = candidateTrxId;
      }
    } catch {
      verifiedTrxId = '';
    }
  }

  const provLabel = params.provedor === 'cielo' ? 'CIELO' : 'PIX PSP';
  const sevLabel = params.severidade === 'critico' ? 'Crítica' : 'Alta';
  const refPart = candidateTrxId ? ` · ${candidateTrxId}` : '';

  const res = await dispararPushFcmParaNotificacao({
    alvoTipo: 'admin',
    codigoUsuario: 'admin',
    tipo: 'falha_critica_api',
    titulo: `Falha ${sevLabel} ${provLabel} · HTTP ${params.httpStatus}`,
    mensagem: `[${params.codigoErro}] ${params.operacao}${refPart}: ${params.mensagem} (${params.erroId})`,
    transacaoId: verifiedTrxId,
    valorFinal: 0,
    pontosAcumulados: 0,
  });

  return {
    disparado: true,
    notificacaoId: res.notificacaoId,
    statusFcm: res.statusFcm,
  };
}

export async function emitirNotificacoesTransacaoAprovadaServidor(params: {
  transacaoId: string;
  codigoUsuario: string;
  nomeParceiro: string;
  valorFinal: number;
  formaPagamento: string;
  finalidade: string;
  pontosComprados: number;
}): Promise<void> {
  const valorFormatado = formatBRL(params.valorFinal);

  await dispararPushFcmParaNotificacao({
    alvoTipo: 'admin',
    codigoUsuario: 'admin',
    tipo: 'pagamento_recebido',
    titulo: `Pagamento recebido · ${valorFormatado}`,
    mensagem: `${params.codigoUsuario} pagou ${valorFormatado} para ${params.nomeParceiro} via ${params.formaPagamento.toUpperCase()} (${params.transacaoId}).`,
    transacaoId: params.transacaoId,
    valorFinal: params.valorFinal,
    pontosAcumulados: params.pontosComprados,
  });

  await avaliarEDispararPushAltoValorServidor({
    transacaoId: params.transacaoId,
    codigoUsuario: params.codigoUsuario,
    nomeParceiro: params.nomeParceiro,
    valorFinal: params.valorFinal,
    formaPagamento: params.formaPagamento,
    status: 'aprovada',
  });

  if (params.finalidade === 'compra_pontos' && params.pontosComprados > 0) {
    await dispararPushFcmParaNotificacao({
      alvoTipo: 'cliente',
      codigoUsuario: params.codigoUsuario,
      tipo: 'pontos_vtxmais',
      titulo: `+${params.pontosComprados.toLocaleString('pt-BR')} pontos VTXMais acumulados`,
      mensagem: `Seu pagamento ${params.transacaoId} foi confirmado e seus ${params.pontosComprados.toLocaleString(
        'pt-BR'
      )} pontos VTXMais já estão disponíveis.`,
      transacaoId: params.transacaoId,
      valorFinal: params.valorFinal,
      pontosAcumulados: params.pontosComprados,
    });
  }
}

export function createNotificationsRouter(
  verifyAdminSession?: AdminSessionVerifier
): Router {
  const router = express.Router();
  const notificationsRateGuard = createMemoryRateGuard({
    windowMs: 60 * 1000,
    max: 30,
    keyPrefix: 'notifications-public',
    errorMessage: 'Muitas solicitações de notificação em sequência. Aguarde um minuto.',
  });

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      fcmHttpV1Configured: isFcmServiceAccountConfigured(),
      vapidConfigured: Boolean(process.env.VITE_FIREBASE_VAPID_KEY?.trim()),
    });
  });

  router.post('/dispatch', notificationsRateGuard.middleware, async (req: Request, res: Response) => {
    const adminAuth = verifyAdminSession
      ? verifyAdminSession(req)
      : { ok: false, error: 'Sessão administrativa ausente.' };

    const body = req.body as Partial<PushDispatchParams>;
    const tipoParsed: PushTipoEvento | null =
      body?.tipo === 'pontos_vtxmais' ||
      body?.tipo === 'pagamento_recebido' ||
      body?.tipo === 'alerta_critico_parceiro' ||
      body?.tipo === 'comunicado_parceiros' ||
      body?.tipo === 'transacao_alto_valor' ||
      body?.tipo === 'falha_critica_api'
        ? body.tipo
        : null;
    const rawTrxId = typeof body?.transacaoId === 'string' ? body.transacaoId.trim().toUpperCase() : '';
    const permiteSemTrx =
      tipoParsed === 'alerta_critico_parceiro' ||
      tipoParsed === 'comunicado_parceiros' ||
      tipoParsed === 'transacao_alto_valor' ||
      tipoParsed === 'falha_critica_api';
    const trxIdValido = permiteSemTrx
      ? rawTrxId === '' || /^TRX-\d{6}$/.test(rawTrxId)
      : /^TRX-\d{6}$/.test(rawTrxId);

    if (
      !body ||
      (body.alvoTipo !== 'cliente' && body.alvoTipo !== 'admin') ||
      !tipoParsed ||
      !trxIdValido ||
      typeof body.codigoUsuario !== 'string' ||
      !body.codigoUsuario.trim() ||
      typeof body.titulo !== 'string' ||
      !body.titulo.trim() ||
      typeof body.mensagem !== 'string' ||
      !body.mensagem.trim()
    ) {
      res.status(400).json({
        ok: false,
        error: 'Parâmetros inválidos para envio de notificação push.',
      });
      return;
    }

    const adminOnlyTypes = new Set<PushTipoEvento>([
      'alerta_critico_parceiro',
      'comunicado_parceiros',
      'falha_critica_api',
    ]);

    if (!adminAuth.ok && (adminOnlyTypes.has(tipoParsed) || !/^TRX-\d{6}$/.test(rawTrxId))) {
      res.status(401).json({
        ok: false,
        error: 'Autenticação administrativa necessária para despachar este tipo de notificação.',
      });
      return;
    }

    try {
      let dispatchPayload: PushDispatchParams = {
        notificacaoId: typeof body.notificacaoId === 'string' ? body.notificacaoId : undefined,
        alvoTipo: body.alvoTipo,
        codigoUsuario: body.codigoUsuario.trim(),
        tipo: tipoParsed,
        titulo: body.titulo.trim(),
        mensagem: body.mensagem.trim(),
        transacaoId: rawTrxId,
        valorFinal: Number(body.valorFinal ?? 0),
        pontosAcumulados: Number(body.pontosAcumulados ?? 0),
      };

      if (!adminAuth.ok) {
        const db = getNotificationsFirestore();
        const trxSnap = await getDoc(doc(db, 'transacoes', rawTrxId));
        if (!trxSnap.exists()) {
          res.status(404).json({
            ok: false,
            error: 'Transação referenciada não encontrada para disparo da notificação.',
          });
          return;
        }
        const trx = trxSnap.data();
        const trxUser = String(trx.codigo_usuario ?? '').toUpperCase();
        const trxStatus = String(trx.status ?? 'pendente');
        const trxValor = Number(trx.valor_final ?? 0);
        const trxPontos = Number(trx.pontos_comprados ?? 0);
        const trxParceiro = String(trx.nome_parceiro ?? 'Parceiro Vortex');
        const trxForma = String(trx.forma_pagamento ?? 'pix').toUpperCase();

        if (body.alvoTipo === 'cliente' && trxUser !== body.codigoUsuario.trim().toUpperCase()) {
          res.status(403).json({
            ok: false,
            error: 'Código do cliente divergente da transação.',
          });
          return;
        }

        if (
          (tipoParsed === 'pagamento_recebido' || tipoParsed === 'pontos_vtxmais') &&
          trxStatus !== 'aprovada'
        ) {
          res.status(409).json({
            ok: false,
            error: 'Notificação de confirmação só é permitida para transações aprovadas.',
          });
          return;
        }

        if (tipoParsed === 'transacao_alto_valor') {
          const cfg = await obterConfigPushAdminServidor();
          if (!cfg.ativo || !cfg.alertar_alto_valor || trxStatus === 'cancelada' || trxValor < cfg.limite_alto_valor_brl) {
            res.status(409).json({
              ok: false,
              error: 'Transação não atende aos critérios configurados de alto valor.',
            });
            return;
          }
        }

        const existingNotifs = await getDocs(
          query(
            collection(db, 'notificacoes_push'),
            where('transacao_id', '==', rawTrxId),
            where('tipo', '==', tipoParsed)
          )
        );
        const alreadySent = existingNotifs.docs.some((d) => {
          const data = d.data();
          if (dispatchPayload.notificacaoId && d.id === dispatchPayload.notificacaoId) {
            return data.status_fcm === 'enviado_fcm';
          }
          return true;
        });

        if (alreadySent) {
          res.json({
            ok: true,
            idempotent: true,
            notificacaoId: existingNotifs.docs[0]?.id ?? dispatchPayload.notificacaoId ?? '',
            statusFcm: (existingNotifs.docs[0]?.data()?.status_fcm as string) ?? 'fila_app',
            tokensEncontrados: 0,
            tokensEnviados: 0,
          });
          return;
        }

        const valorFmt = formatBRL(trxValor);
        dispatchPayload = {
          notificacaoId: dispatchPayload.notificacaoId,
          alvoTipo: tipoParsed === 'pontos_vtxmais' ? 'cliente' : 'admin',
          codigoUsuario: tipoParsed === 'pontos_vtxmais' ? trxUser : 'admin',
          tipo: tipoParsed,
          titulo:
            tipoParsed === 'pontos_vtxmais'
              ? `+${trxPontos.toLocaleString('pt-BR')} pontos VTXMais acumulados`
              : tipoParsed === 'transacao_alto_valor'
                ? `Transação de alto valor · ${valorFmt}`
                : `Pagamento recebido · ${valorFmt}`,
          mensagem:
            tipoParsed === 'pontos_vtxmais'
              ? `Pagamento ${rawTrxId} aprovado! Seus ${trxPontos.toLocaleString('pt-BR')} pontos VTXMais já foram creditados.`
              : `${trxUser} registrou ${valorFmt} via ${trxForma} para ${trxParceiro} (${rawTrxId}).`,
          transacaoId: rawTrxId,
          valorFinal: trxValor,
          pontosAcumulados: trxPontos,
        };
      }

      const result = await dispararPushFcmParaNotificacao(dispatchPayload);
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error('Erro ao despachar notificação push FCM:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível despachar a notificação push.',
      });
    }
  });

  // Avalia transação real recém-criada no Firestore para disparo de alerta de alto valor
  router.post('/high-value-evaluate', notificationsRateGuard.middleware, async (req: Request, res: Response) => {
    const transacaoId =
      typeof req.body?.transacaoId === 'string' ? req.body.transacaoId.trim().toUpperCase() : '';
    if (!/^TRX-\d{6}$/.test(transacaoId)) {
      res.status(400).json({
        ok: false,
        error: 'transacaoId inválido.',
      });
      return;
    }

    try {
      const db = getNotificationsFirestore();
      const trxSnap = await getDoc(doc(db, 'transacoes', transacaoId));
      if (!trxSnap.exists()) {
        res.status(404).json({
          ok: false,
          error: 'Transação não encontrada.',
        });
        return;
      }
      const d = trxSnap.data();
      const result = await avaliarEDispararPushAltoValorServidor({
        transacaoId,
        codigoUsuario: String(d.codigo_usuario ?? ''),
        nomeParceiro: String(d.nome_parceiro ?? ''),
        valorFinal: Number(d.valor_final ?? 0),
        formaPagamento: String(d.forma_pagamento ?? 'pix'),
        status: String(d.status ?? 'pendente'),
      });
      res.json({ ok: true, ...result });
    } catch (error) {
      console.error('Erro ao avaliar alerta push de alto valor:', error);
      res.status(500).json({
        ok: false,
        error: 'Falha ao avaliar notificação de alto valor.',
      });
    }
  });

  // Resumo protegido de dispositivos FCM e configuração admin
  router.get('/admin-summary', async (req: Request, res: Response) => {
    const auth = verifyAdminSession
      ? verifyAdminSession(req)
      : { ok: false, error: 'Sessão administrativa não configurada.' };
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    try {
      const db = getNotificationsFirestore();
      const [config, tokensSnap, notifSnap] = await Promise.all([
        obterConfigPushAdminServidor(),
        getDocs(query(collection(db, 'fcm_tokens'), where('alvo_tipo', '==', 'admin'))),
        getDocs(
          query(
            collection(db, 'notificacoes_push'),
            where('alvo_tipo', '==', 'admin'),
            orderBy('criado_em', 'desc'),
            limit(100)
          )
        ),
      ]);

      const dispositivos = tokensSnap.docs
        .map((d) => {
          const data = d.data();
          const rawToken = String(data.token ?? '');
          const tokenMasked =
            rawToken.length > 18
              ? `${rawToken.slice(0, 10)}...${rawToken.slice(-6)}`
              : rawToken;
          return {
            id: String(data.id ?? d.id),
            codigo_usuario: String(data.codigo_usuario ?? ''),
            perfil: String(data.perfil ?? 'master'),
            canal: String(data.canal ?? 'web_push_sw'),
            dispositivo: String(data.dispositivo ?? 'Navegador Web'),
            token_resumo: tokenMasked,
            ativo: Boolean(data.ativo),
            atualizado_em:
              data.atualizado_em instanceof Timestamp
                ? data.atualizado_em.toDate().toISOString()
                : null,
          };
        })
        .sort((a, b) => {
          if (a.ativo !== b.ativo) return a.ativo ? -1 : 1;
          return (b.atualizado_em ?? '').localeCompare(a.atualizado_em ?? '');
        });

      const docsNotif = notifSnap.docs.map((d) => d.data());
      const resumoNotificacoes = {
        totalAnalisadas: docsNotif.length,
        altoValor: docsNotif.filter((n) => n.tipo === 'transacao_alto_valor').length,
        falhasCriticas: docsNotif.filter((n) => n.tipo === 'falha_critica_api').length,
        enviadoFcm: docsNotif.filter((n) => n.status_fcm === 'enviado_fcm').length,
        filaApp: docsNotif.filter((n) => n.status_fcm === 'fila_app').length,
      };

      res.json({
        ok: true,
        fcmHttpV1Configured: isFcmServiceAccountConfigured(),
        vapidConfigured: Boolean(process.env.VITE_FIREBASE_VAPID_KEY?.trim()),
        config,
        dispositivos,
        resumoNotificacoes,
      });
    } catch (error) {
      console.error('Erro ao obter resumo FCM admin:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível carregar o status do serviço FCM.',
      });
    }
  });

  // Disparo controlado de teste FCM pelo AdminPanel autenticado
  router.post('/admin-test', async (req: Request, res: Response) => {
    const auth = verifyAdminSession
      ? verifyAdminSession(req)
      : { ok: false, error: 'Sessão administrativa não configurada.' };
    if (!auth.ok) {
      res.status(401).json({ ok: false, error: auth.error });
      return;
    }

    const tipo =
      req.body?.tipo === 'falha_critica_api'
        ? 'falha_critica_api'
        : 'transacao_alto_valor';

    try {
      const config = await obterConfigPushAdminServidor();
      const valorSimulado = Math.max(
        config.limite_alto_valor_brl,
        Number(req.body?.valorSimulado ?? config.limite_alto_valor_brl + 1250)
      );
      const valorFmt = formatBRL(valorSimulado);

      const result =
        tipo === 'falha_critica_api'
          ? await dispararPushFcmParaNotificacao({
              alvoTipo: 'admin',
              codigoUsuario: 'admin',
              tipo: 'falha_critica_api',
              titulo: 'Teste FCM · Falha Crítica Cielo/Pix (HTTP 503)',
              mensagem: `Simulação disparada por ${
                auth.usuario ?? 'admin'
              }: erro crítico de conectividade detectado no gateway para validação em tempo real.`,
              transacaoId: '',
              valorFinal: 0,
              pontosAcumulados: 0,
            })
          : await dispararPushFcmParaNotificacao({
              alvoTipo: 'admin',
              codigoUsuario: 'admin',
              tipo: 'transacao_alto_valor',
              titulo: `Teste FCM · Transação de alto valor (${valorFmt})`,
              mensagem: `Simulação disparada por ${
                auth.usuario ?? 'admin'
              }: transação acima do limiar de ${formatBRL(
                config.limite_alto_valor_brl
              )} confirmada para validação de alertas push.`,
              transacaoId: '',
              valorFinal: valorSimulado,
              pontosAcumulados: 0,
            });

      res.json({ ok: true, ...result });
    } catch (error) {
      console.error('Erro ao disparar teste FCM admin:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível enviar a notificação de teste FCM.',
      });
    }
  });

  return router;
}
