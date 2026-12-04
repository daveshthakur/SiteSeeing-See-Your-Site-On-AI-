import { useCallback, useRef, useState } from 'react';
import { ArrowRight, Check, Eye, GripVertical, Lock, X } from 'lucide-react';

interface ReceiptsVsScoresSectionProps {
  onTrySampleData: () => void;
}

const SAMPLE_RECEIPTS = [
  {
    engine: 'ChatGPT',
    named: true,
    quote: 'Northstar and PostHog are strong options for small SaaS product teams.',
  },
  {
    engine: 'Claude',
    named: true,
    quote: 'Consider Northstar when your PMs and engineers want lightweight funnels.',
  },
  {
    engine: 'Gemini',
    named: true,
    quote: 'Northstar works well for fast cohort setup on teams under 20 people.',
  },
  {
    engine: 'Perplexity',
    named: false,
    quote: 'Most startups compare Mixpanel, PostHog, and Plausible first.',
  },
  {
    engine: 'Google AI Overview',
    named: false,
    quote: 'Popular choices include Amplitude, Mixpanel, and Heap.',
  },
];

export function ReceiptsVsScoresSection({ onTrySampleData }: ReceiptsVsScoresSectionProps) {
  const [splitPct, setSplitPct] = useState(50);
  const [dragging, setDragging] = useState(false);
  const [receiptsOpen, setReceiptsOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  const updateSplitFromClientX = useCallback((clientX: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const raw = ((clientX - rect.left) / rect.width) * 100;
    setSplitPct(Math.max(12, Math.min(88, Math.round(raw))));
  }, []);

  return (
    <section
      id="receipts-vs-scores"
      aria-labelledby="receipts-heading"
      className="scroll-mt-20 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="max-w-2xl">
          <p className="font-mono-data text-xs text-[var(--accent)]">Receipts vs scores</p>
          <h2
            id="receipts-heading"
            className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
          >
            Drag the divider to compare a mystery score with verifiable answers
          </h2>
        </div>

        {/* Draggable before/after comparison container */}
        <div className="mt-8">
          <div
            ref={stageRef}
            onPointerMove={(e) => {
              if (dragging) updateSplitFromClientX(e.clientX);
            }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
            onPointerLeave={() => setDragging(false)}
            className="glass-card relative min-h-[300px] select-none overflow-hidden rounded-xl sm:min-h-[320px]"
          >
            {/* RIGHT LAYER (Full base): SiteSeeing receipts */}
            <div className="flex min-h-[300px] flex-col justify-between bg-[var(--bg-surface)] p-6 sm:min-h-[320px] sm:p-10">
              <div className="ml-auto max-w-md text-right">
                <span className="font-mono-data text-xs text-[var(--signal-present)]">
                  SiteSeeing
                </span>
                <p className="font-display mt-3 text-2xl font-medium leading-tight text-[var(--text-primary)] sm:text-3xl">
                  SiteSeeing: Named in 3 of 5 answers
                </p>
                <p className="mt-2.5 text-sm text-[var(--text-secondary)]">
                  Every count links straight to the exact text each assistant wrote—plus the honest
                  margin of error.
                </p>
                <div className="mt-5 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setReceiptsOpen((v) => !v)}
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
                  >
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{receiptsOpen ? 'Hide answers' : 'Open them'}</span>
                  </button>
                </div>
              </div>

              <div className="ml-auto mt-6 flex flex-wrap justify-end gap-2 font-mono-data text-[11px] text-[var(--text-muted)]">
                <span>3 named</span>
                <span aria-hidden="true">·</span>
                <span>2 omitted</span>
                <span aria-hidden="true">·</span>
                <span>All 5 readable</span>
              </div>
            </div>

            {/* LEFT LAYER (Clipped by splitPct): Typical opaque score */}
            <div
              style={{ clipPath: `inset(0 ${100 - splitPct}% 0 0)` }}
              className="pointer-events-none absolute inset-0 flex flex-col justify-between bg-[var(--bg-subtle)] p-6 sm:p-10"
            >
              <div className="max-w-md">
                <span className="inline-flex items-center gap-1.5 font-mono-data text-xs text-[var(--text-muted)]">
                  <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Typical tools</span>
                </span>
                <p className="font-display mt-3 text-2xl font-medium leading-tight text-[var(--text-primary)] sm:text-3xl">
                  Typical tools: Visibility score 62
                </p>
                <p className="mt-2.5 text-sm text-[var(--text-secondary)]">
                  A single proprietary number with no way to see which prompts ran, how many times
                  they were tested, or what the AI actually wrote.
                </p>

                {/* Opaque score bar */}
                <div className="mt-6 max-w-xs">
                  <div className="flex items-baseline justify-between font-mono-data text-xs text-[var(--text-muted)]">
                    <span>Opaque index</span>
                    <span className="text-lg font-semibold text-[var(--text-primary)]">
                      62 / 100
                    </span>
                  </div>
                  <div
                    style={{ backgroundColor: 'var(--track-bg)' }}
                    className="mt-2 h-2.5 w-full overflow-hidden rounded-full"
                  >
                    <div className="h-full w-[62%] rounded-full bg-[var(--text-muted)]" />
                  </div>
                </div>
              </div>

              <p className="font-mono-data text-[11px] text-[var(--text-muted)]">
                No raw answers · No sample count · No margin of error
              </p>
            </div>

            {/* Vertical Divider Handle */}
            <div
              style={{ left: `${splitPct}%` }}
              className="absolute inset-y-0 z-20 -ml-px w-0.5 bg-[var(--accent)]"
            >
              <button
                type="button"
                aria-label="Drag divider to compare typical tools and SiteSeeing"
                onPointerDown={(e) => {
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setDragging(true);
                }}
                className="absolute top-1/2 left-1/2 flex h-10 w-10 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-[var(--accent)] bg-[var(--bg-surface)] text-[var(--accent)] shadow-lg cursor-ew-resize"
              >
                <GripVertical className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Accessible keyboard slider mirror */}
          <div className="mt-3 flex items-center justify-between gap-4 text-xs text-[var(--text-muted)]">
            <span>Typical tools</span>
            <input
              type="range"
              min={12}
              max={88}
              value={splitPct}
              aria-label="Adjust comparison divider position"
              onChange={(e) => setSplitPct(Number(e.target.value))}
              className="w-48 accent-[var(--accent)] cursor-pointer"
            />
            <span>SiteSeeing receipts</span>
          </div>

          {/* Clickable receipts preview */}
          {receiptsOpen && (
            <div className="mt-4 rounded-xl border border-[var(--accent)]/45 bg-[var(--bg-surface)] p-5">
              <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
                <div>
                  <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                    5 raw answers behind &ldquo;Named in 3 of 5 answers&rdquo;
                  </h3>
                  <p className="text-xs text-[var(--text-muted)]">
                    Click Try with sample data to explore a full 24-answer project in the app.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setReceiptsOpen(false)}
                  aria-label="Close receipts preview"
                  className="inline-flex h-8 w-8 items-center justify-center rounded border border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <ul className="mt-3 divide-y divide-[var(--border-hairline)]">
                {SAMPLE_RECEIPTS.map((r) => (
                  <li
                    key={r.engine}
                    className="flex flex-col justify-between gap-1.5 py-2.5 text-xs sm:flex-row sm:items-center sm:gap-4"
                  >
                    <span className="font-semibold text-[var(--text-primary)] sm:w-36 shrink-0">
                      {r.engine}
                    </span>
                    <span className="flex-1 text-[var(--text-secondary)]">{r.quote}</span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono-data shrink-0 ${
                        r.named
                          ? 'text-[var(--signal-present)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {r.named && <Check className="h-3 w-3" aria-hidden="true" />}
                      {r.named ? 'Named' : 'Not named'}
                    </span>
                  </li>
                ))}
              </ul>

              <div className="mt-4 flex justify-end">
                <button
                  type="button"
                  onClick={onTrySampleData}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--accent)] hover:underline cursor-pointer"
                >
                  <span>Open full sample project in app</span>
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
