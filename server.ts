import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import { createApiApp } from './server/app.ts';
import { runStartupConfigCheck } from './server/geminiConfig.ts';
import { logGeminiConfigReport } from './server/geminiDiagnostics.ts';
import { attachProductionStaticRoutes } from './server/spaStatic.ts';

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

async function startServer() {
  const app = createApiApp();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    attachProductionStaticRoutes(app, distDir);
  }

  const server = http.createServer(app);
  // Layer 1 Slowloris & connection-exhaustion defenses
  server.headersTimeout = 10_000; // 10s max to receive HTTP headers
  server.requestTimeout = 300_000; // 5m ceiling (supports paced multi-item live streaming + retries while closing hung sockets)
  server.keepAliveTimeout = 65_000; // Align safely with Cloud Run / Google Load Balancer keep-alive
  server.maxHeadersCount = 64;

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`SiteSeeing server running on http://localhost:${PORT}`);
    runStartupConfigCheck();
    void logGeminiConfigReport().catch(() => {});
  });

  const shutdown = (signal: string) => {
    console.info(`Received ${signal}; shutting down SiteSeeing server cleanly.`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };

  process.once('SIGTERM', () => shutdown('SIGTERM'));
  process.once('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((error) => {
  console.error('Failed to start SiteSeeing server:', error instanceof Error ? error.message : error);
  process.exit(1);
});
