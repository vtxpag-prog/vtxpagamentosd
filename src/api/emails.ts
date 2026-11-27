import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response, type Router } from 'express';
import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import { doc, getDoc, getFirestore, Timestamp, type Firestore } from 'firebase/firestore';
import nodemailer from 'nodemailer';
import { escapeHtml, isSmtpConfigured } from './alerts.ts';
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

const DEFAULT_ATTENDANCE_EMAIL = 'vtxpag@gmail.com';
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

let cachedDb: Firestore | null = null;
const sentContactMessageIds = new Map<string, number>();
const sentReceiptCooldown = new Map<string, number>();

function getEmailsFirestore(): Firestore {
  if (cachedDb) return cachedDb;
  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf-8');
  const config = JSON.parse(raw) as FirebaseAppletConfig;

  const appName = 'vortex-emails-api';
  const existing = getApps().find((a) => a.name === appName);
  const app: FirebaseApp = existing ?? initializeApp(config, appName);

  cachedDb = getFirestore(app, config.firestoreDatabaseId);
  return cachedDb;
}

function createSmtpTransporter() {
  const port = Number(process.env.SMTP_PORT || 587);
  const secure = process.env.SMTP_SECURE === 'true' || port === 465;

  return nodemailer.createTransport({
    host: process.env.SMTP_HOST?.trim(),
    port: Number.isFinite(port) ? port : 587,
    secure,
    auth: {
      user: process.env.SMTP_USER?.trim(),
      pass: process.env.SMTP_PASS?.trim(),
    },
  });
}

