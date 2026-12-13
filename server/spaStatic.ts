import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';

const STATIC_ASSET_EXT_REGEX =
  /\.(?:js|mjs|cjs|css|map|png|jpe?g|gif|webp|avif|svg|ico|woff2?|ttf|eot|otf|json|xml|txt|webmanifest|pdf|mp4|webm)$/i;

/**
 * Returns true if a request path looks like a static asset (e.g. /assets/* or a known
 * file extension) that should return 404 when missing instead of falling back to index.html.
 */
export function isLikelyStaticAssetPath(pathname: string): boolean {
  if (!pathname || pathname === '/') return false;
  if (pathname.startsWith('/assets/')) return true;
  return STATIC_ASSET_EXT_REGEX.test(pathname);
}

/**
 * Mounts production static asset serving and Express-version-agnostic SPA fallback
 * (works identically on Express 4 and Express 5, avoiding path-to-regexp wildcard drift).
 *
 * - Serves built files from `distDir` with `dotfiles: 'deny'`
 * - Sets immutable caching for hashed `/assets/*` bundles and `no-cache` for `index.html`
 * - Returns clean 404 for missing static asset files (so img fallbacks & chunk errors behave honestly)
 * - Serves `index.html` for `/`, `/about`, `/app`, `/signin`, `/report/:token`, and SPA deep links
 */
export function attachProductionStaticRoutes(app: Express, distDir: string): void {
  const resolvedDistDir = path.resolve(distDir);
  const indexHtmlPath = path.join(resolvedDistDir, 'index.html');

  // Explicitly deny any hidden dotfile path segment before static lookup or SPA fallback
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (/(?:^|\/)\.[^/]+/.test(req.path)) {
      res.status(403).type('text/plain').send('Forbidden');
      return;
    }
    next();
  });

  app.use(
    express.static(resolvedDistDir, {
      dotfiles: 'deny',
      index: false,
      maxAge: '1d',
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        } else if (path.basename(filePath) === 'index.html') {
          res.setHeader('Cache-Control', 'no-cache');
        }
      },
    })
  );

  // Express-4 & Express-5 compatible SPA fallback middleware (no fragile wildcard syntax)
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      next();
      return;
    }

    if (req.path === '/api' || req.path.startsWith('/api/')) {
      next();
      return;
    }

    if (isLikelyStaticAssetPath(req.path)) {
      res.status(404).type('text/plain').send('Not found');
      return;
    }

    if (!fs.existsSync(indexHtmlPath)) {
      res.status(503).type('text/plain').send('Application build is temporarily unavailable.');
      return;
    }

    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(indexHtmlPath, (err) => {
      if (err && !res.headersSent) {
        res.status(500).type('text/plain').send('Unable to load application.');
      }
    });
  });
}
