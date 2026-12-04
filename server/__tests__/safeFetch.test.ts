import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, it } from 'node:test';
import {
  isPrivateOrReservedIp,
  pinnedHttpRequest,
  safeFetch,
  UrlGuardError,
  validateAndResolveExternalUrl,
  type DnsLookupFn,
  type PinnedTransportFn,
} from '../safeFetch.ts';
import { safeFetchPageCheckHtml } from '../pageCheckFetch.ts';
import { safeFetchHtml } from '../urlGuard.ts';

const testDns: DnsLookupFn = async (hostname: string) => {
  switch (hostname) {
    case 'private-a.example':
      return [{ address: '10.20.30.40', family: 4 }];
    case 'meta-dns.example':
      return [{ address: '169.254.169.254', family: 4 }];
    case 'mixed-dns.example':
      return [
        { address: '93.184.216.34', family: 4 },
        { address: '192.168.1.5', family: 4 },
      ];
    case 'hop2.example':
      return [{ address: '93.184.216.35', family: 4 }];
    default:
      return [{ address: '93.184.216.34', family: 4 }];
  }
};

describe('safeFetch — central SSRF protection & resolved-IP pinning', () => {
  it('blocks localhost, 127.0.0.1, 169.254.169.254, and decimal/hex IPv4 obfuscation', async () => {
    const blockedUrls = [
      { url: 'http://localhost/admin', code: 'PRIVATE_HOST_BLOCKED' },
      { url: 'https://sub.localhost/secret', code: 'PRIVATE_HOST_BLOCKED' },
      { url: 'http://metadata.google.internal/computeMetadata/v1/', code: 'PRIVATE_HOST_BLOCKED' },
      { url: 'http://127.0.0.1/', code: 'PRIVATE_IP_BLOCKED' },
      { url: 'http://127.0.0.1:3000/api/health', code: 'PRIVATE_IP_BLOCKED' },
      { url: 'http://169.254.169.254/latest/meta-data/', code: 'PRIVATE_IP_BLOCKED' },
      { url: 'http://2130706433/', code: 'PRIVATE_IP_BLOCKED' }, // decimal 127.0.0.1
      { url: 'http://0x7f000001/', code: 'PRIVATE_IP_BLOCKED' }, // hex 127.0.0.1
      { url: 'http://[::1]/', code: 'PRIVATE_IP_BLOCKED' },
      { url: 'http://[::ffff:169.254.169.254]/', code: 'PRIVATE_IP_BLOCKED' },
    ];

    for (const { url, code } of blockedUrls) {
      await assert.rejects(
        () => safeFetch(url, { dnsLookup: testDns }),
        (err: unknown) => err instanceof UrlGuardError && err.code === code,
        `Expected ${url} to fail with ${code}`
      );
    }
  });

  it('blocks non-http schemes and URLs with embedded credentials', async () => {
    for (const bad of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com/file',
      'data:text/html,<script>alert(1)</script>',
      'gopher://127.0.0.1:6379/_INFO',
    ]) {
      await assert.rejects(
        () => safeFetch(bad, { dnsLookup: testDns }),
        (err: unknown) => err instanceof UrlGuardError && err.code === 'UNSUPPORTED_SCHEME'
      );
    }

    await assert.rejects(
      () => safeFetch('https://user:pass@public.example/', { dnsLookup: testDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'CREDENTIALS_BLOCKED'
    );
  });

  it('blocks DNS names resolving to private, link-local, or mixed private/public IPs', async () => {
    for (const host of ['private-a.example', 'meta-dns.example', 'mixed-dns.example']) {
      await assert.rejects(
        () => validateAndResolveExternalUrl(`https://${host}/`, { dnsLookup: testDns }),
        (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
      );
    }
    assert.equal(isPrivateOrReservedIp('64:ff9b::127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('198.51.100.1'), true);
    assert.equal(isPrivateOrReservedIp('203.0.113.10'), true);
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
  });

  it('pins the resolved IP from DNS validation and never re-resolves for the same hop (defeats DNS rebinding)', async () => {
    let lookupCalls = 0;
    const rebindingDns: DnsLookupFn = async () => {
      lookupCalls += 1;
      if (lookupCalls === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      // Simulated DNS rebinding: second lookup returns loopback
      return [{ address: '127.0.0.1', family: 4 }];
    };

    const pinnedIpsSeen: string[] = [];
    const transportSpy: PinnedTransportFn = async (req) => {
      pinnedIpsSeen.push(req.pinnedIp);
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }),
        body: '<html><title>Safe</title></html>',
        truncated: false,
      };
    };

    const result = await safeFetch('https://rebind-test.example/', {
      dnsLookup: rebindingDns,
      pinnedTransport: transportSpy,
      allowedContentTypes: ['text/html'],
    });

    assert.equal(lookupCalls, 1, 'DNS must be resolved once per hop and pinned');
    assert.deepEqual(pinnedIpsSeen, ['93.184.216.34']);
    assert.equal(result.pinnedIp, '93.184.216.34');
    assert.equal(result.body, '<html><title>Safe</title></html>');
  });

  it('re-resolves DNS and blocks redirects to a private IP or a DNS name resolving to a private IP', async () => {
    const redirectToIp: PinnedTransportFn = async (req) => {
      if (req.url.hostname === 'public.example') {
        return {
          status: 302,
          headers: new Headers({ location: 'http://127.0.0.1/internal' }),
          body: '',
          truncated: false,
        };
      }
      throw new Error('Should never connect to redirected private IP');
    };

    await assert.rejects(
      () =>
        safeFetch('https://public.example/start', {
          dnsLookup: testDns,
          pinnedTransport: redirectToIp,
        }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );

    const redirectToPrivateDns: PinnedTransportFn = async (req) => {
      if (req.url.hostname === 'public.example') {
        return {
          status: 301,
          headers: new Headers({ location: 'https://private-a.example/secret' }),
          body: '',
          truncated: false,
        };
      }
      throw new Error('Should never connect to private DNS redirect');
    };

    await assert.rejects(
      () =>
        safeFetch('https://public.example/start', {
          dnsLookup: testDns,
          pinnedTransport: redirectToPrivateDns,
        }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
  });

  it('re-resolves and pins the new IP across valid public redirects and enforces max 3 redirects', async () => {
    const pinnedPerHop: Array<{ host: string; ip: string }> = [];
    const redirectTransport: PinnedTransportFn = async (req) => {
      pinnedPerHop.push({ host: req.hostname, ip: req.pinnedIp });
      if (req.hostname === 'hop1.example') {
        return {
          status: 302,
          headers: new Headers({ location: 'https://hop2.example/final' }),
          body: '',
          truncated: false,
        };
      }
      return {
        status: 200,
        headers: new Headers({ 'content-type': 'text/html' }),
        body: '<p>Reached hop2</p>',
        truncated: false,
      };
    };

    const ok = await safeFetch('https://hop1.example/start', {
      dnsLookup: testDns,
      pinnedTransport: redirectTransport,
      allowedContentTypes: ['text/html'],
    });
    assert.equal(ok.finalUrl, 'https://hop2.example/final');
    assert.equal(ok.pinnedIp, '93.184.216.35');
    assert.deepEqual(pinnedPerHop, [
      { host: 'hop1.example', ip: '93.184.216.34' },
      { host: 'hop2.example', ip: '93.184.216.35' },
    ]);

    // More than 3 redirects is rejected
    let hop = 0;
    const loopTransport: PinnedTransportFn = async () => {
      hop += 1;
      return {
        status: 302,
        headers: new Headers({ location: `https://public.example/step-${hop}` }),
        body: '',
        truncated: false,
      };
    };
    await assert.rejects(
      () =>
        safeFetch('https://public.example/step-0', {
          dnsLookup: testDns,
          pinnedTransport: loopTransport,
          maxRedirects: 3,
        }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'TOO_MANY_REDIRECTS'
    );
  });

  it('enforces content-type allowlist strictly for Page Check and gracefully for Link Preview', async () => {
    const pdfTransport: PinnedTransportFn = async () => ({
      status: 200,
      headers: new Headers({ 'content-type': 'application/pdf' }),
      body: '',
      truncated: false,
    });

    await assert.rejects(
      () =>
        safeFetchPageCheckHtml('https://brand.example/doc.pdf', ['brand.example'], {
          dnsLookup: testDns,
          pinnedTransport: pdfTransport,
        }),
      (err: unknown) =>
        err instanceof UrlGuardError &&
        err.code === 'NON_HTML_CONTENT_TYPE' &&
        err.statusCode === 415
    );

    const preview = await safeFetchHtml('https://brand.example/doc.pdf', {
      dnsLookup: testDns,
      pinnedTransport: pdfTransport,
    });
    assert.equal(preview.html, '');
  });

  it('enforces timeout cleanly with 504 TIMEOUT', async () => {
    const slowTransport: PinnedTransportFn = ({ signal }) =>
      new Promise((_resolve, reject) => {
        signal.addEventListener(
          'abort',
          () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          },
          { once: true }
        );
      });

    await assert.rejects(
      () =>
        safeFetch('https://slow.example/', {
          dnsLookup: testDns,
          pinnedTransport: slowTransport,
          timeoutMs: 40,
        }),
      (err: unknown) =>
        err instanceof UrlGuardError && err.code === 'TIMEOUT' && err.statusCode === 504
    );
  });

  it('pinnedHttpRequest connects directly to the pinned IP without DNS, preserves Host header, enforces byte cap, and handles abort', async () => {
    let seenHostHeader = '';
    const server = http.createServer((req, res) => {
      seenHostHeader = req.headers.host ?? '';
      if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('A'.repeat(32 * 1024));
        return;
      }
      if (req.url === '/stall') {
        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.write('partial');
        // Intentionally never end to test AbortSignal cleanup
        return;
      }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end('<html><title>Pinned OK</title></html>');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const { port } = server.address() as AddressInfo;

    try {
      // 1. Hostname does NOT exist in DNS, yet pinnedHttpRequest connects directly to 127.0.0.1
      const ok = await pinnedHttpRequest({
        url: new URL(`http://nonexistent-pinned-host.invalid:${port}/ok`),
        hostname: 'nonexistent-pinned-host.invalid',
        pinnedIp: '127.0.0.1',
        family: 4,
        headers: { Accept: 'text/html' },
        signal: new AbortController().signal,
        maxBytes: 4096,
      });

      assert.equal(ok.status, 200);
      assert.equal(ok.body, '<html><title>Pinned OK</title></html>');
      assert.equal(ok.truncated, false);
      assert.equal(seenHostHeader, `nonexistent-pinned-host.invalid:${port}`);

      // 2. Real socket byte cap enforcement
      const capped = await pinnedHttpRequest({
        url: new URL(`http://nonexistent-pinned-host.invalid:${port}/large`),
        hostname: 'nonexistent-pinned-host.invalid',
        pinnedIp: '127.0.0.1',
        family: 4,
        headers: { Accept: 'text/html' },
        signal: new AbortController().signal,
        maxBytes: 512,
      });

      assert.equal(capped.status, 200);
      assert.equal(Buffer.byteLength(capped.body, 'utf8'), 512);
      assert.equal(capped.truncated, true);

      // 3. Real socket AbortSignal timeout cleanup
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 50);
      try {
        await assert.rejects(
          () =>
            pinnedHttpRequest({
              url: new URL(`http://nonexistent-pinned-host.invalid:${port}/stall`),
              hostname: 'nonexistent-pinned-host.invalid',
              pinnedIp: '127.0.0.1',
              family: 4,
              headers: { Accept: 'text/html' },
              signal: controller.signal,
              maxBytes: 4096,
            }),
          (err: unknown) => err instanceof Error && err.name === 'AbortError'
        );
      } finally {
        clearTimeout(timer);
      }
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
