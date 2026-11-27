import crypto from 'node:crypto';
import fs from 'node:fs';
import https from 'node:https';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import QRCode from 'qrcode';
import { gerarEmvBrCodeDinamico } from '../utils/pixEmv.ts';
import { registrarErroApiIntegracao } from './apiErrorLogger.ts';
import { createMemoryRateGuard } from './rateLimit.ts';
import { verificarSessaoAdminWebhook } from './webhookManager.ts';
import { atualizarStatusTransacaoFirestore } from './webhooks.ts';

export type PixProvedor = 'psp_externo' | 'vortex_psp_integrado';
export type PixStatusPsp =
  | 'ATIVA'
  | 'CONCLUIDA'
  | 'REMOVIDA_PELO_USUARIO_RECEBEDOR'
  | 'EXPIRADA';

export interface PixCobrancaResponse {
  txid: string;
  transacaoId: string;
  codigoUsuario: string;
  valorFinal: number;
  chavePix: string;
  brcode: string;
  qrCodeDataUrl: string;
  pspLocation: string;
  provedor: PixProvedor;
  statusPsp: PixStatusPsp;
  e2eId: string;
  expiracaoSegundos: number;
  expiraEm: string;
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

interface ExternalPspConfig {
  baseUrl: string;
  oauthUrl: string;
  clientId: string;
  clientSecret: string;
  chavePix: string;
}

let cachedDb: Firestore | null = null;
let cachedOAuthToken: { accessToken: string; expiresAtMs: number } | null = null;

function getPixFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const appName = 'vortex-pix-psp-api';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);

  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

function getConfiguredChavePix(): string {
  const raw = process.env.PIX_CHAVE_CNPJ?.trim() ?? '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 14) return digits;
  return raw || '53834080000147';
}

function getExternalPspConfig(): ExternalPspConfig | null {
  const baseUrl = process.env.PIX_PSP_BASE_URL?.trim().replace(/\/+$/, '') ?? '';
  const clientId = process.env.PIX_PSP_CLIENT_ID?.trim() ?? '';
  const clientSecret = process.env.PIX_PSP_CLIENT_SECRET?.trim() ?? '';

  if (
    !baseUrl ||
    !clientId ||
    !clientSecret ||
    clientId === 'SEU_PIX_CLIENT_ID' ||
    clientSecret === 'SEU_PIX_CLIENT_SECRET'
  ) {
    return null;
  }

  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:') return null;
  } catch {
    return null;
  }

  const oauthUrl =
    process.env.PIX_PSP_OAUTH_URL?.trim().replace(/\/+$/, '') ||
    `${baseUrl}/oauth/token`;

  return {
    baseUrl,
    oauthUrl,
    clientId,
    clientSecret,
    chavePix: getConfiguredChavePix(),
  };
}

/**
 * ============================================================================
 * CONFIGURAÇÃO DE CERTIFICADO mTLS (Padrão Pix / Banco Central do Brasil)
 * ============================================================================
 * Onde obter o certificado:
 *   - Emita o certificado digital da sua aplicação diretamente no painel do seu
 *     Provedor de Serviços de Pagamento (PSP), como Efí (Gerencianet), Banco Inter,
 *     Itaú, Bradesco, Santander, Sicoob ou Sicredi.
 *
 * Onde armazenar o arquivo localmente / no servidor:
 *   - Salve o arquivo .p12/.pfx em uma pasta privada fora de `public/` e fora do
 *     controle de versão Git (ex.: `./certs/pix-psp-producao.p12` ou volume secreto
 *     montado no Cloud Run como `/etc/secrets/pix-psp.p12`).
 *
 * Variáveis de ambiente aceitas (escolha uma das duas formas abaixo):
 *   Opção A (arquivo .p12 / .pfx):
 *     - PIX_PSP_CERT_PATH     -> caminho do arquivo (ex.: ./certs/pix-psp.p12)
 *     - PIX_PSP_CERT_PASSWORD -> senha do certificado (opcional, deixe vazio se não houver)
 *   Opção B (conteúdo PEM em base64 — ideal para Cloud Run / AI Studio Secrets):
 *     - PIX_PSP_CERT          -> conteúdo do certificado público (.crt/.pem) em base64
 *     - PIX_PSP_KEY           -> conteúdo da chave privada (.key/.pem) em base64
 *     - PIX_PSP_CERT_PASSWORD -> senha da chave privada, se criptografada (opcional)
 *
 * Atenção sobre Sandbox/Homologação:
 *   - Mesmo em ambientes de sandbox/homologação, a maioria dos PSPs Pix brasileiros
 *     (ex.: Efí e Banco Inter) TAMBÉM exige mTLS com certificado específico de homologação.
 *   - Se nenhuma variável de mTLS estiver definida, o método retorna `undefined` para
 *     manter compatibilidade com sandboxes sem mTLS e exibe aviso informativo.
 * ============================================================================
 */
function decodePemOrBase64(rawValue: string): Buffer {
  const trimmed = rawValue.trim();
  if (trimmed.includes('-----BEGIN ')) {
    return Buffer.from(trimmed.replace(/\\n/g, '\n'), 'utf-8');
  }
  return Buffer.from(trimmed, 'base64');
}

export function getPixMtlsStatus(): {
  configured: boolean;
  source: 'cert_path' | 'pem_env' | 'nao_configurado';
} {
  const certPath = process.env.PIX_PSP_CERT_PATH?.trim() ?? '';
  if (certPath) {
    return { configured: true, source: 'cert_path' };
  }
  const certPem = process.env.PIX_PSP_CERT?.trim() ?? '';
  const keyPem = process.env.PIX_PSP_KEY?.trim() ?? '';
  if (certPem && keyPem) {
    return { configured: true, source: 'pem_env' };
  }
  return { configured: false, source: 'nao_configurado' };
}

