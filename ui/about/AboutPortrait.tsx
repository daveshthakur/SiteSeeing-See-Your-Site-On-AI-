import { useCallback, useRef, useState, type MouseEvent } from 'react';
import { ABOUT_CONFIG } from '../../config/about.ts';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface AboutPortraitProps {
  /** Enables 4-degree cursor tilt & soft glow on desktop Full motion */
  enableDesktopInteractive: boolean;
}

/**
 * Circular founder portrait framed by parallax orbital rings.
 * - Loads the local square WebP asset (never hotlinked).
 * - If the local asset is not yet placed at public/assets/davesh-thakur.webp,
 *   renders a clean, intentional "Add your photo here" slot with DT initials.
 * - In Full desktop mode only, tilts up to 4deg toward the cursor with a soft warm glow.
 */
export function AboutPortrait({ enableDesktopInteractive }: AboutPortraitProps) {
  const { isOff } = useMotionPreference();
  const { src, alt, initials, dropInPath } = ABOUT_CONFIG.person.photo;
  const [imageReady, setImageReady] = useState(false);
  const [imageFailed, setImageFailed] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const tiltRef = useRef<HTMLDivElement>(null);
  const glowRef = useRef<HTMLDivElement>(null);

  const handleMouseMove = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!enableDesktopInteractive) return;
      const stage = stageRef.current;
      const tilt = tiltRef.current;
      if (!stage || !tilt) return;
      const rect = stage.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      const rotY = Math.max(-4, Math.min(4, nx * 8));
      const rotX = Math.max(-4, Math.min(4, -ny * 8));
      tilt.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;

      if (glowRef.current) {
        const gx = Math.round(((e.clientX - rect.left) / rect.width) * 100);
        const gy = Math.round(((e.clientY - rect.top) / rect.height) * 100);
        glowRef.current.style.opacity = '1';
        glowRef.current.style.background = `radial-gradient(220px circle at ${gx}% ${gy}%, var(--accent-glow), transparent 68%)`;
      }
    },
    [enableDesktopInteractive]
  );

  const handleMouseLeave = useCallback(() => {
    if (tiltRef.current) {
      tiltRef.current.style.transform = 'perspective(900px) rotateX(0deg) rotateY(0deg)';
    }
    if (glowRef.current) {
      glowRef.current.style.opacity = '0';
    }
  }, []);

  return (
    <div
      ref={stageRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="relative mx-auto flex h-[288px] w-[288px] items-center justify-center sm:h-[332px] sm:w-[332px]"
    >
      {/* Parallax Orbital Ring Layer 1 (outermost) */}
      <div
        aria-hidden="true"
        data-parallax-depth="18"
        className="pointer-events-none absolute inset-0 rounded-full border border-dashed border-[var(--border-strong)]/60 will-change-transform"
      />

      {/* Parallax Orbital Ring Layer 2 (middle, slightly offset) */}
      <div
        aria-hidden="true"
        data-parallax-depth="-14"
        className="pointer-events-none absolute inset-4 rounded-full border border-[var(--accent)]/30 will-change-transform"
      >
        <span className="absolute -top-1 left-1/2 h-2 w-2 -translate-x-1/2 rounded-full bg-[var(--accent)]/75" />
        <span className="absolute bottom-6 -left-1 h-1.5 w-1.5 rounded-full bg-[var(--border-strong)]" />
      </div>

      {/* Parallax Orbital Ring Layer 3 (inner subtle ring) */}
      <div
        aria-hidden="true"
        data-parallax-depth="9"
        className="pointer-events-none absolute inset-8 rounded-full border border-[var(--border-hairline)] bg-[var(--bg-surface)]/45 will-change-transform"
      />

      {/* Tilting Circular Portrait Frame */}
      <div
        ref={tiltRef}
        className={`relative z-10 flex h-[212px] w-[212px] items-center justify-center overflow-hidden rounded-full border-2 border-[var(--border-strong)] bg-[var(--bg-surface)] shadow-[var(--shadow-card)] sm:h-[244px] sm:w-[244px] ${
          isOff ? '' : 'transition-transform duration-200 ease-out'
        }`}
      >
        {/* Cursor-following warm glow (Full desktop only) */}
        <div
          ref={glowRef}
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 z-20 rounded-full opacity-0 transition-opacity duration-200"
        />

        {/* Local square WebP portrait (shown automatically once asset exists) */}
        {!imageFailed && (
          <img
            src={src}
            alt={alt}
            width={244}
            height={244}
            loading="eager"
            decoding="async"
            referrerPolicy="no-referrer"
            onLoad={() => setImageReady(true)}
            onError={() => {
              setImageReady(false);
              setImageFailed(true);
            }}
            className={`relative z-10 h-full w-full object-cover ${
              imageReady ? 'opacity-100' : 'opacity-0'
            }`}
          />
        )}

        {/* Intentional DT monogram slot when local WebP has not been added yet */}
        {(!imageReady || imageFailed) && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center bg-[var(--bg-inset)] px-5 text-center">
            <span className="font-display text-5xl font-medium tracking-tight text-[var(--accent)] sm:text-6xl">
              {initials}
            </span>
            <span className="mt-2 text-xs font-medium text-[var(--text-primary)]">
              Add your photo here
            </span>
            <span className="mt-1 font-mono-data text-[10px] leading-snug text-[var(--text-muted)]">
              {dropInPath}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
