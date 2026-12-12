import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { RefreshCw } from 'lucide-react';
import { toSafeHttpUrl } from '../../analysis/urlSafety.ts';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { ShimmerSkeleton } from './MotionPrimitives.tsx';

interface LinkPreviewResponse {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string | null;
  favicon: string | null;
  cached?: boolean;
  fetchedAt?: string;
}

interface LinkPreviewCardProps {
  /** Raw domain or URL entered by the user */
  rawValue: string;
  /** Increment whenever paste or blur occurs to trigger a debounced 600ms preview fetch */
  triggerCount: number;
  label?: string;
  /** Optional signed-in Firebase ID token provider; when unavailable, renders fallback tile cleanly */
  getIdToken?: () => Promise<string | null>;
}

const FALLBACK_PALETTE = [
  { bg: '#253244', fg: '#93c5fd' },
  { bg: '#3b2816', fg: '#f6ad55' },
  { bg: '#1e3528', fg: '#86efac' },
  { bg: '#34243d', fg: '#d8b4fe' },
  { bg: '#3b2227', fg: '#fda4af' },
  { bg: '#1d3338', fg: '#67e8f9' },
];

function normalizePreviewTarget(raw: string): { url: string; domain: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return {
      url: parsed.toString(),
      domain: parsed.hostname.replace(/^www\./i, '').toLowerCase(),
    };
  } catch {
    return null;
  }
}

function deterministicTileStyle(domain: string): { letter: string; bg: string; fg: string } {
  let hash = 0;
  for (let i = 0; i < domain.length; i++) {
    hash = (hash * 31 + domain.charCodeAt(i)) >>> 0;
  }
  const palette = FALLBACK_PALETTE[hash % FALLBACK_PALETTE.length];
  const letter = (domain.replace(/[^a-z0-9]/gi, '')[0] || '?').toUpperCase();
  return { letter, bg: palette.bg, fg: palette.fg };
}

/**
 * Compact link preview card for brand & competitor domains in Setup.
 * Fetches GET /api/link-preview (debounced 600ms on paste/blur), renders image & favicon
 * with referrerPolicy="no-referrer", falls back to a deterministic domain-letter tile,
 * and exposes a Refresh preview control.
 */
export function LinkPreviewCard({
  rawValue,
  triggerCount,
  label,
  getIdToken,
}: LinkPreviewCardProps) {
  const { durationFast, easeSettle, isOff } = useMotionPreference();
  const target = useMemo(() => normalizePreviewTarget(rawValue), [rawValue]);

  const [loading, setLoading] = useState(false);
  const [data, setData] = useState<LinkPreviewResponse | null>(null);
  const [errorNote, setErrorNote] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);
  const [faviconFailed, setFaviconFailed] = useState(false);

  const lastFetchedUrlRef = useRef<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const fetchPreview = useCallback(
    async (urlToFetch: string, forceRefresh = false) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      // Signed-out visitors see deterministic domain-letter fallback tiles without firing unauthenticated API fetches
      const token = getIdToken ? await getIdToken().catch(() => null) : null;
      if (!token) {
        setLoading(false);
        setData(null);
        setErrorNote(null);
        lastFetchedUrlRef.current = urlToFetch;
        return;
      }

      setLoading(true);
      setErrorNote(null);
      setImgFailed(false);
      setFaviconFailed(false);

      try {
        const qs = new URLSearchParams({ url: urlToFetch });
        if (forceRefresh) qs.set('refresh', '1');
        const res = await fetch(`/api/link-preview?${qs.toString()}`, {
          signal: controller.signal,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        });
        const json = (await res.json().catch(() => ({}))) as Partial<LinkPreviewResponse> & {
          error?: string;
        };
        if (!res.ok) {
          setData(null);
          setErrorNote(json.error || 'Preview unavailable');
          return;
        }
        setData(json as LinkPreviewResponse);
        lastFetchedUrlRef.current = urlToFetch;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        setData(null);
        setErrorNote('Preview unavailable');
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    },
    [getIdToken]
  );

  // Debounce 600ms after paste/blur trigger (or initial populated domain)
  useEffect(() => {
    if (!target) {
      abortRef.current?.abort();
      setData(null);
      setErrorNote(null);
      setLoading(false);
      lastFetchedUrlRef.current = null;
      return;
    }

    if (triggerCount === 0 && lastFetchedUrlRef.current === target.url) {
      return;
    }

    const timer = window.setTimeout(() => {
      if (lastFetchedUrlRef.current !== target.url) {
        void fetchPreview(target.url, false);
      }
    }, 600);

    return () => window.clearTimeout(timer);
  }, [target, triggerCount, fetchPreview]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  if (!target) return null;

  const tile = deterministicTileStyle(target.domain);

  if (loading) {
    return (
      <div
        aria-busy="true"
        aria-label={`Loading preview for ${target.domain}`}
        className="mt-2 flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5"
      >
        <ShimmerSkeleton className="h-12 w-12 shrink-0 rounded-[var(--radius-sm)]" />
        <div className="min-w-0 flex-1 space-y-1.5">
          <ShimmerSkeleton className="h-3.5 w-2/3 rounded-[3px]" />
          <ShimmerSkeleton className="h-3 w-full rounded-[3px]" />
        </div>
      </div>
    );
  }

  const safeImageUrl = toSafeHttpUrl(data?.image);
  const safeFaviconUrl = toSafeHttpUrl(data?.favicon);

  const cardBody = (
    <div className="mt-2 flex items-center gap-3 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-2.5 text-xs">
      {/* Thumbnail or deterministic domain-letter fallback tile */}
      {safeImageUrl && !imgFailed ? (
        <img
          src={safeImageUrl}
          alt={label ? `${label} preview` : `${target.domain} preview`}
          referrerPolicy="no-referrer"
          loading="lazy"
          onError={() => setImgFailed(true)}
          className="h-12 w-16 shrink-0 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] object-cover bg-[var(--bg-subtle)]"
        />
      ) : (
        <div
          aria-hidden="true"
          style={{ backgroundColor: tile.bg, color: tile.fg }}
          className="font-display flex h-12 w-12 shrink-0 items-center justify-center rounded-[var(--radius-sm)] text-lg font-semibold select-none"
        >
          {tile.letter}
        </div>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          {safeFaviconUrl && !faviconFailed && (
            <img
              src={safeFaviconUrl}
              alt=""
              referrerPolicy="no-referrer"
              loading="lazy"
              onError={() => setFaviconFailed(true)}
              className="h-3.5 w-3.5 shrink-0 rounded-[2px]"
            />
          )}
          <span className="truncate font-medium text-[var(--text-primary)]">
            {data?.title || target.domain}
          </span>
        </div>

        <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--text-secondary)]">
          {data?.description
            ? data.description
            : errorNote
              ? `${target.domain} · ${errorNote}`
              : target.domain}
        </p>

        <span className="font-mono-data mt-0.5 block truncate text-[10px] text-[var(--text-muted)]">
          {data?.domain || target.domain}
        </span>
      </div>

      <button
        type="button"
        onClick={() => void fetchPreview(target.url, true)}
        aria-label={`Refresh preview for ${target.domain}`}
        title="Refresh preview"
        className="ui-btn-lift inline-flex h-8 items-center gap-1 rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer shrink-0 whitespace-nowrap"
      >
        <RefreshCw className="h-3 w-3" aria-hidden="true" />
        <span className="hidden sm:inline">Refresh preview</span>
      </button>
    </div>
  );

  if (isOff) return cardBody;

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: durationFast, ease: easeSettle }}
    >
      {cardBody}
    </motion.div>
  );
}
