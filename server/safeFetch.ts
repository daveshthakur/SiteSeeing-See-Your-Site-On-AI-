import dns from 'node:dns/promises';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import zlib from 'node:zlib';

export const DEFAULT_SAFE_FETCH_MAX_REDIRECTS = 3;
export const DEFAULT_SAFE_FETCH_TIMEOUT_MS = 5000;
export const DEFAULT_SAFE_FETCH_MAX_BYTES = 512 * 1024; // 512 KB

export interface DnsLookupAddress {
  address: string;
  family: number;
}

export type DnsLookupFn = (hostname: string) => Promise<DnsLookupAddress[]>;
export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export interface ResolvedExternalTarget {
  url: URL;
  hostname: string;
  pinnedIp: string;
  family: 4 | 6;
}

export interface PinnedTransportRequest {
  url: URL;
  hostname: string;
  pinnedIp: string;
  family: 4 | 6;
  headers: Record<string, string>;
  signal: AbortSignal;
  maxBytes: number;
  discardBody?: boolean;
  /** Optional early check before streaming response body (e.g., Content-Type allowlist). */
  shouldReadBody?: (status: number, headers: Headers) => boolean;
}

export interface PinnedTransportResponse {
  status: number;
  headers: Headers;
  body: string;
  truncated: boolean;
}

export type PinnedTransportFn = (
  request: PinnedTransportRequest
) => Promise<PinnedTransportResponse>;

export interface SafeFetchDeps {
  dnsLookup?: DnsLookupFn;
  fetchImpl?: FetchFn;
  pinnedTransport?: PinnedTransportFn;
  timeoutMs?: number;
  maxRedirects?: number;
  maxBytes?: number;
}

export interface SafeFetchOptions extends SafeFetchDeps {
  headers?: Record<string, string>;
  allowedContentTypes?: string[];
  /** When true, an empty/missing Content-Type header is rejected instead of accepted. */
  requireContentType?: boolean;
  onDisallowedContentType?: 'throw' | 'empty';
  disallowedContentTypeMessage?: string;
  discardBody?: boolean;
  /** Optional extra check run on the initial URL and on every redirect hop (e.g., domain allowlist). */
  validateHopUrl?: (parsed: URL) => void;
  timeoutMessage?: string;
  fetchFailedMessage?: string;
  upstreamErrorPrefix?: string;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  ok: boolean;
  contentType: string;
  body: string;
  pinnedIp: string;
  truncated: boolean;
}

export class UrlGuardError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, code = 'URL_BLOCKED', statusCode = 400) {
    super(message);
    this.name = 'UrlGuardError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  'localhost.localdomain',
  'ip6-localhost',
  'ip6-loopback',
  'broadcasthost',
  'metadata',
  'metadata.google.internal',
  'metadata.goog',
]);

