import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApiApp } from '../app.ts';
import { attachProductionStaticRoutes } from '../spaStatic.ts';

async function withServer(
  app: http.RequestListener,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Production Static & SPA Serving Regression Suite (Express 4 + Custom Domain)', () => {
  it('serves /, /about, /app, /signin, /report/:token, static assets, and 404s missing assets cleanly', async () => {
    const tmpDist = fs.mkdtempSync(path.join(os.tmpdir(), 'siteseeing-dist-'));
    fs.mkdirSync(path.join(tmpDist, 'assets'), { recursive: true });
    fs.writeFileSync(
      path.join(tmpDist, 'index.html'),
      '<!doctype html><html><body><div id="root"></div><script src="/theme-init.js"></script></body></html>',
      'utf8'
    );
    fs.writeFileSync(path.join(tmpDist, 'theme-init.js'), '/* theme init */', 'utf8');
    fs.writeFileSync(path.join(tmpDist, 'favicon.svg'), '<svg></svg>', 'utf8');
    fs.writeFileSync(path.join(tmpDist, 'assets', 'index-test123.js'), 'console.log("ok");', 'utf8');
    fs.writeFileSync(path.join(tmpDist, '.secret'), 'should-never-serve', 'utf8');

    const app = createApiApp();
    attachProductionStaticRoutes(app, tmpDist);

    try {
      await withServer(app, async (baseUrl) => {
        // 1. Root path GET / and HEAD / (regression for Express 4 "Cannot GET /")
        const rootRes = await fetch(`${baseUrl}/`, {
          headers: {
            Host: 'siteseeing.ai.studio',
            'X-Forwarded-Proto': 'https',
            // Also verify international Android UA containing "; id-id;" is never falsely blocked
            'User-Agent':
              'Mozilla/5.0 (Linux; U; Android 13; id-id; Pixel 7) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36',
          },
        });
        assert.equal(rootRes.status, 200);
        assert.match(rootRes.headers.get('content-type') ?? '', /text\/html/i);
        assert.equal(rootRes.headers.get('cache-control'), 'no-cache');
        assert.ok(rootRes.headers.get('content-security-policy'), 'Expected enforced CSP');
        const rootHtml = await rootRes.text();
        assert.match(rootHtml, /<div id="root"><\/div>/);

        const headRootRes = await fetch(`${baseUrl}/`, { method: 'HEAD' });
        assert.equal(headRootRes.status, 200);

        // 2. Clean SPA routes (/about, /app, /signin, /report/:token)
        for (const spaPath of ['/about', '/app', '/signin', '/report/sample-token-123']) {
          const res = await fetch(`${baseUrl}${spaPath}`);
          assert.equal(res.status, 200, `Expected 200 on ${spaPath}`);
          assert.match(res.headers.get('content-type') ?? '', /text\/html/i);
          assert.equal(res.headers.get('cache-control'), 'no-cache');
          if (spaPath.startsWith('/report/')) {
            assert.equal(res.headers.get('x-robots-tag'), 'noindex, nofollow');
          }
        }

        // 3. Real built static assets return 200 with proper headers
        const jsAsset = await fetch(`${baseUrl}/assets/index-test123.js`);
        assert.equal(jsAsset.status, 200);
        assert.match(jsAsset.headers.get('content-type') ?? '', /javascript/i);
        assert.match(jsAsset.headers.get('cache-control') ?? '', /immutable/i);

        const themeInit = await fetch(`${baseUrl}/theme-init.js`);
        assert.equal(themeInit.status, 200);

        // 4. Missing static asset returns 404 (not index.html) so portrait fallback & chunk errors work
        const missingPhoto = await fetch(`${baseUrl}/assets/davesh-thakur.webp`);
        assert.equal(missingPhoto.status, 404);
        assert.doesNotMatch(missingPhoto.headers.get('content-type') ?? '', /text\/html/i);

        // 5. Dotfiles remain blocked
        const dotfileRes = await fetch(`${baseUrl}/.secret`);
        assert.ok(dotfileRes.status === 403 || dotfileRes.status === 404);

        // 6. Custom domain same-origin API CORS succeeds, unknown API stays 401/404 JSON
        const healthRes = await fetch(`${baseUrl}/api/health`, {
          headers: {
            'X-Forwarded-Host': 'siteseeing.ai.studio',
            'X-Forwarded-Proto': 'https',
            Origin: 'https://siteseeing.ai.studio',
          },
        });
        assert.equal(healthRes.status, 200);
        assert.equal(
          healthRes.headers.get('access-control-allow-origin'),
          'https://siteseeing.ai.studio'
        );

        const missingApiRes = await fetch(`${baseUrl}/api/does-not-exist`);
        // Unauthenticated /api/* hits requireFirebaseAuth (401) rather than returning index.html
        assert.equal(missingApiRes.status, 401);
        assert.match(missingApiRes.headers.get('content-type') ?? '', /application\/json/i);
      });
    } finally {
      fs.rmSync(tmpDist, { recursive: true, force: true });
    }
  });
});