function formatBRL(value: number): string {
  return value.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

function formatDateBR(raw: unknown): string {
  if (raw instanceof Timestamp) {
    return raw.toDate().toLocaleString('pt-BR');
  }
  if (raw instanceof Date) {
    return raw.toLocaleString('pt-BR');
  }
  return new Date().toLocaleString('pt-BR');
}

function pruneMap(map: Map<string, number>, ttlMs: number, maxEntries = 2000): void {
  const now = Date.now();
  if (map.size <= maxEntries) return;
  for (const [k, ts] of map.entries()) {
    if (now - ts > ttlMs || map.size > maxEntries) {
      map.delete(k);
    }
  }
}

const contactEmailRateGuard = createMemoryRateGuard({
  windowMs: 5 * 60 * 1000,
  max: 10,
  keyPrefix: 'email-contato',
  errorMessage:
    'Muitas mensagens de contato enviadas em sequência. Aguarde alguns minutos e tente novamente.',
});

const receiptEmailRateGuard = createMemoryRateGuard({
  windowMs: 5 * 60 * 1000,
  max: 12,
  keyPrefix: 'email-comprovante',
  errorMessage:
    'Muitas solicitações de reenvio de comprovante. Aguarde alguns minutos e tente novamente.',
});

export function createEmailsRouter(): Router {
  const router = express.Router();

  router.get('/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      smtpConfigured: isSmtpConfigured(),
      destinatarioAtendimento:
        process.env.EMAIL_ATENDIMENTO_VORTEX?.trim() || DEFAULT_ATTENDANCE_EMAIL,
    });
  });

  /**
   * Envia por SMTP a mensagem institucional já persistida em mensagens_contato/{mensagemId}.
   */
  router.post(
    '/contato',
    contactEmailRateGuard.middleware,
    async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mensagemId = String(body.mensagemId ?? '').trim();

    if (!/^MSG-\d{10,16}-\d{3}$/.test(mensagemId)) {
      res.status(400).json({
        ok: false,
        error: 'Identificador de mensagem de contato inválido.',
      });
      return;
    }

    if (sentContactMessageIds.has(mensagemId)) {
      res.json({
        ok: true,
        idempotent: true,
        statusEmail: 'enviado',
        destinatario:
          process.env.EMAIL_ATENDIMENTO_VORTEX?.trim() || DEFAULT_ATTENDANCE_EMAIL,
        message: 'E-mail de contato já encaminhado anteriormente.',
      });
      return;
    }

    try {
      const db = getEmailsFirestore();
      const snap = await getDoc(doc(db, 'mensagens_contato', mensagemId));
      if (!snap.exists()) {
        res.status(404).json({
          ok: false,
          error: `Mensagem ${mensagemId} não encontrada no Firestore.`,
        });
        return;
      }

      const data = snap.data();
      const nome = String(data.nome ?? '').trim().slice(0, 120);
      const email = String(data.email ?? '').trim().toLowerCase().slice(0, 120);
      const telefone = String(data.telefone ?? '').trim().slice(0, 20);
      const mensagem = String(data.mensagem ?? '').trim().slice(0, 2000);
      const destinatario =
        process.env.EMAIL_ATENDIMENTO_VORTEX?.trim() ||
        String(data.destinatario ?? DEFAULT_ATTENDANCE_EMAIL);

      if (!isSmtpConfigured()) {
        res.json({
          ok: true,
          statusEmail: 'registrado_sem_smtp',
          destinatario,
          message:
            'Sua mensagem foi salva no painel de atendimento. O envio automático externo requer configuração de SMTP_HOST, SMTP_USER e SMTP_PASS no servidor.',
        });
        return;
      }

      const transporter = createSmtpTransporter();
      const from =
        process.env.SMTP_FROM?.trim() ||
        `Vortex Pagamentos Atendimento <${process.env.SMTP_USER?.trim()}>`;

      const subject = `[Vortex Atendimento] Nova mensagem de ${nome} (${mensagemId})`;
      const text = [
        'VORTEX PAGAMENTOS & VTXMAIS — NOVO CONTATO PELO SITE',
        `Protocolo: ${mensagemId}`,
        `Nome: ${nome}`,
        `E-mail: ${email}`,
        `Telefone / WhatsApp: ${telefone}`,
        `Data: ${formatDateBR(data.data_envio)}`,
        '',
        'Mensagem:',
        mensagem,
      ].join('\n');

      const html = `
        <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
          <div style="background: #0f172a; color: #ffffff; padding: 18px 24px;">
            <p style="margin: 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #93c5fd;">
              Vortex Pagamentos · Atendimento & Parcerias
            </p>
            <h2 style="margin: 6px 0 0; font-size: 18px;">Nova mensagem recebida (${escapeHtml(mensagemId)})</h2>
          </div>
          <div style="padding: 20px 24px; background: #ffffff;">
            <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
              <tr>
                <td style="padding: 6px 0; color: #64748b; width: 150px;">Nome:</td>
                <td style="padding: 6px 0; font-weight: 600;">${escapeHtml(nome)}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; color: #64748b;">E-mail:</td>
                <td style="padding: 6px 0;">${escapeHtml(email)}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; color: #64748b;">Telefone / WhatsApp:</td>
                <td style="padding: 6px 0;">${escapeHtml(telefone)}</td>
              </tr>
              <tr>
                <td style="padding: 6px 0; color: #64748b;">Data de registro:</td>
                <td style="padding: 6px 0;">${escapeHtml(formatDateBR(data.data_envio))}</td>
              </tr>
            </table>
            <div style="margin-top: 16px; padding: 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; white-space: pre-wrap; font-size: 14px; line-height: 1.5;">${escapeHtml(mensagem)}</div>
          </div>
        </div>
      `;

      await transporter.sendMail({
        from,
        to: destinatario,
        replyTo: EMAIL_REGEX.test(email) ? email : undefined,
        subject,
        text,
        html,
      });

      pruneMap(sentContactMessageIds, 60 * 60 * 1000);
      sentContactMessageIds.set(mensagemId, Date.now());

      res.json({
        ok: true,
        statusEmail: 'enviado',
        destinatario,
        message: `Mensagem encaminhada por e-mail para ${destinatario}.`,
      });
    } catch (error) {
      console.error('Erro ao enviar e-mail SMTP de contato:', error);
      res.status(502).json({
        ok: false,
        statusEmail: 'erro',
        error:
          'Sua mensagem foi registrada no banco, mas houve erro ao encaminhar via servidor SMTP.',
      });
    }
  });

  /**
   * Envia por SMTP o comprovante oficial de uma transação pertencente ao cliente informado.
   */
  router.post(
    '/comprovante',
    receiptEmailRateGuard.middleware,
    async (req: Request, res: Response) => {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const transacaoId = String(body.transacaoId ?? '').trim().toUpperCase();
      const codigoUsuario = String(body.codigoUsuario ?? '').trim().toUpperCase();
      const emailDestino = String(body.emailDestino ?? '')
        .trim()
        .toLowerCase()
        .slice(0, 120);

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
          error: 'Código do cliente inválido (esperado VTX-000001).',
        });
        return;
      }

      if (!EMAIL_REGEX.test(emailDestino)) {
        res.status(400).json({
          ok: false,
          error: 'Informe um endereço de e-mail válido para envio do comprovante.',
        });
        return;
      }

      const cooldownKey = `${transacaoId}:${emailDestino}`;
      const lastSentAt = sentReceiptCooldown.get(cooldownKey) ?? 0;
      if (Date.now() - lastSentAt < 60 * 1000) {
        res.status(429).json({
          ok: false,
          error:
            'Comprovante enviado recentemente para este e-mail. Aguarde 1 minuto antes de reenviar.',
        });
        return;
      }

      try {
        const db = getEmailsFirestore();
        const trxSnap = await getDoc(doc(db, 'transacoes', transacaoId));
        if (!trxSnap.exists()) {
          res.status(404).json({
            ok: false,
            error: `Transação ${transacaoId} não encontrada.`,
          });
          return;
        }

        const trx = trxSnap.data();
        if (String(trx.codigo_usuario ?? '').toUpperCase() !== codigoUsuario) {
          res.status(403).json({
            ok: false,
            error: 'Esta transação não pertence ao código de cliente informado.',
          });
          return;
        }

        let nomeCliente = codigoUsuario;
        try {
          const clienteSnap = await getDoc(doc(db, 'clientes_pagadores', codigoUsuario));
          if (clienteSnap.exists()) {
            nomeCliente = String(clienteSnap.data().nome ?? codigoUsuario);
          }
        } catch {
          // Mantém fallback com código do usuário
        }

        if (!isSmtpConfigured()) {
          res.json({
            ok: true,
            statusEmail: 'registrado_sem_smtp',
            emailDestino,
            message:
              'Solicitação registrada, porém SMTP_HOST, SMTP_USER e SMTP_PASS não estão configurados no servidor. Utilize o botão "Baixar PDF" para obter o comprovante imediatamente.',
          });
          return;
        }

        const statusRaw = String(trx.status ?? 'pendente');
        const statusLabel =
          statusRaw === 'aprovada'
            ? 'Aprovada'
            : statusRaw === 'cancelada'
              ? 'Cancelada'
              : 'Pendente';
        const formaRaw = String(trx.forma_pagamento ?? 'pix');
        const parcelas = Number(trx.parcelas ?? 1);
        const formaLabel =
          formaRaw === 'pix'
            ? 'Pix'
            : formaRaw === 'debito'
              ? 'Cartão de Débito'
              : `Cartão de Crédito (${parcelas}x)`;
        const finalidadeLabel =
          trx.finalidade === 'compra_pontos'
            ? `Compra de Pontos VTXMais (${Number(trx.pontos_comprados ?? 0).toLocaleString('pt-BR')} pts)`
            : 'Pagamento de Produto / Serviço';

        const valorBruto = Number(trx.valor ?? 0);
        const taxaAplicada = Number(trx.taxa_aplicada ?? 0);
        const valorFinal = Number(trx.valor_final ?? 0);
        const nomeParceiro = String(trx.nome_parceiro ?? 'Parceiro Vortex');
        const codigoParceiro = String(trx.codigo_parceiro ?? '');
        const codigoAutorizacao = String(trx.codigo_autorizacao ?? '') || 'Em processamento';
        const dataFormatada = formatDateBR(trx.data);

        const transporter = createSmtpTransporter();
        const from =
          process.env.SMTP_FROM?.trim() ||
          `Vortex Pagamentos <${process.env.SMTP_USER?.trim()}>`;

        const subject = `Comprovante Vortex Pagamentos — Transação ${transacaoId} (${statusLabel})`;
        const text = [
          'VORTEX PAGAMENTOS & VTXMAIS — COMPROVANTE DE TRANSAÇÃO',
          `Transação: ${transacaoId}`,
          `Status: ${statusLabel}`,
          `Cliente: ${nomeCliente} (${codigoUsuario})`,
          `Finalidade: ${finalidadeLabel}`,
          `Recebedor: ${nomeParceiro} (${codigoParceiro})`,
          `Forma de pagamento: ${formaLabel}`,
          `Autorização: ${codigoAutorizacao}`,
          `Data e hora: ${dataFormatada}`,
          `Valor bruto: ${formatBRL(valorBruto)}`,
          `Taxa aplicada: ${formatBRL(taxaAplicada)}`,
          `Valor final: ${formatBRL(valorFinal)}`,
        ].join('\n');

        const html = `
          <div style="font-family: Arial, sans-serif; color: #0f172a; max-width: 640px; margin: 0 auto; border: 1px solid #e2e8f0; border-radius: 12px; overflow: hidden;">
            <div style="background: #0f172a; color: #ffffff; padding: 18px 24px;">
              <p style="margin: 0; font-size: 11px; letter-spacing: 0.08em; text-transform: uppercase; color: #93c5fd;">
                Vortex Pagamentos & VTXMais
              </p>
              <h2 style="margin: 6px 0 0; font-size: 18px;">Comprovante da Transação ${escapeHtml(transacaoId)}</h2>
            </div>
            <div style="padding: 20px 24px; background: #ffffff;">
              <table style="width: 100%; border-collapse: collapse; font-size: 14px;">
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Status:</td>
                  <td style="padding: 6px 0; font-weight: 700;">${escapeHtml(statusLabel)}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Cliente pagador:</td>
                  <td style="padding: 6px 0; font-weight: 600;">${escapeHtml(nomeCliente)} (${escapeHtml(codigoUsuario)})</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Finalidade:</td>
                  <td style="padding: 6px 0;">${escapeHtml(finalidadeLabel)}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Recebedor:</td>
                  <td style="padding: 6px 0;">${escapeHtml(nomeParceiro)} (${escapeHtml(codigoParceiro)})</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Forma de pagamento:</td>
                  <td style="padding: 6px 0;">${escapeHtml(formaLabel)}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Autorização:</td>
                  <td style="padding: 6px 0; font-family: monospace;">${escapeHtml(codigoAutorizacao)}</td>
                </tr>
                <tr>
                  <td style="padding: 6px 0; color: #64748b;">Data e hora:</td>
                  <td style="padding: 6px 0;">${escapeHtml(dataFormatada)}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0 4px; color: #64748b; border-top: 1px solid #e2e8f0;">Valor bruto:</td>
                  <td style="padding: 8px 0 4px; border-top: 1px solid #e2e8f0;">${escapeHtml(formatBRL(valorBruto))}</td>
                </tr>
                <tr>
                  <td style="padding: 4px 0; color: #64748b;">Taxa aplicada:</td>
                  <td style="padding: 4px 0;">${escapeHtml(formatBRL(taxaAplicada))}</td>
                </tr>
                <tr>
                  <td style="padding: 8px 0 0; font-weight: 700;">Valor final:</td>
                  <td style="padding: 8px 0 0; font-weight: 700; color: #1d4ed8; font-size: 16px;">${escapeHtml(formatBRL(valorFinal))}</td>
                </tr>
              </table>
            </div>
          </div>
        `;

        await transporter.sendMail({
          from,
          to: emailDestino,
          subject,
          text,
          html,
        });

        pruneMap(sentReceiptCooldown, 5 * 60 * 1000);
        sentReceiptCooldown.set(cooldownKey, Date.now());

        res.json({
          ok: true,
          statusEmail: 'enviado',
          emailDestino,
          message: `Comprovante da transação ${transacaoId} enviado por e-mail para ${emailDestino}.`,
        });
      } catch (error) {
        console.error('Erro ao enviar comprovante por SMTP:', error);
        res.status(502).json({
          ok: false,
          statusEmail: 'erro',
          error:
            'Não foi possível enviar o comprovante por e-mail via servidor SMTP no momento.',
        });
      }
    }
  );

  return router;
}
