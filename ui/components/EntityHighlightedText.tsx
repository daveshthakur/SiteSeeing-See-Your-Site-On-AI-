import type { ReactNode } from 'react';
import { detectMentions } from '../../analysis/engine.ts';
import type { ProjectBrandSetup } from '../../analysis/types.ts';

interface HighlightSpan {
  startIndex: number;
  endIndex: number;
  kind: 'brand' | 'competitor';
  label: string;
}

interface EntityHighlightedTextProps {
  text: string;
  brand: ProjectBrandSetup;
  /** When true (e.g. inside the Evidence Drawer), brand mentions run a single brief pulse on open */
  pulseBrand?: boolean;
}

/**
 * Safely renders answer text with distinct React <mark> highlights for both the
 * brand (warm amber) and configured competitors (cool blue). Never uses innerHTML.
 */
export function EntityHighlightedText({
  text,
  brand,
  pulseBrand = false,
}: EntityHighlightedTextProps) {
  const spans: HighlightSpan[] = [];

  if (brand.name.trim()) {
    const brandResult = detectMentions(text, brand.name, brand.aliases);
    for (const m of brandResult.matches) {
      spans.push({
        startIndex: m.startIndex,
        endIndex: m.endIndex,
        kind: 'brand',
        label: brand.name,
      });
    }
  }

  for (const comp of brand.competitors) {
    if (!comp.name.trim()) continue;
    const compResult = detectMentions(text, comp.name, []);
    for (const m of compResult.matches) {
      spans.push({
        startIndex: m.startIndex,
        endIndex: m.endIndex,
        kind: 'competitor',
        label: comp.name,
      });
    }
  }

  if (spans.length === 0) return <>{text}</>;

  // Sort earliest first; prefer brand over competitor on ties, then longest span
  spans.sort((a, b) => {
    if (a.startIndex !== b.startIndex) return a.startIndex - b.startIndex;
    if (a.kind !== b.kind) return a.kind === 'brand' ? -1 : 1;
    return b.endIndex - a.endIndex;
  });

  const nonOverlapping: HighlightSpan[] = [];
  for (const span of spans) {
    const prev = nonOverlapping[nonOverlapping.length - 1];
    if (!prev || span.startIndex >= prev.endIndex) {
      nonOverlapping.push(span);
    }
  }

  const nodes: ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < nonOverlapping.length; i++) {
    const s = nonOverlapping[i];
    if (s.startIndex > cursor) {
      nodes.push(text.slice(cursor, s.startIndex));
    }
    const isBrand = s.kind === 'brand';
    nodes.push(
      <mark
        key={`${s.kind}-${s.startIndex}-${i}`}
        title={isBrand ? `Brand: ${s.label}` : `Competitor: ${s.label}`}
        className={
          isBrand
            ? `rounded-[2px] bg-[var(--accent-soft)] px-0.5 text-[var(--text-primary)] underline decoration-[var(--accent)] decoration-2 underline-offset-2${
                pulseBrand ? ' evidence-brand-pulse' : ''
              }`
            : 'rounded-[2px] bg-[var(--competitor-soft)] px-0.5 text-[var(--text-primary)] underline decoration-[var(--competitor-accent)] decoration-dashed decoration-1 underline-offset-2'
        }
      >
        {text.slice(s.startIndex, s.endIndex)}
      </mark>
    );
    cursor = s.endIndex;
  }

  if (cursor < text.length) {
    nodes.push(text.slice(cursor));
  }
  return <>{nodes}</>;
}
