import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface MotionSurfaceProps {
  children: ReactNode;
  className?: string;
  delay?: number;
}

/**
 * Calm structural surface reveal honoring Sightline's Full / Calm / Off Motion setting.
 * Animates only transform and opacity. Never re-animates evidence numbers or ModeTag badges.
 */
export function MotionSurface({ children, className, delay = 0 }: MotionSurfaceProps) {
  const { allowTranslate, durationPage, easeSettle, isOff } = useMotionPreference();

  if (isOff) {
    return <div className={className}>{children}</div>;
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: allowTranslate ? 8 : 0 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{
        duration: durationPage,
        delay: allowTranslate ? delay : 0,
        ease: easeSettle,
      }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

interface PageTransitionProps {
  pageKey: string;
  children: ReactNode;
}

/**
 * 200ms fade with 8px rise between top-level views (opacity-only in Calm, instant in Off).
 */
export function PageTransition({ pageKey, children }: PageTransitionProps) {
  const { allowTranslate, durationPage, easeSettle, isOff } = useMotionPreference();

  if (isOff) {
    return <div key={pageKey}>{children}</div>;
  }

  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={pageKey}
        initial={{ opacity: 0, y: allowTranslate ? 8 : 0 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: allowTranslate ? -4 : 0 }}
        transition={{ duration: durationPage, ease: easeSettle }}
      >
        {children}
      </motion.div>
    </AnimatePresence>
  );
}

interface ScrollRevealSectionProps {
  children: ReactNode;
  className?: string;
  delayMs?: number;
  ariaLabelledBy?: string;
}

/**
 * Scroll-triggered reveal using IntersectionObserver (once only).
 * Uses transform and opacity only; instant when Motion is Off.
 */
export function ScrollRevealSection({
  children,
  className = '',
  delayMs = 0,
  ariaLabelledBy,
}: ScrollRevealSectionProps) {
  const { allowTranslate, durationReveal, easeSettle, isOff } = useMotionPreference();
  const ref = useRef<HTMLElement>(null);
  const [revealed, setRevealed] = useState(isOff);

  useEffect(() => {
    if (isOff || revealed) {
      setRevealed(true);
      return;
    }
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setRevealed(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setRevealed(true);
            observer.disconnect();
            break;
          }
        }
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isOff, revealed]);

  if (isOff) {
    return (
      <section ref={ref} aria-labelledby={ariaLabelledBy} className={className}>
        {children}
      </section>
    );
  }

  return (
    <motion.section
      ref={ref}
      aria-labelledby={ariaLabelledBy}
      initial={false}
      animate={
        revealed
          ? { opacity: 1, y: 0 }
          : { opacity: 0, y: allowTranslate ? 10 : 0 }
      }
      transition={{
        duration: durationReveal,
        delay: allowTranslate ? Math.min(delayMs, 180) / 1000 : 0,
        ease: easeSettle,
      }}
      className={className}
    >
      {children}
    </motion.section>
  );
}

interface MotionProgressBarProps {
  percent: number;
  label: string;
}

/**
 * Deterministic progress bar animating scaleX (transform-only, zero layout thrash).
 */
export function MotionProgressBar({ percent, label }: MotionProgressBarProps) {
  const { durationFast, easeSettle, isOff } = useMotionPreference();
  const clamped = Math.max(0, Math.min(100, percent));
  const scale = clamped / 100;

  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      className="h-2 w-full overflow-hidden rounded-[var(--radius-sm)] bg-[var(--bg-subtle)]"
    >
      {isOff ? (
        <div
          className="h-full w-full origin-left bg-[var(--accent)]"
          style={{ transform: `scaleX(${scale})` }}
        />
      ) : (
        <motion.div
          className="h-full w-full origin-left bg-[var(--accent)]"
          initial={false}
          animate={{ scaleX: scale }}
          transition={{ duration: durationFast, ease: easeSettle }}
        />
      )}
    </div>
  );
}

interface MotionDrawerPanelProps {
  children: ReactNode;
  className?: string;
  role?: string;
  ariaModal?: boolean;
  ariaLabelledBy?: string;
}

/**
 * Drawer container honoring Sightline's 240ms slide-in and cubic-bezier(0.2, 0.8, 0.2, 1).
 */
