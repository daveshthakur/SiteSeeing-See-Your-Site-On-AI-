import { useState } from 'react';

interface BrandMarkProps {
  className?: string;
}

interface BrandEmblemProps {
  size?: number;
  className?: string;
}

const BRAND_EMBLEM_SRC = '/src/assets/images/siteseeing_brand_emblem_1795619182980.jpg';

/**
 * Adaptive optical aperture and horizon viewfinder vector mark.
 * Uses currentColor + var(--accent) for razor-sharp rendering in both Light and Dark themes.
 */
export function SiteSeeingApertureSvg({
  size = 24,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      {/* Precision architectural viewfinder brackets */}
      <path
        d="M3.5 9V5C3.5 4.17 4.17 3.5 5 3.5H9"
        stroke="currentColor"
        strokeOpacity="0.62"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
      <path
        d="M19 3.5H23C23.83 3.5 24.5 4.17 24.5 5V9"
        stroke="currentColor"
        strokeOpacity="0.62"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
      <path
        d="M24.5 19V23C24.5 23.83 23.83 24.5 23 24.5H19"
        stroke="currentColor"
        strokeOpacity="0.62"
        strokeWidth="1.5"
        strokeLinecap="square"
      />
      <path
        d="M9 24.5H5C4.17 24.5 3.5 23.83 3.5 23V19"
        stroke="currentColor"
        strokeOpacity="0.62"
        strokeWidth="1.5"
        strokeLinecap="square"
      />

      {/* Horizontal horizon sightline ticks */}
      <line
        x1="1.75"
        y1="14"
        x2="6.25"
        y2="14"
        stroke="currentColor"
        strokeOpacity="0.78"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      <line
        x1="21.75"
        y1="14"
        x2="26.25"
        y2="14"
        stroke="currentColor"
        strokeOpacity="0.78"
        strokeWidth="1.4"
        strokeLinecap="round"
      />

      {/* Outer optical lens ring */}
      <circle
        cx="14"
        cy="14"
        r="7.4"
        stroke="currentColor"
        strokeOpacity="0.82"
        strokeWidth="1.35"
      />

      {/* Subtle aperture blade hints */}
      <path
        d="M14 6.8L17.4 10.6M21.2 14L17.4 17.4M14 21.2L10.6 17.4M6.8 14L10.6 10.6"
        stroke="currentColor"
        strokeOpacity="0.34"
        strokeWidth="1"
        strokeLinecap="round"
      />

      {/* Warm amber focal ring & optical core */}
      <circle cx="14" cy="14" r="4.1" stroke="var(--accent)" strokeWidth="2.1" />
      <circle cx="14" cy="14" r="1.45" fill="var(--accent)" />
    </svg>
  );
}

/**
 * Primary navigation brand lockup: adaptive vector optical aperture mark + SiteSeeing wordmark.
 */
export function BrandMark({ className = '' }: BrandMarkProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 select-none whitespace-nowrap ${className}`}>
      <SiteSeeingApertureSvg size={24} className="text-[var(--text-primary)]" />
      <span className="font-display text-xl font-semibold tracking-tight text-[var(--text-primary)]">
        Site<span className="text-[var(--accent)]">Seeing</span>
      </span>
    </span>
  );
}

/**
 * High-resolution generated square SiteSeeing brand emblem with automatic vector fallback.
 */
export function BrandEmblem({ size = 44, className = '' }: BrandEmblemProps) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      style={{ width: size, height: size }}
      className={`relative shrink-0 overflow-hidden rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[#111214] shadow-xs ${className}`}
    >
      {!imgFailed ? (
        <img
          src={BRAND_EMBLEM_SRC}
          alt="SiteSeeing optical aperture and horizon viewfinder emblem"
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center bg-[#111214] text-[#f3f4f6]">
          <SiteSeeingApertureSvg size={Math.round(size * 0.72)} />
        </div>
      )}
    </div>
  );
}
