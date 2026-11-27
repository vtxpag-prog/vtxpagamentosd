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
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import nodemailer from 'nodemailer';
import { dispararPushFcmParaNotificacao } from './notifications.ts';
import { createMemoryRateGuard, getClientIp } from './rateLimit.ts';
import { verificarSessaoAdminWebhook } from './webhookManager.ts';

interface FirebaseAppletConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  messagingSenderId: string;
}

export type AlertEmailStatus =
  | 'nao_aplicavel'
  | 'enviado'
  | 'registrado_sem_smtp'
  | 'erro';

export type AlertTriggerType = 'saldo_critico' | 'volume_transacoes' | 'ambos';
export type AlertChannel = 'email' | 'push' | 'ambos';

interface EmailAlertInput {
  alertaId: string;
  codigoParceiro: string;
  razaoSocial: string;
  tipoGatilho: AlertTriggerType;
  valorSaldoAtual: number;
  limiteSaldoConfigurado: number;
  valorVolumeAtual: number;
  limiteVolumeConfigurado: number;
  qtdTransacoesAtual: number;
  limiteQtdConfigurado: number;
  janelaDias: number;
  percentualAtingido: number;
  taxaConversaoAtual: number;
  emailsDestino?: string;
}

const DEFAULT_SALDO_CRITICO = 5000;
const DEFAULT_VOLUME_CRITICO = 10000;
const DEFAULT_QTD_CRITICA = 20;
const DEFAULT_JANELA_DIAS = 30;
const DEFAULT_ADMIN_EMAIL = 'vtxpag@gmail.com';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

let cachedDb: Firestore | null = null;

function getAlertsFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const appName = 'vortex-alerts-api';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);

  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

