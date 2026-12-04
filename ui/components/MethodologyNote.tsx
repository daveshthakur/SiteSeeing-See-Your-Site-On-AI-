import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { METHODOLOGY_NOTES } from '../../config/methodology.ts';

interface MethodologyNoteProps {
  methodologyKey: string;
}

export function MethodologyNote({ methodologyKey }: MethodologyNoteProps) {
  const [open, setOpen] = useState(false);
  const entry = METHODOLOGY_NOTES[methodologyKey];
  if (!entry) return null;

  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text-primary)] cursor-pointer transition-colors duration-150"
      >
        <span>Methodology</span>
        {open ? (
          <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
        ) : (
          <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        )}
      </button>

      {open && (
        <div className="mt-2 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs leading-relaxed text-[var(--text-secondary)]">
          <p className="font-mono-data text-[11px] text-[var(--text-primary)]">{entry.formula}</p>
          <p className="mt-1.5">{entry.details}</p>
          <p className="mt-1.5 text-[var(--text-muted)]">{entry.caveat}</p>
        </div>
      )}
    </div>
  );
}
