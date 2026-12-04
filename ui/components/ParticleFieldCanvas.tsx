import { useEffect, useRef } from 'react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';

interface ParticleNode {
  homeX: number;
  homeY: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  driftVx: number;
  driftVy: number;
  radius: number;
}

interface ClickRipple {
  x: number;
  y: number;
  radius: number;
  maxRadius: number;
  alpha: number;
}

interface ParticleFieldCanvasProps {
  /** Container ref used to observe visibility and capture pointer interactions */
  containerRef: React.RefObject<HTMLElement | null>;
  /**
   * 'cluster': nodes within 160px drift gently together toward cursor and brighten lines (Landing Hero).
   * 'repel': nodes within 140px gently repel from cursor (Overview Hero).
   */
  interactionMode?: 'cluster' | 'repel';
  /** Force dark-ink node colors regardless of app light/dark preference (for Landing Page). */
  forceDark?: boolean;
}

const LINK_DISTANCE = 115;
const REPEL_RADIUS = 140;
const CLUSTER_RADIUS = 160;
const CONSTELLATION_RADIUS = 165;

/**
 * Interactive Canvas 2D particle field (Full motion mode only).
 * - 60 nodes on desktop, 28 on mobile
 * - Thin connecting lines fading with distance
 * - Cluster mode: nodes within 160px drift together into a soft cluster and brighten lines;
 *   spring smoothly back when pointer leaves; click sends an expanding shockwave ring
 * - Touch devices / mobile: gentle pointer-free drift only
 * - DPR capped at 2; pauses completely on tab hidden or off-screen via IntersectionObserver
 */
