import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createApiApp } from './server/app.ts';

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
    app.use(express.static(distDir));
    app.get('/{*path}', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Sightline server running on http://localhost:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error('Failed to start Sightline server:', error instanceof Error ? error.message : error);
  process.exit(1);
});
