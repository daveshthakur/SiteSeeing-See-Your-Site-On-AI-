import { useCallback, useRef, type MouseEvent, type ReactNode } from 'react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface TiltSceneCardProps {
  children: ReactNode;
  className?: string;
  /** Maximum tilt angle in degrees (clamped strictly <= 3deg) */
  maxTiltDeg?: number;
}

/**
 * GPU-composited hover tilt card (up to 3 degrees on desktop non-touch in Full motion mode).
 * Zero effect in Calm/Off modes or touch devices; animates transform only.
 */
export function TiltSceneCard({
  children,
  className = '',
  maxTiltDeg = 3,
}: TiltSceneCardProps) {
  const { isFull } = useMotionPreference();
  const cardRef = useRef<HTMLDivElement>(null);
  const clampedMax = Math.min(3, Math.max(0.5, maxTiltDeg));

  const handleMouseMove = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      if (!isFull) return;
      if (typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches) return;
      const el = cardRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const relX = (e.clientX - rect.left) / rect.width - 0.5;
      const relY = (e.clientY - rect.top) / rect.height - 0.5;
      const rotY = Math.max(-clampedMax, Math.min(clampedMax, relX * clampedMax * 2));
      const rotX = Math.max(-clampedMax, Math.min(clampedMax, -relY * clampedMax * 2));

      el.style.transform = `perspective(900px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg) translate3d(0, -2px, 0)`;
    },
    [isFull, clampedMax]
  );

  const handleMouseLeave = useCallback(() => {
    const el = cardRef.current;
    if (el) {
      el.style.transform = '';
    }
  }, []);

  return (
    <div
      ref={cardRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`transition-transform duration-200 ease-out will-change-transform ${className}`}
    >
      {children}
    </div>
  );
}