export function createHttpsAgent(): https.Agent | undefined {
  const certPathRaw = process.env.PIX_PSP_CERT_PATH?.trim() ?? '';
  const certPemRaw = process.env.PIX_PSP_CERT?.trim() ?? '';
  const keyPemRaw = process.env.PIX_PSP_KEY?.trim() ?? '';
  const passphrase = process.env.PIX_PSP_CERT_PASSWORD?.trim() || undefined;

  // Opção A: Carregamento via arquivo .p12 / .pfx em disco
  if (certPathRaw) {
    const resolvedPath = path.isAbsolute(certPathRaw)
      ? certPathRaw
      : path.resolve(process.cwd(), certPathRaw);

    if (!fs.existsSync(resolvedPath)) {
      throw new Error(
        `Certificado mTLS Pix não encontrado em PIX_PSP_CERT_PATH (${resolvedPath}).`
      );
    }

    const fileBuffer = fs.readFileSync(resolvedPath);
    const ext = path.extname(resolvedPath).toLowerCase();

    if ((ext === '.pem' || ext === '.crt') && keyPemRaw) {
      return new https.Agent({
        cert: fileBuffer,
        key: decodePemOrBase64(keyPemRaw),
        passphrase,
        rejectUnauthorized: true,
        keepAlive: true,
      });
    }

    return new https.Agent({
      pfx: fileBuffer,
      passphrase,
      rejectUnauthorized: true,
      keepAlive: true,
    });
  }

  // Opção B: Carregamento via variáveis PEM em base64 (PIX_PSP_CERT + PIX_PSP_KEY)
  if (certPemRaw && keyPemRaw) {
    return new https.Agent({
      cert: decodePemOrBase64(certPemRaw),
      key: decodePemOrBase64(keyPemRaw),
      passphrase,
      rejectUnauthorized: true,
      keepAlive: true,
    });
  }

  if (certPemRaw || keyPemRaw) {
    throw new Error(
      'Configuração mTLS incompleta: informe tanto PIX_PSP_CERT quanto PIX_PSP_KEY.'
    );
  }

  console.warn(
    '[Pix PSP] Certificado mTLS não configurado (PIX_PSP_CERT_PATH ou PIX_PSP_CERT + PIX_PSP_KEY). ' +
      'Prosseguindo sem certificado cliente (atenção: o modo sandbox de PSPs como Efí/Inter também pode exigir mTLS).'
  );
  return undefined;
}

interface PixHttpResponse {
  ok: boolean;
  status: number;
  json: <T = unknown>() => Promise<T>;
  text: () => Promise<string>;
}

