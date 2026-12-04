import { useState } from 'react';
import { Check, Sparkles } from 'lucide-react';

export function BentoFeaturesSection() {
  const [drawerHighlight, setDrawerHighlight] = useState<'brand' | 'rival'>('brand');
  const [varianceDot, setVarianceDot] = useState<number>(2);
  const [realityView, setRealityView] = useState<'live' | 'pasted'>('live');
  const [ladderFocus, setLadderFocus] = useState<number>(0);
  const [fixChecked, setFixChecked] = useState<boolean>(false);
  const [proofStage, setProofStage] = useState<'before' | 'after'>('after');

  const varianceSamples = [true, true, false, true, false];

  return (
    <section
      id="features"
      aria-labelledby="features-heading"
      className="scroll-mt-20 py-16 sm:py-24"
    >
      <div className="mx-auto max-w-[1200px] px-4 sm:px-6">
        <div className="max-w-2xl">
          <p className="font-mono-data text-xs text-[var(--accent)]">What you get</p>
          <h2
            id="features-heading"
            className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)] sm:text-4xl"
          >
            Built around inspectable answers, not black-box numbers
          </h2>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {/* 1. Evidence Drawer */}
          <article className="glass-card flex flex-col justify-between rounded-xl p-5 lg:col-span-2">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                  Evidence Drawer
                </h3>
                <span className="font-mono-data text-[11px] text-[var(--signal-present)]">
                  Available now
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                Click any number anywhere in the app to open the exact saved answers behind it with
                mentions highlighted.
              </p>
            </div>

            {/* Interactive mini-preview */}
            <div className="mt-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-hairline)] pb-2.5 text-xs">
                <span className="font-mono-data text-[var(--accent)]">3 of 5 answers</span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setDrawerHighlight('brand')}
                    className={`rounded px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                      drawerHighlight === 'brand'
                        ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Highlight your brand
                  </button>
                  <button
                    type="button"
                    onClick={() => setDrawerHighlight('rival')}
                    className={`rounded px-2 py-1 text-[11px] font-medium cursor-pointer transition-colors ${
                      drawerHighlight === 'rival'
                        ? 'bg-[var(--competitor-accent)] text-white dark:text-[#121417]'
                        : 'bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    Highlight rival
                  </button>
                </div>
              </div>
              <p className="mt-3 text-xs leading-relaxed text-[var(--text-secondary)]">
                &ldquo;For lean SaaS teams,{' '}
                <span
                  className={
                    drawerHighlight === 'brand'
                      ? 'rounded bg-[var(--accent-soft)] px-1 font-semibold text-[var(--accent-text-strong)]'
                      : 'text-[var(--text-primary)]'
                  }
                >
                  Northstar
                </span>{' '}
                is easier to set up than{' '}
                <span
                  className={
                    drawerHighlight === 'rival'
                      ? 'rounded bg-[var(--competitor-soft)] px-1 font-semibold text-[var(--competitor-accent)]'
                      : 'text-[var(--text-primary)]'
                  }
                >
                  Mixpanel
                </span>{' '}
                when you just need activation funnels.&rdquo;
              </p>
            </div>
          </article>

          {/* 2. Variance Meter */}
          <article className="glass-card flex flex-col justify-between rounded-xl p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                  Variance Meter
                </h3>
                <span className="font-mono-data text-[11px] text-[var(--signal-present)]">
                  Available now
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                AI answers change between runs. See every individual sample as a dot so you know if
                a prompt is steady or inconsistent.
              </p>
            </div>

            <div className="mt-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="text-[var(--text-secondary)]">5 repeated samples</span>
                <span className="font-mono-data text-[var(--accent)]">Mixed</span>
              </div>
              <div className="mt-3 flex items-center gap-2">
                {varianceSamples.map((named, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => setVarianceDot(idx)}
                    aria-label={`Sample ${idx + 1}: ${named ? 'Named' : 'Missed'}`}
                    className={`flex h-9 w-9 items-center justify-center rounded-full border text-xs font-mono-data transition-transform cursor-pointer ${
                      varianceDot === idx ? 'scale-110 ring-2 ring-[var(--accent)]/60' : ''
                    } ${
                      named
                        ? 'border-[var(--signal-present)]/50 bg-[var(--signal-present-soft)] text-[var(--signal-present)]'
                        : 'border-[var(--border-strong)] bg-[var(--bg-surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    {idx + 1}
                  </button>
                ))}
              </div>
              <p className="mt-3 font-mono-data text-[11px] text-[var(--text-secondary)]">
                Sample #{varianceDot + 1}:{' '}
                {varianceSamples[varianceDot] ? 'Brand named (#1)' : 'Brand omitted'}
              </p>
            </div>
          </article>

          {/* 3. Reality Check */}
          <article className="glass-card flex flex-col justify-between rounded-xl p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                  Reality Check
                </h3>
                <span className="font-mono-data text-[11px] text-[var(--signal-present)]">
                  Available now
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                Compare live automated answers against real chat answers you paste in, and see
                immediately when they disagree.
              </p>
            </div>

            <div className="mt-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-4">
              <div className="grid grid-cols-2 gap-1.5 rounded-md bg-[var(--bg-subtle)] p-1 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRealityView('live')}
                  className={`rounded py-1.5 font-medium cursor-pointer transition-colors ${
                    realityView === 'live'
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Live run
                </button>
                <button
                  type="button"
                  onClick={() => setRealityView('pasted')}
                  className={`rounded py-1.5 font-medium cursor-pointer transition-colors ${
                    realityView === 'pasted'
                      ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Real chat
                </button>
              </div>
              <p className="mt-3 text-xs text-[var(--text-primary)]">
                {realityView === 'live'
                  ? 'Live run named your brand in 2 of 3 tries.'
                  : 'Real consumer chat named a competitor first instead.'}
              </p>
              <p className="mt-1.5 font-mono-data text-[11px] text-[var(--accent)]">
                Drift flagged: 1 of 3 prompts disagreed
              </p>
            </div>
          </article>

          {/* 4. Presence Ladder (Coming soon — clear badge, never faded/disabled) */}
          <article className="glass-card flex flex-col justify-between rounded-xl p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                  Presence Ladder
                </h3>
                <span className="rounded border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-2 py-0.5 font-mono-data text-[11px] font-medium text-[var(--accent-text-strong)] whitespace-nowrap">
                  Coming soon
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                Track how often you move from omitted to mentioned, first-recommended, and cited by
                domain.
              </p>
            </div>

            <div className="mt-5 space-y-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-3.5">
              {['Cited with link', 'Named first', 'Mentioned in list'].map((rung, idx) => (
                <button
                  key={rung}
                  type="button"
                  onClick={() => setLadderFocus(idx)}
                  className={`flex w-full items-center justify-between rounded px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                    ladderFocus === idx
                      ? 'bg-[var(--accent-soft)] text-[var(--text-primary)] font-medium'
                      : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <span>{rung}</span>
                  <span className="font-mono-data text-[11px] text-[var(--accent)]">
                    Tier {3 - idx}
                  </span>
                </button>
              ))}
            </div>
          </article>

          {/* 5. Fix Queue (Coming soon) */}
          <article className="glass-card flex flex-col justify-between rounded-xl p-5">
            <div>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                  Fix Queue
                </h3>
                <span className="rounded border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-2 py-0.5 font-mono-data text-[11px] font-medium text-[var(--accent-text-strong)] whitespace-nowrap">
                  Coming soon
                </span>
              </div>
              <p className="mt-1.5 text-sm text-[var(--text-secondary)]">
                Turn missing product facts and absent prompts into a prioritized content checklist
                for your team.
              </p>
            </div>

            <div className="mt-5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-4">
              <button
                type="button"
                onClick={() => setFixChecked((v) => !v)}
                className="flex w-full items-start gap-2.5 text-left text-xs text-[var(--text-primary)] cursor-pointer"
              >
                <span
                  className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    fixChecked
                      ? 'border-[var(--signal-present)] bg-[var(--signal-present)] text-white dark:text-[#121417]'
                      : 'border-[var(--border-strong)] bg-transparent'
                  }`}
                >
                  {fixChecked && <Check className="h-3 w-3" aria-hidden="true" />}
                </span>
                <span className={fixChecked ? 'line-through text-[var(--text-muted)]' : ''}>
                  Publish clear 10-seat pricing comparison page for missing prompt
                </span>
              </button>
              <p className="mt-2.5 font-mono-data text-[11px] text-[var(--text-muted)]">
                {fixChecked ? 'Marked ready to re-test' : 'Click item to preview status toggle'}
              </p>
            </div>
          </article>

          {/* 6. Proof Loop (Coming soon) */}
          <article className="glass-card flex flex-col justify-between rounded-xl p-5 lg:col-span-3">
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
              <div className="lg:col-span-7">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h3 className="font-display text-xl font-medium text-[var(--text-primary)]">
                    Proof Loop
                  </h3>
                  <span className="rounded border border-[var(--accent)]/50 bg-[var(--accent-soft)] px-2 py-0.5 font-mono-data text-[11px] font-medium text-[var(--accent-text-strong)] whitespace-nowrap">
                    Coming soon
                  </span>
                </div>
                <p className="mt-1.5 max-w-xl text-sm text-[var(--text-secondary)]">
                  Re-run the exact same buyer prompts after you publish a fix and compare before and
                  after side-by-side—flagging if the test setup changed.
                </p>
              </div>

              <div className="lg:col-span-5">
                <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-inset)] p-4">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs text-[var(--text-secondary)]">
                      <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                      <span>Before / after check</span>
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setProofStage('before')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                          proofStage === 'before'
                            ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-xs border border-[var(--border-hairline)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        Before
                      </button>
                      <button
                        type="button"
                        onClick={() => setProofStage('after')}
                        className={`rounded px-2 py-0.5 text-[11px] font-medium cursor-pointer ${
                          proofStage === 'after'
                            ? 'bg-[var(--accent)] text-[var(--accent-ink)]'
                            : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        After fix
                      </button>
                    </div>
                  </div>
                  <div className="mt-3 flex items-baseline justify-between">
                    <span className="font-mono-data text-lg font-medium text-[var(--text-primary)]">
                      {proofStage === 'before' ? '1 of 5 answers' : '4 of 5 answers'}
                    </span>
                    <span
                      className={`font-mono-data text-xs ${
                        proofStage === 'before'
                          ? 'text-[var(--text-muted)]'
                          : 'text-[var(--signal-present)]'
                      }`}
                    >
                      {proofStage === 'before' ? 'Baseline snapshot' : '+3 mentions verified'}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </article>
        </div>
      </div>
    </section>
  );
}
