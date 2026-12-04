import type { AnswerMode } from '../../analysis/types.ts';
import { ANSWER_MODE_META } from '../../config/models.ts';

interface ModeTagProps {
  mode: AnswerMode;
  showPrefix?: boolean;
}

/**
 * Unboxed typographic mode indicator — always visible on every answer without candy pills.
 */
export function ModeTag({ mode, showPrefix = false }: ModeTagProps) {
  const meta = ANSWER_MODE_META[mode];
  const toneClass =
    mode === 'live_web'
      ? 'text-[var(--signal-present)]'
      : mode === 'pasted'
        ? 'text-[var(--accent)]'
        : 'text-[var(--text-secondary)]';

  return (
    <span
      title={meta.shortDescription}
      className={`font-mono-data text-xs font-medium tracking-tight whitespace-nowrap ${toneClass}`}
    >
      {showPrefix ? `mode: ${meta.label}` : meta.label}
    </span>
  );
}