export function isSmtpConfigured(): boolean {
  const host = process.env.SMTP_HOST?.trim() ?? '';
  const user = process.env.SMTP_USER?.trim() ?? '';
  const pass = process.env.SMTP_PASS?.trim() ?? '';
  return Boolean(host && user && pass);
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseEmailRecipients(rawEmails?: string): string[] {
  const source = [
    rawEmails ?? '',
    process.env.ALERT_ADMIN_EMAILS ?? '',
  ]
    .filter(Boolean)
    .join(',');

  const unique = new Set<string>();
  for (const part of source.split(/[;,]+/)) {
    const clean = part.trim().toLowerCase();
    if (clean && clean.length <= 120 && EMAIL_REGEX.test(clean)) {
      unique.add(clean);
    }
    if (unique.size >= 5) break;
  }

  if (unique.size === 0) {
    unique.add(DEFAULT_ADMIN_EMAIL);
  }

  return Array.from(unique);
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function describeTrigger(tipo: AlertTriggerType): string {
  if (tipo === 'ambos') return 'Saldo crítico e Volume de transações';
  if (tipo === 'saldo_critico') return 'Limite crítico de saldo';
  return 'Limite crítico de volume de transações';
}

function buildAlertEmailContent(input: EmailAlertInput): {
  subject: string;
  text: string;
  html: string;
} {
  const motivo = describeTrigger(input.tipoGatilho);
  const appUrl =
    process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
      ? process.env.APP_URL
      : 'Painel Administrativo Vortex Pagamentos';

  const subject = `[Vortex Alertas] ${motivo} · ${input.razaoSocial.slice(0, 60)} (${input.codigoParceiro})`;

  const text = [
    `ALERTA CRÍTICO AUTOMÁTICO — VORTEX PAGAMENTOS & VTXMAIS`,
    ``,
    `Parceiro: ${input.razaoSocial} (${input.codigoParceiro})`,
    `Gatilho: ${motivo}`,
    `Percentual máximo atingido: ${input.percentualAtingido.toFixed(1)}%`,
    ``,
    `Saldo acumulado aprovado: ${formatBRL(input.valorSaldoAtual)} (Limite: ${formatBRL(input.limiteSaldoConfigurado)})`,
    `Volume nos últimos ${input.janelaDias} dias: ${formatBRL(input.valorVolumeAtual)} (Limite: ${formatBRL(input.limiteVolumeConfigurado)})`,
    `Quantidade nos últimos ${input.janelaDias} dias: ${input.qtdTransacoesAtual} transações (Limite: ${input.limiteQtdConfigurado})`,
    `Taxa de conversão atual: ${input.taxaConversaoAtual} pts por R$ 1,00`,
    ``,
    `Ação recomendada: Acesse AdminPanel > Alertas Críticos para realizar o ajuste preventivo da taxa de conversão de pontos do parceiro.`,
    `Referência do alerta: ${input.alertaId}`,
    `Ambiente: ${appUrl}`,
  ].join('\n');

  const html = `
    <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: #0f172a; color: #ffffff; padding: 20px 24px;">
        <p style="margin: 0 0 6px 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #93c5fd; font-weight: 700;">
          Vortex Pagamentos &amp; VTXMais · Alerta Automático
        </p>
        <h1 style="margin: 0; font-size: 18px; line-height: 1.3;">
          ${escapeHtml(motivo)} atingido
        </h1>
      </div>
      <div style="padding: 24px;">
        <p style="margin: 0 0 16px 0; font-size: 14px; color: #334155; line-height: 1.5;">
          A empresa parceira <strong>${escapeHtml(input.razaoSocial)}</strong> (<code>${escapeHtml(input.codigoParceiro)}</code>) atingiu <strong>${escapeHtml(input.percentualAtingido.toFixed(1))}%</strong> do limite crítico configurado.
        </p>
        <table style="width: 100%; border-collapse: collapse; font-size: 13px; margin-bottom: 20px;">
          <tr style="border-bottom: 1px solid #e2e8f0;">
            <td style="padding: 8px 0; color: #64748b;">Saldo acumulado aprovado</td>
            <td style="padding: 8px 0; text-align: right; font-weight: 700;">${escapeHtml(formatBRL(input.valorSaldoAtual))} / ${escapeHtml(formatBRL(input.limiteSaldoConfigurado))}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0;">
            <td style="padding: 8px 0; color: #64748b;">Volume (${input.janelaDias} dias)</td>
            <td style="padding: 8px 0; text-align: right; font-weight: 700;">${escapeHtml(formatBRL(input.valorVolumeAtual))} / ${escapeHtml(formatBRL(input.limiteVolumeConfigurado))}</td>
          </tr>
          <tr style="border-bottom: 1px solid #e2e8f0;">
            <td style="padding: 8px 0; color: #64748b;">Transações (${input.janelaDias} dias)</td>
            <td style="padding: 8px 0; text-align: right; font-weight: 700;">${input.qtdTransacoesAtual} / ${input.limiteQtdConfigurado}</td>
          </tr>
          <tr>
            <td style="padding: 8px 0; color: #64748b;">Taxa de conversão atual</td>
            <td style="padding: 8px 0; text-align: right; font-weight: 700; color: #1d4ed8;">${escapeHtml(String(input.taxaConversaoAtual))} pts / R$ 1,00</td>
          </tr>
        </table>
        <div style="background: #eff6ff; border: 1px solid #bfdbfe; border-radius: 8px; padding: 14px; font-size: 13px; color: #1e3a8a;">
          <strong>Ajuste preventivo recomendado:</strong> Acesse <strong>Painel Administrativo &gt; Alertas Críticos</strong> para reduzir ou ajustar preventivamente a taxa de conversão de pontos VTXMais deste parceiro.
        </div>
        <p style="margin: 18px 0 0 0; font-size: 11px; color: #64748b;">
          Alerta: ${escapeHtml(input.alertaId)} · ${escapeHtml(appUrl)}
        </p>
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function enviarEmailAlertaParceiro(
  input: EmailAlertInput
): Promise<{
  statusEmail: AlertEmailStatus;
  destinatarios: string[];
  message: string;
}> {
  const db = getAlertsFirestore();
  let fallbackConfigEmail = '';
  try {
    const cfgSnap = await getDoc(doc(db, 'configuracoes_sistema', 'geral'));
    if (cfgSnap.exists()) {
      fallbackConfigEmail = String(cfgSnap.data().email_contato ?? '');
    }
  } catch {
    // Segue com default
  }

  const destinatarios = parseEmailRecipients(
    input.emailsDestino?.trim() || fallbackConfigEmail
  );

  if (!isSmtpConfigured()) {
    try {
      await updateDoc(doc(db, 'alertas_criticos_parceiros', input.alertaId), {
        status_email: 'registrado_sem_smtp',
        atualizado_em: serverTimestamp(),
      });
    } catch {
      // Documento pode estar sendo criado ou atualizado em paralelo
    }

    return {
      statusEmail: 'registrado_sem_smtp',
      destinatarios,
      message: `Destinatário(s) registrados (${destinatarios.join(
        ', '
      )}). Configure SMTP_HOST, SMTP_USER e SMTP_PASS no servidor para envio externo por SMTP.`,
    };
  }

  try {
    const port = Number(process.env.SMTP_PORT || 587);
    const secure =
      process.env.SMTP_SECURE === 'true' || port === 465;

    const transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST?.trim(),
      port: Number.isFinite(port) ? port : 587,
      secure,
      auth: {
        user: process.env.SMTP_USER?.trim(),
        pass: process.env.SMTP_PASS?.trim(),
      },
    });

    const from =
      process.env.SMTP_FROM?.trim() ||
      `Vortex Pagamentos Alertas <${process.env.SMTP_USER?.trim()}>`;
    const content = buildAlertEmailContent(input);

    await transporter.sendMail({
      from,
      to: destinatarios.join(', '),
      subject: content.subject,
      text: content.text,
      html: content.html,
    });

    try {
      await updateDoc(doc(db, 'alertas_criticos_parceiros', input.alertaId), {
        status_email: 'enviado',
        atualizado_em: serverTimestamp(),
      });
    } catch {
      // Ignora erro secundário de atualização
    }

    return {
      statusEmail: 'enviado',
      destinatarios,
      message: `E-mail de alerta crítico enviado via SMTP para ${destinatarios.join(', ')}.`,
    };
  } catch (error) {
    console.error('Erro ao enviar e-mail SMTP de alerta crítico:', error);
    try {
      await updateDoc(doc(db, 'alertas_criticos_parceiros', input.alertaId), {
        status_email: 'erro',
        atualizado_em: serverTimestamp(),
      });
    } catch {
      // Ignora erro secundário
    }

    return {
      statusEmail: 'erro',
      destinatarios,
      message: 'Falha ao conectar no servidor SMTP configurado para envio do alerta.',
    };
  }
}

/**
 * Avaliação automática disparada no backend após liquidação de webhook (Cielo/Pix)
 * para detectar imediatamente quando um parceiro atinge limite crítico.
 */
export async function avaliarAlertasCriticosServidorPorParceiro(
  codigoParceiroRaw: string
): Promise<void> {
  const codigoParceiro = codigoParceiroRaw.trim().toUpperCase();
  if (!/^PARC-\d{4}$/.test(codigoParceiro)) return;

  const db = getAlertsFirestore();
  const parcSnap = await getDoc(doc(db, 'parceiros_recebedores', codigoParceiro));
  if (!parcSnap.exists()) return;
  const parc = parcSnap.data();
  if (!parc.ativo) return;

  const regraSnap = await getDoc(doc(db, 'regras_alertas_parceiros', codigoParceiro));
  const regra = regraSnap.exists() ? regraSnap.data() : null;
  if (regra && regra.ativo === false) return;

  const limiteSaldo = Number(regra?.limite_saldo_critico ?? DEFAULT_SALDO_CRITICO);
  const limiteVolume = Number(
    regra?.limite_volume_transacoes_critico ?? DEFAULT_VOLUME_CRITICO
  );
  const limiteQtd = Number(regra?.limite_qtd_transacoes_critico ?? DEFAULT_QTD_CRITICA);
  const janelaDias = Number(regra?.janela_dias ?? DEFAULT_JANELA_DIAS);
  const canais = (regra?.canais as AlertChannel) ?? 'ambos';
  const emailsDestino = String(regra?.emails_destino ?? '');

  const trxSnap = await getDocs(
    query(collection(db, 'transacoes'), where('codigo_parceiro', '==', codigoParceiro))
  );

  const agoraMs = Date.now();
  const inicioJanelaMs = agoraMs - janelaDias * 86400000;

  let saldoAtual = 0;
  let volumeJanela = 0;
  let qtdJanela = 0;

  for (const d of trxSnap.docs) {
    const t = d.data();
    if (t.status !== 'aprovada') continue;
    const valor = Number(t.valor ?? 0);
    const valorFinal = Number(t.valor_final ?? valor);
    saldoAtual += valor;

    const dtMs = t.data instanceof Timestamp ? t.data.toDate().getTime() : 0;
    if (dtMs >= inicioJanelaMs) {
      volumeJanela += valorFinal;
      qtdJanela += 1;
    }
  }

  const pctSaldo = limiteSaldo > 0 ? (saldoAtual / limiteSaldo) * 100 : 0;
  const pctVolume = limiteVolume > 0 ? (volumeJanela / limiteVolume) * 100 : 0;
  const pctQtd = limiteQtd > 0 ? (qtdJanela / limiteQtd) * 100 : 0;

  const excedeuSaldo = limiteSaldo > 0 && saldoAtual >= limiteSaldo;
  const excedeuVolume =
    (limiteVolume > 0 && volumeJanela >= limiteVolume) ||
    (limiteQtd > 0 && qtdJanela >= limiteQtd);

  if (!excedeuSaldo && !excedeuVolume) return;

  const tipoGatilho: AlertTriggerType =
    excedeuSaldo && excedeuVolume
      ? 'ambos'
      : excedeuSaldo
        ? 'saldo_critico'
        : 'volume_transacoes';

  const chaveDeduplicacao = `${codigoParceiro}:${tipoGatilho}:${janelaDias}d`;
  const existentesSnap = await getDocs(
    query(
      collection(db, 'alertas_criticos_parceiros'),
      where('chave_deduplicacao', '==', chaveDeduplicacao)
    )
  );
  const jaAtivo = existentesSnap.docs.some((d) => d.data().status === 'ativo');
  if (jaAtivo) return;

  const percentualAtingido = Number(Math.max(pctSaldo, pctVolume, pctQtd).toFixed(1));
  const alertaId = `ALR_${codigoParceiro.replace('-', '')}_${Date.now()}_${crypto
    .randomBytes(2)
    .toString('hex')}`;
  const razaoSocial = String(parc.razao_social ?? codigoParceiro).slice(0, 120);
  const taxaConversaoAtual = Number(parc.taxa_conversao_pontos ?? 1);

  let statusPush: 'nao_aplicavel' | 'enviado_fcm' | 'fila_app' | 'sem_token' | 'erro' =
    canais === 'email' ? 'nao_aplicavel' : 'fila_app';

  if (canais === 'push' || canais === 'ambos') {
    try {
      const pushRes = await dispararPushFcmParaNotificacao({
        alvoTipo: 'admin',
        codigoUsuario: 'admin',
        tipo: 'alerta_critico_parceiro',
        titulo: `Alerta crítico · ${razaoSocial}`.slice(0, 120),
        mensagem: `${codigoParceiro} atingiu ${percentualAtingido.toFixed(
          0
        )}% do limite (${describeTrigger(tipoGatilho)}). Avalie ajuste preventivo de pontos.`,
        transacaoId: '',
        valorFinal: Number(Math.max(saldoAtual, volumeJanela).toFixed(2)),
        pontosAcumulados: qtdJanela,
      });
      statusPush = pushRes.statusFcm;
    } catch {
      statusPush = 'erro';
    }
  }

  const destinatarios = parseEmailRecipients(emailsDestino);

  await setDoc(doc(db, 'alertas_criticos_parceiros', alertaId), {
    id: alertaId,
    chave_deduplicacao: chaveDeduplicacao,
    codigo_parceiro: codigoParceiro,
    razao_social: razaoSocial,
    tipo_gatilho: tipoGatilho,
    severidade: percentualAtingido >= 120 ? 'critico' : 'alerta',
    valor_saldo_atual: Number(saldoAtual.toFixed(2)),
    limite_saldo_configurado: Number(limiteSaldo.toFixed(2)),
    valor_volume_atual: Number(volumeJanela.toFixed(2)),
    limite_volume_configurado: Number(limiteVolume.toFixed(2)),
    qtd_transacoes_atual: Math.round(qtdJanela),
    limite_qtd_configurado: Math.round(limiteQtd),
    janela_dias: janelaDias,
    percentual_atingido: percentualAtingido,
    taxa_conversao_no_momento: taxaConversaoAtual,
    taxa_conversao_ajustada: 0,
    canal_notificacao: canais,
    emails_destino: destinatarios.join(', ').slice(0, 300),
    status_email: canais === 'push' ? 'nao_aplicavel' : 'registrado_sem_smtp',
    status_push: statusPush,
    status: 'ativo',
    acao_preventiva: '',
    tratado_por: '',
    criado_em: serverTimestamp(),
    atualizado_em: serverTimestamp(),
  });

  if (canais === 'email' || canais === 'ambos') {
    await enviarEmailAlertaParceiro({
      alertaId,
      codigoParceiro,
      razaoSocial,
      tipoGatilho,
      valorSaldoAtual: saldoAtual,
      limiteSaldoConfigurado: limiteSaldo,
      valorVolumeAtual: volumeJanela,
      limiteVolumeConfigurado: limiteVolume,
      qtdTransacoesAtual: qtdJanela,
      limiteQtdConfigurado: limiteQtd,
      janelaDias,
      percentualAtingido,
      taxaConversaoAtual,
      emailsDestino: destinatarios.join(', '),
    });
  }
}

export function createAlertsRouter(): Router {
  const router = express.Router();
  const evaluatePartnerRateGuard = createMemoryRateGuard({
    windowMs: 60 * 1000,
    max: 20,
    keyPrefix: 'alerts-eval-partner',
    keyGenerator: (req) => {
      const cod = String((req.body as { codigoParceiro?: unknown })?.codigoParceiro ?? '')
        .trim()
        .toUpperCase()
        .slice(0, 12);
      return `${getClientIp(req)}:${cod || 'none'}`;
    },
    errorMessage: 'Muitas avaliações de alerta para o parceiro. Aguarde um minuto.',
  });

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      smtpConfigured: isSmtpConfigured(),
      defaultRecipients: parseEmailRecipients(),
    });
  });

  router.post('/notify-email', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({
        ok: false,
        error: auth.error || 'Sessão administrativa necessária para disparo de alerta por e-mail.',
      });
      return;
    }

    const body = req.body as Partial<EmailAlertInput>;
    const alertaId = String(body?.alertaId ?? '').trim();
    const codigoParceiro = String(body?.codigoParceiro ?? '').trim().toUpperCase();

    if (
      !/^[a-zA-Z0-9_-]{8,80}$/.test(alertaId) ||
      !/^PARC-\d{4}$/.test(codigoParceiro)
    ) {
      res.status(400).json({
        ok: false,
        error: 'Identificador de alerta ou código do parceiro inválido.',
      });
      return;
    }

    try {
      const db = getAlertsFirestore();
      const [parcSnap, alertaSnap] = await Promise.all([
        getDoc(doc(db, 'parceiros_recebedores', codigoParceiro)),
        getDoc(doc(db, 'alertas_criticos_parceiros', alertaId)),
      ]);

      if (!parcSnap.exists() || !alertaSnap.exists()) {
        res.status(404).json({
          ok: false,
          error: 'Parceiro ou registro de alerta não encontrado no Firestore.',
        });
        return;
      }

      const alertaData = alertaSnap.data();
      if (String(alertaData.codigo_parceiro ?? '') !== codigoParceiro) {
        res.status(400).json({
          ok: false,
          error: 'O alerta informado não corresponde ao parceiro selecionado.',
        });
        return;
      }

      const result = await enviarEmailAlertaParceiro({
        alertaId,
        codigoParceiro,
        razaoSocial: String(alertaData.razao_social ?? body.razaoSocial ?? codigoParceiro),
        tipoGatilho:
          (alertaData.tipo_gatilho as AlertTriggerType) ?? 'volume_transacoes',
        valorSaldoAtual: Number(alertaData.valor_saldo_atual ?? 0),
        limiteSaldoConfigurado: Number(alertaData.limite_saldo_configurado ?? 0),
        valorVolumeAtual: Number(alertaData.valor_volume_atual ?? 0),
        limiteVolumeConfigurado: Number(alertaData.limite_volume_configurado ?? 0),
        qtdTransacoesAtual: Number(alertaData.qtd_transacoes_atual ?? 0),
        limiteQtdConfigurado: Number(alertaData.limite_qtd_configurado ?? 0),
        janelaDias: Number(alertaData.janela_dias ?? 30),
        percentualAtingido: Number(alertaData.percentual_atingido ?? 100),
        taxaConversaoAtual: Number(alertaData.taxa_conversao_no_momento ?? 1),
        emailsDestino:
          typeof body.emailsDestino === 'string' && body.emailsDestino.trim()
            ? body.emailsDestino
            : String(alertaData.emails_destino ?? ''),
      });

      res.json({
        ok: true,
        ...result,
      });
    } catch (error) {
      console.error('Erro na rota /api/alerts/notify-email:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível processar o disparo de e-mail do alerta.',
      });
    }
  });

  router.post('/evaluate-partner', evaluatePartnerRateGuard.middleware, async (req: Request, res: Response) => {
    const body = req.body as { codigoParceiro?: string };
    const codigoParceiro = String(body?.codigoParceiro ?? '')
      .trim()
      .toUpperCase();

    if (!/^PARC-\d{4}$/.test(codigoParceiro)) {
      res.json({ ok: true, skipped: true });
      return;
    }

    try {
      await avaliarAlertasCriticosServidorPorParceiro(codigoParceiro);
      res.json({ ok: true });
    } catch (error) {
      console.warn('Aviso ao avaliar alertas críticos do parceiro:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível avaliar os limites do parceiro.',
      });
    }
  });

  router.post('/notify-partners-group', async (req: Request, res: Response) => {
    const auth = verificarSessaoAdminWebhook(req);
    if (!auth.ok) {
      res.status(401).json({
        ok: false,
        error: auth.error || 'Sessão administrativa necessária para envio em grupo.',
      });
      return;
    }

    const body = req.body as {
      codigosParceiros?: unknown;
      titulo?: unknown;
      mensagem?: unknown;
      canal?: unknown;
      enviadoPor?: unknown;
    };

    const rawCodes = Array.isArray(body?.codigosParceiros)
      ? body.codigosParceiros
      : [];
    const codigosUnicos = Array.from(
      new Set(
        rawCodes
          .map((c) => String(c ?? '').trim().toUpperCase())
          .filter((c) => /^PARC-\d{4}$/.test(c))
      )
    ).slice(0, 200);

    const titulo = String(body?.titulo ?? '').trim().slice(0, 120);
    const mensagem = String(body?.mensagem ?? '').trim().slice(0, 1000);
    const canal: AlertChannel =
      body?.canal === 'email' || body?.canal === 'push' || body?.canal === 'ambos'
        ? body.canal
        : 'ambos';
    const enviadoPor = String(body?.enviadoPor ?? auth.usuario ?? 'admin')
      .trim()
      .slice(0, 60);

    if (codigosUnicos.length === 0) {
      res.status(400).json({
        ok: false,
        error: 'Selecione ao menos um parceiro válido (PARC-XXXX).',
      });
      return;
    }

    if (titulo.length < 3 || mensagem.length < 5) {
      res.status(400).json({
        ok: false,
        error: 'Informe título (mín. 3 caracteres) e mensagem (mín. 5 caracteres).',
      });
      return;
    }

    try {
      const db = getAlertsFirestore();
      const parceirosCarregados: Array<{
        codigo: string;
        razaoSocial: string;
        email: string;
      }> = [];

      // Carrega os dados autoritativos de cada parceiro diretamente do Firestore
      for (let i = 0; i < codigosUnicos.length; i += 20) {
        const chunk = codigosUnicos.slice(i, i + 20);
        const snaps = await Promise.all(
          chunk.map((codigo) => getDoc(doc(db, 'parceiros_recebedores', codigo)))
        );
        for (const snap of snaps) {
          if (!snap.exists()) continue;
          const data = snap.data();
          const email = String(data.email ?? '').trim().toLowerCase();
          parceirosCarregados.push({
            codigo: String(data.codigo_parceiro ?? snap.id),
            razaoSocial: String(data.razao_social ?? snap.id),
            email: EMAIL_REGEX.test(email) ? email : '',
          });
        }
      }

      if (parceirosCarregados.length === 0) {
        res.status(404).json({
          ok: false,
          error: 'Nenhum dos parceiros selecionados foi encontrado no Firestore.',
        });
        return;
      }

      const emailsValidos = Array.from(
        new Set(parceirosCarregados.map((p) => p.email).filter(Boolean))
      );
      const destinatariosResumo = emailsValidos.join(', ').slice(0, 600);

      if (canal === 'push') {
        res.json({
          ok: true,
          statusEmail: 'nao_aplicavel' as AlertEmailStatus,
          destinatarios: emailsValidos,
          destinatariosResumo,
          qtdParceiros: parceirosCarregados.length,
          enviadosCount: 0,
          message: 'Comunicado selecionado apenas para canal Push / Painel.',
        });
        return;
      }

      if (emailsValidos.length === 0) {
        res.json({
          ok: true,
          statusEmail: 'erro' as AlertEmailStatus,
          destinatarios: [],
          destinatariosResumo: '',
          qtdParceiros: parceirosCarregados.length,
          enviadosCount: 0,
          message: 'Os parceiros selecionados não possuem e-mail válido cadastrado.',
        });
        return;
      }

      if (!isSmtpConfigured()) {
        res.json({
          ok: true,
          statusEmail: 'registrado_sem_smtp' as AlertEmailStatus,
          destinatarios: emailsValidos,
          destinatariosResumo,
          qtdParceiros: parceirosCarregados.length,
          enviadosCount: 0,
          message: `${emailsValidos.length} destinatário(s) registrados. Configure SMTP_HOST, SMTP_USER e SMTP_PASS para envio externo de e-mail.`,
        });
        return;
      }

      const port = Number(process.env.SMTP_PORT || 587);
      const secure = process.env.SMTP_SECURE === 'true' || port === 465;
      const transporter = nodemailer.createTransport({
        host: process.env.SMTP_HOST?.trim(),
        port: Number.isFinite(port) ? port : 587,
        secure,
        auth: {
          user: process.env.SMTP_USER?.trim(),
          pass: process.env.SMTP_PASS?.trim(),
        },
      });

      const from =
        process.env.SMTP_FROM?.trim() ||
        `Vortex Pagamentos Parceiros <${process.env.SMTP_USER?.trim()}>`;
      const subject = `[Vortex Parceiros] ${titulo}`;
      const appUrl =
        process.env.APP_URL && process.env.APP_URL !== 'MY_APP_URL'
          ? process.env.APP_URL
          : 'Vortex Pagamentos & VTXMais';

      const buildPartnerEmailHtml = (saudacao: string) =>
        `
        <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; color: #0f172a; max-width: 600px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden; background: #ffffff;">
          <div style="background: #0f172a; color: #ffffff; padding: 20px 24px;">
            <p style="margin: 0 0 6px 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #93c5fd; font-weight: 700;">
              Vortex Pagamentos &amp; VTXMais · Comunicado para Parceiros
            </p>
            <h1 style="margin: 0; font-size: 18px; line-height: 1.3;">${escapeHtml(titulo)}</h1>
          </div>
          <div style="padding: 24px;">
            <p style="margin: 0 0 12px 0; font-size: 14px; color: #334155;">${escapeHtml(saudacao)}</p>
            <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 16px; font-size: 14px; color: #0f172a; line-height: 1.6; white-space: pre-wrap;">${escapeHtml(mensagem)}</div>
            <p style="margin: 18px 0 0 0; font-size: 11px; color: #64748b;">
              Enviado por ${escapeHtml(enviadoPor)} · ${escapeHtml(appUrl)}
            </p>
          </div>
        </div>
      `.trim();

      let enviadosCount = 0;
      if (parceirosCarregados.length <= 25) {
        const elegiveis = parceirosCarregados.filter((p) => Boolean(p.email));
        for (let i = 0; i < elegiveis.length; i += 5) {
          const lote = elegiveis.slice(i, i + 5);
          const results = await Promise.allSettled(
            lote.map((p) => {
              const saudacao = `Olá, equipe ${p.razaoSocial} (${p.codigo}):`;
              return transporter.sendMail({
                from,
                to: p.email,
                subject,
                text: `${saudacao}\n\n${mensagem}\n\nEnviado por: ${enviadoPor} · ${appUrl}`,
                html: buildPartnerEmailHtml(saudacao),
              });
            })
          );
          enviadosCount += results.filter((r) => r.status === 'fulfilled').length;
        }
      } else {
        const saudacaoGrupo = 'Prezado parceiro Vortex Pagamentos & VTXMais:';
        await transporter.sendMail({
          from,
          to: from,
          bcc: emailsValidos.join(', '),
          subject,
          text: `${saudacaoGrupo}\n\n${mensagem}\n\nEnviado por: ${enviadoPor} · ${appUrl}`,
          html: buildPartnerEmailHtml(saudacaoGrupo),
        });
        enviadosCount = emailsValidos.length;
      }

      const statusEmail: AlertEmailStatus = enviadosCount > 0 ? 'enviado' : 'erro';
      res.json({
        ok: true,
        statusEmail,
        destinatarios: emailsValidos,
        destinatariosResumo,
        qtdParceiros: parceirosCarregados.length,
        enviadosCount,
        message:
          statusEmail === 'enviado'
            ? `Comunicado enviado via SMTP para ${enviadosCount} destinatário(s).`
            : 'Falha ao entregar os e-mails no servidor SMTP configurado.',
      });
    } catch (error) {
      console.error('Erro na rota /api/alerts/notify-partners-group:', error);
      res.status(500).json({
        ok: false,
        error: 'Não foi possível processar o envio da notificação em grupo.',
      });
    }
  });

  return router;
}
