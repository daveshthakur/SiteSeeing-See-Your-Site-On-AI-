import { useCallback, useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { ChevronDown, LogIn } from 'lucide-react';
import { AccountAvatarMenu } from '../components/AccountAvatarMenu.tsx';
import { BrandMark } from '../components/BrandMark.tsx';
import { ThemeToggle } from '../components/ThemeToggle.tsx';
import { useMotionPreference, type MotionPreference } from '../theme/MotionProvider.tsx';
import { StoryOfOneAnswer } from './StoryOfOneAnswer.tsx';
import { TiltSceneCard } from './TiltSceneCard.tsx';

gsap.registerPlugin(ScrollTrigger);

interface LandingPageProps {
  onOpenApp: () => void;
  onTrySampleData: () => void;
  onOpenSignIn: () => void;
  onGoToAbout?: () => void;
  userEmail: string | null;
  userDisplayName: string | null;
  userPhotoURL: string | null;
  authReady: boolean;
  authBusy: boolean;
  onSignOut: () => void;
}

const AUDIENCE_CARDS = [
  {
    role: 'Founders',
    outcome:
      'Find out in five minutes whether AI assistants recommend your product or send buyers to competitors.',
  },
  {
    role: 'AI & SaaS teams',
    outcome:
      'Spot missing product facts across real buyer questions and verify whether your content updates moved the needle.',
  },
  {
    role: 'Agencies',
    outcome:
      'Hand clients verifiable answer transcripts and honest ranges instead of defending an unexplained score.',
  },
];

const HONEST_LIMITS_ITEMS = [
  {
    title: 'API answers can differ from real chat apps',
    body: 'Consumer chat apps add hidden system instructions, live search heuristics, and account memory. SiteSeeing keeps live runs and pasted real chat answers clearly labelled and compares them side-by-side so drift never stays hidden.',
  },
  {
    title: 'Small samples are uncertain',
    body: 'Seeing your brand in 2 of 3 answers does not guarantee a 67% rate—running the same prompt three more times can land on 1 of 3 or 3 of 3. SiteSeeing always leads with raw counts so small tests stay honest.',
  },
  {
    title: 'We always show the margin of error',
    body: 'Every rate is paired with a 95% range showing where the true mention rate could reasonably sit given the number of answers you have collected so far.',
  },
];

const FAQ_ITEMS = [
  {
    q: 'Do I need to create an account to try SiteSeeing?',
    a: 'No. You can explore the sample story on this page or click "Try with sample data" to open a full project with 8 prompts and 24 answers inside the app without signing in.',
  },
  {
    q: 'Which AI assistants can I check?',
    a: 'You can run capped live checks directly from the server using Gemini Flash, and paste real answers from ChatGPT, Claude, Perplexity, Gemini, Google AI Overview, or any other assistant.',
  },
  {
    q: 'Why does SiteSeeing avoid a single 0–100 visibility score?',
    a: 'A single score hides how many prompts were asked, whether the AI repeated itself, and which answers mentioned you. Raw counts with clickable answers let you inspect every single claim yourself.',
  },
  {
    q: 'Can I save my projects or export my data?',
    a: 'Yes. Continue with Google to save projects privately to your account, or export and import your full project as a standard JSON file or formatted PDF report at any time.',
  },
  {
    q: 'Are my projects private?',
    a: 'Yes. Saved projects are locked to your signed-in account so no other user can read or modify your prompts or answers, and guest mode keeps data in your browser until you choose to sign in.',
  },
];

const MOTION_OPTIONS: Array<{ value: MotionPreference; label: string }> = [
  { value: 'full', label: 'Full' },
  { value: 'calm', label: 'Calm' },
  { value: 'off', label: 'Off' },
];

function computeCanPinDesktop(): boolean {
  if (typeof window === 'undefined') return false;
  const wideEnough = window.matchMedia('(min-width: 1024px)').matches;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  return wideEnough && !reducedMotion && !coarsePointer;
}

export function LandingPage({
  onOpenApp,
  onTrySampleData,
  onOpenSignIn,
  onGoToAbout,
  userEmail,
  userDisplayName,
  userPhotoURL,
  authReady,
  authBusy,
  onSignOut,
}: LandingPageProps) {
  const { preference: motionPref, setPreference: setMotionPref, isFull, isOff } =
    useMotionPreference();

  const [canPinDesktop, setCanPinDesktop] = useState<boolean>(computeCanPinDesktop);
  const [scrolled, setScrolled] = useState(false);
  const [pastHero, setPastHero] = useState(false);
  const [openLimitIdx, setOpenLimitIdx] = useState<number | null>(0);
  const [openFaqIdx, setOpenFaqIdx] = useState<number | null>(0);

  const progressBarRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const lenisRef = useRef<Lenis | null>(null);

  const enablePinnedStory = isFull && canPinDesktop;

  // Watch desktop breakpoint, coarse pointer, and prefers-reduced-motion live
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mqWidth = window.matchMedia('(min-width: 1024px)');
    const mqReduced = window.matchMedia('(prefers-reduced-motion: reduce)');
    const mqCoarse = window.matchMedia('(pointer: coarse)');

    const sync = () => setCanPinDesktop(computeCanPinDesktop());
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

  // Lenis inertial smooth scrolling synced to GSAP ScrollTrigger — Landing desktop Full mode ONLY
  useEffect(() => {
    if (!enablePinnedStory) {
      lenisRef.current?.destroy();
      lenisRef.current = null;
      return;
    }

    const lenis = new Lenis({
      duration: 1.05,
      easing: (t: number) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
      touchMultiplier: 1.15,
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
  }, [enablePinnedStory]);

  // Header blur + scroll progress bar + mobile sticky bottom CTA trigger
  useEffect(() => {
    let rafId = 0;
    const update = () => {
      rafId = 0;
      const y = window.scrollY || document.documentElement.scrollTop || 0;
      setScrolled(y > 10);

      const heroBottom = heroRef.current ? heroRef.current.offsetHeight * 0.72 : 480;
      setPastHero(y > heroBottom);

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

  // Refresh ScrollTrigger & Lenis whenever accordion state or main height changes
  useEffect(() => {
    if (!enablePinnedStory) return;
    let rafId = requestAnimationFrame(() => {
      lenisRef.current?.resize();
      ScrollTrigger.refresh();
    });
    return () => cancelAnimationFrame(rafId);
  }, [enablePinnedStory, openLimitIdx, openFaqIdx]);

  useEffect(() => {
    if (!enablePinnedStory) return;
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
  }, [enablePinnedStory]);

  const scrollToSection = useCallback(
    (id: string) => {
      const target = document.getElementById(id);
      if (!target) return;
      if (lenisRef.current && enablePinnedStory) {
        lenisRef.current.resize();
        ScrollTrigger.refresh();
        lenisRef.current.scrollTo(target, { offset: -66 });
      } else {
        target.scrollIntoView({ behavior: isOff ? 'auto' : 'smooth', block: 'start' });
      }
    },
    [enablePinnedStory, isOff]
  );

  return (
    <div className="landing-root relative min-h-screen overflow-x-clip pb-20 md:pb-0">
      {/* Subtle Theme-Adaptive Grain Overlay */}
      <div
        aria-hidden="true"
        className="landing-noise pointer-events-none fixed inset-0 z-0"
      />

      {/* Slim Sticky Navigation */}
      <header
        className={`sticky top-0 z-40 transition-[background-color,border-color,backdrop-filter] duration-200 ${
          scrolled
            ? 'border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/88 backdrop-blur-md'
            : 'border-b border-transparent bg-transparent'
        }`}
      >
        <div className="mx-auto flex h-16 max-w-[1200px] items-center justify-between gap-2 px-4 sm:gap-4 sm:px-6">
          <button
            type="button"
            onClick={() => {
              if (lenisRef.current && enablePinnedStory) {
                lenisRef.current.scrollTo(0);
              } else {
                window.scrollTo({ top: 0, behavior: isOff ? 'auto' : 'smooth' });
              }
            }}
            aria-label="SiteSeeing top"
            className="cursor-pointer whitespace-nowrap shrink-0"
          >
            <BrandMark />
          </button>

          <nav aria-label="Landing sections" className="hidden md:flex items-center gap-6 text-sm">
            <button
              type="button"
              onClick={() => scrollToSection('scene-2')}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              The story
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('who-it-is-for')}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              Who it is for
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('limits')}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              Limits
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('faq')}
              className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
            >
              FAQ
            </button>
            {onGoToAbout && (
              <a
                href="/about"
                onClick={(e) => {
                  e.preventDefault();
                  onGoToAbout();
                }}
                className="text-[var(--text-secondary)] hover:text-[var(--text-primary)] transition-colors cursor-pointer whitespace-nowrap"
              >
                About
              </a>
            )}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {/* Visible 3-way System / Light / Dark Theme Toggle */}
            <ThemeToggle compact />

            {/* Compact Motion switcher (desktop) */}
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
                busy={authBusy}
                onOpenWorkspace={onOpenApp}
                onSignOut={onSignOut}
              />
            ) : (
              <>
                <button
                  type="button"
                  onClick={onOpenSignIn}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--border-strong)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  <LogIn className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                  <span>Sign in</span>
                </button>
                <button
                  type="button"
                  onClick={onOpenApp}
                  className="hidden sm:inline-flex min-h-[34px] items-center rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
                >
                  Open app
                </button>
              </>
            )}
          </div>
        </div>

        {/* Scroll progress bar */}
        <div aria-hidden="true" className="h-[2px] w-full bg-transparent">
          <div
            ref={progressBarRef}
            className="h-full w-full origin-left bg-[var(--accent)] opacity-90 will-change-transform"
            style={{ transform: 'scaleX(0)' }}
          />
        </div>
      </header>

      <main ref={mainRef} className="relative z-10">
        {/* 7 Scroll-Driven Story Scenes ("The Story of One Answer") */}
        <StoryOfOneAnswer
          enablePinnedStory={enablePinnedStory}
          heroRef={heroRef}
          onTrySampleData={onTrySampleData}
          onContinueWithGoogle={onOpenSignIn}
          onJumpToScene={scrollToSection}
        />

        {/* Post-Story: Who It Is For (3 cards) */}
        <section
          id="who-it-is-for"
          aria-labelledby="audience-heading"
          className="scroll-mt-[72px] py-12 sm:py-16"
        >
          <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="max-w-2xl">
              <p className="font-mono-data text-xs text-[var(--accent)]">Who it is for</p>
              <h2
                id="audience-heading"
                className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
              >
                Clear answers for teams who prefer evidence over guesswork
              </h2>
            </div>

            <div className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-3">
              {AUDIENCE_CARDS.map((card) => (
                <TiltSceneCard key={card.role}>
                  <article className="glass-card h-full rounded-xl p-6">
                    <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                      {card.role}
                    </h3>
                    <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                      {card.outcome}
                    </p>
                  </article>
                </TiltSceneCard>
              ))}
            </div>
          </div>
        </section>

        {/* Post-Story: Upfront About Limits (3-point accordion) */}
        <section
          id="limits"
          aria-labelledby="limits-heading"
          className="scroll-mt-[72px] border-t border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="font-mono-data text-xs text-[var(--accent)]">Upfront about limits</p>
                <h2
                  id="limits-heading"
                  className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
                >
                  What AI visibility measurement can and cannot tell you
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Honest tools explain their boundaries before asking you to make decisions from the
                  numbers.
                </p>
              </div>

              <div className="space-y-3 lg:col-span-7">
                {HONEST_LIMITS_ITEMS.map((item, idx) => {
                  const open = openLimitIdx === idx;
                  return (
                    <div key={item.title} className="glass-card rounded-xl overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenLimitIdx(open ? null : idx)}
                        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]/50 cursor-pointer transition-colors"
                      >
                        <span>{item.title}</span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[var(--accent)] transition-transform duration-200 ${
                            open ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      {open && (
                        <div className="border-t border-[var(--border-hairline)] px-5 py-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                          {item.body}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Post-Story: FAQ Accordion (5 questions, 12-column split matching Limits above) */}
        <section
          id="faq"
          aria-labelledby="faq-heading"
          className="scroll-mt-[72px] border-t border-[var(--border-hairline)] py-12 sm:py-16"
        >
          <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
            <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
              <div className="lg:col-span-5">
                <p className="font-mono-data text-xs text-[var(--accent)]">FAQ</p>
                <h2
                  id="faq-heading"
                  className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
                >
                  Common questions
                </h2>
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-secondary)]">
                  Clear answers on trying SiteSeeing without an account, which AI assistants you can
                  check, and how your project data stays private.
                </p>
              </div>

              <div className="space-y-3 lg:col-span-7">
                {FAQ_ITEMS.map((item, idx) => {
                  const open = openFaqIdx === idx;
                  return (
                    <div key={item.q} className="glass-card rounded-xl overflow-hidden">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setOpenFaqIdx(open ? null : idx)}
                        className="flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]/50 cursor-pointer transition-colors"
                      >
                        <span>{item.q}</span>
                        <ChevronDown
                          className={`h-4 w-4 shrink-0 text-[var(--accent)] transition-transform duration-200 ${
                            open ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                      {open && (
                        <div className="border-t border-[var(--border-hairline)] px-5 py-4 text-sm leading-relaxed text-[var(--text-secondary)]">
                          {item.a}
                        </div>
                      )}
                    </div>
                  );
                })}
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
              onClick={() => scrollToSection('scene-2')}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              The story
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('who-it-is-for')}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              Who it is for
            </button>
            {onGoToAbout && (
              <a
                href="/about"
                onClick={(e) => {
                  e.preventDefault();
                  onGoToAbout();
                }}
                className="hover:text-[var(--text-primary)] cursor-pointer"
              >
                About
              </a>
            )}
            <button
              type="button"
              onClick={onTrySampleData}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              Try with sample data
            </button>
            <button
              type="button"
              onClick={onOpenApp}
              className="hover:text-[var(--text-primary)] cursor-pointer"
            >
              Open app
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Sticky Bottom CTA after Hero (compact <= 56px) */}
      {pastHero && (
        <div className="fixed inset-x-0 bottom-0 z-40 border-t border-[var(--border-hairline)] bg-[var(--bg-canvas)]/95 px-4 py-2.5 backdrop-blur-md md:hidden">
          <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-3">
            <span className="truncate text-xs font-medium text-[var(--text-secondary)]">
              Try SiteSeeing with no sign-up
            </span>
            <button
              type="button"
              onClick={onTrySampleData}
              className="min-h-[38px] shrink-0 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-1.5 text-xs font-semibold text-[var(--accent-ink)] cursor-pointer whitespace-nowrap"
            >
              Try sample data
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
