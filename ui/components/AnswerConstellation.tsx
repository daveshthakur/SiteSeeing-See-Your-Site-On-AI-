import { useMemo, useState } from 'react';
import { wilson95 } from '../../analysis/stats.ts';
import { ABOUT_CONFIG, type ConstellationSampleItem } from '../../config/about.ts';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface AnswerConstellationProps {
  brandName?: string;
  question?: string;
  items?: readonly ConstellationSampleItem[];
  edges?: ReadonlyArray<readonly [number, number]>;
}

const ALL_ENGINES = 'All engines' as const;

/**
 * Reusable interactive AnswerConstellation powered strictly by labelled SAMPLE DATA.
 * Supports engine filtering, Named-only toggling, live raw counts + 95% Wilson margin of error,
 * and clickable/keyboard-selectable nodes showing the exact sample excerpt.
 */
export function AnswerConstellation({
  brandName = ABOUT_CONFIG.constellationSample.brandName,
  question = ABOUT_CONFIG.constellationSample.question,
  items = ABOUT_CONFIG.constellationSample.items,
  edges = ABOUT_CONFIG.constellationSample.edges,
}: AnswerConstellationProps) {
  const { isOff } = useMotionPreference();
  const [selectedEngine, setSelectedEngine] = useState<string>(ALL_ENGINES);
  const [namedOnly, setNamedOnly] = useState(false);
  const [activeId, setActiveId] = useState<string>(items[0]?.id ?? '');

  const engines = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [ALL_ENGINES];
    for (const item of items) {
      if (!seen.has(item.engine)) {
        seen.add(item.engine);
        list.push(item.engine);
      }
    }
    return list;
  }, [items]);

  const engineScopedItems = useMemo(() => {
    if (selectedEngine === ALL_ENGINES) return items;
    return items.filter((item) => item.engine === selectedEngine);
  }, [items, selectedEngine]);

  const visibleItems = useMemo(() => {
    if (!namedOnly) return engineScopedItems;
    return engineScopedItems.filter((item) => item.named);
  }, [engineScopedItems, namedOnly]);

  const visibleIdSet = useMemo(() => new Set(visibleItems.map((i) => i.id)), [visibleItems]);

  // Keep raw counts honest against the engine filter (or visible subset if namedOnly is active)
  const totalInScope = engineScopedItems.length;
  const namedInScope = engineScopedItems.filter((item) => item.named).length;
  const interval = useMemo(
    () => wilson95(namedInScope, totalInScope),
    [namedInScope, totalInScope]
  );

  const pct = totalInScope > 0 ? Math.round((namedInScope / totalInScope) * 100) : 0;
  const lowPct = Math.round(interval.low * 100);
  const highPct = Math.round(interval.high * 100);
  const halfMarginPct = Math.round(((interval.high - interval.low) / 2) * 100);

  const activeItem =
    visibleItems.find((item) => item.id === activeId) ?? visibleItems[0] ?? null;

  const caption =
    totalInScope === 0
      ? 'No sample answers match this filter.'
      : namedOnly
        ? `Showing only the ${visibleItems.length} sample ${
            visibleItems.length === 1 ? 'answer' : 'answers'
          } where ${brandName} was named (out of ${totalInScope} checked${
            selectedEngine !== ALL_ENGINES ? ` on ${selectedEngine}` : ''
          }).`
        : `${brandName} appeared in ${namedInScope} of ${totalInScope} sample ${
            totalInScope === 1 ? 'answer' : 'answers'
          } (${pct}%). With a sample of ${totalInScope}, the 95% confidence range spans ${lowPct}%–${highPct}% (±${halfMarginPct} percentage points)—wide enough to remind you to collect more answers before drawing firm conclusions.`;

  const renderHighlightedExcerpt = (text: string) => {
    const escaped = brandName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(`(${escaped})`, 'gi');
    const parts = text.split(regex);
    return parts.map((part, idx) =>
      part.toLowerCase() === brandName.toLowerCase() ? (
        <mark
          key={idx}
          className="rounded-[3px] bg-[var(--accent-soft)] px-1 py-0.5 font-medium text-[var(--accent-text-strong)]"
        >
          {part}
        </mark>
      ) : (
        <span key={idx}>{part}</span>
      )
    );
  };

  return (
    <div className="glass-card rounded-2xl p-5 sm:p-6">
      {/* Sample Data Banner & Filter Bar */}
      <div className="flex flex-col gap-4 border-b border-[var(--border-hairline)] pb-4 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="font-mono-data text-xs font-medium text-[var(--accent)]">
            SAMPLE DATA · Fictional brand ({brandName})
          </p>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Question: <span className="font-medium text-[var(--text-primary)]">“{question}”</span>
          </p>
        </div>

        {/* Interactive Filter Controls (Engine + Named only) */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Filter sample answers by AI engine"
            className="flex flex-wrap items-center gap-1 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
          >
            {engines.map((engine) => {
              const active = selectedEngine === engine;
              return (
                <button
                  key={engine}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSelectedEngine(engine)}
                  className={`min-h-[32px] rounded-[var(--radius-sm)] px-2.5 py-1 text-xs font-medium whitespace-nowrap cursor-pointer ${
                    isOff ? '' : 'transition-colors duration-150'
                  } ${
                    active
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {engine}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            aria-pressed={namedOnly}
            onClick={() => setNamedOnly((prev) => !prev)}
            className={`min-h-[40px] rounded-[var(--radius-md)] border px-3 py-1.5 text-xs font-medium whitespace-nowrap cursor-pointer ${
              isOff ? '' : 'transition-colors duration-150'
            } ${
              namedOnly
                ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-ink)]'
                : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-primary)] hover:border-[var(--accent)]'
            }`}
          >
            Named only{namedOnly ? ' · On' : ''}
          </button>
        </div>
      </div>

      {/* Main Split: SVG Constellation + Live Counts & Selected Excerpt */}
      <div className="mt-6 grid grid-cols-1 items-start gap-6 lg:grid-cols-12">
        {/* Interactive SVG Constellation */}
        <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-4 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
            <span className="font-medium text-[var(--text-primary)]">Answer Constellation</span>
            <span className="font-mono-data text-[11px]">
              Amber = Named · Hollow = Omitted · Click any node
            </span>
          </div>

          <svg
            viewBox="0 0 420 220"
            role="img"
            aria-label={`Sample Answer Constellation for ${brandName}: ${namedInScope} named and ${
              totalInScope - namedInScope
            } omitted across ${totalInScope} sample answers`}
            className="mt-3 h-auto w-full select-none"
          >
            {/* Dashed connection edges */}
            {edges.map(([aIdx, bIdx]) => {
              const a = items[aIdx];
              const b = items[bIdx];
              if (!a || !b) return null;
              const bothVisible = visibleIdSet.has(a.id) && visibleIdSet.has(b.id);
              return (
                <line
                  key={`${a.id}-${b.id}`}
                  x1={a.cx}
                  y1={a.cy}
                  x2={b.cx}
                  y2={b.cy}
                  stroke="var(--border-strong)"
                  strokeOpacity={bothVisible ? '0.6' : '0.16'}
                  strokeWidth="1.2"
                  strokeDasharray="3 3"
                />
              );
            })}

            {/* Interactive answer nodes */}
            {items.map((item) => {
              const isVisible = visibleIdSet.has(item.id);
              const isSelected = activeItem?.id === item.id;
              return (
                <g
                  key={item.id}
                  role="button"
                  tabIndex={isVisible ? 0 : -1}
                  aria-label={`${item.engine} (${item.sourceType}): ${item.rankLabel}`}
                  aria-pressed={isSelected}
                  onClick={() => {
                    if (isVisible) setActiveId(item.id);
                  }}
                  onKeyDown={(e) => {
                    if (isVisible && (e.key === 'Enter' || e.key === ' ')) {
                      e.preventDefault();
                      setActiveId(item.id);
                    }
                  }}
                  style={{
                    opacity: isVisible ? 1 : 0.2,
                    cursor: isVisible ? 'pointer' : 'default',
                  }}
                  className={isOff ? '' : 'transition-opacity duration-200'}
                >
                  {/* Soft halo for named or active nodes */}
                  {(item.named || isSelected) && (
                    <circle
                      cx={item.cx}
                      cy={item.cy}
                      r={isSelected ? 22 : 16}
                      fill={item.named ? 'var(--accent-soft)' : 'var(--bg-subtle)'}
                      stroke={isSelected ? 'var(--accent)' : 'none'}
                      strokeWidth={isSelected ? '1.2' : '0'}
                      strokeDasharray={isSelected ? '2 2' : undefined}
                    />
                  )}
                  <circle
                    cx={item.cx}
                    cy={item.cy}
                    r={item.named ? 8.5 : 6.5}
                    fill={item.named ? 'var(--accent)' : 'var(--bg-surface)'}
                    stroke={item.named ? 'var(--accent)' : 'var(--border-strong)'}
                    strokeWidth="2"
                  />
                  <text
                    x={item.cx}
                    y={item.cy + 27}
                    textAnchor="middle"
                    fill={isSelected ? 'var(--text-primary)' : 'var(--text-secondary)'}
                    fontSize="11"
                    fontWeight={isSelected ? '600' : '400'}
                    fontFamily="var(--font-mono)"
                  >
                    {item.engine}
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Compact accessible selector strip for small touch screens */}
          <div className="mt-3 flex flex-wrap gap-1.5 border-t border-[var(--border-hairline)] pt-3">
            {visibleItems.map((item) => {
              const selected = activeItem?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveId(item.id)}
                  className={`min-h-[34px] rounded-[var(--radius-sm)] border px-2.5 py-1 text-xs cursor-pointer ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)] font-medium text-[var(--text-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {item.engine} · {item.named ? 'Named' : 'Not named'}
                </button>
              );
            })}
            {visibleItems.length === 0 && (
              <p className="text-xs text-[var(--text-muted)]">
                No named answers for {selectedEngine} in this sample. Turn off “Named only” to view
                the omitted answer.
              </p>
            )}
          </div>
        </div>

        {/* Live Raw Counts + 95% Margin of Error + Selected Answer Transcript */}
        <div className="space-y-4 lg:col-span-5">
          <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-xs font-medium text-[var(--text-muted)]">
                Mention count (SAMPLE DATA)
              </span>
              <span className="font-mono-data text-xs text-[var(--text-muted)]">
                95% Wilson range
              </span>
            </div>

            <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-display text-3xl font-medium text-[var(--text-primary)]">
                <span className="font-mono-data text-[var(--accent)]">
                  {namedInScope} of {totalInScope}
                </span>{' '}
                named
              </span>
              <span className="font-mono-data text-sm text-[var(--text-secondary)]">
                {pct}% · range {lowPct}%–{highPct}%
              </span>
            </div>

            {/* Honest 95% Wilson range bar (transform-only) */}
            <div className="mt-3" aria-hidden="true">
              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[var(--track-bg)]">
                <div
                  style={{
                    transform: `translate3d(${lowPct}%, 0, 0) scaleX(${Math.max(
                      0.02,
                      (highPct - lowPct) / 100
                    )})`,
                    transformOrigin: 'left center',
                  }}
                  className={`absolute inset-y-0 left-0 w-full rounded-full bg-[var(--accent)]/35 ${
                    isOff ? '' : 'transition-transform duration-200 ease-out'
                  }`}
                />
                <div
                  style={{
                    transform: `translate3d(${pct}%, 0, 0)`,
                  }}
                  className={`absolute top-0 bottom-0 left-0 w-1 -ml-0.5 rounded-full bg-[var(--accent)] ${
                    isOff ? '' : 'transition-transform duration-200 ease-out'
                  }`}
                />
              </div>
              <div className="mt-1 flex justify-between font-mono-data text-[10px] text-[var(--text-muted)]">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
            </div>

            <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">{caption}</p>
          </div>

          {/* Exact sample transcript for selected node */}
          {activeItem && (
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-[var(--text-primary)]">
                  {activeItem.engine}
                </span>
                <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                  {activeItem.sourceType} · {activeItem.rankLabel}
                </span>
              </div>
              <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                “{renderHighlightedExcerpt(activeItem.excerpt)}”
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
