import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express, { type Request, type Response } from 'express';
import { createAlertsRouter } from './src/api/alerts.ts';
import { createApiErrorsRouter } from './src/api/apiErrorLogger.ts';
import { createCieloRouter } from './src/api/cielo.ts';
import { createEmailsRouter } from './src/api/emails.ts';
import { createNotificationsRouter } from './src/api/notifications.ts';
import { createPixPspRouter } from './src/api/pixPsp.ts';
import { verificarSessaoAdminWebhook } from './src/api/webhookManager.ts';
import { createWebhooksRouter } from './src/api/webhooks.ts';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  const port = Number(process.env.PORT) || 3000;
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.npm_lifecycle_event === 'start';

  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );

  // Rotas da API Cielo E-Commerce (Cartão de Crédito e Débito)
  app.use('/api/cielo', createCieloRouter());
  // Rotas da API do PSP Pix Dinâmico (geração de QR Code, consulta de status e liquidação)
  app.use('/api/pix', createPixPspRouter());
  // Rotas de Webhooks de pagamento (Cielo E-Commerce & Provedor Pix PSP)
  app.use('/api/webhooks', createWebhooksRouter());
  // Rotas de Monitoramento Centralizado de Erros de API (Cielo & Pix)
  app.use('/api/erros-api', createApiErrorsRouter());
  // Rotas de Notificações Push (Firebase Cloud Messaging)
  app.use('/api/notifications', createNotificationsRouter(verificarSessaoAdminWebhook));
  // Rotas de Alertas Críticos Automáticos de Parceiros (E-mail & Push)
  app.use('/api/alerts', createAlertsRouter());
  // Rotas de E-mail Transacional via SMTP (Contato & Reenvio de Comprovante)
  app.use('/api/emails', createEmailsRouter());

  // Garante resposta JSON para rotas /api/* desconhecidas
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      ok: false,
      error: 'Endpoint de API não encontrado.',
    });
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');

    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      if (fs.existsSync(indexHtmlPath)) {
        res.sendFile(indexHtmlPath);
      } else {
        res.status(503).send('Build de produção ainda não gerado. Execute npm run build.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `Servidor Vortex Pagamentos & Webhooks ativo em http://0.0.0.0:${port} (${
        isProduction ? 'produção' : 'desenvolvimento'
      })`
    );
  });
}

void startServer();
