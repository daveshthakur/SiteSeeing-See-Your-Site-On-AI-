import {
  useCallback,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { Check } from 'lucide-react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface RippleItem {
  id: number;
  x: number;
  y: number;
}

interface BurstItem {
  id: number;
  x: number;
  y: number;
}

const BURST_ANGLES = Array.from({ length: 12 }, (_, idx) => {
  const angle = (idx / 12) * Math.PI * 2;
  const dist = idx % 2 === 0 ? 34 : 24;
  return {
    bx: `${Math.round(Math.cos(angle) * dist)}px`,
    by: `${Math.round(Math.sin(angle) * dist)}px`,
  };
});

interface PrimaryActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
  /** Shows a brief checkmark morph when true */
  succeeded?: boolean;
  successLabel?: string;
  /** Enables 12-dot burst on click in Full motion mode */
  burstOnClick?: boolean;
  /** Magnetic pull up to 6px on desktop */
  magnetic?: boolean;
}

/**
 * Primary CTA button with hover shimmer sweep, warm amber glow, desktop magnetic pull (<= 6px),
 * pointer-origin click ripple, 12-dot 500ms burst (Full mode), and optional checkmark success morph.
 */
export function PrimaryActionButton({
  children,
  succeeded = false,
  successLabel = 'Done',
  burstOnClick = true,
  magnetic = true,
  className = '',
  onClick,
  onMouseMove,
  onMouseLeave,
  disabled,
  ...rest
}: PrimaryActionButtonProps) {
  const { isFull, isOff } = useMotionPreference();
  const btnRef = useRef<HTMLButtonElement>(null);
  const nextIdRef = useRef(1);
  const [ripples, setRipples] = useState<RippleItem[]>([]);
  const [bursts, setBursts] = useState<BurstItem[]>([]);

  const handleMouseMove = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      onMouseMove?.(e);
      if (!magnetic || !isFull || disabled) return;
      if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) return;
      const el = btnRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const relX = (e.clientX - rect.left) / rect.width - 0.5;
      const relY = (e.clientY - rect.top) / rect.height - 0.5;
      const pullX = Math.max(-6, Math.min(6, relX * 12));
      const pullY = Math.max(-6, Math.min(6, relY * 12));
      el.style.transform = `translate3d(${pullX.toFixed(2)}px, ${(pullY - 1.5).toFixed(2)}px, 0)`;
    },
    [magnetic, isFull, disabled, onMouseMove]
  );

  const handleMouseLeave = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      onMouseLeave?.(e);
      if (btnRef.current) {
        btnRef.current.style.transform = '';
      }
    },
    [onMouseLeave]
  );

  const handleClick = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      if (!disabled && !isOff) {
        const el = btnRef.current;
        if (el) {
          const rect = el.getBoundingClientRect();
          const x = e.clientX ? e.clientX - rect.left : rect.width * 0.5;
          const y = e.clientY ? e.clientY - rect.top : rect.height * 0.5;
          const id = nextIdRef.current++;

          setRipples((prev) => [...prev.slice(-2), { id, x, y }]);
          window.setTimeout(() => {
            setRipples((prev) => prev.filter((item) => item.id !== id));
          }, 450);

          if (isFull && burstOnClick) {
            setBursts((prev) => [...prev.slice(-1), { id, x, y }]);
            window.setTimeout(() => {
              setBursts((prev) => prev.filter((item) => item.id !== id));
            }, 520);
          }
        }
      }
      onClick?.(e);
    },
    [disabled, isOff, isFull, burstOnClick, onClick]
  );

  return (
    <span className="relative inline-flex shrink-0">
      <button
        ref={btnRef}
        disabled={disabled}
        onMouseMove={handleMouseMove}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        className={`ui-btn-lift btn-shimmer cta-amber-glow relative inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-md)] bg-[var(--accent)] px-5 py-2.5 text-sm font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap select-none ${className}`}
        {...rest}
      >
        {ripples.map((rip) => (
          <span
            key={rip.id}
            aria-hidden="true"
            style={{ left: rip.x, top: rip.y }}
            className="ui-click-ripple pointer-events-none absolute h-16 w-16 rounded-full bg-white/40"
          />
        ))}
        <span className="relative z-10 inline-flex items-center gap-2">
          {succeeded ? (
            <>
              <Check className="h-4 w-4" aria-hidden="true" />
              <span>{successLabel}</span>
            </>
          ) : (
            children
          )}
        </span>
      </button>

      {/* 12-dot burst outside overflow:hidden so particles float freely and fade in 500ms */}
      {bursts.map((b) => (
        <span
          key={b.id}
          aria-hidden="true"
          style={{ left: b.x, top: b.y }}
          className="pointer-events-none absolute z-20"
        >
          {BURST_ANGLES.map((dot, idx) => (
            <span
              key={idx}
              style={
                {
                  '--bx': dot.bx,
                  '--by': dot.by,
                } as CSSProperties
              }
              className="ui-burst-dot absolute -left-0.5 -top-0.5 h-1.5 w-1.5 rounded-full bg-[var(--accent)]"
            />
          ))}
        </span>
      ))}
    </span>
  );
}

interface SecondaryActionButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  children: ReactNode;
}

/**
 * Secondary button with hover border-draw animation and 4px arrow slide (.arrow-slide).
 */
export function SecondaryActionButton({
  children,
  className = '',
  ...rest
}: SecondaryActionButtonProps) {
  return (
    <button
      className={`btn-secondary-draw inline-flex min-h-[44px] items-center justify-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap select-none ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}
