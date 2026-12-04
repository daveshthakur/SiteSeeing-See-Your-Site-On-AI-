/**
 * Centralized http/https URL validation for both storage and browser rendering.
 * Blocks javascript:, data:, vbscript:, file:, ftp:, blob:, protocol-relative URLs,
 * control characters, and embedded userinfo credentials.
 */

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/;

export function toSafeHttpUrl(raw: unknown, maxLength = 2048): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > maxLength) return null;
  if (CONTROL_CHAR_REGEX.test(trimmed)) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return null;
  }
  if (!parsed.hostname) {
    return null;
  }
  if (parsed.username || parsed.password) {
    return null;
  }

  const normalized = parsed.toString();
  if (normalized.length > maxLength) return null;
  return normalized;
}

export function sanitizeHttpUrlList(
  urls: unknown,
  maxItems = 50,
  maxLength = 2048
): string[] {
  if (!Array.isArray(urls)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of urls) {
    const safe = toSafeHttpUrl(item, maxLength);
    if (safe && !seen.has(safe)) {
      seen.add(safe);
      out.push(safe);
      if (out.length >= maxItems) break;
    }
  }
  return out;
}
