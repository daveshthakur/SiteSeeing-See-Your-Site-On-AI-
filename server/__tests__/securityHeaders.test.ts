import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { describe, it } from 'node:test';
import { createApiApp } from '../app.ts';
import {
  buildCspHeaderValue,
  CspReportCollector,
  HSTS_HEADER_VALUE,
  PERMISSIONS_POLICY_VALUE,
  SECURE_COOKIE_DEFAULTS,
} from '../securityHeaders.ts';

async function startTestServer(app: http.RequestListener): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('Group G — Browser & Transport Security Headers, Report-Only CSP, and Strict CORS', () => {
  it('emits Report-Only CSP by default, all required security headers, and removes X-Powered-By', async () => {
    const app = createApiApp({
      securityHeadersOptions: { enforceCsp: false },
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);

      // Report-Only active; Enforced header absent
      const reportOnly = res.headers.get('content-security-policy-report-only') ?? '';
      assert.ok(reportOnly.length > 0, 'Expected Content-Security-Policy-Report-Only header');
      assert.equal(res.headers.get('content-security-policy'), null);

      // Verify minimal required directives (no unsafe-inline or unsafe-eval in script-src)
      assert.match(reportOnly, /default-src 'self'/);
      assert.match(reportOnly, /script-src 'self' https:\/\/apis\.google\.com https:\/\/accounts\.google\.com https:\/\/www\.gstatic\.com/);
      assert.doesNotMatch(reportOnly, /script-src[^;]*unsafe-inline/);
      assert.doesNotMatch(reportOnly, /script-src[^;]*unsafe-eval/);
      assert.match(reportOnly, /img-src 'self' https: data: blob:/);
      assert.match(reportOnly, /font-src 'self' https:\/\/fonts\.gstatic\.com data:/);
      assert.match(reportOnly, /object-src 'none'/);
      assert.match(reportOnly, /frame-ancestors 'self'/);
      assert.match(reportOnly, /report-uri \/api\/csp-report/);

      // Transport & browser hardening headers
      assert.equal(res.headers.get('strict-transport-security'), HSTS_HEADER_VALUE);
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
      assert.equal(res.headers.get('permissions-policy'), PERMISSIONS_POLICY_VALUE);
      assert.equal(res.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
      assert.equal(res.headers.get('x-powered-by'), null);
      assert.equal(res.headers.get('x-robots-tag'), null);
    } finally {
      await close();
    }
  });

  it('flips cleanly to enforced Content-Security-Policy when enforceCsp / CSP_ENFORCE=true is enabled', async () => {
    const app = createApiApp({
      securityHeadersOptions: { enforceCsp: true },
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      assert.ok(res.headers.get('content-security-policy'));
      assert.equal(res.headers.get('content-security-policy-report-only'), null);
    } finally {
      await close();
    }
  });

  it('adds X-Robots-Tag: noindex, nofollow on public report paths', async () => {
    const app = createApiApp();
    app.get('/report/:token', (_req, res) => {
      res.status(200).send('ok');
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const pageRes = await fetch(`${baseUrl}/report/sample-token`);
      assert.equal(pageRes.headers.get('x-robots-tag'), 'noindex, nofollow');

      const apiRes = await fetch(`${baseUrl}/api/public/reports/sample-token`);
      assert.equal(apiRes.headers.get('x-robots-tag'), 'noindex, nofollow');
    } finally {
      await close();
    }
  });

  it('enforces strict own-origin CORS (allows own origin, rejects third-party origins with 403)', async () => {
    const app = createApiApp({
      strictCorsOptions: {
        allowedOrigins: ['https://siteseeing.example'],
        allowLocalDevOrigins: false,
      },
    });
    const { baseUrl, close } = await startTestServer(app);
    try {
      // Allowed own origin preflight succeeds and echoes exact origin (never *)
      const allowedPreflight = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://siteseeing.example' },
      });
      assert.equal(allowedPreflight.status, 204);
      assert.equal(
        allowedPreflight.headers.get('access-control-allow-origin'),
        'https://siteseeing.example'
      );

      // Foreign origin preflight rejected with 403 and no ACAO header
      const evilPreflight = await fetch(`${baseUrl}/api/health`, {
        method: 'OPTIONS',
        headers: { Origin: 'https://evil-attacker.example' },
      });
      assert.equal(evilPreflight.status, 403);
      assert.equal(evilPreflight.headers.get('access-control-allow-origin'), null);

      // Foreign origin GET request also rejected with 403
      const evilGet = await fetch(`${baseUrl}/api/health`, {
        headers: { Origin: 'https://evil-attacker.example' },
      });
      assert.equal(evilGet.status, 403);
      assert.equal(evilGet.headers.get('access-control-allow-origin'), null);
    } finally {
      await close();
    }
  });

  it('collects CSP violation reports as directive counts only without storing URLs or user data', async () => {
    const collector = new CspReportCollector();
    const app = createApiApp({ cspReportCollector: collector });
    const { baseUrl, close } = await startTestServer(app);
    try {
      const res1 = await fetch(`${baseUrl}/api/csp-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/csp-report' },
        body: JSON.stringify({
          'csp-report': {
            'document-uri': 'https://siteseeing.example/?token=secret123',
            'violated-directive': 'script-src-elem',
            'effective-directive': 'script-src-elem',
            'blocked-uri': 'inline',
          },
        }),
      });
      assert.equal(res1.status, 204);

      const res2 = await fetch(`${baseUrl}/api/csp-report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/reports+json' },
        body: JSON.stringify([
          {
            type: 'csp-violation',
            body: { effectiveDirective: 'img-src' },
          },
        ]),
      });
      assert.equal(res2.status, 204);

      assert.deepEqual(collector.snapshot(), {
        'script-src-elem': 1,
        'img-src': 1,
      });
    } finally {
      await close();
    }
  });

  it('externalizes theme-init.js from index.html so no inline scripts remain in production HTML', () => {
    const indexHtml = fs.readFileSync(path.resolve(process.cwd(), 'index.html'), 'utf8');
    assert.match(indexHtml, /<script src="\/theme-init\.js"><\/script>/);
    // Ensure no inline <script> blocks without a src attribute remain in index.html
    const scriptTags = indexHtml.match(/<script\b[^>]*>/gi) ?? [];
    for (const tag of scriptTags) {
      assert.match(tag, /\bsrc=/i, `Inline script tag found in index.html: ${tag}`);
    }
    assert.ok(fs.existsSync(path.resolve(process.cwd(), 'public/theme-init.js')));

    // Confirm cookie defaults are hardened if cookies are ever added
    assert.equal(SECURE_COOKIE_DEFAULTS.httpOnly, true);
    assert.equal(SECURE_COOKIE_DEFAULTS.secure, true);
    assert.equal(SECURE_COOKIE_DEFAULTS.sameSite, 'lax');

    // Confirm firebase authDomain from firebase-applet-config.json is included in CSP
    const csp = buildCspHeaderValue();
    assert.match(csp, /nice-agility-3bpf3\.firebaseapp\.com/);
  });
});
