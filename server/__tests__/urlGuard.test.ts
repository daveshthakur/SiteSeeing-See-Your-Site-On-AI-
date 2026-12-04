import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isPrivateOrReservedIp,
  parseSafeLinkMetadata,
  safeFetchHtml,
  UrlGuardError,
  validateExternalUrl,
  type DnsLookupFn,
  type FetchFn,
} from '../urlGuard.ts';

const publicDns: DnsLookupFn = async (hostname: string) => {
  if (hostname === 'evil-private.example') {
    return [{ address: '10.0.0.42', family: 4 }];
  }
  if (hostname === 'rebind-meta.example') {
    return [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 },
    ];
  }
  return [{ address: '93.184.216.34', family: 4 }];
};

describe('urlGuard — SSRF protection & metadata sanitization', () => {
  it('blocks localhost URLs', async () => {
    await assert.rejects(
      () => validateExternalUrl('http://localhost:3000/api/health', { dnsLookup: publicDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_HOST_BLOCKED'
    );
    await assert.rejects(
      () => validateExternalUrl('https://sub.localhost/secret', { dnsLookup: publicDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_HOST_BLOCKED'
    );
  });

  it('blocks 127.0.0.1 loopback URLs', async () => {
    await assert.rejects(
      () => validateExternalUrl('http://127.0.0.1/admin', { dnsLookup: publicDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
    await assert.rejects(
      () => validateExternalUrl('http://127.0.0.1:8080/', { dnsLookup: publicDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
  });

  it('blocks cloud metadata link-local IP 169.254.169.254', async () => {
    await assert.rejects(
      () =>
        validateExternalUrl('http://169.254.169.254/latest/meta-data/', {
          dnsLookup: publicDns,
        }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
  });

  it('blocks private RFC1918, IPv6 loopback/ULA, and IPv4-mapped IPv6 addresses', () => {
    assert.equal(isPrivateOrReservedIp('10.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('172.16.0.1'), true);
    assert.equal(isPrivateOrReservedIp('192.168.1.10'), true);
    assert.equal(isPrivateOrReservedIp('169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('::1'), true);
    assert.equal(isPrivateOrReservedIp('fc00::1'), true);
    assert.equal(isPrivateOrReservedIp('fd12:3456::1'), true);
    assert.equal(isPrivateOrReservedIp('fe80::1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:127.0.0.1'), true);
    assert.equal(isPrivateOrReservedIp('::ffff:169.254.169.254'), true);
    assert.equal(isPrivateOrReservedIp('93.184.216.34'), false);
    assert.equal(isPrivateOrReservedIp('2606:2800:220:1:248:1893:25c8:1946'), false);
  });

  it('blocks domains whose DNS resolves to a private or link-local IP', async () => {
    await assert.rejects(
      () => validateExternalUrl('https://evil-private.example/', { dnsLookup: publicDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
    await assert.rejects(
      () => validateExternalUrl('https://rebind-meta.example/', { dnsLookup: publicDns }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
  });

  it('blocks non-http schemes (file, javascript, ftp, data)', async () => {
    for (const bad of [
      'file:///etc/passwd',
      'javascript:alert(1)',
      'ftp://example.com/file.txt',
      'data:text/html,<script>alert(1)</script>',
    ]) {
      await assert.rejects(
        () => validateExternalUrl(bad, { dnsLookup: publicDns }),
        (err: unknown) => err instanceof UrlGuardError && err.code === 'UNSUPPORTED_SCHEME'
      );
    }
  });

  it('re-validates redirects and blocks a redirect to a private IP', async () => {
    const fetchStub: FetchFn = async (url) => {
      if (url === 'https://public.example/go') {
        return new Response(null, {
          status: 302,
          headers: { location: 'http://169.254.169.254/latest/meta-data/' },
        });
      }
      throw new Error(`Unexpected fetch to blocked target: ${url}`);
    };

    await assert.rejects(
      () =>
        safeFetchHtml('https://public.example/go', {
          dnsLookup: publicDns,
          fetchImpl: fetchStub,
        }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'PRIVATE_IP_BLOCKED'
    );
  });

  it('blocks redirect chains deeper than 3 hops', async () => {
    let hops = 0;
    const fetchStub: FetchFn = async () => {
      hops += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `https://public.example/hop-${hops}` },
      });
    };

    await assert.rejects(
      () =>
        safeFetchHtml('https://public.example/start', {
          dnsLookup: publicDns,
          fetchImpl: fetchStub,
        }),
      (err: unknown) => err instanceof UrlGuardError && err.code === 'TOO_MANY_REDIRECTS'
    );
  });

  it('allows a normal public URL and extracts sanitized metadata with https-only images', async () => {
    const sampleHtml = `<!doctype html>
      <html>
        <head>
          <title>Fallback Title</title>
          <meta property="og:title" content="Northstar &amp; Co — <b>Cloud Ledger</b>" />
          <meta property="og:description" content="Fast multi-entity accounting &amp; audit trails." />
          <meta property="og:image" content="http://insecure.example/banner.png" />
          <meta name="twitter:image" content="https://cdn.northstar.example/card.jpg" />
          <link rel="icon" href="/assets/icon.png" />
        </head>
        <body>Hello</body>
      </html>`;

    const fetchStub: FetchFn = async (url) => {
      if (url === 'https://northstar.example/') {
        return new Response(sampleHtml, {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    };

    const { finalUrl, html } = await safeFetchHtml('https://northstar.example/', {
      dnsLookup: publicDns,
      fetchImpl: fetchStub,
    });
    const meta = parseSafeLinkMetadata(html, finalUrl);

    assert.equal(meta.domain, 'northstar.example');
    assert.equal(meta.title, 'Northstar & Co — Cloud Ledger');
    assert.equal(meta.description, 'Fast multi-entity accounting & audit trails.');
    // http:// og:image is rejected; falls back to https:// twitter:image
    assert.equal(meta.image, 'https://cdn.northstar.example/card.jpg');
    assert.equal(meta.favicon, 'https://northstar.example/assets/icon.png');
  });
});
