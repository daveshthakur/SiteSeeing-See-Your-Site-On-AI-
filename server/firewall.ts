import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { extractClientIp } from './rateLimiter.ts';
import { logSecurityEvent } from './securityLog.ts';

export interface FirewallOptions {
  now?: () => number;
  maxTrackedIps?: number;
  maxUrlLength?: number;
  maxQueryParams?: number;
  maxHeaderCount?: number;
  maxHeaderBytes?: number;
  /** Number of malicious probes in the strike window before an automatic IP ban triggers (default: 2). */
  banStrikeThreshold?: number;
  /** Rolling window in ms for counting malicious probe strikes (default: 30 minutes). */
  strikeWindowMs?: number;
  /** Escalating ban durations in ms for 1st, 2nd, and 3rd+ bans (default: 15m -> 1h -> 24h). */
  banDurationsMs?: [number, number, number];
  /** Routes exempted from strict application/json Content-Type enforcement (e.g. /api/csp-report). */
  contentTypeExemptPaths?: string[];
}

export interface WafInspectResult {
  allowed: boolean;
  ruleId?: string;
  statusCode?: number;
  code?: string;
  message?: string;
  severity?: 'high' | 'medium';
}

interface IpBanState {
  bannedUntilMs: number;
  banCount: number;
}

const ALLOWED_HTTP_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH']);

// High-confidence automated vulnerability scanner & exploit path probes
const BLOCKED_PATH_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  {
    id: 'WAF_DOTFILE_PROBE',
    regex:
      /(?:^|\/)\.(?:env(?:\.[a-z0-9_-]+)?|git(?:\/|$)|svn(?:\/|$)|hg(?:\/|$)|htaccess|htpasswd|aws|ssh|dockerignore|npmrc|ds_store|bash_history|data(?:\/|$))/i,
  },
  {
    id: 'WAF_CMS_ADMIN_PROBE',
    regex:
      /(?:^|\/)(?:wp-admin|wp-login|wp-content|wp-includes|xmlrpc\.php|phpmyadmin|pma|adminer|cgi-bin|server-status|server-info|actuator(?:\/|$)|solr\/admin|vendor\/phpunit|eval-stdin\.php|owa\/auth|autodiscover\/autodiscover\.xml)/i,
  },
  {
    id: 'WAF_DANGEROUS_EXT_PROBE',
    regex: /\.(?:php\d?|phtml|asp|aspx|jsp|jspx|cgi|pl|sh|bash|bat|cmd|exe|dll|bak|old|orig|swp|sql|sqlite|dump|tar\.gz|tgz|zip|7z|rar|pem|key|crt|pfx)(?:$|[/?#])/i,
  },
  {
    id: 'WAF_SYSTEM_FILE_PROBE',
    regex: /(?:\/etc\/(?:passwd|shadow|hosts|group)|\/proc\/self|\/windows\/win\.ini|boot\.ini)/i,
  },
];

// Path traversal & null-byte smuggling patterns (checked on raw + decoded URL)
const TRAVERSAL_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  { id: 'WAF_NULL_BYTE', regex: /%00|\u0000/i },
  {
    id: 'WAF_PATH_TRAVERSAL',
    regex: /(?:^|[/?&=])(?:\.\.[/\\]|%2e%2e(?:%2f|%5c|[/\\])|\.\.%2f|\.\.%5c)/i,
  },
];