export function MotionDrawerPanel({
  children,
  className,
  role = 'dialog',
  ariaModal = true,
  ariaLabelledBy,
}: MotionDrawerPanelProps) {
  const { allowTranslate, durationDrawer, easeSettle, isOff } = useMotionPreference();

  if (isOff) {
    return (
      <div
        role={role}
        aria-modal={ariaModal}
        aria-labelledby={ariaLabelledBy}
        className={className}
      >
        {children}
      </div>
    );
  }

  return (
    <motion.div
      role={role}
      aria-modal={ariaModal}
      aria-labelledby={ariaLabelledBy}
      initial={{ opacity: 0, x: allowTranslate ? 28 : 0 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: allowTranslate ? 20 : 0 }}
      transition={{ duration: durationDrawer, ease: easeSettle }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

interface MagneticButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  magnetic?: boolean;
  children: ReactNode;
}

/**
 * Interactive primary CTA button with 1-2px hover lift, soft glow, press scale(0.98),
 * and up to 6px magnetic pull toward the cursor on desktop fine-pointer devices in Full mode.
 */
export function MagneticButton({
  magnetic = true,
  className = '',
  children,
  onMouseMove,
  onMouseLeave,
  disabled,
  ...rest
}: MagneticButtonProps) {
  const { isFull } = useMotionPreference();
  const btnRef = useRef<HTMLButtonElement>(null);

  const handleMouseMove = useCallback(
    (e: MouseEvent<HTMLButtonElement>) => {
      onMouseMove?.(e);
      if (!magnetic || !isFull || disabled) return;
      if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) {
        return;
      }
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
      const el = btnRef.current;
      if (el) {
        el.style.transform = '';
      }
    },
    [onMouseLeave]
  );

  return (
    <button
      ref={btnRef}
      disabled={disabled}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`ui-btn-lift ui-btn-primary-glow ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

interface SpotlightCardProps {
  children: ReactNode;
  className?: string;
}

/**
 * Card container with a subtle cursor-following spotlight on border/background (Full mode only).
 * Uses CSS custom properties directly on the DOM node for 60fps zero-re-render tracking.
 */
export function SpotlightCard({ children, className = '' }: SpotlightCardProps) {
  const { isFull } = useMotionPreference();
  const cardRef = useRef<HTMLDivElement>(null);

  const handleMouseMove = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!isFull) return;
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      el.style.setProperty('--spot-x', `${(e.clientX - rect.left).toFixed(1)}px`);
      el.style.setProperty('--spot-y', `${(e.clientY - rect.top).toFixed(1)}px`);
    },
    [isFull]
  );

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      className={`spotlight-card ${className}`}
    >
      {children}
    </div>
  );
}

interface CountUpNumberProps {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  className?: string;
}

/**
 * Counts up over 600ms on FIRST reveal only in Full mode; final value is exact and
 * available to screen readers immediately. Never re-animates evidence numbers afterwards.
 */
export function CountUpNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  className = '',
}: CountUpNumberProps) {
  const { isFull } = useMotionPreference();
  const hasAnimatedRef = useRef(false);
  const [displayValue, setDisplayValue] = useState<number>(() => (isFull ? 0 : value));

  const format = useCallback(
    (n: number) => `${prefix}${decimals > 0 ? n.toFixed(decimals) : Math.round(n)}${suffix}`,
    [prefix, suffix, decimals]
  );

  useEffect(() => {
    if (!isFull || hasAnimatedRef.current) {
      hasAnimatedRef.current = true;
      setDisplayValue(value);
      return;
    }

    hasAnimatedRef.current = true;
    const durationMs = 600;
    const start = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      // Cubic ease-out matching calm deceleration without overshoot
      const eased = 1 - Math.pow(1 - t, 3);
      setDisplayValue(value * eased);
      if (t < 1) {
        rafId = requestAnimationFrame(tick);
      } else {
        setDisplayValue(value);
      }
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [value, isFull]);

  const exactText = format(value);

  return (
    <span className={className}>
      <span className="sr-only">{exactText}</span>
      <span aria-hidden="true">{format(displayValue)}</span>
    </span>
  );
}

interface ShimmerSkeletonProps {
  className?: string;
}

/**
 * GPU-composited shimmer skeleton placeholder matching target geometry.
 */
export function ShimmerSkeleton({ className = '' }: ShimmerSkeletonProps) {
  return <div aria-hidden="true" className={`skeleton-shimmer ${className}`} />;
}

interface EmptyStateIllustrationProps {
  variant: 'answers' | 'setup' | 'run';
  /** Set false when another ambient animation (e.g., Overview particles) is visible */
  allowFloat?: boolean;
}

/**
 * Minimal editorial inline SVG illustration for empty states.
 * Gently floats ONLY in Full mode when allowFloat is true (respecting max 1 ambient animation).
 */
export function EmptyStateIllustration({
  variant,
  allowFloat = true,
}: EmptyStateIllustrationProps) {
  const floatClass = allowFloat ? 'empty-svg-float' : '';

  if (variant === 'answers') {
    return (
      <svg
        width="64"
        height="52"
        viewBox="0 0 64 52"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 text-[var(--accent)] ${floatClass}`}
      >
        <rect
          x="6"
          y="8"
          width="40"
          height="32"
          rx="4"
          stroke="currentColor"
          strokeOpacity="0.45"
          strokeWidth="1.5"
        />
        <rect
          x="18"
          y="14"
          width="40"
          height="30"
          rx="4"
          fill="var(--bg-canvas)"
          stroke="currentColor"
          strokeWidth="1.5"
        />
        <line x1="25" y1="24" x2="50" y2="24" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.5" />
        <line x1="25" y1="31" x2="43" y2="31" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.5" />
      </svg>
    );
  }

  if (variant === 'run') {
    return (
      <svg
        width="64"
        height="52"
        viewBox="0 0 64 52"
        fill="none"
        aria-hidden="true"
        className={`shrink-0 text-[var(--accent)] ${floatClass}`}
      >
        <circle cx="32" cy="26" r="18" stroke="currentColor" strokeOpacity="0.3" strokeWidth="1.5" />
        <circle cx="32" cy="26" r="10" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" />
        <path d="M29 21.5L38 26L29 30.5V21.5Z" fill="currentColor" />
      </svg>
    );
  }

  return (
    <svg
      width="64"
      height="52"
      viewBox="0 0 64 52"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 text-[var(--accent)] ${floatClass}`}
    >
      <rect
        x="10"
        y="8"
        width="44"
        height="36"
        rx="5"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="1.5"
      />
      <circle cx="22" cy="22" r="4" stroke="currentColor" strokeWidth="1.5" />
      <line x1="31" y1="20" x2="46" y2="20" stroke="currentColor" strokeWidth="1.5" />
      <line x1="31" y1="26" x2="42" y2="26" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
      <line x1="18" y1="35" x2="46" y2="35" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
    </svg>
  );
}
