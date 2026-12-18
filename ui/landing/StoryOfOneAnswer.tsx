import { useEffect, useMemo, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { motion } from 'motion/react';
import {
  ArrowDown,
  ArrowRight,
  Check,
  Eye,
  FileText,
  Sparkles,
} from 'lucide-react';
import { DotMatrixCanvas } from '../components/DotMatrixCanvas.tsx';
import { ParticleFieldCanvas } from '../components/ParticleFieldCanvas.tsx';
import { PrimaryActionButton, SecondaryActionButton } from '../components/TactileButtons.tsx';
import { useMotionPreference } from '../theme/MotionProvider.tsx';
import { SceneProgressRail } from './SceneProgressRail.tsx';
import {
  CONSTELLATION_EDGES,
  SAMPLE_BRAND,
  SAMPLE_QUESTION,
  STORY_ANSWERS,
  STORY_SCENES,
} from './storyData.ts';
import { TiltSceneCard } from './TiltSceneCard.tsx';

gsap.registerPlugin(ScrollTrigger);

interface StoryOfOneAnswerProps {
  /** Whether desktop GSAP ScrollTrigger pinning + Lenis is currently active */
  enablePinnedStory: boolean;
  heroRef: React.RefObject<HTMLElement | null>;
  onTrySampleData: () => void;
  onContinueWithGoogle: () => void;
  onJumpToScene: (sceneId: string) => void;
}

function renderBrandHighlight(text: string, brand: string, highlightClass = '') {
  const parts = text.split(brand);
  if (parts.length === 1) return text;
  return parts.map((part, idx) => (
    <span key={idx}>
      {part}
      {idx < parts.length - 1 && (
        <mark
          className={`rounded-[3px] bg-[var(--accent-soft)] px-1 py-0.5 font-semibold text-[var(--accent-text-strong)] ${highlightClass}`}
        >
          {brand}
        </mark>
      )}
    </span>
  ));
}

function GoogleMiniGIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 18 18" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M17.64 9.20455C17.64 8.56636 17.5827 7.95273 17.4764 7.36364H9V10.845H13.8436C13.635 11.97 13.0009 12.9232 12.0477 13.5614V15.8195H14.9564C16.6582 14.2527 17.64 11.9455 17.64 9.20455Z"
      />
      <path
        fill="#34A853"
        d="M9 18C11.43 18 13.4673 17.1941 14.9564 15.8195L12.0477 13.5614C11.2418 14.1014 10.2109 14.4205 9 14.4205C6.65591 14.4205 4.67182 12.8373 3.96409 10.71H0.957275V13.0418C2.43818 15.9832 5.48182 18 9 18Z"
      />
      <path
        fill="#FBBC05"
        d="M3.96409 10.71C3.78409 10.17 3.68182 9.59318 3.68182 9C3.68182 8.40682 3.78409 7.83 3.96409 7.29V4.95818H0.957275C0.347727 6.17318 0 7.54773 0 9C0 10.4523 0.347727 11.8268 0.957275 13.0418L3.96409 10.71Z"
      />
      <path
        fill="#EA4335"
        d="M9 3.57955C10.3214 3.57955 11.5077 4.03364 12.4405 4.92545L15.0218 2.34409C13.4632 0.891818 11.4259 0 9 0C5.48182 0 2.43818 2.01682 0.957275 4.95818L3.96409 7.29C4.67182 5.16273 6.65591 3.57955 9 3.57955Z"
      />
    </svg>
  );
}

/**
 * 7-scene scroll-driven showcase: "The Story of One Answer".
 * - Desktop Full motion: GSAP ScrollTrigger pinned scrubbed choreography (transform + opacity only).
 * - Calm / Off / Mobile: Unpinned stacked story chapters with clean fade-and-rise reveals (or instant in Off).
 * - Zero API calls; all sample UI explicitly labelled "Sample data".
 */