function parseIpv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function inIpv4Cidr(ipInt: number, base: string, prefixLen: number): boolean {
  const baseInt = parseIpv4ToInt(base);
  if (baseInt === null) return false;
  const mask = prefixLen === 0 ? 0 : (0xffffffff << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (baseInt & mask);
}

/**
 * Checks whether an IPv4 or IPv6 literal is loopback, private, link-local,
 * unspecified, CGNAT, multicast, NAT64, or reserved (including IPv4-mapped IPv6).
 * Fails closed on any unparseable address.
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  const ipType = net.isIP(ip);
  if (ipType === 0) return true;

  if (ipType === 4) {
    const ipInt = parseIpv4ToInt(ip);
    if (ipInt === null) return true;
    return (
      inIpv4Cidr(ipInt, '0.0.0.0', 8) || // Current network / unspecified
      inIpv4Cidr(ipInt, '10.0.0.0', 8) || // RFC1918
      inIpv4Cidr(ipInt, '100.64.0.0', 10) || // Carrier-grade NAT
      inIpv4Cidr(ipInt, '127.0.0.0', 8) || // Loopback
      inIpv4Cidr(ipInt, '169.254.0.0', 16) || // Link-local & cloud metadata (169.254.169.254)
      inIpv4Cidr(ipInt, '172.16.0.0', 12) || // RFC1918
      inIpv4Cidr(ipInt, '192.0.0.0', 24) || // IETF protocol assignments
      inIpv4Cidr(ipInt, '192.0.2.0', 24) || // TEST-NET-1
      inIpv4Cidr(ipInt, '192.168.0.0', 16) || // RFC1918
      inIpv4Cidr(ipInt, '198.18.0.0', 15) || // Benchmarking
      inIpv4Cidr(ipInt, '198.51.100.0', 24) || // TEST-NET-2
      inIpv4Cidr(ipInt, '203.0.113.0', 24) || // TEST-NET-3
      inIpv4Cidr(ipInt, '224.0.0.0', 4) || // Multicast
      inIpv4Cidr(ipInt, '240.0.0.0', 4) // Reserved / broadcast
    );
  }

  // IPv6 checks
  if (ip === '::' || ip === '::1') return true;

  // IPv4-mapped IPv6 in dotted form (e.g. ::ffff:127.0.0.1 or 0:0:0:0:0:ffff:169.254.169.254)
  const mappedDotted = ip.match(/^(?:::ffff:|0:0:0:0:0:ffff:)(\d+\.\d+\.\d+\.\d+)$/i);
  if (mappedDotted) {
    return isPrivateOrReservedIp(mappedDotted[1]);
  }

  // IPv4-mapped IPv6 in hex form (e.g. ::ffff:7f00:1 or ::ffff:a9fe:a9fe)
  const mappedHex = ip.match(/^(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/i);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16);
    const lo = parseInt(mappedHex[2], 16);
    const v4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isPrivateOrReservedIp(v4);
  }

  // NAT64 well-known prefix 64:ff9b::/96 (can embed private IPv4 targets)
  if (ip.startsWith('64:ff9b:')) return true;
  // Discard prefix 100::/64
  if (ip.startsWith('100::')) return true;
  // Documentation prefix 2001:db8::/32
  if (ip.startsWith('2001:db8:')) return true;

  // Expand first hextet for prefix checks: fc00::/7, fe80::/10, fec0::/10, ff00::/8
  const firstGroupRaw = ip.startsWith('::') ? '0' : ip.split(':')[0];
  const firstGroup = parseInt(firstGroupRaw || '0', 16);
  if (!Number.isFinite(firstGroup)) return true;

  if ((firstGroup & 0xfe00) === 0xfc00) return true; // fc00::/7 Unique local
  if ((firstGroup & 0xffc0) === 0xfe80) return true; // fe80::/10 Link-local
  if ((firstGroup & 0xffc0) === 0xfec0) return true; // fec0::/10 Deprecated site-local
  if ((firstGroup & 0xff00) === 0xff00) return true; // ff00::/8 Multicast
  if (firstGroup === 0 && ip.replace(/[:0]/g, '').length === 0) return true; // All-zeros ::

  return false;
}

const defaultDnsLookup: DnsLookupFn = async (hostname: string) => {
  const results = await dns.lookup(hostname, { all: true, verbatim: true });
  return results.map((r) => ({ address: r.address, family: r.family }));
};

/**
 * Validates that a URL uses http: or https:, targets a public hostname,
 * resolves solely to non-private/non-loopback/non-link-local IP addresses,
 * and returns the validated pinned IP + address family to prevent DNS rebinding.
 */
export async function validateAndResolveExternalUrl(
  rawUrl: string,
  deps: Pick<SafeFetchDeps, 'dnsLookup'> = {}
): Promise<ResolvedExternalTarget> {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > 2048 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
    throw new UrlGuardError('Enter a valid public website URL.', 'INVALID_URL', 400);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UrlGuardError('URL could not be parsed.', 'INVALID_URL', 400);
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new UrlGuardError(
      'Only http:// and https:// URLs are allowed.',
      'UNSUPPORTED_SCHEME',
      400
    );
  }

  if (parsed.username || parsed.password) {
    throw new UrlGuardError(
      'URLs with embedded credentials are not allowed.',
      'CREDENTIALS_BLOCKED',
      400
    );
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (!hostname) {
    throw new UrlGuardError('URL must include a hostname.', 'INVALID_HOST', 400);
  }

  if (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.home.arpa')
  ) {
    throw new UrlGuardError(
      'Private or local hostnames cannot be fetched.',
      'PRIVATE_HOST_BLOCKED',
      400
    );
  }

  // Direct IP literal check (covers IPv4, IPv6, and WHATWG-normalized hex/decimal/octal IPv4 literals)
  const ipLiteralFamily = net.isIP(hostname);
  if (ipLiteralFamily !== 0) {
    if (isPrivateOrReservedIp(hostname)) {
      throw new UrlGuardError(
        'Private, loopback, and link-local IP addresses are blocked.',
        'PRIVATE_IP_BLOCKED',
        400
      );
    }
    return {
      url: parsed,
      hostname,
      pinnedIp: hostname,
      family: ipLiteralFamily === 6 ? 6 : 4,
    };
  }

  // Public DNS hostnames must contain a dot
  if (!hostname.includes('.')) {
    throw new UrlGuardError('Hostname must be a valid public domain.', 'INVALID_HOST', 400);
  }

  const lookup = deps.dnsLookup ?? defaultDnsLookup;
  let records: DnsLookupAddress[];
  try {
    records = await lookup(hostname);
  } catch {
    throw new UrlGuardError('Could not resolve that domain name.', 'DNS_LOOKUP_FAILED', 400);
  }

  if (!records || records.length === 0) {
    throw new UrlGuardError('Domain did not resolve to an IP address.', 'DNS_EMPTY', 400);
  }

  // Every returned record must be public — fail closed if any address is private/reserved
  for (const record of records) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new UrlGuardError(
        'Domain resolves to a blocked private, loopback, or link-local IP address.',
        'PRIVATE_IP_BLOCKED',
        400
      );
    }
  }

  const chosen = records[0];
  const detectedFamily = net.isIP(chosen.address);
  const family: 4 | 6 =
    chosen.family === 6 || detectedFamily === 6 ? 6 : 4;

  return {
    url: parsed,
    hostname,
    pinnedIp: chosen.address,
    family,
  };
}

