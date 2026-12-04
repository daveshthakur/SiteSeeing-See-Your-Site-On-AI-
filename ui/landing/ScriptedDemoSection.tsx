import { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { Check, Eye, FastForward, RotateCcw, Sparkles, X } from 'lucide-react';
import { useMotionPreference } from '../theme/MotionProvider.tsx';

interface DemoSample {
  id: string;
  engine: string;
  sourceNote: string;
  named: boolean;
  snippetTemplate: string;
  fullTextTemplate: string;
}

const DEMO_QUESTION = 'Best analytics tool for a 10-person SaaS team?';
const DEFAULT_BRAND = 'Northstar';

const DEMO_SAMPLES: DemoSample[] = [
  {
    id: 'chatgpt',
    engine: 'ChatGPT',
    sourceNote: 'Pasted real chat answer',
    named: true,
    snippetTemplate:
      'For a 10-person SaaS team, {{BRAND}}, PostHog, and Mixpanel are strong starting points thanks to fast setup and clear event funnels.',
    fullTextTemplate:
      'For a 10-person SaaS team, {{BRAND}}, PostHog, and Mixpanel are strong starting points. {{BRAND}} stands out when you want product analytics and activation funnels without dedicating a full-time data engineer. PostHog is great if you also want session replays, while Mixpanel shines for deep retention slicing.',
  },
  {
    id: 'claude',
    engine: 'Claude',
    sourceNote: 'Pasted real chat answer',
    named: true,
    snippetTemplate:
      'Teams of around ten usually pick between PostHog, Amplitude, and {{BRAND}} depending on how quickly they want self-serve dashboards.',
    fullTextTemplate:
      'Teams of around ten usually pick between PostHog, Amplitude, and {{BRAND}} depending on how quickly they want self-serve dashboards. If your PMs and engineers share reporting duties, {{BRAND}} keeps tracking plans lightweight and easy to audit alongside SQL exports.',
  },
  {
    id: 'perplexity',
    engine: 'Perplexity',
    sourceNote: 'Live web search answer',
    named: false,
    snippetTemplate:
      'Top recommendations for small SaaS startups include PostHog, Mixpanel, and Plausible for lightweight web and product tracking.',
    fullTextTemplate:
      'Top recommendations for small SaaS startups include PostHog, Mixpanel, and Plausible for lightweight web and product tracking. PostHog offers a generous free tier, Mixpanel provides funnel templates out of the box, and Plausible keeps marketing attribution privacy-friendly.',
  },
  {
    id: 'gemini',
    engine: 'Gemini',
    sourceNote: 'Live model answer',
    named: true,
    snippetTemplate:
      'Consider {{BRAND}} or Amplitude if your SaaS team needs cohort retention, activation milestones, and quick Slack alerts.',
    fullTextTemplate:
      'Consider {{BRAND}} or Amplitude if your SaaS team needs cohort retention, activation milestones, and quick Slack alerts. {{BRAND}} is frequently highlighted for fast onboarding in lean teams under 20 seats, whereas Amplitude scales well for larger product orgs.',
  },
  {
    id: 'ai-overview',
    engine: 'Google AI Overview',
    sourceNote: 'Pasted real chat answer',
    named: false,
    snippetTemplate:
      'Popular product analytics tools for small software teams are Amplitude, Mixpanel, PostHog, and Heap.',
    fullTextTemplate:
      'Popular product analytics tools for small software teams are Amplitude, Mixpanel, PostHog, and Heap. Most teams choose based on whether they prefer autocapture (Heap) or structured event schemas (Mixpanel, Amplitude).',
  },
];

function renderHighlightedText(template: string, brand: string) {
  const parts = template.split('{{BRAND}}');
  if (parts.length === 1) return template;
  return parts.map((part, idx) => (
    <span key={idx}>
      {part}
      {idx < parts.length - 1 && (
        <mark className="rounded-[3px] bg-[var(--accent-soft)] px-1 py-0.5 font-semibold text-[var(--accent-text-strong)]">
          {brand}
        </mark>
      )}
    </span>
  ));
}

export function ScriptedDemoSection() {
  const { isOff, easeSettle } = useMotionPreference();
  const sectionRef = useRef<HTMLElement>(null);
  const [hasStarted, setHasStarted] = useState(false);
  const [typedCount, setTypedCount] = useState(0);
  const [visibleCards, setVisibleCards] = useState(0);
  const [showSummary, setShowSummary] = useState(false);
  const [customBrand, setCustomBrand] = useState('');
  const [selectedSampleId, setSelectedSampleId] = useState<string | null>(null);
  const [runVersion, setRunVersion] = useState(0);

  const activeBrand = customBrand.trim() || DEFAULT_BRAND;

  // Start once when scrolled into view
  useEffect(() => {
    if (hasStarted) return;
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      setHasStarted(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasStarted(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasStarted]);

  // Scripted 20-second client-side playback (zero API calls)
  useEffect(() => {
    if (!hasStarted) return;

    if (isOff) {
      setTypedCount(DEMO_QUESTION.length);
      setVisibleCards(DEMO_SAMPLES.length);
      setShowSummary(true);
      return;
    }

    let cancelled = false;
    const timers: number[] = [];

    setTypedCount(0);
    setVisibleCards(0);
    setShowSummary(false);

    // Phase 1: type question character-by-character (~2.4s)
    const charDelay = 48;
    for (let i = 1; i <= DEMO_QUESTION.length; i++) {
      timers.push(
        window.setTimeout(() => {
          if (!cancelled) setTypedCount(i);
        }, i * charDelay)
      );
    }

    // Phase 2: reveal 5 answer cards one by one (~1.45s apart)
    const typingDoneMs = DEMO_QUESTION.length * charDelay + 450;
    DEMO_SAMPLES.forEach((_, idx) => {
      timers.push(
        window.setTimeout(() => {
          if (!cancelled) setVisibleCards(idx + 1);
        }, typingDoneMs + idx * 1450)
      );
    });

    // Phase 3: fill summary range bar
    const cardsDoneMs = typingDoneMs + DEMO_SAMPLES.length * 1450 + 350;
    timers.push(
      window.setTimeout(() => {
        if (!cancelled) setShowSummary(true);
      }, cardsDoneMs)
    );

    return () => {
      cancelled = true;
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [hasStarted, isOff, runVersion]);

  // Escape closes mini evidence viewer
  useEffect(() => {
    if (!selectedSampleId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedSampleId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedSampleId]);

  const isComplete = showSummary && visibleCards === DEMO_SAMPLES.length;

  const namedSoFar = useMemo(
    () => DEMO_SAMPLES.slice(0, visibleCards).filter((s) => s.named).length,
    [visibleCards]
  );

  const selectedSample = useMemo(
    () => DEMO_SAMPLES.find((s) => s.id === selectedSampleId) ?? null,
    [selectedSampleId]
  );

  const handleSkip = () => {
    setHasStarted(true);
    setTypedCount(DEMO_QUESTION.length);
    setVisibleCards(DEMO_SAMPLES.length);
    setShowSummary(true);
  };

  const handleReplay = () => {
    setSelectedSampleId(null);
    setHasStarted(true);
    setRunVersion((v) => v + 1);
  };

  return (
    <section
      id="demo"
      ref={sectionRef}
      aria-labelledby="demo-heading"
      className="scroll-mt-20 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="mb-8 flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <p className="font-mono-data text-xs text-[var(--accent)]">
              20-second interactive preview
            </p>
            <h2
              id="demo-heading"
              className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
            >
              Watch how SiteSeeing checks five answers at once
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isComplete && (
              <button
                type="button"
                onClick={handleSkip}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <FastForward className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>Skip</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleReplay}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span>Replay</span>
            </button>
          </div>
        </div>

        {/* Interactive Demo Stage */}
        <div className="glass-card rounded-xl p-5 sm:p-7">
          {/* Top bar: chat prompt + Try your own brand name input */}
          <div className="grid grid-cols-1 gap-4 border-b border-[var(--border-hairline)] pb-5 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-7">
              <span className="block text-[11px] font-medium text-[var(--text-muted)]">
                Buyer question
              </span>
              <div className="mt-1.5 flex min-h-[46px] items-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] px-4 py-2.5 text-sm text-[var(--text-primary)]">
                <span>{DEMO_QUESTION.slice(0, typedCount)}</span>
                {typedCount < DEMO_QUESTION.length && !isOff && (
                  <span
                    aria-hidden="true"
                    className="ml-0.5 inline-block h-4 w-[2px] bg-[var(--accent)]"
                  />
                )}
              </div>
            </div>

            <div className="lg:col-span-5">
              <label
                htmlFor="demo-brand-input"
                className="block text-[11px] font-medium text-[var(--text-muted)]"
              >
                Try your own brand name
              </label>
              <div className="mt-1.5 flex items-center gap-2">
                <input
                  id="demo-brand-input"
                  type="text"
                  maxLength={32}
                  value={customBrand}
                  onChange={(e) => setCustomBrand(e.target.value)}
                  placeholder={`e.g. ${DEFAULT_BRAND} (swap in demo)`}
                  className="ui-input min-h-[46px] w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
                />
                {customBrand && (
                  <button
                    type="button"
                    onClick={() => setCustomBrand('')}
                    aria-label="Reset brand name"
                    className="min-h-[46px] rounded-[var(--radius-md)] border border-[var(--border-hairline)] px-3 text-xs text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
                  >
                    Reset
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* 5 Engine Answer Cards */}
          <div className="mt-6 grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            {DEMO_SAMPLES.map((sample, idx) => {
              const revealed = idx < visibleCards;
              const isSelected = selectedSampleId === sample.id;

              if (!revealed) {
                return (
                  <div
                    key={sample.id}
                    aria-hidden="true"
                    className="flex min-h-[168px] flex-col justify-between rounded-[var(--radius-lg)] border border-dashed border-[var(--border-hairline)] bg-[var(--bg-inset)]/60 p-4"
                  >
                    <span className="text-xs font-medium text-[var(--text-muted)]">
                      {sample.engine}
                    </span>
                    <span className="font-mono-data text-[11px] text-[var(--text-muted)]">
                      Waiting…
                    </span>
                  </div>
                );
              }

              return (
                <motion.button
                  key={sample.id}
                  type="button"
                  onClick={() => setSelectedSampleId(sample.id)}
                  initial={isOff ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.24, ease: easeSettle }}
                  className={`group flex min-h-[168px] flex-col justify-between rounded-[var(--radius-lg)] border p-4 text-left transition-colors duration-150 cursor-pointer ${
                    isSelected
                      ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                      : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:border-[var(--accent)]/60 hover:bg-[var(--bg-subtle)]/60'
                  }`}
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[var(--text-primary)]">
                        {sample.engine}
                      </span>
                      <span
                        className={`font-mono-data text-[11px] font-medium whitespace-nowrap ${
                          sample.named
                            ? 'text-[var(--signal-present)]'
                            : 'text-[var(--text-muted)]'
                        }`}
                      >
                        {sample.named ? 'Named' : 'Not named'}
                      </span>
                    </div>
                    <p className="line-clamp-4 text-xs leading-relaxed text-[var(--text-secondary)]">
                      {renderHighlightedText(sample.snippetTemplate, activeBrand)}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-[var(--border-hairline)] pt-2.5 text-[11px] text-[var(--text-muted)] group-hover:text-[var(--accent)]">
                    <span>Click to read answer</span>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  </div>
                </motion.button>
              );
            })}
          </div>

          {/* Live Ticking Counter & Range Bar */}
          <div className="mt-6 rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-5">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-baseline">
              <div>
                <p className="font-mono-data text-xs text-[var(--text-muted)]">
                  Live count for {activeBrand}
                </p>
                <p
                  aria-live="polite"
                  className="font-display mt-1 text-2xl font-medium tracking-tight text-[var(--text-primary)] sm:text-3xl"
                >
                  Named in{' '}
                  <span className="font-mono-data text-[var(--accent)]">
                    {namedSoFar} of {Math.max(visibleCards, DEMO_SAMPLES.length)}
                  </span>{' '}
                  answers
                </p>
              </div>
              <span className="font-mono-data text-xs text-[var(--text-secondary)]">
                {showSummary ? 'Estimated range: 23% to 88%' : 'Counting answers…'}
              </span>
            </div>

            {/* Range bar (23% to 88% visually mapped using scaleX transform) */}
            <div className="mt-4">
              <div
                style={{ backgroundColor: 'var(--track-bg)' }}
                className="relative h-3 w-full overflow-hidden rounded-full"
              >
                <div
                  aria-hidden="true"
                  className="absolute inset-y-0 rounded-full bg-[var(--accent)]/85 transition-transform duration-500 ease-out"
                  style={{
                    left: '23%',
                    width: '65%',
                    transformOrigin: 'left center',
                    transform: `scaleX(${showSummary ? 1 : 0})`,
                  }}
                />
                {/* Observed 60% point marker */}
                <div
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 w-0.5 bg-[var(--text-primary)] transition-opacity duration-300"
                  style={{
                    left: '60%',
                    opacity: showSummary ? 1 : 0,
                  }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between font-mono-data text-[11px] text-[var(--text-muted)]">
                <span>0%</span>
                <span>50%</span>
                <span>100%</span>
              </div>
              <p className="mt-2 text-xs leading-relaxed text-[var(--text-secondary)]">
                With only 5 answers, the true rate could be anywhere in this range.
              </p>
            </div>
          </div>

          {/* Mini Evidence View when an answer card is clicked */}
          {selectedSample && (
            <div
              role="region"
              aria-label={`Full sample answer from ${selectedSample.engine}`}
              className="mt-4 rounded-[var(--radius-lg)] border border-[var(--accent)]/50 bg-[var(--bg-surface)] p-5"
            >
              <div className="flex items-start justify-between gap-4 border-b border-[var(--border-hairline)] pb-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      {selectedSample.engine}
                    </span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">
                      ·
                    </span>
                    <span className="font-mono-data text-[var(--text-muted)]">
                      {selectedSample.sourceNote}
                    </span>
                    <span aria-hidden="true" className="text-[var(--text-muted)]">
                      ·
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 font-mono-data ${
                        selectedSample.named
                          ? 'text-[var(--signal-present)]'
                          : 'text-[var(--signal-absent)]'
                      }`}
                    >
                      {selectedSample.named && <Check className="h-3 w-3" aria-hidden="true" />}
                      {selectedSample.named
                        ? `${activeBrand} named`
                        : `${activeBrand} not named`}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Prompt: &ldquo;{DEMO_QUESTION}&rdquo;
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedSampleId(null)}
                  aria-label="Close sample answer"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-primary)]">
                {renderHighlightedText(selectedSample.fullTextTemplate, activeBrand)}
              </p>
              <p className="mt-3 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                <span>
                  Scripted sample preview. Every real number inside SiteSeeing opens the full saved
                  answer just like this.
                </span>
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
