import { useCallback, useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  LogIn,
  RotateCw,
} from 'lucide-react';
import {
  ABOUT_CONFIG,
  getFilledAboutStats,
  isConfiguredExternalUrl,
  type AboutFeatureItem,
  type AboutStatItem,
  type JourneyStageStatus,
} from '../../config/about.ts';
import { AccountAvatarMenu } from '../components/AccountAvatarMenu.tsx';
import { AnswerConstellation } from '../components/AnswerConstellation.tsx';
import { BrandMark } from '../components/BrandMark.tsx';
import { DotMatrixCanvas } from '../components/DotMatrixCanvas.tsx';
import { PrimaryActionButton } from '../components/TactileButtons.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { useMotionPreference, type MotionPreference } from '../theme/MotionProvider.tsx';
import { useTheme } from '../theme/ThemeProvider.tsx';
import { AboutPortrait } from './AboutPortrait.tsx';
import { useAboutSeo } from './useAboutSeo.ts';

gsap.registerPlugin(ScrollTrigger);

interface AboutPageProps {
  onGoToLanding: () => void;
  onOpenApp: (opts?: { mock?: boolean; tab?: string }) => void;
  onOpenSignIn: () => void;
  userEmail: string | null;
  userDisplayName: string | null;
  userPhotoURL: string | null;
  authReady: boolean;
  authBusy: boolean;
  onSignOut: () => void;
}

const MOTION_OPTIONS: Array<{ value: MotionPreference; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'calm', label: 'Calm' },
  { value: 'off', label: 'Off' },
];

function computeAllowRichDesktop(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  const wideEnough = window.matchMedia('(min-width: 1024px)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  return wideEnough && !reducedMotion && !coarsePointer;
}

function formatJourneyStatus(status: JourneyStageStatus): {
  label: string;
  textClass: string;
  surfaceClass: string;
} {
  if (status === 'done') {
    return {
      label: 'Done',
      textClass: 'text-[var(--signal-present)]',
      surfaceClass: 'border-[var(--signal-present)]/35 bg-[var(--signal-present-soft)]',
    };
  }
  if (status === 'in_progress') {
    return {
      label: 'In progress',
      textClass: 'text-[var(--accent-text-strong)]',
      surfaceClass: 'border-[var(--accent)]/40 bg-[var(--accent-soft)]',
    };
  }
  return {
    label: 'Planned',
    textClass: 'text-[var(--text-secondary)]',
    surfaceClass: 'border-[var(--border-strong)] bg-[var(--bg-subtle)]',
  };
}

/**
 * Animated stat counter over 600ms on first reveal only (Full mode).
 * Screen readers always read the exact final value immediately via sr-only text.
 */
function AboutStatCounter({ stat }: { stat: AboutStatItem }) {
  const { isFull } = useMotionPreference();
  const containerRef = useRef<HTMLDivElement>(null);

  const parsed = useMemo(() => {
    const match = stat.value.trim().match(/^([^0-9]*)(\d+(?:\.\d+)?)(.*)$/);
    if (!match) return null;
    return {
      prefix: match[1] ?? '',
      target: Number(match[2]),
      decimals: (match[2].split('.')[1] ?? '').length,
      suffix: match[3] ?? '',
    };
  }, [stat.value]);

  const [displayText, setDisplayText] = useState(stat.value);
  const animatedOnceRef = useRef(false);

  useEffect(() => {
    setDisplayText(stat.value);
    if (!isFull || !parsed || animatedOnceRef.current) return;
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;

    let rafId = 0;
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        animatedOnceRef.current = true;

        const start = performance.now();
        const duration = 600;
        const step = (now: number) => {
          const t = Math.min(1, (now - start) / duration);
          // Smooth ease-out curve matching cubic-bezier(0.2, 0.8, 0.2, 1)
          const eased = 1 - Math.pow(1 - t, 3);
          const current = parsed.target * eased;
          const formatted =
            parsed.decimals > 0
              ? current.toFixed(parsed.decimals)
              : String(Math.round(current));
          setDisplayText(`${parsed.prefix}${formatted}${parsed.suffix}`);
          if (t < 1) {
            rafId = requestAnimationFrame(step);
          } else {
            setDisplayText(stat.value);
          }
        };
        rafId = requestAnimationFrame(step);
      },
      { threshold: 0.2 }
    );

    observer.observe(el);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(rafId);
    };
  }, [isFull, parsed, stat.value]);

  return (
    <div
      ref={containerRef}
      className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3.5"
    >
      <p className="font-mono-data text-2xl font-medium text-[var(--accent)]">
        <span className="sr-only">{stat.value}</span>
        <span aria-hidden="true">{displayText}</span>
      </p>
      <p className="mt-1 text-xs font-medium text-[var(--text-primary)]">{stat.label}</p>
      <p className="mt-0.5 font-mono-data text-[11px] text-[var(--text-muted)]">
        As of {stat.asOf}
      </p>
    </div>
  );
}