/**
 * Backward-compatible helper that validates an external URL + DNS and returns the parsed URL.
 */
export async function validateExternalUrl(
  rawUrl: string,
  deps: Pick<SafeFetchDeps, 'dnsLookup'> = {}
): Promise<URL> {
  const resolved = await validateAndResolveExternalUrl(rawUrl, deps);
  return resolved.url;
}

function isContentTypeAllowed(
  rawContentType: string,
  allowedContentTypes?: string[],
  requireContentType = false
): boolean {
  if (!allowedContentTypes || allowedContentTypes.length === 0) {
    return true;
  }
  const normalized = rawContentType.trim().toLowerCase();
  if (!normalized) {
    return !requireContentType;
  }
  return allowedContentTypes.some((allowed) => normalized.includes(allowed.toLowerCase()));
}

function nodeHeadersToWebHeaders(rawHeaders: http.IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else {
      headers.set(key, value);
    }
  }
  return headers;
}

function createAbortError(): Error {
  const err = new Error('The operation was aborted.');
  err.name = 'AbortError';
  return err;
}

/**
 * Low-level HTTP/HTTPS transport that pins the TCP/TLS socket to a pre-validated IP address
 * using a custom `lookup` callback while preserving the original `Host` header and TLS SNI
 * (`servername`). Eliminates DNS rebinding TOCTOU between validation and connection.
 */
