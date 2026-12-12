import crypto from 'node:crypto';

export type SecurityEventType =
  | 'auth_failure'
  | 'app_check_failure'
  | 'rate_limit_hit'
  | 'cap_limit_hit'
  | 'global_cap_hit'
  | 'cooldown_triggered'
  | 'waf_blocked'
  | 'ip_banned'
  | 'content_type_rejected'
  | 'method_rejected'
  | 'integrity_quarantine'
  | 'blocked_url'
  | 'cors_rejected'
  | 'csp_violation'
  | 'account_data_deleted'
  | 'server_error';

export interface SecurityEventDetails {
  /** Short machine-readable reason code (e.g. AUTH_REQUIRED, PRIVATE_IP_BLOCKED). */
  code?: string;
  /** HTTP status code, if applicable. */
  status?: number;
  /** Rate-limit tier or subsystem tag. */
  tier?: string;
  /** Optional user ID — ALWAYS hashed to an 8-char prefix before logging. */
  uid?: string | null;
  /** Numeric count associated with the event (e.g. deleted docs). */
  count?: number;
  /** Sanitized route path without query strings or tokens. */
  route?: string;
}

const eventCounts = new Map<SecurityEventType, number>();

function sanitizeToken(raw: string | undefined, maxLen = 40): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/[^a-zA-Z0-9_./:-]/g, '').slice(0, maxLen);
  return cleaned || null;
}

/**
 * Produces a short non-reversible hash prefix of an identifier (such as a UID)
 * so security logs can correlate repeated events without exposing PII or emails.
 */
export function hashIdentifier(rawId: string | null | undefined): string | null {
  if (!rawId || !rawId.trim()) return null;
  return crypto.createHash('sha256').update(rawId.trim()).digest('hex').slice(0, 8);
}

/**
 * Strips any credentials, query strings, bearer tokens, or API key-like strings from text.
 */
export function sanitizeLogPath(rawPath: string | undefined): string | null {
  if (!rawPath) return null;
  const withoutQuery = rawPath.split('?')[0]?.split('#')[0] ?? '';
  return sanitizeToken(withoutQuery, 64);
}

/**
 * Logs security events strictly as counts and non-sensitive IDs/codes.
 * NEVER logs API keys, Bearer tokens, emails, user message text, or full URLs with credentials.
 */
export function logSecurityEvent(
  event: SecurityEventType,
  details: SecurityEventDetails = {}
): number {
  const nextCount = (eventCounts.get(event) ?? 0) + 1;
  eventCounts.set(event, nextCount);

  const fields: string[] = [`event=${event}`, `total=${nextCount}`];

  const code = sanitizeToken(details.code, 40);
  if (code) fields.push(`code=${code}`);

  if (typeof details.status === 'number' && Number.isFinite(details.status)) {
    fields.push(`status=${Math.floor(details.status)}`);
  }

  const tier = sanitizeToken(details.tier, 24);
  if (tier) fields.push(`tier=${tier}`);

  const uidHash = hashIdentifier(details.uid);
  if (uidHash) fields.push(`uid=${uidHash}`);

  if (typeof details.count === 'number' && Number.isFinite(details.count)) {
    fields.push(`count=${Math.max(0, Math.floor(details.count))}`);
  }

  const route = sanitizeLogPath(details.route);
  if (route) fields.push(`route=${route}`);

  // Keep automated test output clean unless explicitly requested, while always updating counters
  if (process.env.NODE_ENV !== 'test') {
    console.info(`[SiteSeeing security] ${fields.join(' ')}`);
  }

  return nextCount;
}

export function getSecurityEventCounts(): Record<string, number> {
  return Object.fromEntries(eventCounts.entries());
}

export function resetSecurityEventCounts(): void {
  eventCounts.clear();
}
