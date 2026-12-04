import { useEffect, useRef } from 'react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';

interface DotMatrixCanvasProps {
  containerRef: React.RefObject<HTMLElement | null>;
}

const DOT_SPACING = 24;
const CURSOR_RADIUS = 155;

/**
 * Cursor-reactive dot-matrix field behind the Final CTA band.
 * - Full motion (desktop): dots smoothly scale and glow amber near pointer
 * - Calm / Off / Touch: static subtle dot grid (zero RAF loop)
 * - Pauses automatically when tab is hidden or section is off-screen
 */
export function DotMatrixCanvas({ containerRef }: DotMatrixCanvasProps) {
  const { allowAmbient } = useMotionPreference();
  const { resolvedTheme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!allowAmbient) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const isTouchDevice =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);
    if (isTouchDevice) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let width = container.clientWidth || 800;
    let height = container.clientHeight || 280;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const pointer = { x: -9999, y: -9999, targetX: -9999, targetY: -9999, active: false };
    let isVisible = false;
    let isTabVisible = !document.hidden;
    let rafId = 0;
    let running = false;

    const resize = () => {
      width = container.clientWidth || 800;
      height = container.clientHeight || 280;
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };

    resize();

    const draw = () => {
      if (!running) return;
      ctx.clearRect(0, 0, width, height);

      if (pointer.active) {
        pointer.x += (pointer.targetX - pointer.x) * 0.18;
        pointer.y += (pointer.targetY - pointer.y) * 0.18;
      }

      const cols = Math.ceil(width / DOT_SPACING);
      const rows = Math.ceil(height / DOT_SPACING);
      const offsetX = (width - (cols - 1) * DOT_SPACING) * 0.5;
      const offsetY = (height - (rows - 1) * DOT_SPACING) * 0.5;

      for (let r = 0; r < rows; r++) {
        const y = offsetY + r * DOT_SPACING;
        for (let c = 0; c < cols; c++) {
          const x = offsetX + c * DOT_SPACING;
          let glow = 0;
          if (pointer.active) {
            const dist = Math.hypot(x - pointer.x, y - pointer.y);
            if (dist < CURSOR_RADIUS) {
              const t = 1 - dist / CURSOR_RADIUS;
              glow = t * t;
            }
          }

          const isDark = resolvedTheme === 'dark';
          const radius = 1.05 + glow * 2.1;
          ctx.beginPath();
          ctx.arc(x, y, radius, 0, Math.PI * 2);
          if (glow > 0.04) {
            ctx.fillStyle = isDark
              ? `rgba(229, 154, 60, ${(0.22 + glow * 0.72).toFixed(3)})`
              : `rgba(154, 77, 4, ${(0.24 + glow * 0.66).toFixed(3)})`;
          } else {
            ctx.fillStyle = isDark ? 'rgba(168, 176, 186, 0.14)' : 'rgba(71, 75, 84, 0.18)';
          }
          ctx.fill();
        }
      }

      rafId = requestAnimationFrame(draw);
    };

    const syncRunning = () => {
      const shouldRun = isVisible && isTabVisible;
      if (shouldRun && !running) {
        running = true;
        rafId = requestAnimationFrame(draw);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(rafId);
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      const rect = container.getBoundingClientRect();
      const nx = e.clientX - rect.left;
      const ny = e.clientY - rect.top;
      if (!pointer.active) {
        pointer.x = nx;
        pointer.y = ny;
      }
      pointer.targetX = nx;
      pointer.targetY = ny;
      pointer.active = true;
    };

    const onPointerLeave = () => {
      pointer.active = false;
    };

    const onVisibility = () => {
      isTabVisible = !document.hidden;
      syncRunning();
    };

    const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    resizeObs?.observe(container);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              isVisible = entries.some((entry) => entry.isIntersecting);
              syncRunning();
            },
            { threshold: 0.01 }
          )
        : null;
    io?.observe(container);

    document.addEventListener('visibilitychange', onVisibility);
    container.addEventListener('pointermove', onPointerMove, { passive: true });
    container.addEventListener('pointerleave', onPointerLeave, { passive: true });

    return () => {
      running = false;
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibility);
      container.removeEventListener('pointermove', onPointerMove);
      container.removeEventListener('pointerleave', onPointerLeave);
      resizeObs?.disconnect();
      io?.disconnect();
    };
  }, [allowAmbient, containerRef, resolvedTheme]);

  if (!allowAmbient) {
    return (
      <div
        aria-hidden="true"
        className="bg-cta-dot-static pointer-events-none absolute inset-0 opacity-50"
      />
    );
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