export function StoryOfOneAnswer({
  enablePinnedStory,
  heroRef,
  onTrySampleData,
  onContinueWithGoogle,
  onJumpToScene,
}: StoryOfOneAnswerProps) {
  const { isOff, easeSettle } = useMotionPreference();

  const storyRootRef = useRef<HTMLDivElement>(null);
  const scene7Ref = useRef<HTMLElement>(null);

  // Refs for DOM-level scrubbed text updates (no React re-render storm while scrubbing)
  const typedTextRef = useRef<HTMLSpanElement>(null);
  const scene3CounterRef = useRef<HTMLSpanElement>(null);
  const scene6CountRef = useRef<HTMLSpanElement>(null);
  const scene6StatusRef = useRef<HTMLParagraphElement>(null);

  // Interactive states (always usable, especially in Calm/Off/Mobile modes)
  const [activeSceneIdx, setActiveSceneIdx] = useState(0);
  const [railVisible, setRailVisible] = useState(true);
  const [inspectedIdx, setInspectedIdx] = useState(0);
  const [manualFixStage, setManualFixStage] = useState<'before' | 'after'>('after');

  const inspectedSample = useMemo(
    () => STORY_ANSWERS[inspectedIdx] ?? STORY_ANSWERS[0],
    [inspectedIdx]
  );

  // Track active scene index & rail visibility in stacked mode (Calm/Off/Mobile)
  useEffect(() => {
    if (enablePinnedStory) return;
    const root = storyRootRef.current;
    if (!root || typeof IntersectionObserver === 'undefined') return;

    const sceneEls = STORY_SCENES.map((s) => document.getElementById(s.id)).filter(
      (el): el is HTMLElement => Boolean(el)
    );

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = STORY_SCENES.findIndex((s) => s.id === entry.target.id);
            if (idx !== -1) setActiveSceneIdx(idx);
          }
        }
      },
      { threshold: 0.35 }
    );
    sceneEls.forEach((el) => observer.observe(el));

    const rootObs = new IntersectionObserver(
      (entries) => {
        setRailVisible(entries.some((e) => e.isIntersecting));
      },
      { threshold: 0.02 }
    );
    rootObs.observe(root);

    return () => {
      observer.disconnect();
      rootObs.disconnect();
    };
  }, [enablePinnedStory]);

  // GSAP ScrollTrigger pinned choreography — Desktop Full motion ONLY; strictly cleaned up on unmount/route change
  useEffect(() => {
    const root = storyRootRef.current;
    if (!root) return;

    if (!enablePinnedStory) {
      // Restore settled static text for Calm / Off / Mobile
      if (typedTextRef.current) typedTextRef.current.textContent = SAMPLE_QUESTION;
      if (scene3CounterRef.current) scene3CounterRef.current.textContent = '3 of 5';
      return;
    }

    const ctx = gsap.context(() => {
      // Visibility tracker for right-hand SceneProgressRail
      ScrollTrigger.create({
        trigger: root,
        start: 'top 60%',
        end: 'bottom 40%',
        invalidateOnRefresh: true,
        onEnter: () => setRailVisible(true),
        onEnterBack: () => setRailVisible(true),
        onLeave: () => setRailVisible(false),
        onLeaveBack: () => setRailVisible(true),
      });

      // SCENE 1: Hero — Focal Answer Card zooms outward into the cluster field
      const tl1 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-1',
          start: 'top 66px',
          end: '+=105%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(0),
          onEnterBack: () => setActiveSceneIdx(0),
        },
      });
      tl1
        .to(
          '.s1-focal-card',
          {
            scale: 0.22,
            y: -24,
            opacity: 0,
            duration: 0.72,
            ease: 'power2.inOut',
          },
          0.15
        )
        .fromTo(
          '.s1-dot-halo',
          { scale: 0.55, opacity: 0 },
          { scale: 1.35, opacity: 0.9, duration: 0.55, ease: 'power2.out' },
          0.35
        )
        .to(
          '.s1-copy',
          {
            y: -20,
            opacity: 0.35,
            duration: 0.55,
            ease: 'power1.out',
          },
          0.45
        );

      // SCENE 2: Buyer question types out while camera smoothly zooms in
      const typeState = { chars: 0 };
      const tl2 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-2',
          start: 'top 66px',
          end: '+=100%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(1),
          onEnterBack: () => setActiveSceneIdx(1),
        },
      });
      tl2
        .fromTo(
          '.s2-camera',
          { scale: 0.92, y: 18, opacity: 0.75 },
          { scale: 1.04, y: 0, opacity: 1, duration: 1, ease: 'power1.inOut' },
          0
        )
        .to(
          typeState,
          {
            chars: SAMPLE_QUESTION.length,
            duration: 0.72,
            ease: 'none',
            onUpdate: () => {
              if (typedTextRef.current) {
                const count = Math.max(0, Math.min(SAMPLE_QUESTION.length, Math.round(typeState.chars)));
                typedTextRef.current.textContent = SAMPLE_QUESTION.slice(0, count);
              }
            },
          },
          0.08
        )
        .fromTo(
          '.s2-prompt-meta',
          { opacity: 0, y: 10 },
          { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out' },
          0.72
        );

      // SCENE 3: Five assistants fly in from staggered directions at parallax depths + counter ticks to 3 of 5
      const countState = { val: 0 };
      const tl3 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-3',
          start: 'top 66px',
          end: '+=125%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(2),
          onEnterBack: () => setActiveSceneIdx(2),
        },
      });

      STORY_ANSWERS.forEach((ans, idx) => {
        tl3.fromTo(
          `.s3-card-${idx}`,
          {
            x: ans.fromX,
            y: ans.fromY,
            rotation: ans.fromRotate,
            opacity: 0,
            scale: 0.9,
          },
          {
            x: 0,
            y: ans.depthOffsetY,
            rotation: 0,
            opacity: 1,
            scale: 1,
            duration: 0.42,
            ease: 'power2.out',
          },
          idx * 0.1
        );
      });

      tl3
        .fromTo(
          '.s3-brand-mark',
          { opacity: 0.45 },
          { opacity: 1, duration: 0.25, stagger: 0.06 },
          0.56
        )
        .to(
          countState,
          {
            val: 3,
            duration: 0.45,
            ease: 'none',
            onUpdate: () => {
              if (scene3CounterRef.current) {
                scene3CounterRef.current.textContent = `${Math.round(countState.val)} of 5`;
              }
            },
          },
          0.35
        );

      // SCENE 4: Cards collapse into Answer Constellation dots + honest range bar expands
      const tl4 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-4',
          start: 'top 66px',
          end: '+=115%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(3),
          onEnterBack: () => setActiveSceneIdx(3),
        },
      });
      tl4
        .fromTo(
          '.s4-collapse-card',
          { scale: 1, opacity: 0.95, y: 0 },
          { scale: 0.2, opacity: 0, y: 18, duration: 0.36, stagger: 0.04, ease: 'power2.in' },
          0.04
        )
        .fromTo(
          '.s4-constellation-wrap',
          { scale: 0.86, opacity: 0 },
          { scale: 1, opacity: 1, duration: 0.42, ease: 'power2.out' },
          0.26
        )
        .fromTo(
          '.s4-range-fill',
          { scaleX: 0 },
          { scaleX: 1, duration: 0.4, ease: 'power2.out' },
          0.52
        )
        .fromTo(
          '.s4-range-marker',
          { opacity: 0, scale: 0.6 },
          { opacity: 1, scale: 1, duration: 0.22, ease: 'power2.out' },
          0.74
        )
        .fromTo(
          '.s4-range-note',
          { opacity: 0, y: 8 },
          { opacity: 1, y: 0, duration: 0.25, ease: 'power2.out' },
          0.72
        );

      // SCENE 5: Zoom into one dot as Evidence Drawer slides in with highlighted brand text
      const tl5 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-5',
          start: 'top 66px',
          end: '+=115%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(4),
          onEnterBack: () => setActiveSceneIdx(4),
        },
      });
      tl5
        .fromTo(
          '.s5-constellation-zoom',
          { scale: 0.96, x: 0 },
          { scale: 1.08, x: 0, duration: 0.55, ease: 'power2.inOut' },
          0.08
        )
        .fromTo(
          '.s5-drawer',
          { x: 48, opacity: 0 },
          { x: 0, opacity: 1, duration: 0.52, ease: 'power2.out' },
          0.26
        );

      // SCENE 6: Fix a gap, re-test — dim Perplexity dot illuminates to warm amber along timeline
      const fixState = { pct: 0 };
      const tl6 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-6',
          start: 'top 66px',
          end: '+=115%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(5),
          onEnterBack: () => setActiveSceneIdx(5),
        },
      });
      tl6
        .fromTo(
          '.s6-timeline-fill',
          { scaleX: 0 },
          { scaleX: 1, duration: 0.85, ease: 'none' },
          0.06
        )
        .fromTo(
          '.s6-turning-dot-amber',
          { opacity: 0, scale: 0.6, transformOrigin: '50% 50%' },
          { opacity: 1, scale: 1.15, transformOrigin: '50% 50%', duration: 0.35, ease: 'power2.out' },
          0.52
        )
        .fromTo(
          '.s6-turning-ring',
          { opacity: 0, scale: 0.5, transformOrigin: '50% 50%' },
          { opacity: 0.9, scale: 1.4, transformOrigin: '50% 50%', duration: 0.4, ease: 'power2.out' },
          0.52
        )
        .to(
          fixState,
          {
            pct: 1,
            duration: 0.85,
            ease: 'none',
            onUpdate: () => {
              const isAfter = fixState.pct >= 0.58;
              if (scene6CountRef.current) {
                scene6CountRef.current.textContent = isAfter ? '4 of 5 answers' : '3 of 5 answers';
              }
              if (scene6StatusRef.current) {
                scene6StatusRef.current.textContent = isAfter
                  ? 'After re-test (+1 mention verified)'
                  : 'Before fix (baseline snapshot)';
              }
            },
          },
          0.06
        );

      // SCENE 7: Action CTA over reactive Dot-Matrix Canvas
      const tl7 = gsap.timeline({
        scrollTrigger: {
          trigger: '#scene-7',
          start: 'top 66px',
          end: '+=95%',
          pin: true,
          scrub: 0.25,
          anticipatePin: 1,
          invalidateOnRefresh: true,
          onEnter: () => setActiveSceneIdx(6),
          onEnterBack: () => setActiveSceneIdx(6),
        },
      });
      tl7.fromTo(
        '.s7-stage',
        { y: 24, opacity: 0.72, scale: 0.97 },
        { y: 0, opacity: 1, scale: 1, duration: 0.65, ease: 'power2.out' },
        0
      );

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
  }, [enablePinnedStory]);

  // Helper props for Calm / Mobile simple fade-and-rise reveals (disabled in Off and Pinned Desktop Full)
  const stackedRevealProps =
    !enablePinnedStory && !isOff
      ? {
          initial: { opacity: 0, y: 16 },
          whileInView: { opacity: 1, y: 0 },
          viewport: { once: true, amount: 0.2 },
          transition: { duration: 0.28, ease: easeSettle },
        }
      : {};

  const sceneFrameClass = enablePinnedStory
    ? 'relative flex min-h-[calc(100vh-66px)] items-center border-b border-[var(--border-hairline)] py-10 scroll-mt-[72px]'
    : 'relative border-b border-[var(--border-hairline)] py-12 sm:py-16 scroll-mt-[72px]';

  const heroSample = STORY_ANSWERS[0];

  return (
    <div ref={storyRootRef} className="relative">
      {/* Slim Right-Side Scroll Progress Rail (desktop xl+) */}
      <SceneProgressRail
        scenes={STORY_SCENES}
        activeIndex={activeSceneIdx}
        visible={railVisible}
        onJumpToScene={onJumpToScene}
      />

      {/* ===================================================================
          SCENE 1: HERO — Split layout with focal card zooming into cluster dots
          =================================================================== */}
      <section
        id="scene-1"
        ref={heroRef}
        aria-labelledby="hero-heading"
        className={`relative overflow-hidden border-b border-[var(--border-hairline)] scroll-mt-[72px] ${
          enablePinnedStory
            ? 'flex min-h-[calc(100vh-66px)] items-center py-10'
            : 'pt-10 pb-14 sm:pt-14 sm:pb-20'
        }`}
      >
        {/* Interactive Cluster Field (60 desktop / 28 mobile; cursor cluster + click shockwave ring) */}
        <ParticleFieldCanvas containerRef={heroRef} interactionMode="cluster" />

        {/* Subtle ambient theme-adaptive glows */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div
            style={{ backgroundColor: 'var(--hero-glow-primary)' }}
            className="absolute top-6 left-[10%] h-72 w-72 rounded-full blur-3xl"
          />
          <div
            style={{ backgroundColor: 'var(--hero-glow-secondary)' }}
            className="absolute right-[10%] bottom-8 h-64 w-64 rounded-full blur-3xl"
          />
        </div>

        <div className="relative z-10 mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-8">
            {/* Left: Immediate 5-second clarity without scrolling */}
            <div className="s1-copy lg:col-span-7">
              <p className="font-mono-data text-xs text-[var(--accent)]">
                01 · Honest AI visibility check
              </p>
              <h1
                id="hero-heading"
                className="font-display mt-3 text-[38px] leading-[1.08] font-medium tracking-tight text-[var(--text-primary)] sm:text-[52px] lg:text-[64px]"
              >
                When buyers ask AI who to choose,{' '}
                <span className="text-[var(--accent)]">does it say your name?</span>
              </h1>

              <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--text-secondary)] sm:text-lg">
                SiteSeeing asks AI assistants the questions your customers ask, counts how often
                you are named, and shows the exact answers behind every number.
              </p>

              <p className="mt-3 text-xs font-medium text-[var(--text-muted)] sm:text-sm">
                No sign-up to try. Counts you can check, not scores you have to trust.
              </p>

              <div className="mt-7 flex flex-wrap items-center gap-3.5">
                <PrimaryActionButton type="button" onClick={onTrySampleData}>
                  <span>Try with sample data</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </PrimaryActionButton>

                <SecondaryActionButton
                  type="button"
                  onClick={() => onJumpToScene('scene-2')}
                >
                  <span>Follow one answer</span>
                  <ArrowDown className="arrow-slide h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                </SecondaryActionButton>
              </div>
            </div>

            {/* Right: Focal Sample Answer Card zooming out into the field of dots */}
            <div className="relative lg:col-span-5">
              {/* Target dot cluster reveal when card zooms out */}
              <div
                aria-hidden="true"
                className="s1-dot-halo pointer-events-none absolute inset-0 flex items-center justify-center opacity-0"
              >
                <div className="h-24 w-24 rounded-full border border-[var(--accent)]/40 bg-[var(--accent-soft)] blur-sm" />
              </div>

              <div className="s1-focal-card will-change-transform">
                <TiltSceneCard>
                  <article className="glass-card rounded-xl p-5 sm:p-6">
                    <div className="flex items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3 text-xs">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-[var(--text-primary)]">
                          {heroSample.engine}
                        </span>
                        <span aria-hidden="true" className="text-[var(--text-muted)]">
                          ·
                        </span>
                        <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                          Sample data
                        </span>
                      </div>
                      <span className="font-mono-data text-[11px] font-medium text-[var(--signal-present)]">
                        {heroSample.rankNote}
                      </span>
                    </div>

                    <p className="mt-3.5 text-xs text-[var(--text-muted)]">
                      Prompt: &ldquo;{SAMPLE_QUESTION}&rdquo;
                    </p>

                    <p className="mt-2.5 text-sm leading-relaxed text-[var(--text-primary)]">
                      &ldquo;{renderBrandHighlight(heroSample.snippet, SAMPLE_BRAND)}&rdquo;
                    </p>

                    <div className="mt-4 flex items-center justify-between border-t border-[var(--border-hairline)] pt-3 font-mono-data text-[11px] text-[var(--text-muted)]">
                      <span>{heroSample.sourceLabel}</span>
                      <span className="text-[var(--accent)]">Scroll to follow this answer</span>
                    </div>
                  </article>
                </TiltSceneCard>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================
          SCENE 2: BUYER QUESTION — Types out while camera zooms in
          =================================================================== */}
      <section id="scene-2" aria-labelledby="scene-2-heading" className={sceneFrameClass}>
        <motion.div
          {...stackedRevealProps}
          className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28"
        >
          <div className="max-w-2xl">
            <p className="font-mono-data text-xs text-[var(--accent)]">02 · The buyer question</p>
            <h2
              id="scene-2-heading"
              className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px]"
            >
              It starts with a question your buyers actually ask.
            </h2>
          </div>

          <div className="s2-camera mt-8 max-w-3xl will-change-transform">
            <TiltSceneCard>
              <div className="glass-card rounded-2xl p-6 sm:p-8">
                <div className="flex items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
                  <span className="font-medium text-[var(--text-secondary)]">
                    Buyer prompt input
                  </span>
                  <span className="font-mono-data text-[11px]">Sample data</span>
                </div>

                <div className="mt-4 flex min-h-[76px] items-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-inset)] px-5 py-4">
                  <p className="font-display text-xl font-medium tracking-tight text-[var(--text-primary)] sm:text-2xl lg:text-[28px]">
                    <span ref={typedTextRef}>{SAMPLE_QUESTION}</span>
                    {!isOff && (
                      <span
                        aria-hidden="true"
                        className="ml-1 inline-block h-6 w-[2px] align-middle bg-[var(--accent)]"
                      />
                    )}
                  </p>
                </div>

                <div className="s2-prompt-meta mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)]">
                  <span>Brand tracked: {SAMPLE_BRAND}</span>
                  <span aria-hidden="true">·</span>
                  <span>3 competitors watched</span>
                  <span aria-hidden="true">·</span>
                  <span>Same wording across every assistant</span>
                </div>
              </div>
            </TiltSceneCard>
          </div>
        </motion.div>
      </section>

      {/* ===================================================================
          SCENE 3: FIVE ASSISTANTS — 5 parallax cards fly in + 3 of 5 counter
          =================================================================== */}
      <section id="scene-3" aria-labelledby="scene-3-heading" className={sceneFrameClass}>
        <motion.div
          {...stackedRevealProps}
          className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28"
        >
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">
                03 · Five assistants · Sample data
              </p>
              <h2
                id="scene-3-heading"
                className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px]"
              >
                Five assistants. Five different answers.
              </h2>
            </div>

            <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-2.5">
              <span className="block font-mono-data text-[11px] text-[var(--text-muted)]">
                Observed mentions (Sample data)
              </span>
              <p className="font-display mt-0.5 text-xl font-medium text-[var(--text-primary)]">
                Named in{' '}
                <span ref={scene3CounterRef} className="font-mono-data text-[var(--accent)]">
                  3 of 5
                </span>{' '}
                answers
              </p>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            {STORY_ANSWERS.map((ans, idx) => (
              <div key={ans.id} className={`s3-card-${idx} will-change-transform`}>
                <TiltSceneCard className="h-full">
                  <article className="glass-card flex h-full min-h-[192px] flex-col justify-between rounded-xl p-4">
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[var(--text-primary)]">
                          {ans.engine}
                        </span>
                        <span
                          className={`font-mono-data text-[11px] font-medium whitespace-nowrap ${
                            ans.namedBefore
                              ? 'text-[var(--signal-present)]'
                              : 'text-[var(--text-muted)]'
                          }`}
                        >
                          {ans.namedBefore ? 'Named' : 'Not named'}
                        </span>
                      </div>

                      <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                        &ldquo;
                        {renderBrandHighlight(ans.snippet, SAMPLE_BRAND, 's3-brand-mark')}
                        &rdquo;
                      </p>
                    </div>

                    <p className="mt-4 border-t border-[var(--border-hairline)] pt-2.5 font-mono-data text-[11px] text-[var(--text-muted)]">
                      {ans.sourceLabel}
                    </p>
                  </article>
                </TiltSceneCard>
              </div>
            ))}
          </div>
        </motion.div>
      </section>

      {/* ===================================================================
          SCENE 4: COUNT & RANGE — Cards collapse into Constellation + Range Bar
          =================================================================== */}
      <section id="scene-4" aria-labelledby="scene-4-heading" className={sceneFrameClass}>
        <motion.div
          {...stackedRevealProps}
          className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28"
        >
          <div className="max-w-2xl">
            <p className="font-mono-data text-xs text-[var(--accent)]">
              04 · Honest counting · Sample data
            </p>
            <h2
              id="scene-4-heading"
              className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px]"
            >
              We count them. No guesswork, no hidden score.
            </h2>
          </div>

          <div className="mt-8 grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            {/* Constellation Stage (cards collapse into SVG dots on desktop Full) */}
            <div className="glass-card relative rounded-2xl p-5 sm:p-6 lg:col-span-7">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span className="font-medium text-[var(--text-primary)]">
                  Answer Constellation
                </span>
                <span className="font-mono-data text-[11px]">Sample data · 3 named · 2 omitted</span>
              </div>

              {/* Miniature card row that collapses into dots during pinned scrub */}
              {enablePinnedStory && (
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-6 top-14 z-10 grid grid-cols-5 gap-2"
                >
                  {STORY_ANSWERS.map((ans) => (
                    <div
                      key={ans.id}
                      className="s4-collapse-card rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-2 text-center font-mono-data text-[10px] text-[var(--text-secondary)] shadow-xs will-change-transform"
                    >
                      {ans.engine.split(' ')[0]}
                    </div>
                  ))}
                </div>
              )}

              <div className="s4-constellation-wrap mt-4 will-change-transform">
                <svg
                  viewBox="0 0 420 220"
                  role="img"
                  aria-label="Answer Constellation showing 3 named amber dots and 2 muted omitted dots"
                  className="h-auto w-full"
                >
                  {CONSTELLATION_EDGES.map(([aIdx, bIdx]) => {
                    const a = STORY_ANSWERS[aIdx];
                    const b = STORY_ANSWERS[bIdx];
                    return (
                      <line
                        key={`${a.id}-${b.id}`}
                        x1={a.cx}
                        y1={a.cy}
                        x2={b.cx}
                        y2={b.cy}
                        stroke="var(--border-strong)"
                        strokeOpacity="0.55"
                        strokeWidth="1.2"
                        strokeDasharray="3 3"
                      />
                    );
                  })}

                  {STORY_ANSWERS.map((ans) => (
                    <g key={ans.id}>
                      {ans.namedBefore && (
                        <circle
                          cx={ans.cx}
                          cy={ans.cy}
                          r="18"
                          fill="var(--accent-soft)"
                        />
                      )}
                      <circle
                        cx={ans.cx}
                        cy={ans.cy}
                        r={ans.namedBefore ? 8 : 6.5}
                        fill={ans.namedBefore ? 'var(--accent)' : 'var(--bg-surface)'}
                        stroke={ans.namedBefore ? 'var(--accent)' : 'var(--border-strong)'}
                        strokeWidth="2"
                      />
                      <text
                        x={ans.cx}
                        y={ans.cy + 25}
                        textAnchor="middle"
                        fill="var(--text-secondary)"
                        fontSize="11"
                        fontFamily="var(--font-mono)"
                      >
                        {ans.engine === 'Google AI Overview' ? 'AI Overview' : ans.engine}
                      </text>
                    </g>
                  ))}
                </svg>
              </div>
            </div>

            {/* Honest Range Bar */}
            <div className="lg:col-span-5">
              <TiltSceneCard>
                <div className="glass-card rounded-2xl p-6">
                  <p className="font-mono-data text-xs text-[var(--text-muted)]">
                    Sample data · {SAMPLE_BRAND}
                  </p>
                  <p className="font-display mt-2 text-3xl font-medium text-[var(--text-primary)]">
                    Named in <span className="font-mono-data text-[var(--accent)]">3 of 5</span>{' '}
                    answers
                  </p>
                  <p className="mt-1 font-mono-data text-xs text-[var(--text-secondary)]">
                    Estimated range: 23% to 88%
                  </p>

                  <div className="mt-5">
                    <div
                      style={{ backgroundColor: 'var(--track-bg)' }}
                      className="relative h-3.5 w-full overflow-hidden rounded-full"
                    >
                      <div
                        aria-hidden="true"
                        className="s4-range-fill absolute inset-y-0 origin-left rounded-full bg-[var(--accent)] will-change-transform"
                        style={{ left: '23%', width: '65%' }}
                      />
                      <div
                        aria-hidden="true"
                        className="s4-range-marker absolute top-0 bottom-0 w-0.5 bg-[var(--text-primary)]"
                        style={{ left: '60%' }}
                      />
                    </div>
                    <div className="mt-2 flex items-center justify-between font-mono-data text-[11px] text-[var(--text-muted)]">
                      <span>0%</span>
                      <span>50%</span>
                      <span>100%</span>
                    </div>
                  </div>

                  <p className="s4-range-note mt-4 border-t border-[var(--border-hairline)] pt-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                    With only 5 answers, the true rate could be anywhere in this range.
                  </p>
                </div>
              </TiltSceneCard>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ===================================================================
          SCENE 5: EVIDENCE DRAWER — Zoom into one dot + sliding answer drawer
          =================================================================== */}
      <section id="scene-5" aria-labelledby="scene-5-heading" className={sceneFrameClass}>
        <motion.div
          {...stackedRevealProps}
          className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28"
        >
          <div className="max-w-2xl">
            <p className="font-mono-data text-xs text-[var(--accent)]">
              05 · Clickable receipts · Sample data
            </p>
            <h2
              id="scene-5-heading"
              className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px]"
            >
              Every number opens the exact answer behind it.
            </h2>
          </div>

          <div className="mt-8 grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            {/* Interactive Zoomable Constellation Selector */}
            <div className="glass-card overflow-hidden rounded-2xl p-5 sm:p-6 lg:col-span-5">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>Click any dot to inspect</span>
                <span className="font-mono-data text-[11px]">Sample data</span>
              </div>

              <div className="s5-constellation-zoom mt-3 will-change-transform">
                <svg viewBox="0 0 420 220" className="h-auto w-full">
                  {CONSTELLATION_EDGES.map(([aIdx, bIdx]) => {
                    const a = STORY_ANSWERS[aIdx];
                    const b = STORY_ANSWERS[bIdx];
                    return (
                      <line
                        key={`${a.id}-${b.id}`}
                        x1={a.cx}
                        y1={a.cy}
                        x2={b.cx}
                        y2={b.cy}
                        stroke="var(--border-strong)"
                        strokeOpacity="0.45"
                        strokeWidth="1.2"
                      />
                    );
                  })}

                  {STORY_ANSWERS.map((ans, idx) => {
                    const selected = idx === inspectedIdx;
                    return (
                      <g
                        key={ans.id}
                        role="button"
                        tabIndex={0}
                        aria-label={`Inspect sample answer from ${ans.engine}`}
                        onClick={() => setInspectedIdx(idx)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setInspectedIdx(idx);
                          }
                        }}
                        className="cursor-pointer focus:outline-none"
                      >
                        {selected && (
                          <circle
                            cx={ans.cx}
                            cy={ans.cy}
                            r="22"
                            fill="var(--accent-soft)"
                            stroke="var(--accent)"
                            strokeWidth="1.5"
                          />
                        )}
                        <circle
                          cx={ans.cx}
                          cy={ans.cy}
                          r={selected ? 10 : 7.5}
                          fill={ans.namedBefore ? 'var(--accent)' : 'var(--bg-surface)'}
                          stroke={ans.namedBefore ? 'var(--accent)' : 'var(--border-strong)'}
                          strokeWidth="2"
                        />
                        <text
                          x={ans.cx}
                          y={ans.cy + 27}
                          textAnchor="middle"
                          fill={selected ? 'var(--text-primary)' : 'var(--text-muted)'}
                          fontSize="11"
                          fontWeight={selected ? '600' : '400'}
                          fontFamily="var(--font-mono)"
                        >
                          {ans.engine === 'Google AI Overview' ? 'AI Overview' : ans.engine}
                        </text>
                      </g>
                    );
                  })}
                </svg>
              </div>
            </div>

            {/* Sliding Evidence Drawer */}
            <div className="s5-drawer lg:col-span-7 will-change-transform">
              <TiltSceneCard>
                <article className="glass-card rounded-2xl border-[var(--accent)]/40 p-6">
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-3.5">
                    <div className="flex items-center gap-2 text-xs">
                      <FileText className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                      <span className="font-semibold text-[var(--text-primary)]">
                        Evidence Drawer · {inspectedSample.engine}
                      </span>
                      <span aria-hidden="true" className="text-[var(--text-muted)]">
                        ·
                      </span>
                      <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                        Sample data
                      </span>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 font-mono-data text-xs font-medium ${
                        inspectedSample.namedBefore
                          ? 'text-[var(--signal-present)]'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {inspectedSample.namedBefore && (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      {inspectedSample.namedBefore
                        ? `${SAMPLE_BRAND} named`
                        : `${SAMPLE_BRAND} omitted`}
                    </span>
                  </div>

                  <p className="mt-3 text-xs text-[var(--text-muted)]">
                    Prompt: &ldquo;{SAMPLE_QUESTION}&rdquo;
                  </p>

                  <p className="mt-3 text-sm leading-relaxed text-[var(--text-primary)]">
                    {renderBrandHighlight(inspectedSample.fullText, SAMPLE_BRAND)}
                  </p>

                  <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3.5 text-xs text-[var(--text-muted)]">
                    <span className="inline-flex items-center gap-1.5">
                      <Eye className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>{inspectedSample.sourceLabel}</span>
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {STORY_ANSWERS.map((ans, idx) => (
                        <button
                          key={ans.id}
                          type="button"
                          onClick={() => setInspectedIdx(idx)}
                          className={`rounded px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                            idx === inspectedIdx
                              ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                              : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                          }`}
                        >
                          {ans.engine === 'Google AI Overview' ? 'AI Overview' : ans.engine}
                        </button>
                      ))}
                    </div>
                  </div>
                </article>
              </TiltSceneCard>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ===================================================================
          SCENE 6: FIX & RE-TEST — Dim dots turn warm amber along timeline
          =================================================================== */}
      <section id="scene-6" aria-labelledby="scene-6-heading" className={sceneFrameClass}>
        <motion.div
          {...stackedRevealProps}
          className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28"
        >
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
            <div className="max-w-2xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">
                06 · Before &amp; after proof · Sample data
              </p>
              <h2
                id="scene-6-heading"
                className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-[42px]"
              >
                Fix a gap. Re-test. See if it moved.
              </h2>
            </div>

            {!enablePinnedStory && (
              <div
                role="group"
                aria-label="Preview before or after fix"
                className="inline-flex shrink-0 items-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-xs"
              >
                <button
                  type="button"
                  aria-pressed={manualFixStage === 'before'}
                  onClick={() => setManualFixStage('before')}
                  className={`rounded px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                    manualFixStage === 'before'
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Before
                </button>
                <button
                  type="button"
                  aria-pressed={manualFixStage === 'after'}
                  onClick={() => setManualFixStage('after')}
                  className={`rounded px-3 py-1.5 font-medium cursor-pointer transition-colors ${
                    manualFixStage === 'after'
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  After re-test
                </button>
              </div>
            )}
          </div>

          <div className="mt-8 grid grid-cols-1 items-center gap-6 lg:grid-cols-12">
            {/* Before / After Timeline Constellation */}
            <div className="glass-card rounded-2xl p-6 lg:col-span-7">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span className="font-medium text-[var(--text-primary)]">
                  Re-test constellation shift
                </span>
                <span className="font-mono-data text-[11px]">Sample data</span>
              </div>

              <svg
                viewBox="0 0 420 210"
                role="img"
                aria-label="Before and after constellation showing an omitted dot turning amber after re-testing"
                className="mt-3 h-auto w-full"
              >
                {CONSTELLATION_EDGES.map(([aIdx, bIdx]) => {
                  const a = STORY_ANSWERS[aIdx];
                  const b = STORY_ANSWERS[bIdx];
                  return (
                    <line
                      key={`${a.id}-${b.id}`}
                      x1={a.cx}
                      y1={a.cy - 6}
                      x2={b.cx}
                      y2={b.cy - 6}
                      stroke="var(--border-strong)"
                      strokeOpacity="0.48"
                      strokeWidth="1.2"
                    />
                  );
                })}

                {STORY_ANSWERS.map((ans) => {
                  const isNewlyNamed = !ans.namedBefore && ans.namedAfter;
                  const showAmberInStacked = manualFixStage === 'after';

                  return (
                    <g key={ans.id}>
                      {/* Static baseline amber dots */}
                      {ans.namedBefore && (
                        <>
                          <circle cx={ans.cx} cy={ans.cy - 6} r="17" fill="var(--accent-soft)" />
                          <circle cx={ans.cx} cy={ans.cy - 6} r="8" fill="var(--accent)" />
                        </>
                      )}

                      {/* Omitted dot that turns amber on re-test */}
                      {isNewlyNamed && (
                        <>
                          <circle
                            cx={ans.cx}
                            cy={ans.cy - 6}
                            r="7"
                            fill="var(--bg-surface)"
                            stroke="var(--border-strong)"
                            strokeWidth="2"
                          />
                          <circle
                            cx={ans.cx}
                            cy={ans.cy - 6}
                            r="20"
                            fill="var(--accent-soft)"
                            stroke="var(--accent)"
                            strokeWidth="1.2"
                            style={{
                              transformBox: 'fill-box',
                              transformOrigin: 'center center',
                              ...(enablePinnedStory ? {} : { opacity: showAmberInStacked ? 0.9 : 0 }),
                            }}
                            className="s6-turning-ring"
                          />
                          <circle
                            cx={ans.cx}
                            cy={ans.cy - 6}
                            r="8.5"
                            fill="var(--accent)"
                            style={{
                              transformBox: 'fill-box',
                              transformOrigin: 'center center',
                              ...(enablePinnedStory ? {} : { opacity: showAmberInStacked ? 1 : 0 }),
                            }}
                            className="s6-turning-dot-amber"
                          />
                        </>
                      )}

                      {/* Still omitted dot (keeps honesty) */}
                      {!ans.namedBefore && !ans.namedAfter && (
                        <circle
                          cx={ans.cx}
                          cy={ans.cy - 6}
                          r="6.5"
                          fill="var(--bg-surface)"
                          stroke="var(--border-strong)"
                          strokeWidth="2"
                        />
                      )}

                      <text
                        x={ans.cx}
                        y={ans.cy + 20}
                        textAnchor="middle"
                        fill="var(--text-secondary)"
                        fontSize="11"
                        fontFamily="var(--font-mono)"
                      >
                        {ans.engine === 'Google AI Overview' ? 'AI Overview' : ans.engine}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>

            {/* Timeline Progress & Summary Card */}
            <div className="lg:col-span-5">
              <TiltSceneCard>
                <div className="glass-card rounded-2xl p-6">
                  <div className="flex items-center gap-2 text-xs text-[var(--accent)]">
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span className="font-mono-data">Before / after timeline · Sample data</span>
                  </div>

                  <p className="font-display mt-3 text-3xl font-medium text-[var(--text-primary)]">
                    <span ref={scene6CountRef} className="font-mono-data text-[var(--accent)]">
                      {!enablePinnedStory && manualFixStage === 'before'
                        ? '3 of 5 answers'
                        : '4 of 5 answers'}
                    </span>
                  </p>
                  <p
                    ref={scene6StatusRef}
                    className="mt-1 font-mono-data text-xs text-[var(--signal-present)]"
                  >
                    {!enablePinnedStory && manualFixStage === 'before'
                      ? 'Before fix (baseline snapshot)'
                      : 'After re-test (+1 mention verified)'}
                  </p>

                  {/* Timeline scrub bar */}
                  <div className="mt-6">
                    <div
                      style={{ backgroundColor: 'var(--track-bg)' }}
                      className="relative h-2 w-full overflow-hidden rounded-full"
                    >
                      <div
                        aria-hidden="true"
                        style={
                          enablePinnedStory
                            ? undefined
                            : {
                                transform: `scaleX(${manualFixStage === 'after' ? 1 : 0.25})`,
                              }
                        }
                        className="s6-timeline-fill h-full w-full origin-left rounded-full bg-[var(--accent)] transition-transform duration-300 will-change-transform"
                      />
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 text-[11px] text-[var(--text-muted)]">
                      <div>
                        <span className="block font-semibold text-[var(--text-primary)]">
                          1. Baseline
                        </span>
                        <span>3 of 5 named</span>
                      </div>
                      <div className="text-center">
                        <span className="block font-semibold text-[var(--text-primary)]">
                          2. Fix gap
                        </span>
                        <span>Publish facts</span>
                      </div>
                      <div className="text-right">
                        <span className="block font-semibold text-[var(--text-primary)]">
                          3. Re-test
                        </span>
                        <span>4 of 5 named</span>
                      </div>
                    </div>
                  </div>

                  <p className="mt-5 border-t border-[var(--border-hairline)] pt-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                    Re-run the exact same buyer prompt with the same assistants and compare the raw
                    counts side by side.
                  </p>
                </div>
              </TiltSceneCard>
            </div>
          </div>
        </motion.div>
      </section>

      {/* ===================================================================
          SCENE 7: FINAL ACTION — Cursor-reactive Dot-Matrix + Primary/Google CTAs
          =================================================================== */}
      <section
        id="scene-7"
        ref={scene7Ref}
        aria-labelledby="scene-7-heading"
        className={sceneFrameClass}
      >
        <div className="mx-auto w-full max-w-[1200px] px-4 sm:px-6 xl:pr-28">
          <div className="s7-stage glass-card relative overflow-hidden rounded-2xl px-6 py-14 text-center sm:px-12 sm:py-20 will-change-transform">
            <DotMatrixCanvas containerRef={scene7Ref} />

            <div className="relative z-10 mx-auto max-w-2xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">07 · Ready to check</p>
              <h2
                id="scene-7-heading"
                className="font-display mt-3 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl lg:text-5xl"
              >
                See where you stand in 2 minutes.
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-[var(--text-secondary)] sm:text-base">
                Open a full workspace preloaded with sample data right now, or continue with Google
                to save your own brand and buyer questions.
              </p>

              <div className="mt-8 flex flex-wrap items-center justify-center gap-3.5">
                <PrimaryActionButton type="button" onClick={onTrySampleData}>
                  <span>Try with sample data</span>
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </PrimaryActionButton>

                <SecondaryActionButton type="button" onClick={onContinueWithGoogle}>
                  <GoogleMiniGIcon />
                  <span>Continue with Google</span>
                </SecondaryActionButton>
              </div>

              <p className="mt-4 text-xs text-[var(--text-muted)]">
                No credit card. No mystery scores. Every number opens the exact answer behind it.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