export function ParticleFieldCanvas({
  containerRef,
  interactionMode = 'repel',
  forceDark = false,
}: ParticleFieldCanvasProps) {
  const { allowAmbient } = useMotionPreference();
  const { theme } = useTheme();
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!allowAmbient) return;
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const isTouchDevice =
      typeof window !== 'undefined' &&
      (window.matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window);

    let width = container.clientWidth || 800;
    let height = container.clientHeight || 360;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const nodes: ParticleNode[] = [];
    const ripples: ClickRipple[] = [];
    const pointer = { x: -9999, y: -9999, active: false };

    let isVisible = true;
    let isTabVisible = !document.hidden;
    let rafId = 0;
    let running = false;

    const isDark = forceDark || theme === 'dark';
    const nodeBaseColor = isDark ? '173, 181, 192' : '71, 75, 84';
    const accentColor = isDark ? '229, 154, 60' : '154, 77, 4';

    const seedNodes = () => {
      const targetCount = width >= 768 ? 60 : 28;
      nodes.length = 0;
      for (let i = 0; i < targetCount; i++) {
        const x = Math.random() * width;
        const y = Math.random() * height;
        const angle = Math.random() * Math.PI * 2;
        const speed = 0.14 + Math.random() * 0.22;
        nodes.push({
          homeX: x,
          homeY: y,
          x,
          y,
          vx: 0,
          vy: 0,
          driftVx: Math.cos(angle) * speed,
          driftVy: Math.sin(angle) * speed,
          radius: 1.3 + Math.random() * 1.15,
        });
      }
    };

    const resize = () => {
      const nextW = container.clientWidth || 800;
      const nextH = container.clientHeight || 360;
      const prevDesktop = width >= 768;
      const nextDesktop = nextW >= 768;
      width = nextW;
      height = nextH;
      dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvas.width = Math.max(1, Math.floor(width * dpr));
      canvas.height = Math.max(1, Math.floor(height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      if (nodes.length === 0 || prevDesktop !== nextDesktop) {
        seedNodes();
      } else {
        for (const n of nodes) {
          n.homeX = Math.min(width, Math.max(0, n.homeX));
          n.homeY = Math.min(height, Math.max(0, n.homeY));
          n.x = Math.min(width, Math.max(0, n.x));
          n.y = Math.min(height, Math.max(0, n.y));
        }
      }
    };

    resize();

    const step = () => {
      if (!running) return;

      ctx.clearRect(0, 0, width, height);

      // Advance click shockwave rings
      for (let r = ripples.length - 1; r >= 0; r--) {
        const rip = ripples[r];
        rip.radius += 4.6;
        rip.alpha *= 0.94;
        if (rip.radius >= rip.maxRadius || rip.alpha < 0.02) {
          ripples.splice(r, 1);
          continue;
        }
        ctx.beginPath();
        ctx.arc(rip.x, rip.y, rip.radius, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${accentColor}, ${(rip.alpha * 0.42).toFixed(3)})`;
        ctx.lineWidth = 1.15;
        ctx.stroke();
      }

      // Update node physics
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        n.homeX += n.driftVx;
        n.homeY += n.driftVy;

        if (n.homeX < 8) {
          n.homeX = 8;
          n.driftVx = Math.abs(n.driftVx);
        } else if (n.homeX > width - 8) {
          n.homeX = width - 8;
          n.driftVx = -Math.abs(n.driftVx);
        }
        if (n.homeY < 8) {
          n.homeY = 8;
          n.driftVy = Math.abs(n.driftVy);
        } else if (n.homeY > height - 8) {
          n.homeY = height - 8;
          n.driftVy = -Math.abs(n.driftVy);
        }

        // Gentle spring back toward home position
        n.vx += (n.homeX - n.x) * 0.032;
        n.vy += (n.homeY - n.y) * 0.032;

        // Pointer interaction (desktop non-touch only)
        if (!isTouchDevice && pointer.active) {
          const dx = pointer.x - n.x;
          const dy = pointer.y - n.y;
          const distSq = dx * dx + dy * dy;

          if (interactionMode === 'cluster') {
            if (distSq > 0.01 && distSq < CLUSTER_RADIUS * CLUSTER_RADIUS) {
              const dist = Math.sqrt(distSq);
              // Soft orbit cluster: attract toward a gentle halo (~38px) around cursor
              if (dist > 38) {
                const pull = (1 - dist / CLUSTER_RADIUS) * 0.88;
                n.vx += (dx / dist) * pull;
                n.vy += (dy / dist) * pull;
              } else {
                const soften = (1 - dist / 38) * 0.35;
                n.vx -= (dx / dist) * soften;
                n.vy -= (dy / dist) * soften;
              }
            }
          } else if (distSq > 0.01 && distSq < REPEL_RADIUS * REPEL_RADIUS) {
            const dist = Math.sqrt(distSq);
            const strength = (1 - dist / REPEL_RADIUS) * 1.45;
            n.vx -= (dx / dist) * strength;
            n.vy -= (dy / dist) * strength;
          }
        }

        // Click ring pushes nearby nodes outward
        for (let r = 0; r < ripples.length; r++) {
          const rip = ripples[r];
          const dx = n.x - rip.x;
          const dy = n.y - rip.y;
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > 0.1 && Math.abs(dist - rip.radius) < 38) {
            const push = (1 - Math.abs(dist - rip.radius) / 38) * rip.alpha * 2.2;
            n.vx += (dx / dist) * push;
            n.vy += (dy / dist) * push;
          }
        }

        n.vx *= 0.86;
        n.vy *= 0.86;
        n.x += n.vx;
        n.y += n.vy;
      }

      // Connecting lines
      const linkDistSq = LINK_DISTANCE * LINK_DISTANCE;
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const distSq = dx * dx + dy * dy;
          if (distSq >= linkDistSq) continue;

          const dist = Math.sqrt(distSq);
          const distFactor = 1 - dist / LINK_DISTANCE;

          let nearCursor = 0;
          if (!isTouchDevice && pointer.active) {
            const midX = (a.x + b.x) * 0.5;
            const midY = (a.y + b.y) * 0.5;
            const pd = Math.hypot(midX - pointer.x, midY - pointer.y);
            if (pd < CONSTELLATION_RADIUS) {
              nearCursor = 1 - pd / CONSTELLATION_RADIUS;
            }
          }

          if (nearCursor > 0.05) {
            const alpha = distFactor * (isDark ? 0.18 + nearCursor * 0.48 : 0.22 + nearCursor * 0.44);
            ctx.strokeStyle = `rgba(${accentColor}, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.85 + nearCursor * 0.55;
          } else {
            const alpha = distFactor * (isDark ? 0.15 : 0.17);
            ctx.strokeStyle = `rgba(${nodeBaseColor}, ${alpha.toFixed(3)})`;
            ctx.lineWidth = 0.75;
          }

          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }

      // Nodes
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        let cursorGlow = 0;
        if (!isTouchDevice && pointer.active) {
          const pd = Math.hypot(n.x - pointer.x, n.y - pointer.y);
          if (pd < CONSTELLATION_RADIUS) {
            cursorGlow = 1 - pd / CONSTELLATION_RADIUS;
          }
        }

        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius + cursorGlow * 0.95, 0, Math.PI * 2);
        if (cursorGlow > 0.1) {
          ctx.fillStyle = `rgba(${accentColor}, ${(0.45 + cursorGlow * 0.5).toFixed(3)})`;
        } else {
          ctx.fillStyle = `rgba(${nodeBaseColor}, ${isDark ? 0.36 : 0.34})`;
        }
        ctx.fill();
      }

      rafId = requestAnimationFrame(step);
    };

    const syncRunningState = () => {
      const shouldRun = isVisible && isTabVisible;
      if (shouldRun && !running) {
        running = true;
        rafId = requestAnimationFrame(step);
      } else if (!shouldRun && running) {
        running = false;
        cancelAnimationFrame(rafId);
      }
    };

    const handleVisibilityChange = () => {
      isTabVisible = !document.hidden;
      syncRunningState();
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (isTouchDevice || e.pointerType === 'touch') return;
      const rect = container.getBoundingClientRect();
      pointer.x = e.clientX - rect.left;
      pointer.y = e.clientY - rect.top;
      pointer.active = true;
    };

    const handlePointerLeave = () => {
      pointer.active = false;
    };

    const handleClick = (e: MouseEvent) => {
      if (isTouchDevice) return;
      const rect = container.getBoundingClientRect();
      ripples.push({
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
        radius: 6,
        maxRadius: 210,
        alpha: 0.95,
      });
      if (ripples.length > 4) ripples.shift();
    };

    const resizeObserver =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
    resizeObserver?.observe(container);

    const intersectionObserver =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              isVisible = entries.some((entry) => entry.isIntersecting);
              syncRunningState();
            },
            { threshold: 0.01 }
          )
        : null;
    intersectionObserver?.observe(container);

    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (!isTouchDevice) {
      container.addEventListener('pointermove', handlePointerMove, { passive: true });
      container.addEventListener('pointerleave', handlePointerLeave, { passive: true });
      container.addEventListener('click', handleClick);
    }

    syncRunningState();

    return () => {
      running = false;
      cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (!isTouchDevice) {
        container.removeEventListener('pointermove', handlePointerMove);
        container.removeEventListener('pointerleave', handlePointerLeave);
        container.removeEventListener('click', handleClick);
      }
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
    };
  }, [allowAmbient, theme, containerRef, interactionMode, forceDark]);

  if (!allowAmbient) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 h-full w-full"
    />
  );
}