// Exploit payload patterns in URL path, query string, or attacker-controlled request headers
const INJECTION_PATTERNS: Array<{ id: string; regex: RegExp }> = [
  { id: 'WAF_JNDI_PROBE', regex: /\$\{\s*(?:jndi|env|sys|java|lower|upper)\s*:/i },
  {
    id: 'WAF_QUERY_XSS',
    regex: /(?:<\s*script\b|<\s*iframe\b|<\s*svg\b[^>]*on[a-z]+\s*=|\bjavascript\s*:|\bvbscript\s*:|\bon(?:error|load|mouseover|focus)\s*=)/i,
  },
  {
    id: 'WAF_QUERY_SQLI',
    regex:
      /(?:\bunion\s+(?:all\s+)?select\b|;\s*(?:drop|delete|truncate|alter|insert|exec|execute)\s+|\b(?:sleep|benchmark|waitfor\s+delay)\s*\(|'\s*(?:or|and)\s*['"]?\d+['"]?\s*=\s*['"]?\d+)/i,
  },
  {
    id: 'WAF_QUERY_CMDI',
    regex:
      /(?:(?:;|\|\||&&|\|)\s*(?:cat|ls|id|whoami|uname|wget|curl|nc|ncat|bash|sh|zsh|python\d?|perl|ruby|powershell|cmd)\b|\$\(\s*(?:cat|ls|id|whoami|wget|curl|sh|bash)\b)/i,
  },
];

function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function evictOldestIfNeeded<K, V>(map: Map<K, V>, maxEntries: number): void {
  if (map.size < maxEntries) return;
  const oldest = map.keys().next().value;
  if (oldest !== undefined) {
    map.delete(oldest);
  }
}

function extractRawPathAndQuery(req: Request): { rawUrl: string; pathname: string; query: string } {
  const rawUrl = req.originalUrl || req.url || '/';
  const qIdx = rawUrl.indexOf('?');
  const pathname = qIdx >= 0 ? rawUrl.slice(0, qIdx) : rawUrl;
  const query = qIdx >= 0 ? rawUrl.slice(qIdx + 1) : '';
  return { rawUrl, pathname, query };
}

/**
 * Layer-7 Application Firewall (WAF) with signature-based exploit/scanner blocking,
 * strict HTTP method & JSON Content-Type validation, and escalating automatic IP bans.
 */
export class ApplicationFirewall {
  private readonly nowFn: () => number;
  private readonly maxTrackedIps: number;
  private readonly maxUrlLength: number;
  private readonly maxQueryParams: number;
  private readonly maxHeaderCount: number;
  private readonly maxHeaderBytes: number;
  private readonly banStrikeThreshold: number;
  private readonly strikeWindowMs: number;
  private readonly banDurationsMs: [number, number, number];
  private readonly contentTypeExemptPaths: Set<string>;

  private readonly strikesByIp = new Map<string, number[]>();
  private readonly bansByIp = new Map<string, IpBanState>();

  constructor(options: FirewallOptions = {}) {
    this.nowFn = options.now ?? (() => Date.now());
    this.maxTrackedIps = options.maxTrackedIps ?? 5000;
    this.maxUrlLength = options.maxUrlLength ?? 2500;
    this.maxQueryParams = options.maxQueryParams ?? 25;
    this.maxHeaderCount = options.maxHeaderCount ?? 60;
    this.maxHeaderBytes = options.maxHeaderBytes ?? 16_384;
    this.banStrikeThreshold = options.banStrikeThreshold ?? 2;
    this.strikeWindowMs = options.strikeWindowMs ?? 30 * 60_000;
    this.banDurationsMs = options.banDurationsMs ?? [
      15 * 60_000, // 1st ban: 15 minutes
      60 * 60_000, // 2nd ban: 1 hour
      24 * 60 * 60_000, // 3rd+ ban: 24 hours
    ];
    this.contentTypeExemptPaths = new Set(options.contentTypeExemptPaths ?? ['/api/csp-report']);
  }

  getActiveBan(ip: string, nowMs = this.nowFn()): { banned: boolean; retryAfterSec: number; banCount: number } {
    const state = this.bansByIp.get(ip);
    if (!state) return { banned: false, retryAfterSec: 0, banCount: 0 };
    if (nowMs >= state.bannedUntilMs) {
      // Ban expired; retain banCount briefly by pruning only when LRU evicts or explicitly reset
      return { banned: false, retryAfterSec: 0, banCount: state.banCount };
    }
    const retryAfterSec = Math.max(1, Math.ceil((state.bannedUntilMs - nowMs) / 1000));
    return { banned: true, retryAfterSec, banCount: state.banCount };
  }

  recordMaliciousProbe(ip: string, nowMs = this.nowFn()): {
    strikes: number;
    bannedNow: boolean;
    retryAfterSec: number;
    banLevel: number;
  } {
    const cutoff = nowMs - this.strikeWindowMs;
    const recent = (this.strikesByIp.get(ip) ?? []).filter((ts) => ts > cutoff);
    recent.push(nowMs);

    if (!this.strikesByIp.has(ip)) {
      evictOldestIfNeeded(this.strikesByIp, this.maxTrackedIps);
    }
    this.strikesByIp.set(ip, recent);

    if (recent.length >= this.banStrikeThreshold) {
      const prevBan = this.bansByIp.get(ip);
      const nextBanCount = (prevBan?.banCount ?? 0) + 1;
      const durationIdx = Math.min(nextBanCount - 1, this.banDurationsMs.length - 1);
      const durationMs = this.banDurationsMs[durationIdx];

      if (!this.bansByIp.has(ip)) {
        evictOldestIfNeeded(this.bansByIp, this.maxTrackedIps);
      }
      this.bansByIp.set(ip, {
        bannedUntilMs: nowMs + durationMs,
        banCount: nextBanCount,
      });
      this.strikesByIp.delete(ip);

      return {
        strikes: recent.length,
        bannedNow: true,
        retryAfterSec: Math.max(1, Math.ceil(durationMs / 1000)),
        banLevel: nextBanCount,
      };
    }

    return {
      strikes: recent.length,
      bannedNow: false,
      retryAfterSec: 0,
      banLevel: this.bansByIp.get(ip)?.banCount ?? 0,
    };
  }

  inspectRequest(req: Request): WafInspectResult {
    // 1. Strict HTTP method allowlist
    const method = (req.method || 'GET').toUpperCase();
    if (!ALLOWED_HTTP_METHODS.has(method)) {
      return {
        allowed: false,
        ruleId: 'WAF_METHOD_NOT_ALLOWED',
        statusCode: 405,
        code: 'METHOD_NOT_ALLOWED',
        message: 'HTTP method is not allowed.',
        severity: 'medium',
      };
    }

    // 2. URL length & query parameter count bounds
    const { rawUrl, pathname, query } = extractRawPathAndQuery(req);
    if (rawUrl.length > this.maxUrlLength) {
      return {
        allowed: false,
        ruleId: 'WAF_URI_TOO_LONG',
        statusCode: 414,
        code: 'URI_TOO_LONG',
        message: 'Request URL exceeds the maximum allowed length.',
        severity: 'medium',
      };
    }

    if (query) {
      const paramCount = query.split('&').filter(Boolean).length;
      if (paramCount > this.maxQueryParams) {
        return {
          allowed: false,
          ruleId: 'WAF_TOO_MANY_QUERY_PARAMS',
          statusCode: 400,
          code: 'TOO_MANY_QUERY_PARAMS',
          message: 'Request contains too many query parameters.',
          severity: 'medium',
        };
      }
    }

    // 3. Header count & individual header byte bounds
    const headerEntries = Object.entries(req.headers);
    if (headerEntries.length > this.maxHeaderCount) {
      return {
        allowed: false,
        ruleId: 'WAF_TOO_MANY_HEADERS',
        statusCode: 431,
        code: 'REQUEST_HEADER_FIELDS_TOO_LARGE',
        message: 'Request contains too many HTTP headers.',
        severity: 'medium',
      };
    }
    for (const [, val] of headerEntries) {
      const combined = Array.isArray(val) ? val.join(', ') : (val ?? '');
      if (Buffer.byteLength(combined, 'utf8') > this.maxHeaderBytes) {
        return {
          allowed: false,
          ruleId: 'WAF_HEADER_TOO_LARGE',
          statusCode: 431,
          code: 'REQUEST_HEADER_FIELDS_TOO_LARGE',
          message: 'An HTTP request header exceeds the maximum allowed size.',
          severity: 'medium',
        };
      }
    }

    // 4. Raw + decoded traversal, null-byte, and scanner path probes
    const decodedPath = safeDecode(pathname);
    const doubleDecodedPath = safeDecode(decodedPath);
    const decodedQuery = safeDecode(query);
    const doubleDecodedQuery = safeDecode(decodedQuery);

    for (const candidate of [rawUrl, decodedPath, doubleDecodedPath, decodedQuery, doubleDecodedQuery]) {
      for (const rule of TRAVERSAL_PATTERNS) {
        if (rule.regex.test(candidate)) {
          return {
            allowed: false,
            ruleId: rule.id,
            statusCode: 403,
            code: 'WAF_BLOCKED',
            message: 'Request blocked by security policy.',
            severity: 'high',
          };
        }
      }
    }

    for (const pathCandidate of [pathname, decodedPath, doubleDecodedPath]) {
      for (const rule of BLOCKED_PATH_PATTERNS) {
        if (rule.regex.test(pathCandidate)) {
          return {
            allowed: false,
            ruleId: rule.id,
            statusCode: 403,
            code: 'WAF_BLOCKED',
            message: 'Request blocked by security policy.',
            severity: 'high',
          };
        }
      }
    }

    // 5. Exploit injection probes in URL path & query string, plus JNDI probes in key headers
    const urlInjectionTargets = [
      pathname,
      decodedPath,
      query,
      decodedQuery,
      doubleDecodedQuery,
    ];

    for (const target of urlInjectionTargets) {
      if (!target) continue;
      for (const rule of INJECTION_PATTERNS) {
        if (rule.regex.test(target)) {
          return {
            allowed: false,
            ruleId: rule.id,
            statusCode: 403,
            code: 'WAF_BLOCKED',
            message: 'Request blocked by security policy.',
            severity: 'high',
          };
        }
      }
    }

    const headerTargets = [
      req.get('user-agent') ?? '',
      req.get('referer') ?? '',
      req.get('x-forwarded-host') ?? '',
    ].filter(Boolean);

    const jndiRule = INJECTION_PATTERNS[0];
    for (const headerVal of headerTargets) {
      if (jndiRule && jndiRule.regex.test(headerVal)) {
        return {
          allowed: false,
          ruleId: jndiRule.id,
          statusCode: 403,
          code: 'WAF_BLOCKED',
          message: 'Request blocked by security policy.',
          severity: 'high',
        };
      }
    }

    // 6. Strict Content-Type: application/json enforcement on /api/* write routes
    if (
      WRITE_METHODS.has(method) &&
      pathname.startsWith('/api/') &&
      !this.contentTypeExemptPaths.has(pathname)
    ) {
      const contentType = (req.get('content-type') ?? '').trim().toLowerCase();
      const contentLength = Number(req.get('content-length') ?? '0');
      const hasTransferEncoding = Boolean(req.get('transfer-encoding'));
      const hasPayload =
        (Number.isFinite(contentLength) && contentLength > 0) || hasTransferEncoding;

      const isJsonContentType =
        contentType === 'application/json' ||
        contentType.startsWith('application/json;') ||
        /^application\/[a-z0-9.+-]+\+json(?:;|$)/.test(contentType);

      if ((contentType && !isJsonContentType) || (hasPayload && !isJsonContentType)) {
        return {
          allowed: false,
          ruleId: 'WAF_INVALID_CONTENT_TYPE',
          statusCode: 415,
          code: 'UNSUPPORTED_MEDIA_TYPE',
          message: 'API write requests must use Content-Type: application/json.',
          severity: 'medium',
        };
      }
    }

    return { allowed: true };
  }

  middleware(): RequestHandler {
    return (req: Request, res: Response, next: NextFunction): void => {
      const nowMs = this.nowFn();
      const ip = extractClientIp(req);

      // 1. Immediately reject actively banned IPs before doing any further work
      const activeBan = this.getActiveBan(ip, nowMs);
      if (activeBan.banned) {
        logSecurityEvent('ip_banned', {
          code: 'WAF_IP_BANNED',
          status: 403,
          route: req.path,
        });
        res.setHeader('Retry-After', String(activeBan.retryAfterSec));
        res.status(403).json({
          error: 'Access temporarily blocked due to suspicious activity.',
          code: 'WAF_IP_BANNED',
          retryAfterSec: activeBan.retryAfterSec,
        });
        return;
      }

      // 2. Run Layer-7 signature & structural inspection
      const result = this.inspectRequest(req);
      if (!result.allowed) {
        const status = result.statusCode ?? 403;
        const code = result.code ?? 'WAF_BLOCKED';

        if (result.severity === 'high') {
          const strike = this.recordMaliciousProbe(ip, nowMs);
          if (strike.bannedNow) {
            logSecurityEvent('ip_banned', {
              code: result.ruleId ?? 'WAF_IP_BANNED',
              status: 403,
              count: strike.banLevel,
              route: req.path,
            });
            res.setHeader('Retry-After', String(strike.retryAfterSec));
            res.status(403).json({
              error: 'Access temporarily blocked due to repeated suspicious requests.',
              code: 'WAF_IP_BANNED',
              retryAfterSec: strike.retryAfterSec,
            });
            return;
          }
        }

        const eventType =
          status === 405
            ? 'method_rejected'
            : status === 415
              ? 'content_type_rejected'
              : 'waf_blocked';

        logSecurityEvent(eventType, {
          code: result.ruleId ?? code,
          status,
          route: req.path,
        });

        res.status(status).json({
          error: result.message ?? 'Request blocked by security policy.',
          code,
        });
        return;
      }

      next();
    };
  }
}