export function AboutPage({
  onGoToLanding,
  onOpenApp,
  onOpenSignIn,
  userEmail,
  userDisplayName,
  userPhotoURL,
  authReady,
  authBusy,
  onSignOut,
}: AboutPageProps) {
  useAboutSeo();

  const { preference: motionPref, setPreference: setMotionPref, isFull, isOff } =
    useMotionPreference();
  const { resolvedTheme, setPreference: setThemePreference } = useTheme();

  const [allowRichDesktop, setAllowRichDesktop] = useState<boolean>(computeAllowRichDesktop);
  const [scrolled, setScrolled] = useState(false);
  const [flippedIds, setFlippedIds] = useState<Record<string, boolean>>({});
  const [reachedStageIdx, setReachedStageIdx] = useState<number>(0);
  const [expandedStageId, setExpandedStageId] = useState<string | null>(
    ABOUT_CONFIG.journey[0]?.id ?? null
  );

  const rootRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);
  const timelineWrapRef = useRef<HTMLDivElement>(null);
  const timelineSpineRef = useRef<HTMLDivElement>(null);
  const closingBandRef = useRef<HTMLElement>(null);
  const lenisRef = useRef<Lenis | null>(null);

  const enableRichDesktop = isFull && allowRichDesktop;
  const filledStats = useMemo(() => getFilledAboutStats(), []);

  // Live watch desktop width, reduced motion, and coarse pointer
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mqWidth = window.matchMedia('(min-width: 1024px)');
    const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mqCoarse = window.matchMedia('(pointer: coarse)');

    const sync = () => setAllowRichDesktop(computeAllowRichDesktop());
    sync();

    mqWidth.addEventListener?.('change', sync);
    mqReduced.addEventListener?.('change', sync);
    mqCoarse.addEventListener?.('change', sync);
    return () => {
      mqWidth.removeEventListener?.('change', sync);
      mqReduced.removeEventListener?.('change', sync);
      mqCoarse.removeEventListener?.('change', sync);
    };
  }, []);

  // Lenis smooth scroll strictly on /about in desktop Full mode (paused when tab is hidden)
  useEffect(() => {
    if (!enableRichDesktop) {
      lenisRef.current?.destroy();
      lenisRef.current = null;
      return;
    }

    const lenis = new Lenis({
      duration: 1.0,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      touchMultiplier: 1.1,
    });
    lenisRef.current = lenis;
    lenis.on('scroll', ScrollTrigger.update);

    let isTabVisible = !document.hidden;
    const onTick = (timeSeconds: number) => {
      if (!isTabVisible) return;
      lenis.raf(timeSeconds * 1000);
    };

    const onVisibilityChange = () => {
      isTabVisible = !document.hidden;
      if (isTabVisible) {
        lenis.start();
      } else {
        lenis.stop();
      }
    };

    gsap.ticker.add(onTick);
    gsap.ticker.lagSmoothing(0);
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      gsap.ticker.remove(onTick);
      lenis.off('scroll', ScrollTrigger.update);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, [enableRichDesktop]);

  // Top progress bar (transform-only) + sticky header blur
  useEffect(() => {
    let rafId = 0;
    const update = () => {
      rafId = 0;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      setScrolled(y > 10);
      const docHeight =
        document.documentElement.scrollHeight - document.documentElement.clientHeight;
      const ratio = docHeight > 0 ? Math.max(0, Math.min(1, y / docHeight)) : 0;
      if (progressBarRef.current) {
        progressBarRef.current.style.transform = `scaleX(${ratio.toFixed(4)})`;
      }
    };
    const onScroll = () => {
      if (rafId === 0) rafId = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, []);

  // GSAP ScrollTrigger: once-only staggered reveals, subtle parallax layers, and scroll-drawn timeline spine
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    if (isOff) {
      if (timelineSpineRef.current) {
        timelineSpineRef.current.style.transform = 'scaleY(1)';
      }
      setReachedStageIdx(ABOUT_CONFIG.journey.length - 1);
      return;
    }

    const ctx = gsap.context(() => {
      // Once-only staggered fade-and-rise reveals (Calm: gentle opacity; Full: subtle 14px rise)
      const revealBlocks = gsap.utils.toArray<HTMLElement>('[data-about-reveal]');
      revealBlocks.forEach((block) => {
        gsap.fromTo(
          block,
          { opacity: 0, y: isFull ? 14 : 0 },
          {
            opacity: 1,
            y: 0,
            duration: isFull ? 0.3 : 0.2,
            ease: 'power2.out',
            clearProps: 'transform',
            scrollTrigger: {
              trigger: block,
              start: 'top 88%',
              once: true,
            },
          }
        );
      });

      // Desktop Full only: subtle parallax layers in Hero and Why sections
      if (enableRichDesktop) {
        const parallaxLayers = gsap.utils.toArray<HTMLElement>('[data-parallax-depth]');
        parallaxLayers.forEach((layer) => {
          const depth = Number(layer.dataset.parallaxDepth || '14');
          const parentSection = layer.closest('section') ?? layer;
          gsap.fromTo(
            layer,
            { y: -depth },
            {
              y: depth,
              ease: 'none',
              scrollTrigger: {
                trigger: parentSection,
                start: 'top bottom',
                end: 'bottom top',
                scrub: 0.35,
                invalidateOnRefresh: true,
              },
            }
          );
        });
      }

      // Timeline spine draw (transform scaleY only) + once-only node activation
      const timelineWrap = timelineWrapRef.current;
      const spine = timelineSpineRef.current;
      if (timelineWrap && spine) {
        if (isFull) {
          gsap.fromTo(
            spine,
            { scaleY: 0 },
            {
              scaleY: 1,
              ease: 'none',
              scrollTrigger: {
                trigger: timelineWrap,
                start: 'top 72%',
                end: 'bottom 68%',
                scrub: 0.25,
                invalidateOnRefresh: true,
              },
            }
          );
        } else {
          spine.style.transform = 'scaleY(1)';
        }
      }

      const stageNodes = gsap.utils.toArray<HTMLElement>('[data-journey-stage]');
      stageNodes.forEach((node, idx) => {
        ScrollTrigger.create({
          trigger: node,
          start: 'top 76%',
          invalidateOnRefresh: true,
          onEnter: () => {
            setReachedStageIdx((prev) => Math.max(prev, idx));
          },
          onEnterBack: () => {
            setReachedStageIdx((prev) => Math.max(prev, idx));
          },
        });
      });

      ScrollTrigger.refresh();
    }, root);

    let fontReadyCancelled = false;
    document.fonts?.ready?.then(() => {
      if (!fontReadyCancelled) ScrollTrigger.refresh();
    });

    return () => {
      fontReadyCancelled = true;
      ctx.revert();
    };
  }, [enableRichDesktop, isFull, isOff]);

  // Refresh ScrollTrigger & Lenis whenever a stage build note expands/collapses or main height changes
  useEffect(() => {
    if (isOff) return;
    const rafId = requestAnimationFrame(() => {
      lenisRef.current?.resize();
      ScrollTrigger.refresh();
    });
    return () => cancelAnimationFrame(rafId);
  }, [expandedStageId, isOff]);

  useEffect(() => {
    if (isOff) return;
    const mainEl = mainRef.current;
    if (!mainEl || typeof ResizeObserver === 'undefined') return;

    let rafId = 0;
    const observer = new ResizeObserver(() => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = 0;
        lenisRef.current?.resize();
        ScrollTrigger.refresh();
      });
    });
    observer.observe(mainEl);

    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [isOff]);

  const scrollToSection = useCallback(
    (id: string) => {
      const target = document.getElementById(id);
      if (!target) return;
      if (lenisRef.current && enableRichDesktop) {
        lenisRef.current.resize();
        ScrollTrigger.refresh();
        lenisRef.current.scrollTo(target, { offset: -72 });
      } else {
        target.scrollIntoView({ behavior: isOff ? 'auto' : 'smooth', block: 'start' });
      }
    },
    [enableRichDesktop, isOff]
  );

  // Cursor spotlight handler for cards (Full mode only)
  const handleCardSpotlight = useCallback(
    (e: MouseEvent<HTMLElement>) => {
      if (!enableRichDesktop) return;
      const rect = e.currentTarget.getBoundingClientRect();
      e.currentTarget.style.setProperty('--spot-x', `${Math.round(e.clientX - rect.left)}px`);
      e.currentTarget.style.setProperty('--spot-y', `${Math.round(e.clientY - rect.top)}px`);
    },
    [enableRichDesktop]
  );

  const toggleResearchFlip = useCallback((id: string) => {
    setFlippedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleFeatureAction = useCallback(
    (feature: AboutFeatureItem) => {
      if (feature.status !== 'live') return;
      if (feature.routeTarget?.action === 'signin') {
        onOpenSignIn();
        return;
      }
      if (feature.routeTarget?.action === 'theme') {
        setThemePreference(resolvedTheme === 'dark' ? 'light' : 'dark');
        return;
      }
      onOpenApp({
        mock: feature.routeTarget?.mock,
        tab: feature.routeTarget?.tab,
      });
    },
    [onOpenApp, onOpenSignIn, resolvedTheme, setThemePreference]
  );

  const liveFeatures = useMemo(
    () => ABOUT_CONFIG.features.filter((f) => f.status === 'live'),
    []
  );
  const nextFeatures = useMemo(
    () => ABOUT_CONFIG.features.filter((f) => f.status === 'next'),
    []
  );

  const portfolioConfigured = isConfiguredExternalUrl(ABOUT_CONFIG.links.portfolio.url);
  const linkedinConfigured = isConfiguredExternalUrl(ABOUT_CONFIG.links.linkedin.url);
  const feedbackConfigured = isConfiguredExternalUrl(ABOUT_CONFIG.links.feedback.url);

  return (
    <div ref={rootRef} className="landing-root relative min-h-screen overflow-x-clip">
      {/* Subtle Theme-Adaptive Grain Overlay */}
      <div aria-hidden="true" className="landing-noise pointer-events-none fixed inset-0 z-0" />

      {/* Slim Sticky Navigation (3-zone contract) */}
      <header
        className={`sticky top-0 z-40 transition-[background-color,border-color,backdrop-filter] duration-200 ${
          scrolled
            ? 'border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/90 backdrop-blur-md'
            : 'border-b border-transparent bg-transparent'
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          {/* Zone 1: BrandMark */}
          <button
            type="button"
            onClick={onGoToLanding}
            aria-label="Back to SiteSeeing landing page"
            className="cursor-pointer whitespace-nowrap shrink-0"
          >
            <BrandMark />
          </button>

          {/* Zone 2: Concise single-line navigation links */}
          <nav aria-label="About page sections" className="hidden md:flex items-center gap-6 text-sm">
            <button
              type="button"
              onClick={onGoToLanding}
              className="about-link-underline text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              Home
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('why-siteseeing')}
              className="about-link-underline text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              Story
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('research')}
              className="about-link-underline text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              Research
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('features')}
              className="about-link-underline text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              Features
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('journey')}
              className="about-link-underline text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer whitespace-nowrap"
            >
              Journey
            </button>
          </nav>

          {/* Zone 3: Theme, Motion, and Account / Demo action */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <ThemeToggle compact />

            <div
              role="group"
              aria-label="Motion setting"
              className="hidden lg:inline-flex items-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px]"
            >
              {MOTION_OPTIONS.map((opt) => {
                const active = motionPref === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setMotionPref(opt.value)}
                    className={`rounded px-2 py-1 font-medium cursor-pointer transition-colors ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {authReady && userEmail ? (
              <AccountAvatarMenu
                displayName={userDisplayName}
                email={userEmail}
                photoURL={userPhotoURL}
                onOpenWorkspace={() => onOpenApp()}
                onSignOut={onSignOut}
              />
            ) : (
              <button
                type="button"
                disabled={authBusy}
                onClick={onOpenSignIn}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Sign in</span>
              </button>
            )}
          </div>
        </div>

        {/* Hairline scroll progress indicator */}
        <div
          aria-hidden="true"
          className="h-[2px] w-full overflow-hidden bg-transparent"
        >
          <div
            ref={progressBarRef}
            style={{ transform: 'scaleX(0)', transformOrigin: 'left center' }}
            className="h-full w-full bg-[var(--accent)] will-change-transform"
          />
        </div>
      </header>

      <main ref={mainRef} className="relative z-10">
        {/* ===================================================================
            BAND 1: HERO — Name, Role, Tagline, Portrait + Parallax Rings, Scroll Cue
            =================================================================== */}
        <section
          aria-labelledby="about-hero-heading"
          className="relative overflow-hidden border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          {/* Subtle parallax background geometry (Full desktop only) */}
          <div
            aria-hidden="true"
            data-parallax-depth="24"
            className="pointer-events-none absolute -top-24 right-[-10%] h-[420px] w-[420px] rounded-full opacity-70 will-change-transform"
            style={{
              background:
                'radial-gradient(circle, var(--hero-glow-primary) 0%, transparent 68%)',
            }}
          />
          <div
            aria-hidden="true"
            data-parallax-depth="-18"
            className="pointer-events-none absolute -bottom-24 left-[-8%] h-[360px] w-[360px] rounded-full opacity-60 will-change-transform"
            style={{
              background:
                'radial-gradient(circle, var(--hero-glow-secondary) 0%, transparent 70%)',
            }}
          />

          <div className="relative mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
              <div className="lg:col-span-7">
                <p className="font-mono-data text-xs text-[var(--accent)]">
                  The Builder and the Journey · SiteSeeing
                </p>

                <h1
                  id="about-hero-heading"
                  className="font-display mt-3 text-4xl font-medium tracking-tight text-[var(--text-primary)] sm:text-5xl lg:text-[56px] lg:leading-[1.08]"
                >
                  {ABOUT_CONFIG.person.name}
                </h1>

                <p className="mt-2 text-base font-medium text-[var(--text-secondary)] sm:text-lg">
                  {ABOUT_CONFIG.person.role}
                </p>

                <p className="mt-5 max-w-2xl text-lg leading-relaxed text-[var(--text-primary)] sm:text-xl">
                  “{ABOUT_CONFIG.person.tagline}”
                </p>

                <div className="mt-8 flex flex-wrap items-center gap-3">
                  <PrimaryActionButton
                    type="button"
                    onClick={() => onOpenApp({ mock: true, tab: 'dashboard' })}
                  >
                    <span>Try the demo</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </PrimaryActionButton>

                  <button
                    type="button"
                    onClick={() => scrollToSection('why-siteseeing')}
                    className="btn-secondary-draw inline-flex min-h-[44px] items-center gap-2 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] cursor-pointer whitespace-nowrap"
                  >
                    <span>Read the journey</span>
                    <ArrowDown className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Circular Portrait + Parallax Orbital Rings */}
              <div className="lg:col-span-5">
                <AboutPortrait enableDesktopInteractive={enableRichDesktop} />
              </div>
            </div>

            {/* Optional Stats Strip — renders ONLY stats whose values are filled in /config/about.ts */}
            {filledStats.length > 0 && (
              <div
                aria-label="Verified project milestones"
                className="mt-12 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3"
              >
                {filledStats.map((stat) => (
                  <AboutStatCounter key={stat.id} stat={stat} />
                ))}
              </div>
            )}
          </div>
        </section>

        {/* ===================================================================
            BAND 2: WHY SITESEEING EXISTS — Bio & Stage 1 with Parallax Depth
            =================================================================== */}
        <section
          id="why-siteseeing"
          aria-labelledby="why-heading"
          className="relative scroll-mt-[72px] overflow-hidden border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          {/* Parallax architectural layers (Full desktop only) */}
          <div
            aria-hidden="true"
            data-parallax-depth="20"
            className="bg-static-grid pointer-events-none absolute inset-x-0 -inset-y-12 opacity-60 will-change-transform"
          />
          <div
            aria-hidden="true"
            data-parallax-depth="-16"
            className="pointer-events-none absolute top-10 right-[6%] h-64 w-64 rounded-full border border-[var(--accent)]/18 will-change-transform"
          />

          <div
            data-about-reveal
            className="relative mx-auto max-w-[1200px] px-4 sm:px-6"
          >
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:gap-12">
              <div className="lg:col-span-4">
                <p className="font-mono-data text-xs text-[var(--accent)]">01 · Origin</p>
                <h2
                  id="why-heading"
                  className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
                >
                  Why SiteSeeing exists
                </h2>
              </div>

              <div className="space-y-5 lg:col-span-8">
                <div className="glass-card rounded-2xl p-6 sm:p-8">
                  <p className="text-base leading-relaxed text-[var(--text-primary)] sm:text-lg">
                    {ABOUT_CONFIG.journey[0]?.summary}
                  </p>
                  <p className="mt-4 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-[15px]">
                    {ABOUT_CONFIG.person.bio}
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 3: THE RESEARCH — 4 Interactive Flip Cards
            =================================================================== */}
        <section
          id="research"
          aria-labelledby="research-heading"
          className="scroll-mt-[72px] border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div data-about-reveal className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-end">
              <div className="max-w-2xl">
                <p className="font-mono-data text-xs text-[var(--accent)]">02 · The research</p>
                <h2
                  id="research-heading"
                  className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
                >
                  Four findings that shaped the product
                </h2>
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                Hover, focus, or tap any card to see what I did about it
              </p>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {ABOUT_CONFIG.researchCards.map((card) => {
                const flipped = Boolean(flippedIds[card.id]);
                return (
                  <div
                    key={card.id}
                    data-flipped={flipped ? 'true' : 'false'}
                    className="about-flip-scene h-[240px]"
                  >
                    <button
                      type="button"
                      aria-pressed={flipped}
                      aria-label={`${card.front}. Activate to see what I did about it: ${card.back}`}
                      onClick={() => toggleResearchFlip(card.id)}
                      onMouseMove={handleCardSpotlight}
                      className="about-flip-inner block h-full w-full cursor-pointer rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                    >
                      {/* Front face */}
                      <span className="about-flip-face spotlight-card glass-card flex flex-col justify-between rounded-2xl p-6">
                        <span className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                          <span className="font-mono-data">{card.index} · Finding</span>
                          <RotateCw className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                        </span>

                        <span className="font-display text-xl font-medium leading-snug text-[var(--text-primary)]">
                          {card.front}
                        </span>

                        <span className="text-xs font-medium text-[var(--accent-text-strong)]">
                          Flip for what I did →
                        </span>
                      </span>

                      {/* Back face */}
                      <span className="about-flip-face about-flip-back flex flex-col justify-between rounded-2xl border border-[var(--accent)]/50 bg-[var(--bg-surface)] p-6 shadow-[var(--shadow-card)]">
                        <span className="font-mono-data text-xs font-medium text-[var(--accent)]">
                          What I did about it
                        </span>

                        <span className="text-base font-medium leading-relaxed text-[var(--text-primary)]">
                          {card.back}
                        </span>

                        <span className="text-xs text-[var(--text-muted)]">
                          Tap or press Enter to flip back
                        </span>
                      </span>
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 4: WHAT YOU CAN USE RIGHT NOW — Live now & Coming next grid
            =================================================================== */}
        <section
          id="features"
          aria-labelledby="features-heading"
          className="scroll-mt-[72px] border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div data-about-reveal className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">
                03 · Current scope
              </p>
              <h2
                id="features-heading"
                className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
              >
                What you can use right now
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                Every live feature links directly into SiteSeeing. Planned items stay clearly
                labelled so you know what works today versus what is queued next.
              </p>
            </div>

            {/* Live Now */}
            <div className="mt-10">
              <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-2.5">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Live now
                </h3>
                <span className="font-mono-data text-xs text-[var(--signal-present)]">
                  Available today
                </span>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {liveFeatures.map((feat) => (
                  <button
                    key={feat.id}
                    type="button"
                    onClick={() => handleFeatureAction(feat)}
                    onMouseMove={handleCardSpotlight}
                    className="group spotlight-card about-card-lift flex h-full flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-5 text-left hover:border-[var(--accent)]/60 cursor-pointer"
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="rounded-[var(--radius-sm)] border border-[var(--signal-present)]/35 bg-[var(--signal-present-soft)] px-2 py-0.5 font-mono-data text-[11px] font-medium text-[var(--signal-present)]">
                          Live now
                        </span>
                        <ArrowRight
                          className="arrow-slide h-3.5 w-3.5 text-[var(--text-muted)] group-hover:text-[var(--accent)]"
                          aria-hidden="true"
                        />
                      </div>

                      <h4 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
                        {feat.title}
                      </h4>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {feat.benefit}
                      </p>
                    </div>

                    {/* Short preview emphasized cleanly on hover/focus without hiding content */}
                    <p className="mt-4 border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-relaxed text-[var(--text-muted)] group-hover:text-[var(--text-primary)] group-focus-visible:text-[var(--text-primary)] transition-colors">
                      {feat.preview}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Coming Next */}
            <div className="mt-12">
              <div className="flex items-baseline justify-between border-b border-[var(--border-hairline)] pb-2.5">
                <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                  Coming next
                </h3>
                <span className="font-mono-data text-xs text-[var(--text-muted)]">
                  Queued on the roadmap
                </span>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {nextFeatures.map((feat) => (
                  <div
                    key={feat.id}
                    onMouseMove={handleCardSpotlight}
                    className="spotlight-card flex h-full flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-5"
                  >
                    <div>
                      <span className="inline-block rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono-data text-[11px] font-medium text-[var(--text-secondary)]">
                        Coming next
                      </span>

                      <h4 className="mt-3 text-base font-semibold text-[var(--text-primary)]">
                        {feat.title}
                      </h4>
                      <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">
                        {feat.benefit}
                      </p>
                    </div>

                    <p className="mt-4 border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
                      {feat.preview}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 5: SEE IT IN ACTION — Interactive AnswerConstellation (SAMPLE DATA)
            =================================================================== */}
        <section
          id="see-it-in-action"
          aria-labelledby="constellation-heading"
          className="scroll-mt-[72px] border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div data-about-reveal className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">
                04 · See it in action · SAMPLE DATA
              </p>
              <h2
                id="constellation-heading"
                className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
              >
                Filter real-style counts, inspect every answer
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                This interactive sample uses a fictional brand ({ABOUT_CONFIG.constellationSample.brandName})
                and fictional peer products. Filter by AI engine or show named answers only to watch
                the raw counts and 95% confidence range recalculate immediately.
              </p>
            </div>

            <div className="mt-8">
              <AnswerConstellation />
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 6: THE JOURNEY — 8-Stage Scroll-Drawn Vertical Timeline + Sticky Rail
            =================================================================== */}
        <section
          id="journey"
          aria-labelledby="journey-heading"
          className="scroll-mt-[72px] border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:gap-12">
              {/* Left Sticky Chapter Rail (desktop only; stacked header on mobile) */}
              <div className="lg:col-span-4">
                <div className={isFull ? 'lg:sticky lg:top-24' : ''}>
                  <p className="font-mono-data text-xs text-[var(--accent)]">05 · The journey</p>
                  <h2
                    id="journey-heading"
                    className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
                  >
                    Eight stages, one phase at a time
                  </h2>
                  <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                    Click any stage to read a short build note. Every status is written plainly—done,
                    in progress, or planned.
                  </p>

                  {/* Compact desktop chapter jump list */}
                  <ol
                    aria-label="Journey stage index"
                    className="mt-6 hidden space-y-1.5 border-l border-[var(--border-hairline)] pl-3 lg:block"
                  >
                    {ABOUT_CONFIG.journey.map((stage, idx) => {
                      const reached = idx <= reachedStageIdx;
                      const isExpanded = expandedStageId === stage.id;
                      const statusMeta = formatJourneyStatus(stage.status);
                      return (
                        <li key={stage.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedStageId(stage.id);
                              scrollToSection(stage.id);
                            }}
                            className={`flex w-full items-center justify-between gap-2 rounded-[var(--radius-sm)] px-2.5 py-1.5 text-left text-xs cursor-pointer transition-colors ${
                              isExpanded
                                ? 'bg-[var(--bg-surface)] font-medium text-[var(--text-primary)]'
                                : reached
                                  ? 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                            }`}
                          >
                            <span className="truncate">
                              <span className="font-mono-data mr-1.5 text-[11px] text-[var(--accent)]">
                                {stage.number}
                              </span>
                              {stage.title}
                            </span>
                            <span className={`font-mono-data text-[10px] shrink-0 ${statusMeta.textClass}`}>
                              {statusMeta.label}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>
              </div>

              {/* Right Scroll-Drawn Vertical Timeline */}
              <div ref={timelineWrapRef} className="relative lg:col-span-8">
                {/* Base track + scroll-drawn active spine (transform scaleY only) */}
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute top-3 bottom-3 left-[15px] w-[2px] bg-[var(--border-hairline)]"
                />
                <div
                  ref={timelineSpineRef}
                  aria-hidden="true"
                  style={{ transform: 'scaleY(0)', transformOrigin: 'top center' }}
                  className="pointer-events-none absolute top-3 bottom-3 left-[15px] w-[2px] bg-[var(--accent)] will-change-transform"
                />

                <ol className="space-y-5">
                  {ABOUT_CONFIG.journey.map((stage, idx) => {
                    const reached = idx <= reachedStageIdx || isOff;
                    const expanded = expandedStageId === stage.id;
                    const statusMeta = formatJourneyStatus(stage.status);

                    return (
                      <li
                        key={stage.id}
                        id={stage.id}
                        data-journey-stage
                        className="relative scroll-mt-24 pl-10 sm:pl-12"
                      >
                        {/* Timeline Node (activates once when reached) */}
                        <span
                          aria-hidden="true"
                          className={`absolute top-5 left-[7px] flex h-[18px] w-[18px] items-center justify-center rounded-full border-2 ${
                            isOff ? '' : 'transition-colors duration-200'
                          } ${
                            reached
                              ? 'border-[var(--accent)] bg-[var(--accent)]'
                              : 'border-[var(--border-strong)] bg-[var(--bg-canvas)]'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              reached ? 'bg-[var(--accent-ink)]' : 'bg-transparent'
                            }`}
                          />
                        </span>

                        <div
                          onMouseMove={handleCardSpotlight}
                          className={`spotlight-card rounded-xl border bg-[var(--bg-surface)] ${
                            isOff ? '' : 'transition-colors duration-200'
                          } ${
                            expanded
                              ? 'border-[var(--accent)]/55 shadow-[var(--shadow-card)]'
                              : 'border-[var(--border-hairline)] hover:border-[var(--border-strong)]'
                          }`}
                        >
                          <button
                            type="button"
                            aria-expanded={expanded}
                            aria-controls={`${stage.id}-detail`}
                            onClick={() =>
                              setExpandedStageId((prev) => (prev === stage.id ? null : stage.id))
                            }
                            className="flex w-full items-start justify-between gap-4 p-5 text-left cursor-pointer"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2.5">
                                <span className="font-mono-data text-xs font-medium text-[var(--accent)]">
                                  Stage {stage.number}
                                </span>
                                <span
                                  className={`rounded-[var(--radius-sm)] border px-2 py-0.5 font-mono-data text-[11px] font-medium ${statusMeta.surfaceClass} ${statusMeta.textClass}`}
                                >
                                  {statusMeta.label}
                                </span>
                              </div>

                              <h3 className="mt-2 font-display text-xl font-medium text-[var(--text-primary)]">
                                {stage.title}
                              </h3>

                              <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                                {stage.summary}
                              </p>
                            </div>

                            {stage.note && (
                              <ChevronDown
                                className={`mt-1 h-4 w-4 shrink-0 text-[var(--text-muted)] ${
                                  isOff ? '' : 'transition-transform duration-200'
                                } ${expanded ? 'rotate-180 text-[var(--accent)]' : ''}`}
                                aria-hidden="true"
                              />
                            )}
                          </button>

                          {stage.note && expanded && (
                            <div
                              id={`${stage.id}-detail`}
                              className="border-t border-[var(--border-hairline)] bg-[var(--bg-inset)] px-5 py-3.5 text-xs leading-relaxed text-[var(--text-secondary)] rounded-b-xl"
                            >
                              <span className="font-medium text-[var(--text-primary)]">
                                Build note:{' '}
                              </span>
                              {stage.note}
                            </div>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 7: HOW I BUILD — 4 Principles
            =================================================================== */}
        <section
          id="principles"
          aria-labelledby="principles-heading"
          className="scroll-mt-[72px] border-b border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div data-about-reveal className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">06 · How I build</p>
              <h2
                id="principles-heading"
                className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
              >
                Four rules I hold this project to
              </h2>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
              {ABOUT_CONFIG.principles.map((item) => (
                <article
                  key={item.id}
                  onMouseMove={handleCardSpotlight}
                  className="spotlight-card about-card-lift glass-card rounded-2xl p-6"
                >
                  <p className="font-mono-data text-xs text-[var(--accent)]">{item.number}</p>
                  <h3 className="font-display mt-3 text-xl font-medium text-[var(--text-primary)]">
                    {item.title}
                  </h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
                    {item.detail}
                  </p>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* ===================================================================
            BAND 8: CLOSING BAND — Primary CTAs, Feedback, Portfolio & LinkedIn
            =================================================================== */}
        <section
          ref={closingBandRef}
          aria-labelledby="closing-heading"
          className="relative scroll-mt-[72px] overflow-hidden py-12 sm:py-16"
        >
          {/* Single ambient animation strictly scoped to this band (pauses off-screen / hidden tab) */}
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <DotMatrixCanvas containerRef={closingBandRef} />
          </div>

          <div
            data-about-reveal
            className="relative z-10 mx-auto max-w-[1200px] px-4 sm:px-6"
          >
            <div className="glass-card rounded-2xl p-7 sm:p-10">
              <div className="max-w-2xl">
                <p className="font-mono-data text-xs text-[var(--accent)]">
                  Try it yourself
                </p>
                <h2
                  id="closing-heading"
                  className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
                >
                  Check the evidence behind AI answers today
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
                  Open the public demo with zero sign-up, continue with Google to save your own
                  projects, or send honest feedback on what would make SiteSeeing more useful.
                </p>
              </div>

              {/* Primary CTAs (magnetic pull <= 6px, click ripple, 12-dot burst on primary CTAs) */}
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <PrimaryActionButton
                  type="button"
                  onClick={() => onOpenApp({ mock: true, tab: 'dashboard' })}
                >
                  <span>Try the demo</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </PrimaryActionButton>

                <PrimaryActionButton
                  type="button"
                  onClick={onOpenSignIn}
                  className="!bg-[var(--bg-surface)] !text-[var(--text-primary)] border border-[var(--border-strong)] hover:!border-[var(--accent)] hover:!bg-[var(--bg-subtle)] !shadow-none"
                >
                  <LogIn className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  <span>Continue with Google</span>
                </PrimaryActionButton>

                {feedbackConfigured ? (
                  <a
                    href={ABOUT_CONFIG.links.feedback.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-secondary-draw inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-sm font-medium text-[var(--text-primary)] hover:border-[var(--accent)] whitespace-nowrap"
                  >
                    <span>{ABOUT_CONFIG.links.feedback.label}</span>
                    <ArrowUpRight className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  </a>
                ) : (
                  <span
                    title="Set links.feedback.url in config/about.ts to enable this link"
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[var(--radius-md)] border border-dashed border-[var(--border-strong)] px-4 py-2 text-xs text-[var(--text-muted)] whitespace-nowrap"
                  >
                    <span>Give feedback · Add URL in config/about.ts</span>
                  </span>
                )}
              </div>

              {/* External Profile Links (Portfolio & LinkedIn) */}
              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-[var(--border-hairline)] pt-5 text-sm">
                <span className="text-xs font-medium text-[var(--text-muted)]">
                  Elsewhere by {ABOUT_CONFIG.person.name}:
                </span>

                {portfolioConfigured && (
                  <a
                    href={ABOUT_CONFIG.links.portfolio.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="about-link-underline gap-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                  >
                    <span>{ABOUT_CONFIG.links.portfolio.label}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                )}

                {linkedinConfigured ? (
                  <a
                    href={ABOUT_CONFIG.links.linkedin.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="about-link-underline gap-1 font-medium text-[var(--text-primary)] hover:text-[var(--accent)]"
                  >
                    <span>{ABOUT_CONFIG.links.linkedin.label}</span>
                    <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </a>
                ) : (
                  <span className="text-xs text-[var(--text-muted)]">
                    LinkedIn · Add URL in config/about.ts
                  </span>
                )}
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* Quiet Footer */}
      <footer className="relative z-10 border-t border-[var(--border-hairline)] py-10">
        <div className="mx-auto flex max-w-[1200px] flex-col items-start justify-between gap-4 px-4 sm:flex-row sm:items-center sm:px-6">
          <BrandMark />
          <div className="flex flex-wrap items-center gap-5 text-xs text-[var(--text-muted)]">
            <button
              type="button"
              onClick={onGoToLanding}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              Landing page
            </button>
            <button
              type="button"
              onClick={() => onOpenApp({ mock: true, tab: 'dashboard' })}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              Try demo
            </button>
            <button
              type="button"
              onClick={() => onOpenApp()}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              Open app
            </button>
            {portfolioConfigured && (
              <a
                href={ABOUT_CONFIG.links.portfolio.url}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:text-[var(--text-primary)]"
              >
                Portfolio
              </a>
            )}
          </div>
        </div>
      </footer>
    </div>
  );
}