export function pinnedHttpRequest(
  request: PinnedTransportRequest
): Promise<PinnedTransportResponse> {
  return new Promise((resolve, reject) => {
    const { url, hostname, pinnedIp, family, headers, signal, maxBytes } = request;

    if (signal.aborted) {
      reject(createAbortError());
      return;
    }

    const isHttps = url.protocol === 'https:';
    const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
    const pathWithQuery = `${url.pathname || '/'}${url.search || ''}`;
    const hostHeader = url.port ? `${url.hostname}:${url.port}` : url.hostname;

    // Pin socket connection strictly to the already-validated IP without triggering another DNS lookup
    const pinnedLookup = (
      _host: string,
      options: unknown,
      callback?: unknown
    ): void => {
      const cb = (typeof options === 'function' ? options : callback) as (
        err: NodeJS.ErrnoException | null,
        address: string | Array<{ address: string; family: number }>,
        resolvedFamily?: number
      ) => void;
      const wantsAll =
        typeof options === 'object' &&
        options !== null &&
        Boolean((options as { all?: boolean }).all);
      if (wantsAll) {
        cb(null, [{ address: pinnedIp, family }]);
      } else {
        cb(null, pinnedIp, family);
      }
    };

    const requestHeaders: Record<string, string> = {
      'Accept-Encoding': 'identity',
      ...headers,
      Host: hostHeader,
    };

    let settled = false;
    let activeRes: http.IncomingMessage | null = null;
    let activeStream: NodeJS.ReadableStream | null = null;

    const cleanup = () => {
      signal.removeEventListener('abort', onAbort);
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const succeed = (result: PinnedTransportResponse) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const baseOptions: http.RequestOptions = {
      protocol: url.protocol,
      hostname: url.hostname,
      port,
      path: pathWithQuery,
      method: 'GET',
      headers: requestHeaders,
      agent: false, // Never pool sockets across requests with different pinned IPs
      lookup: pinnedLookup as http.RequestOptions['lookup'],
    };

    const req = isHttps
      ? https.request({
          ...baseOptions,
          servername: net.isIP(hostname) === 0 ? hostname : undefined,
          rejectUnauthorized: true,
        })
      : http.request(baseOptions);

    const onAbort = () => {
      const abortErr = createAbortError();
      req.destroy(abortErr);
      activeRes?.destroy();
      if (activeStream && 'destroy' in activeStream && typeof activeStream.destroy === 'function') {
        (activeStream as NodeJS.ReadableStream & { destroy: () => void }).destroy();
      }
      fail(abortErr);
    };

    signal.addEventListener('abort', onAbort, { once: true });

    req.on('error', (err) => {
      if (signal.aborted) {
        fail(createAbortError());
        return;
      }
      fail(err);
    });

    req.on('response', (res) => {
      activeRes = res;
      const status = res.statusCode ?? 502;
      const webHeaders = nodeHeadersToWebHeaders(res.headers);

      // Skip reading body for redirects, caller-requested discard, or rejected status/content-type
      const shouldRead =
        !request.discardBody &&
        !(status >= 300 && status < 400) &&
        (request.shouldReadBody ? request.shouldReadBody(status, webHeaders) : status >= 200 && status < 300);

      if (!shouldRead) {
        res.resume();
        res.destroy();
        succeed({ status, headers: webHeaders, body: '', truncated: false });
        return;
      }

      // Support servers that force compression despite Accept-Encoding: identity,
      // while capping BOTH raw compressed bytes and decompressed output bytes.
      const encoding = (webHeaders.get('content-encoding') ?? '').toLowerCase().trim();
      let stream: NodeJS.ReadableStream = res;
      let decompressor: zlib.Gunzip | zlib.Inflate | zlib.BrotliDecompress | null = null;
      if (encoding === 'gzip') {
        decompressor = zlib.createGunzip();
        res.pipe(decompressor);
        stream = decompressor;
      } else if (encoding === 'deflate') {
        decompressor = zlib.createInflate();
        res.pipe(decompressor);
        stream = decompressor;
      } else if (encoding === 'br') {
        decompressor = zlib.createBrotliDecompress();
        res.pipe(decompressor);
        stream = decompressor;
      }
      activeStream = stream;

      const chunks: Buffer[] = [];
      let totalBytes = 0;
      let truncated = false;

      const finishBody = () => {
        const combined = Buffer.concat(chunks, totalBytes);
        const body = new TextDecoder('utf-8', { fatal: false }).decode(combined);
        succeed({ status, headers: webHeaders, body, truncated });
      };

      const onStreamError = (err: Error) => {
        if (truncated) {
          finishBody();
          return;
        }
        if (signal.aborted) {
          fail(createAbortError());
          return;
        }
        fail(err);
      };

      if (decompressor) {
        res.on('error', onStreamError);
      }

      stream.on('data', (chunk: Buffer | string) => {
        if (settled) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (buf.byteLength === 0) return;

        if (totalBytes + buf.byteLength > maxBytes) {
          const remaining = maxBytes - totalBytes;
          if (remaining > 0) {
            chunks.push(buf.subarray(0, remaining));
            totalBytes += remaining;
          }
          truncated = true;
          res.destroy();
          decompressor?.destroy();
          finishBody();
          return;
        }

        chunks.push(buf);
        totalBytes += buf.byteLength;
      });

      stream.on('end', () => {
        finishBody();
      });

      stream.on('close', () => {
        if (!settled && truncated) {
          finishBody();
        }
      });

      stream.on('error', onStreamError);
    });

    req.end();
  });
}

async function readWebResponseBodyWithLimit(
  res: Response,
  maxBytes: number
): Promise<{ body: string; truncated: boolean }> {
  if (!res.body) {
    const text = await res.text();
    const buf = Buffer.from(text, 'utf8');
    if (buf.byteLength > maxBytes) {
      return {
        body: new TextDecoder('utf-8', { fatal: false }).decode(buf.subarray(0, maxBytes)),
        truncated: true,
      };
    }
    return { body: text, truncated: false };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      if (total + value.byteLength > maxBytes) {
        const remaining = maxBytes - total;
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          total += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => {});
        break;
      }

      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return {
    body: new TextDecoder('utf-8', { fatal: false }).decode(combined),
    truncated,
  };
}

/**
 * Central SSRF-hardened GET fetcher used by Link Preview and Page Check:
 * - Allows http:// and https:// only, rejects embedded credentials & private hostnames
 * - Resolves DNS and blocks loopback, RFC1918 private, link-local, CGNAT, and cloud metadata IPs
 * - Pins the TCP/TLS socket to the already-validated IP (prevents DNS rebinding TOCTOU)
 * - Re-resolves and re-validates every redirect hop (max 3 hops by default)
 * - Enforces timeout (default 5s), response size cap, and Content-Type allowlist
 */
export async function safeFetch(
  rawUrl: string,
  options: SafeFetchOptions = {}
): Promise<SafeFetchResult> {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SAFE_FETCH_TIMEOUT_MS;
  const maxRedirects = options.maxRedirects ?? DEFAULT_SAFE_FETCH_MAX_REDIRECTS;
  const maxBytes = options.maxBytes ?? DEFAULT_SAFE_FETCH_MAX_BYTES;
  const onDisallowedContentType = options.onDisallowedContentType ?? 'throw';
  const requestHeaders = options.headers ?? {
    Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
    'User-Agent': 'SiteSeeingSafeFetch/1.0 (+https://siteseeing.app)',
  };

  let target = await validateAndResolveExternalUrl(rawUrl, options);
  options.validateHopUrl?.(target.url);

  let redirects = 0;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    while (true) {
      let status: number;
      let headers: Headers;
      let body = '';
      let truncated = false;

      const shouldReadBody = (resStatus: number, resHeaders: Headers): boolean => {
        if (options.discardBody) return false;
        if (resStatus < 200 || resStatus >= 300) return false;
        const ct = resHeaders.get('content-type') ?? '';
        return isContentTypeAllowed(ct, options.allowedContentTypes, options.requireContentType);
      };

      try {
        if (options.fetchImpl) {
          // Test-injected Web Fetch stub path
          const response = await options.fetchImpl(target.url.toString(), {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: requestHeaders,
          });
          status = response.status;
          headers = response.headers;
          if (status >= 300 && status < 400) {
            await response.body?.cancel?.().catch(() => {});
          } else if (shouldReadBody(status, headers)) {
            const read = await readWebResponseBodyWithLimit(response, maxBytes);
            body = read.body;
            truncated = read.truncated;
          } else {
            await response.body?.cancel?.().catch(() => {});
          }
        } else {
          // Production path: real resolved-IP pinned HTTP/HTTPS transport
          const transport = options.pinnedTransport ?? pinnedHttpRequest;
          const response = await transport({
            url: target.url,
            hostname: target.hostname,
            pinnedIp: target.pinnedIp,
            family: target.family,
            headers: requestHeaders,
            signal: controller.signal,
            maxBytes,
            discardBody: options.discardBody,
            shouldReadBody,
          });
          status = response.status;
          headers = response.headers;
          body = response.body;
          truncated = response.truncated;
        }
      } catch (err) {
        if (err instanceof UrlGuardError) {
          throw err;
        }
        if ((err instanceof Error && err.name === 'AbortError') || controller.signal.aborted) {
          throw new UrlGuardError(
            options.timeoutMessage ?? 'Request timed out after 5 seconds.',
            'TIMEOUT',
            504
          );
        }
        throw new UrlGuardError(
          options.fetchFailedMessage ?? 'Could not reach the target website.',
          'FETCH_FAILED',
          502
        );
      }

      if (status >= 300 && status < 400) {
        const location = headers.get('location');
        if (!location) {
          throw new UrlGuardError('Redirect response missing Location header.', 'BAD_REDIRECT', 502);
        }
        if (redirects >= maxRedirects) {
          throw new UrlGuardError(
            `Too many redirects (maximum ${maxRedirects} allowed).`,
            'TOO_MANY_REDIRECTS',
            400
          );
        }

        let resolvedTarget: string;
        try {
          resolvedTarget = new URL(location, target.url).toString();
        } catch {
          throw new UrlGuardError('Redirect target URL is invalid.', 'BAD_REDIRECT', 400);
        }

        // Re-resolve DNS and re-validate every redirect hop (scheme, hostname, private IPs, allowlist)
        target = await validateAndResolveExternalUrl(resolvedTarget, options);
        options.validateHopUrl?.(target.url);
        redirects += 1;
        continue;
      }

      const contentType = (headers.get('content-type') ?? '').toLowerCase();
      const ok = status >= 200 && status < 300;

      if (options.discardBody) {
        return {
          finalUrl: target.url.toString(),
          status,
          ok,
          contentType,
          body: '',
          pinnedIp: target.pinnedIp,
          truncated: false,
        };
      }

      if (!ok) {
        const prefix = options.upstreamErrorPrefix ?? 'Website';
        throw new UrlGuardError(`${prefix} returned HTTP ${status}.`, 'UPSTREAM_HTTP_ERROR', 502);
      }

      if (!isContentTypeAllowed(contentType, options.allowedContentTypes, options.requireContentType)) {
        if (onDisallowedContentType === 'empty') {
          return {
            finalUrl: target.url.toString(),
            status,
            ok,
            contentType,
            body: '',
            pinnedIp: target.pinnedIp,
            truncated: false,
          };
        }
        throw new UrlGuardError(
          options.disallowedContentTypeMessage ?? 'Unsupported response content type.',
          'NON_HTML_CONTENT_TYPE',
          415
        );
      }

      return {
        finalUrl: target.url.toString(),
        status,
        ok,
        contentType,
        body,
        pinnedIp: target.pinnedIp,
        truncated,
      };
    }
  } finally {
    clearTimeout(timer);
  }
}