async function executarRequisicaoPixPsp(
  endpointUrl: string,
  options: {
    method: 'GET' | 'POST' | 'PUT';
    headers: Record<string, string>;
    body?: string;
    agent?: https.Agent;
  }
): Promise<PixHttpResponse> {
  // Quando houver agente HTTPS mTLS configurado, usa node:https diretamente para garantir
  // o envio do certificado cliente (.p12/.pfx ou PEM) no handshake TLS.
  if (options.agent) {
    const parsedUrl = new URL(endpointUrl);
    const headers: Record<string, string> = { ...options.headers };
    if (options.body && !headers['Content-Length']) {
      headers['Content-Length'] = String(Buffer.byteLength(options.body, 'utf-8'));
    }

    return new Promise<PixHttpResponse>((resolve, reject) => {
      const req = https.request(
        {
          protocol: parsedUrl.protocol,
          hostname: parsedUrl.hostname,
          port: parsedUrl.port ? Number(parsedUrl.port) : 443,
          path: `${parsedUrl.pathname}${parsedUrl.search}`,
          method: options.method,
          headers,
          agent: options.agent,
          timeout: 15000,
        },
        (res) => {
          const chunks: Buffer[] = [];
          res.on('data', (chunk: Buffer) => chunks.push(chunk));
          res.on('end', () => {
            const rawText = Buffer.concat(chunks).toString('utf-8');
            const status = res.statusCode ?? 0;
            resolve({
              ok: status >= 200 && status < 300,
              status,
              text: async () => rawText,
              json: async <T = unknown>() => JSON.parse(rawText) as T,
            });
          });
        }
      );

      req.on('timeout', () => {
        req.destroy(new Error('Tempo limite excedido (15s) na requisição mTLS ao PSP Pix.'));
      });
      req.on('error', reject);

      if (options.body) {
        req.write(options.body);
      }
      req.end();
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(endpointUrl, {
      method: options.method,
      headers: options.headers,
      body: options.body,
      signal: controller.signal,
    });
    return {
      ok: resp.ok,
      status: resp.status,
      text: () => resp.text(),
      json: <T = unknown>() => resp.json() as Promise<T>,
    };
  } finally {
    clearTimeout(timer);
  }
}

function gerarTxidBacen(transacaoId: string): string {
  const trxClean = transacaoId.replace(/[^A-Z0-9]/gi, '').toUpperCase();
  const timePart = Date.now().toString(36).toUpperCase();
  const randPart = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `VTX${trxClean}${timePart}${randPart}`.slice(0, 30);
}

function gerarEndToEndIdBacen(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${now.getUTCFullYear()}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}`;
  const ispb = '53834080';
  const suffix = crypto.randomBytes(6).toString('hex').toUpperCase().slice(0, 11);
  return `E${ispb}${stamp}${suffix}`.slice(0, 32);
}

async function renderQrCodeDataUrl(brcode: string): Promise<string> {
  return QRCode.toDataURL(brcode, {
    width: 260,
    margin: 1,
    errorCorrectionLevel: 'M',
    color: {
      dark: '#0F172A',
      light: '#FFFFFF',
    },
  });
}

async function obterTokenOAuthPspExterno(cfg: ExternalPspConfig): Promise<string> {
  if (cachedOAuthToken && Date.now() < cachedOAuthToken.expiresAtMs) {
    return cachedOAuthToken.accessToken;
  }

  const startedAt = Date.now();
  const basic = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`, 'utf-8').toString(
    'base64'
  );
  let resp: PixHttpResponse;
  try {
    const httpsAgent = createHttpsAgent();
    resp = await executarRequisicaoPixPsp(cfg.oauthUrl, {
      method: 'POST',
      headers: {
        Authorization: `Basic ${basic}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ grant_type: 'client_credentials' }),
      agent: httpsAgent,
    });
  } catch (networkErr) {
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'oauth2_token_psp_pix',
      metodoHttp: 'POST',
      endpoint: cfg.oauthUrl,
      httpStatus: 0,
      codigoErro: 'OAUTH_PSP_NETWORK_ERROR',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Erro de rede na autenticação OAuth2 do PSP Pix.',
      duracaoMs: Date.now() - startedAt,
      requestPayload: { grant_type: 'client_credentials' },
      error: networkErr,
    });
    throw networkErr;
  }

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    const msg = `Falha na autenticação OAuth2 do PSP Pix (${resp.status}).`;
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'oauth2_token_psp_pix',
      metodoHttp: 'POST',
      endpoint: cfg.oauthUrl,
      httpStatus: resp.status,
      codigoErro: `OAUTH_PSP_HTTP_${resp.status}`,
      mensagem: msg,
      duracaoMs: Date.now() - startedAt,
      requestPayload: { grant_type: 'client_credentials' },
      responsePayload: errBody,
    });
    throw new Error(msg);
  }

  const data = (await resp.json()) as {
    access_token?: string;
    expires_in?: number;
  };
  if (!data.access_token) {
    const msg = 'PSP Pix não retornou access_token válido.';
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'oauth2_token_psp_pix',
      metodoHttp: 'POST',
      endpoint: cfg.oauthUrl,
      httpStatus: 502,
      codigoErro: 'OAUTH_PSP_TOKEN_AUSENTE',
      mensagem: msg,
      duracaoMs: Date.now() - startedAt,
      responsePayload: data,
    });
    throw new Error(msg);
  }

  const ttlMs = Math.max(60, Number(data.expires_in ?? 300) - 60) * 1000;
  cachedOAuthToken = {
    accessToken: data.access_token,
    expiresAtMs: Date.now() + ttlMs,
  };
  return data.access_token;
}

async function criarCobrancaNoPspExterno(
  cfg: ExternalPspConfig,
  params: {
    txid: string;
    valorFinal: number;
    expiracaoSegundos: number;
    nomeParceiro: string;
    transacaoId: string;
  }
): Promise<{ brcode: string; pspLocation: string }> {
  const token = await obterTokenOAuthPspExterno(cfg);
  const startedAt = Date.now();
  const endpoint = `${cfg.baseUrl}/v2/cob/${encodeURIComponent(params.txid)}`;
  const reqBody = {
    calendario: { expiracao: params.expiracaoSegundos },
    valor: { original: params.valorFinal.toFixed(2) },
    chave: cfg.chavePix,
    solicitacaoPagador: `Vortex ${params.transacaoId} - ${params.nomeParceiro}`.slice(
      0,
      140
    ),
  };

  let resp: PixHttpResponse;
  try {
    const httpsAgent = createHttpsAgent();
    resp = await executarRequisicaoPixPsp(endpoint, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reqBody),
      agent: httpsAgent,
    });
  } catch (networkErr) {
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'criar_cobranca_psp_externo',
      metodoHttp: 'PUT',
      endpoint,
      httpStatus: 0,
      codigoErro: 'PSP_DOWN_NETWORK_ERROR',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Erro de rede ao criar cobrança no PSP Pix.',
      transacaoId: params.transacaoId,
      txid: params.txid,
      duracaoMs: Date.now() - startedAt,
      requestPayload: reqBody,
      error: networkErr,
    });
    throw networkErr;
  }

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    const msg = `PSP Pix rejeitou criação da cobrança (${resp.status}).`;
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'criar_cobranca_psp_externo',
      metodoHttp: 'PUT',
      endpoint,
      httpStatus: resp.status,
      codigoErro: `PSP_COBRANCA_HTTP_${resp.status}`,
      mensagem: msg,
      transacaoId: params.transacaoId,
      txid: params.txid,
      duracaoMs: Date.now() - startedAt,
      requestPayload: reqBody,
      responsePayload: errBody,
    });
    throw new Error(msg);
  }

  const cob = (await resp.json()) as {
    pixCopiaECola?: string;
    location?: string;
    loc?: { location?: string };
  };

  const pspLocation =
    (cob.loc?.location || cob.location || `${cfg.baseUrl}/qr/v2/${params.txid}`).replace(
      /^https?:\/\//i,
      ''
    );

  const brcode =
    cob.pixCopiaECola?.trim() ||
    gerarEmvBrCodeDinamico({
      txid: params.txid,
      valorFinal: params.valorFinal,
      nomeRecebedor: params.nomeParceiro,
      pspLocation,
      chavePix: cfg.chavePix,
    });

  return { brcode, pspLocation };
}

async function consultarCobrancaNoPspExterno(
  cfg: ExternalPspConfig,
  txid: string,
  transacaoId = ''
): Promise<{ statusPsp: PixStatusPsp; e2eId: string }> {
  const token = await obterTokenOAuthPspExterno(cfg);
  const startedAt = Date.now();
  const endpoint = `${cfg.baseUrl}/v2/cob/${encodeURIComponent(txid)}`;
  let resp: PixHttpResponse;
  try {
    const httpsAgent = createHttpsAgent();
    resp = await executarRequisicaoPixPsp(endpoint, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      agent: httpsAgent,
    });
  } catch (networkErr) {
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'consultar_cobranca_psp_externo',
      metodoHttp: 'GET',
      endpoint,
      httpStatus: 0,
      codigoErro: 'PSP_DOWN_NETWORK_ERROR',
      mensagem:
        networkErr instanceof Error
          ? networkErr.message
          : 'Erro de rede ao consultar cobrança no PSP Pix.',
      transacaoId,
      txid,
      duracaoMs: Date.now() - startedAt,
      error: networkErr,
    });
    throw networkErr;
  }

  if (!resp.ok) {
    const errBody = await resp.text().catch(() => '');
    const msg = `PSP Pix retornou erro ao consultar txid (${resp.status}).`;
    void registrarErroApiIntegracao({
      provedor: 'pix',
      origem: 'backend_api',
      operacao: 'consultar_cobranca_psp_externo',
      metodoHttp: 'GET',
      endpoint,
      httpStatus: resp.status,
      codigoErro: `PSP_CONSULTA_HTTP_${resp.status}`,
      mensagem: msg,
      transacaoId,
      txid,
      duracaoMs: Date.now() - startedAt,
      responsePayload: errBody,
    });
    throw new Error(msg);
  }

  const cob = (await resp.json()) as {
    status?: string;
    pix?: Array<{ endToEndId?: string }>;
  };

  const e2eId = cob.pix?.[0]?.endToEndId?.trim() ?? '';
  const rawStatus = String(cob.status ?? 'ATIVA').toUpperCase();

  if (rawStatus === 'CONCLUIDA' || e2eId) {
    return { statusPsp: 'CONCLUIDA', e2eId: e2eId || gerarEndToEndIdBacen() };
  }
  if (rawStatus === 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
    return { statusPsp: 'REMOVIDA_PELO_USUARIO_RECEBEDOR', e2eId: '' };
  }
  return { statusPsp: 'ATIVA', e2eId: '' };
}

function toIsoDate(value: unknown): string {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  if (value instanceof Date) return value.toISOString();
  return new Date(Date.now() + 900 * 1000).toISOString();
}

function toMillis(value: unknown): number {
  if (value instanceof Timestamp) return value.toDate().getTime();
  if (value instanceof Date) return value.getTime();
  return 0;
}

/**
 * Sincroniza status da cobrança Pix no Firestore quando um webhook PSP/Bacen aprova ou cancela a transação.
 */
export async function sincronizarCobrancaPixWebhook(params: {
  transacaoId: string;
  status: 'pendente' | 'aprovada' | 'cancelada';
  codigoAutorizacao: string;
}): Promise<void> {
  if (params.status === 'pendente') return;
  const db = getPixFirestore();
  const snap = await getDocs(
    query(collection(db, 'pix_cobrancas'), where('transacao_id', '==', params.transacaoId))
  );
  if (snap.empty) return;

  const novoStatusPsp: PixStatusPsp =
    params.status === 'aprovada' ? 'CONCLUIDA' : 'REMOVIDA_PELO_USUARIO_RECEBEDOR';

  for (const d of snap.docs) {
    const data = d.data();
    if (data.status_psp !== novoStatusPsp) {
      await updateDoc(doc(db, 'pix_cobrancas', d.id), {
        status_psp: novoStatusPsp,
        e2e_id:
          params.status === 'aprovada'
            ? params.codigoAutorizacao.slice(0, 80)
            : String(data.e2e_id ?? ''),
        atualizado_em: serverTimestamp(),
      });
    }
  }
}

export function createPixPspRouter(): Router {
  const router = express.Router();
  const pixWriteRateGuard = createMemoryRateGuard({
    windowMs: 60 * 1000,
    max: 30,
    keyPrefix: 'pix-psp-write',
    errorMessage: 'Limite de requisições Pix atingido. Aguarde um minuto e tente novamente.',
  });
  const pixStatusRateGuard = createMemoryRateGuard({
    windowMs: 60 * 1000,
    max: 60,
    keyPrefix: 'pix-psp-status',
    errorMessage: 'Limite de consultas Pix atingido. Aguarde alguns segundos.',
  });

  router.get('/health', (_req: Request, res: Response) => {
    const ext = getExternalPspConfig();
    const chave = getConfiguredChavePix();
    const mtls = getPixMtlsStatus();
    res.json({
      ok: true,
      externalPspConfigured: Boolean(ext),
      mtlsConfigured: mtls.configured,
      mtlsSource: mtls.source,
      sandboxSettlementEnabled: process.env.ALLOW_SANDBOX_PIX_SETTLEMENT === 'true',
      modoIntegracao: ext ? 'psp_externo' : 'vortex_psp_integrado',
      chavePixMascarada:
        chave.length > 6
          ? `${chave.slice(0, 4)}****${chave.slice(-2)}`
          : 'configurada',
    });
  });

  // Cria (ou recupera idempotentemente) um QR Code dinâmico Pix para a transação TRX-XXXXXX
  router.post('/cobrancas', pixWriteRateGuard.middleware, async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const body = req.body as {
      transacaoId?: unknown;
      codigoUsuario?: unknown;
      expiracaoSegundos?: unknown;
    };

    const transacaoId =
      typeof body?.transacaoId === 'string' ? body.transacaoId.trim().toUpperCase() : '';
    const codigoUsuario =
      typeof body?.codigoUsuario === 'string'
        ? body.codigoUsuario.trim().toUpperCase()
        : '';

    if (!/^TRX-\d{6}$/.test(transacaoId) || !/^VTX-\d{6}$/.test(codigoUsuario)) {
      const errMsg =
        'Informe transacaoId (TRX-000001) e codigoUsuario (VTX-000001) válidos.';
      void registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'criar_cobranca_pix',
        metodoHttp: 'POST',
        endpoint: '/api/pix/cobrancas',
        httpStatus: 400,
        codigoErro: 'PIX_PARAMETROS_INVALIDOS',
        mensagem: errMsg,
        transacaoId,
        duracaoMs: Date.now() - startedAt,
        requestPayload: req.body,
        responsePayload: { ok: false, error: errMsg },
      });
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    const rawExp = Number(body?.expiracaoSegundos ?? 900);
    const expiracaoSegundos = Number.isFinite(rawExp)
      ? Math.max(120, Math.min(86400, Math.round(rawExp)))
      : 900;

    try {
      const db = getPixFirestore();
      const trxSnap = await getDoc(doc(db, 'transacoes', transacaoId));
      if (!trxSnap.exists()) {
        const errMsg = `Transação ${transacaoId} não encontrada.`;
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'criar_cobranca_pix',
          metodoHttp: 'POST',
          endpoint: '/api/pix/cobrancas',
          httpStatus: 404,
          codigoErro: 'PIX_TRANSACAO_NAO_ENCONTRADA',
          mensagem: errMsg,
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(404).json({ ok: false, error: errMsg });
        return;
      }

      const trxData = trxSnap.data();
      if (String(trxData.codigo_usuario ?? '').toUpperCase() !== codigoUsuario) {
        const errMsg = 'Esta transação não pertence ao cliente autenticado.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'criar_cobranca_pix',
          metodoHttp: 'POST',
          endpoint: '/api/pix/cobrancas',
          httpStatus: 403,
          codigoErro: 'PIX_CLIENTE_DIVERGENTE',
          mensagem: errMsg,
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(403).json({ ok: false, error: errMsg });
        return;
      }

      if (String(trxData.forma_pagamento ?? '') !== 'pix') {
        const errMsg = 'Somente transações Pix utilizam cobrança por QR Code dinâmico.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'criar_cobranca_pix',
          metodoHttp: 'POST',
          endpoint: '/api/pix/cobrancas',
          httpStatus: 400,
          codigoErro: 'PIX_FORMA_PAGAMENTO_INVALIDA',
          mensagem: errMsg,
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(400).json({ ok: false, error: errMsg });
        return;
      }

      if (String(trxData.status ?? '') === 'cancelada') {
        const errMsg = 'Esta transação foi cancelada e não aceita novo QR Code Pix.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'criar_cobranca_pix',
          metodoHttp: 'POST',
          endpoint: '/api/pix/cobrancas',
          httpStatus: 409,
          codigoErro: 'PIX_TRANSACAO_CANCELADA',
          mensagem: errMsg,
          transacaoId,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(409).json({ ok: false, error: errMsg });
        return;
      }

      // Verifica se já existe cobrança ativa ou concluída para esta transação
      const existingSnap = await getDocs(
        query(collection(db, 'pix_cobrancas'), where('transacao_id', '==', transacaoId))
      );

      const nowMs = Date.now();
      for (const existingDoc of existingSnap.docs) {
        const d = existingDoc.data();
        const statusPsp = String(d.status_psp ?? 'ATIVA') as PixStatusPsp;
        const expiraMs = toMillis(d.expira_em);

        if (statusPsp === 'CONCLUIDA' || trxData.status === 'aprovada') {
          const brcode = String(d.brcode ?? '');
          const qrCodeDataUrl = await renderQrCodeDataUrl(brcode);
          res.json({
            ok: true,
            reutilizada: true,
            transacaoStatus: 'aprovada',
            cobranca: {
              txid: String(d.txid),
              transacaoId,
              codigoUsuario,
              valorFinal: Number(d.valor_final ?? trxData.valor_final ?? 0),
              chavePix: String(d.chave_pix ?? ''),
              brcode,
              qrCodeDataUrl,
              pspLocation: String(d.psp_location ?? ''),
              provedor: (d.provedor as PixProvedor) ?? 'vortex_psp_integrado',
              statusPsp: 'CONCLUIDA',
              e2eId: String(d.e2e_id ?? trxData.codigo_autorizacao ?? ''),
              expiracaoSegundos: Number(d.expiracao_segundos ?? expiracaoSegundos),
              expiraEm: toIsoDate(d.expira_em),
            } satisfies PixCobrancaResponse,
          });
          return;
        }

        if (statusPsp === 'ATIVA' && expiraMs > nowMs + 30_000) {
          const brcode = String(d.brcode ?? '');
          const qrCodeDataUrl = await renderQrCodeDataUrl(brcode);
          res.json({
            ok: true,
            reutilizada: true,
            transacaoStatus: String(trxData.status ?? 'pendente'),
            cobranca: {
              txid: String(d.txid),
              transacaoId,
              codigoUsuario,
              valorFinal: Number(d.valor_final ?? trxData.valor_final ?? 0),
              chavePix: String(d.chave_pix ?? ''),
              brcode,
              qrCodeDataUrl,
              pspLocation: String(d.psp_location ?? ''),
              provedor: (d.provedor as PixProvedor) ?? 'vortex_psp_integrado',
              statusPsp: 'ATIVA',
              e2eId: String(d.e2e_id ?? ''),
              expiracaoSegundos: Number(d.expiracao_segundos ?? expiracaoSegundos),
              expiraEm: toIsoDate(d.expira_em),
            } satisfies PixCobrancaResponse,
          });
          return;
        }

        if (statusPsp === 'ATIVA' && expiraMs <= nowMs + 30_000) {
          await updateDoc(doc(db, 'pix_cobrancas', existingDoc.id), {
            status_psp: 'EXPIRADA',
            e2e_id: '',
            atualizado_em: serverTimestamp(),
          });
        }
      }

      // Gera nova cobrança Pix dinâmica
      const valorFinal = Number(trxData.valor_final ?? 0);
      const nomeParceiro = String(trxData.nome_parceiro ?? 'Vortex Pagamentos');
      const txid = gerarTxidBacen(transacaoId);
      const chavePix = getConfiguredChavePix();
      const extCfg = getExternalPspConfig();

      let provedor: PixProvedor = 'vortex_psp_integrado';
      let pspLocation = `psp.vortexpagamentos.com.br/qr/v2/cob/${txid}`;
      let brcode = '';

      if (extCfg) {
        const criadoExterno = await criarCobrancaNoPspExterno(extCfg, {
          txid,
          valorFinal,
          expiracaoSegundos,
          nomeParceiro,
          transacaoId,
        });
        provedor = 'psp_externo';
        pspLocation = criadoExterno.pspLocation;
        brcode = criadoExterno.brcode;
      } else {
        brcode = gerarEmvBrCodeDinamico({
          txid,
          valorFinal,
          nomeRecebedor: nomeParceiro,
          cidadeRecebedor: 'BELO HORIZONTE',
          pspLocation,
          chavePix,
        });
      }

      const expiraDate = new Date(Date.now() + expiracaoSegundos * 1000);
      const qrCodeDataUrl = await renderQrCodeDataUrl(brcode);

      await setDoc(doc(db, 'pix_cobrancas', txid), {
        txid,
        transacao_id: transacaoId,
        codigo_usuario: codigoUsuario,
        valor_final: Number(valorFinal.toFixed(2)),
        chave_pix: chavePix.slice(0, 100),
        brcode: brcode.slice(0, 600),
        psp_location: pspLocation.slice(0, 200),
        provedor,
        status_psp: 'ATIVA',
        e2e_id: '',
        expiracao_segundos: expiracaoSegundos,
        criado_em: serverTimestamp(),
        expira_em: Timestamp.fromDate(expiraDate),
        atualizado_em: serverTimestamp(),
      });

      res.status(201).json({
        ok: true,
        reutilizada: false,
        transacaoStatus: String(trxData.status ?? 'pendente'),
        cobranca: {
          txid,
          transacaoId,
          codigoUsuario,
          valorFinal: Number(valorFinal.toFixed(2)),
          chavePix,
          brcode,
          qrCodeDataUrl,
          pspLocation,
          provedor,
          statusPsp: 'ATIVA',
          e2eId: '',
          expiracaoSegundos,
          expiraEm: expiraDate.toISOString(),
        } satisfies PixCobrancaResponse,
      });
    } catch (error) {
      console.error('Erro ao gerar QR Code dinâmico Pix via PSP:', error);
      const errMsg =
        error instanceof Error
          ? error.message
          : 'Não foi possível gerar a cobrança Pix dinâmica no PSP.';
      void registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'criar_cobranca_pix',
        metodoHttp: 'POST',
        endpoint: '/api/pix/cobrancas',
        httpStatus: 500,
        codigoErro: 'PIX_GERACAO_FALHOU',
        mensagem: errMsg,
        transacaoId,
        duracaoMs: Date.now() - startedAt,
        requestPayload: req.body,
        responsePayload: { ok: false, error: errMsg },
        error,
      });
      res.status(500).json({ ok: false, error: errMsg });
    }
  });

  // Consulta o status em tempo real da cobrança no PSP e sincroniza com a transação no Firestore
  router.get('/cobrancas/:txid/status', pixStatusRateGuard.middleware, async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const txid = String(req.params.txid ?? '').trim();
    const codigoUsuario = String(req.query.codigoUsuario ?? '')
      .trim()
      .toUpperCase();

    if (!/^[a-zA-Z0-9]{26,35}$/.test(txid)) {
      const errMsg = 'TXID Pix inválido.';
      void registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'consultar_status_pix',
        metodoHttp: 'GET',
        endpoint: `/api/pix/cobrancas/${txid}/status`,
        httpStatus: 400,
        codigoErro: 'PIX_TXID_INVALIDO',
        mensagem: errMsg,
        txid,
        duracaoMs: Date.now() - startedAt,
        responsePayload: { ok: false, error: errMsg },
      });
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    try {
      const db = getPixFirestore();
      const cobRef = doc(db, 'pix_cobrancas', txid);
      const cobSnap = await getDoc(cobRef);
      if (!cobSnap.exists()) {
        const errMsg = 'Cobrança Pix não encontrada.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'consultar_status_pix',
          metodoHttp: 'GET',
          endpoint: `/api/pix/cobrancas/${txid}/status`,
          httpStatus: 404,
          codigoErro: 'PIX_COBRANCA_NAO_ENCONTRADA',
          mensagem: errMsg,
          txid,
          duracaoMs: Date.now() - startedAt,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(404).json({ ok: false, error: errMsg });
        return;
      }

      const cobData = cobSnap.data();
      if (
        codigoUsuario &&
        String(cobData.codigo_usuario ?? '').toUpperCase() !== codigoUsuario
      ) {
        const errMsg = 'Cobrança Pix pertence a outro código de cliente.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'consultar_status_pix',
          metodoHttp: 'GET',
          endpoint: `/api/pix/cobrancas/${txid}/status`,
          httpStatus: 403,
          codigoErro: 'PIX_CLIENTE_DIVERGENTE',
          mensagem: errMsg,
          transacaoId: String(cobData.transacao_id ?? ''),
          txid,
          duracaoMs: Date.now() - startedAt,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(403).json({ ok: false, error: errMsg });
        return;
      }

      const transacaoId = String(cobData.transacao_id ?? '');
      const trxSnap = await getDoc(doc(db, 'transacoes', transacaoId));
      const trxData = trxSnap.exists() ? trxSnap.data() : null;
      const trxStatus = String(trxData?.status ?? 'pendente');

      let statusPsp = String(cobData.status_psp ?? 'ATIVA') as PixStatusPsp;
      let e2eId = String(cobData.e2e_id ?? '');

      if (trxStatus === 'aprovada' && statusPsp !== 'CONCLUIDA') {
        statusPsp = 'CONCLUIDA';
        e2eId = String(trxData?.codigo_autorizacao ?? '') || gerarEndToEndIdBacen();
        await updateDoc(cobRef, {
          status_psp: 'CONCLUIDA',
          e2e_id: e2eId.slice(0, 80),
          atualizado_em: serverTimestamp(),
        });
      } else if (statusPsp === 'ATIVA' && cobData.provedor === 'psp_externo') {
        const extCfg = getExternalPspConfig();
        if (extCfg) {
          const consultaExt = await consultarCobrancaNoPspExterno(
            extCfg,
            txid,
            transacaoId
          );
          if (consultaExt.statusPsp === 'CONCLUIDA') {
            statusPsp = 'CONCLUIDA';
            e2eId = consultaExt.e2eId;
            await updateDoc(cobRef, {
              status_psp: 'CONCLUIDA',
              e2e_id: e2eId.slice(0, 80),
              atualizado_em: serverTimestamp(),
            });
            await atualizarStatusTransacaoFirestore({
              transacaoId,
              status: 'aprovada',
              codigoAutorizacao: e2eId,
            });
          } else if (consultaExt.statusPsp === 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
            statusPsp = 'REMOVIDA_PELO_USUARIO_RECEBEDOR';
            await updateDoc(cobRef, {
              status_psp: 'REMOVIDA_PELO_USUARIO_RECEBEDOR',
              e2e_id: '',
              atualizado_em: serverTimestamp(),
            });
          }
        }
      }

      if (statusPsp === 'ATIVA' && toMillis(cobData.expira_em) <= Date.now()) {
        statusPsp = 'EXPIRADA';
        await updateDoc(cobRef, {
          status_psp: 'EXPIRADA',
          e2e_id: '',
          atualizado_em: serverTimestamp(),
        });
      }

      res.json({
        ok: true,
        txid,
        transacaoId,
        statusPsp,
        transacaoStatus: statusPsp === 'CONCLUIDA' ? 'aprovada' : trxStatus,
        e2eId,
        expiraEm: toIsoDate(cobData.expira_em),
      });
    } catch (error) {
      console.error('Erro ao consultar status da cobrança Pix:', error);
      const errMsg = 'Não foi possível consultar o status da cobrança no PSP Pix.';
      void registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'consultar_status_pix',
        metodoHttp: 'GET',
        endpoint: `/api/pix/cobrancas/${txid}/status`,
        httpStatus: 500,
        codigoErro: 'PIX_CONSULTA_STATUS_FALHOU',
        mensagem: error instanceof Error ? error.message : errMsg,
        txid,
        duracaoMs: Date.now() - startedAt,
        responsePayload: { ok: false, error: errMsg },
        error,
      });
      res.status(500).json({ ok: false, error: errMsg });
    }
  });

  // Confirmação via API do PSP Pix externo ou liquidação controlada (sandbox explícito / sessão admin)
  router.post('/cobrancas/:txid/confirmar', pixWriteRateGuard.middleware, async (req: Request, res: Response) => {
    const startedAt = Date.now();
    const txid = String(req.params.txid ?? '').trim();
    const body = req.body as { codigoUsuario?: unknown };
    const codigoUsuario =
      typeof body?.codigoUsuario === 'string'
        ? body.codigoUsuario.trim().toUpperCase()
        : '';

    if (!/^[a-zA-Z0-9]{26,35}$/.test(txid) || !/^VTX-\d{6}$/.test(codigoUsuario)) {
      const errMsg = 'Informe txid e codigoUsuario válidos para confirmação Pix.';
      void registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'confirmar_pagamento_pix',
        metodoHttp: 'POST',
        endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
        httpStatus: 400,
        codigoErro: 'PIX_CONFIRMACAO_PARAMETROS_INVALIDOS',
        mensagem: errMsg,
        txid,
        duracaoMs: Date.now() - startedAt,
        requestPayload: req.body,
        responsePayload: { ok: false, error: errMsg },
      });
      res.status(400).json({ ok: false, error: errMsg });
      return;
    }

    try {
      const db = getPixFirestore();
      const cobRef = doc(db, 'pix_cobrancas', txid);
      const cobSnap = await getDoc(cobRef);
      if (!cobSnap.exists()) {
        const errMsg = 'Cobrança Pix não encontrada.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'confirmar_pagamento_pix',
          metodoHttp: 'POST',
          endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
          httpStatus: 404,
          codigoErro: 'PIX_COBRANCA_NAO_ENCONTRADA',
          mensagem: errMsg,
          txid,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(404).json({ ok: false, error: errMsg });
        return;
      }

      const cobData = cobSnap.data();
      const transacaoId = String(cobData.transacao_id ?? '');
      if (String(cobData.codigo_usuario ?? '').toUpperCase() !== codigoUsuario) {
        const errMsg = 'Esta cobrança Pix pertence a outro usuário.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'confirmar_pagamento_pix',
          metodoHttp: 'POST',
          endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
          httpStatus: 403,
          codigoErro: 'PIX_CLIENTE_DIVERGENTE',
          mensagem: errMsg,
          transacaoId,
          txid,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(403).json({ ok: false, error: errMsg });
        return;
      }

      const statusAtual = String(cobData.status_psp ?? 'ATIVA') as PixStatusPsp;

      if (statusAtual === 'CONCLUIDA') {
        res.json({
          ok: true,
          idempotent: true,
          txid,
          transacaoId,
          statusPsp: 'CONCLUIDA',
          transacaoStatus: 'aprovada',
          e2eId: String(cobData.e2e_id ?? ''),
        });
        return;
      }

      if (statusAtual === 'REMOVIDA_PELO_USUARIO_RECEBEDOR') {
        const errMsg = 'Esta cobrança Pix foi cancelada no PSP.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'confirmar_pagamento_pix',
          metodoHttp: 'POST',
          endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
          httpStatus: 409,
          codigoErro: 'PIX_COBRANCA_CANCELADA_PSP',
          mensagem: errMsg,
          transacaoId,
          txid,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, error: errMsg },
        });
        res.status(409).json({ ok: false, error: errMsg });
        return;
      }

      if (statusAtual === 'EXPIRADA' || toMillis(cobData.expira_em) <= Date.now()) {
        if (statusAtual === 'ATIVA') {
          await updateDoc(cobRef, {
            status_psp: 'EXPIRADA',
            e2e_id: '',
            atualizado_em: serverTimestamp(),
          });
        }
        const errMsg =
          'Este QR Code Pix expirou. Gere um novo QR Code dinâmico para pagar.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'confirmar_pagamento_pix',
          metodoHttp: 'POST',
          endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
          httpStatus: 410,
          codigoErro: 'PIX_QR_CODE_EXPIRADO',
          mensagem: errMsg,
          transacaoId,
          txid,
          duracaoMs: Date.now() - startedAt,
          requestPayload: req.body,
          responsePayload: { ok: false, expired: true, error: errMsg },
        });
        res.status(410).json({ ok: false, expired: true, error: errMsg });
        return;
      }

      let e2eId = '';
      if (cobData.provedor === 'psp_externo') {
        const extCfg = getExternalPspConfig();
        if (!extCfg) {
          const errMsg = 'Credenciais do PSP Pix externo não estão ativas no servidor.';
          void registrarErroApiIntegracao({
            provedor: 'pix',
            origem: 'backend_api',
            operacao: 'confirmar_pagamento_pix',
            metodoHttp: 'POST',
            endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
            httpStatus: 503,
            codigoErro: 'PIX_PSP_CREDENCIAIS_AUSENTES',
            mensagem: errMsg,
            transacaoId,
            txid,
            duracaoMs: Date.now() - startedAt,
            responsePayload: { ok: false, error: errMsg },
          });
          res.status(503).json({ ok: false, error: errMsg });
          return;
        }
        const consultaExt = await consultarCobrancaNoPspExterno(
          extCfg,
          txid,
          transacaoId
        );
        if (consultaExt.statusPsp !== 'CONCLUIDA') {
          res.status(202).json({
            ok: false,
            pendenteNoPsp: true,
            statusPsp: consultaExt.statusPsp,
            error:
              'Pagamento ainda não liquidado no PSP externo. Conclua o Pix no app do seu banco e aguarde alguns segundos.',
          });
          return;
        }
        e2eId = consultaExt.e2eId;
      } else {
        const sandboxAllowed = process.env.ALLOW_SANDBOX_PIX_SETTLEMENT === 'true';
        const adminSession = verificarSessaoAdminWebhook(req);
        if (!sandboxAllowed && !adminSession.ok) {
          res.status(202).json({
            ok: false,
            pendenteNoPsp: true,
            sandboxBlocked: true,
            statusPsp: statusAtual,
            error:
              'Pagamento Pix aguardando confirmação automática via Webhook do PSP ou validação administrativa (liquidação direta no modo integrado desabilitada).',
          });
          return;
        }
        e2eId = gerarEndToEndIdBacen();
      }

      const result = await atualizarStatusTransacaoFirestore({
        transacaoId,
        status: 'aprovada',
        codigoAutorizacao: e2eId,
      });

      if (!result.ok) {
        const errMsg = result.error ?? 'Falha ao liquidar transação Pix.';
        void registrarErroApiIntegracao({
          provedor: 'pix',
          origem: 'backend_api',
          operacao: 'confirmar_pagamento_pix',
          metodoHttp: 'POST',
          endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
          httpStatus: result.httpStatus,
          codigoErro: `PIX_LIQUIDACAO_HTTP_${result.httpStatus}`,
          mensagem: errMsg,
          transacaoId,
          txid,
          duracaoMs: Date.now() - startedAt,
          responsePayload: result,
        });
        res.status(result.httpStatus).json({ ok: false, error: errMsg });
        return;
      }

      await updateDoc(cobRef, {
        status_psp: 'CONCLUIDA',
        e2e_id: e2eId.slice(0, 80),
        atualizado_em: serverTimestamp(),
      });

      res.json({
        ok: true,
        txid,
        transacaoId,
        statusPsp: 'CONCLUIDA',
        transacaoStatus: 'aprovada',
        e2eId,
      });
    } catch (error) {
      console.error('Erro ao confirmar pagamento Pix no PSP:', error);
      const errMsg = 'Erro interno ao confirmar pagamento Pix no PSP.';
      void registrarErroApiIntegracao({
        provedor: 'pix',
        origem: 'backend_api',
        operacao: 'confirmar_pagamento_pix',
        metodoHttp: 'POST',
        endpoint: `/api/pix/cobrancas/${txid}/confirmar`,
        httpStatus: 500,
        codigoErro: 'PIX_CONFIRMACAO_INTERNA_FALHOU',
        mensagem: error instanceof Error ? error.message : errMsg,
        txid,
        duracaoMs: Date.now() - startedAt,
        requestPayload: req.body,
        responsePayload: { ok: false, error: errMsg },
        error,
      });
      res.status(500).json({ ok: false, error: errMsg });
    }
  });

  return router;
}
