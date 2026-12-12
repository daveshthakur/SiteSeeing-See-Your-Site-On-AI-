import { useEffect, useState } from 'react';
import { ArrowRight, Download, Plus, Trash2 } from 'lucide-react';
import {
  MAX_COMPETITORS,
  MAX_KEY_FACTS,
  MAX_PROMPTS_PER_RUN,
  MAX_SETUP_PROMPTS,
  MIN_KEY_FACTS,
} from '../../config/limits.ts';
import {
  validateProjectSetup,
  type SetupValidationErrors,
} from '../../analysis/project.ts';
import type {
  PromptIntent,
  PromptItem,
  SightlineProject,
} from '../../analysis/types.ts';
import { LinkPreviewCard } from '../components/LinkPreviewCard.tsx';
import {
  MagneticButton,
  ScrollRevealSection,
  SpotlightCard,
} from '../components/MotionPrimitives.tsx';

interface SetupViewProps {
  project: SightlineProject;
  isSignedIn?: boolean;
  getIdToken?: () => Promise<string | null>;
  onSaveSetup: (brand: SightlineProject['brand'], prompts: PromptItem[]) => void | Promise<void>;
  onGoToAnswers: () => void;
  onExportJson: () => void;
}

interface DraftCompetitor {
  id?: string;
  name: string;
  domain: string;
}

interface DraftPrompt {
  id?: string;
  text: string;
  intent: PromptIntent;
  createdAt?: string;
}

const INTENT_OPTIONS: Array<{ value: PromptIntent; label: string }> = [
  { value: 'discovery', label: 'Discovery' },
  { value: 'comparison', label: 'Comparison' },
  { value: 'brand_check', label: 'Brand check' },
  { value: 'use_case', label: 'Use case' },
];

function padKeyFacts(facts: string[]): string[] {
  if (facts.length >= MIN_KEY_FACTS) return [...facts];
  return [...facts, ...Array.from({ length: MIN_KEY_FACTS - facts.length }, () => '')];
}

export function SetupView({
  project,
  isSignedIn = false,
  getIdToken,
  onSaveSetup,
  onGoToAnswers,
  onExportJson,
}: SetupViewProps) {
  const [brandName, setBrandName] = useState(project.brand.name);
  const [aliasesRaw, setAliasesRaw] = useState(project.brand.aliases.join(', '));
  const [domain, setDomain] = useState(project.brand.domain);
  const [brandPreviewTrigger, setBrandPreviewTrigger] = useState(0);
  const [compPreviewTriggers, setCompPreviewTriggers] = useState<Record<number, number>>({});

  const [keyFacts, setKeyFacts] = useState<string[]>(() =>
    padKeyFacts(project.brand.keyFacts)
  );
  const [competitors, setCompetitors] = useState<DraftCompetitor[]>(() =>
    project.brand.competitors.length > 0
      ? project.brand.competitors.map((c) => ({ ...c }))
      : []
  );
  const [prompts, setPrompts] = useState<DraftPrompt[]>(() =>
    project.prompts.length > 0
      ? project.prompts.map((p) => ({ ...p }))
      : [{ text: '', intent: 'discovery' }]
  );

  const [errors, setErrors] = useState<SetupValidationErrors>({});
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  // Sync local form state whenever a JSON project is imported or active project switches
  useEffect(() => {
    setBrandName(project.brand.name);
    setAliasesRaw(project.brand.aliases.join(', '));
    setDomain(project.brand.domain);
    setKeyFacts(padKeyFacts(project.brand.keyFacts));
    setCompetitors(project.brand.competitors.map((c) => ({ ...c })));
    setPrompts(
      project.prompts.length > 0
        ? project.prompts.map((p) => ({ ...p }))
        : [{ text: '', intent: 'discovery' }]
    );
    setErrors({});
  }, [project]);

  const bumpCompetitorTrigger = (idx: number) => {
    setCompPreviewTriggers((prev) => ({ ...prev, [idx]: (prev[idx] ?? 0) + 1 }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavedNotice(null);

    const result = validateProjectSetup({
      brandName,
      aliasesRaw,
      domain,
      keyFacts,
      competitors,
      prompts,
    });

    if (!result.valid || !result.normalized) {
      setErrors(result.errors);
      return;
    }

    setErrors({});
    try {
      await onSaveSetup(result.normalized.brand, result.normalized.prompts);
      setSavedNotice(
        `Project "${result.normalized.brand.name}" saved ${
          isSignedIn ? 'to your account' : 'in memory (guest mode)'
        } with ${result.normalized.prompts.length} target ${
          result.normalized.prompts.length === 1 ? 'prompt' : 'prompts'
        }.`
      );
    } catch {
      // Friendly error toast & banner surfaced by App.tsx
    }
  };

  const updateKeyFact = (index: number, value: string) => {
    setKeyFacts((prev) => prev.map((f, i) => (i === index ? value : f)));
  };

  const addKeyFact = () => {
    if (keyFacts.length >= MAX_KEY_FACTS) return;
    setKeyFacts((prev) => [...prev, '']);
  };

  const removeKeyFact = (index: number) => {
    if (keyFacts.length <= MIN_KEY_FACTS) return;
    setKeyFacts((prev) => prev.filter((_, i) => i !== index));
  };

  const addCompetitor = () => {
    if (competitors.length >= MAX_COMPETITORS) return;
    setCompetitors((prev) => [...prev, { name: '', domain: '' }]);
  };

  const updateCompetitor = (index: number, patch: Partial<DraftCompetitor>) => {
    setCompetitors((prev) => prev.map((c, i) => (i === index ? { ...c, ...patch } : c)));
  };

  const removeCompetitor = (index: number) => {
    setCompetitors((prev) => prev.filter((_, i) => i !== index));
  };

  const addPrompt = () => {
    if (prompts.length >= MAX_SETUP_PROMPTS) return;
    setPrompts((prev) => [...prev, { text: '', intent: 'discovery' }]);
  };

  const updatePrompt = (index: number, patch: Partial<DraftPrompt>) => {
    setPrompts((prev) => prev.map((p, i) => (i === index ? { ...p, ...patch } : p)));
  };

  const removePrompt = (index: number) => {
    setPrompts((prev) => {
      const next = prev.filter((_, i) => i !== index);
      return next.length > 0 ? next : [{ text: '', intent: 'discovery' }];
    });
  };

  const filledFactCount = keyFacts.filter((f) => f.trim().length > 0).length;
  const filledPromptCount = prompts.filter((p) => p.text.trim().length > 0).length;
  const projectIsReady = Boolean(project.brand.name && project.prompts.length > 0);

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            Project setup
          </h1>
          <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
            Configure your brand identity, key facts, competitors, and target prompts. Paste or
            enter a website domain to inspect a live SSRF-checked link preview card.
          </p>
        </div>

        {projectIsReady && (
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onGoToAnswers}
              className="ui-btn-lift ui-btn-primary-glow inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              <span>Add pasted answers</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}
      </div>

      <form onSubmit={handleSubmit} noValidate className="space-y-8">
        {/* Section 1: Brand Identity */}
        <ScrollRevealSection ariaLabelledBy="setup-brand-heading">
          <SpotlightCard className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <h2
              id="setup-brand-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              01. Brand identity
            </h2>

            <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label
                  htmlFor="setup-brand-name"
                  className="block text-sm font-medium text-[var(--text-primary)]"
                >
                  Brand name
                </label>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  The primary name customers and AI assistants use for your brand.
                </p>
                <input
                  id="setup-brand-name"
                  type="text"
                  value={brandName}
                  onChange={(e) => setBrandName(e.target.value)}
                  aria-invalid={Boolean(errors.brandName)}
                  placeholder="e.g. Acme Analytics"
                  className="ui-input mt-2 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
                {errors.brandName && (
                  <p role="alert" className="mt-1.5 text-xs text-[var(--signal-absent)]">
                    {errors.brandName}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="setup-brand-domain"
                  className="block text-sm font-medium text-[var(--text-primary)]"
                >
                  Domain
                </label>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Your canonical website domain used to recognize own-site citations.
                </p>
                <input
                  id="setup-brand-domain"
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  onBlur={() => setBrandPreviewTrigger((c) => c + 1)}
                  onPaste={() => setBrandPreviewTrigger((c) => c + 1)}
                  aria-invalid={Boolean(errors.domain)}
                  placeholder="e.g. acmeanalytics.com"
                  className="ui-input font-mono-data mt-2 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
                {errors.domain && (
                  <p role="alert" className="mt-1.5 text-xs text-[var(--signal-absent)]">
                    {errors.domain}
                  </p>
                )}
                <LinkPreviewCard
                  rawValue={domain}
                  triggerCount={brandPreviewTrigger}
                  label={brandName || 'Brand'}
                  getIdToken={getIdToken}
                />
              </div>

              <div className="md:col-span-2">
                <label
                  htmlFor="setup-brand-aliases"
                  className="block text-sm font-medium text-[var(--text-primary)]"
                >
                  Aliases (comma separated)
                </label>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Alternate names, product short names, or acronyms separated by commas.
                </p>
                <input
                  id="setup-brand-aliases"
                  type="text"
                  value={aliasesRaw}
                  onChange={(e) => setAliasesRaw(e.target.value)}
                  aria-invalid={Boolean(errors.aliases)}
                  placeholder="e.g. Acme, Acme.io"
                  className="ui-input mt-2 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
                {errors.aliases && (
                  <p role="alert" className="mt-1.5 text-xs text-[var(--signal-absent)]">
                    {errors.aliases}
                  </p>
                )}
              </div>
            </div>
          </SpotlightCard>
        </ScrollRevealSection>

        {/* Section 2: Key Facts (3 to 6) */}
        <ScrollRevealSection ariaLabelledBy="setup-facts-heading" delayMs={40}>
          <SpotlightCard className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2
                  id="setup-facts-heading"
                  className="font-display text-xl font-medium text-[var(--text-primary)]"
                >
                  02. Key facts
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Enter {MIN_KEY_FACTS} to {MAX_KEY_FACTS} short phrases customers should hear when AI describes your brand.
                </p>
              </div>
              <span className="font-mono-data text-xs text-[var(--text-muted)]">
                {filledFactCount} entered ({MIN_KEY_FACTS}–{MAX_KEY_FACTS} required)
              </span>
            </div>

            <div className="mt-4 space-y-2.5">
              {keyFacts.map((fact, idx) => (
                <div key={`fact-${idx}`} className="flex items-center gap-2.5">
                  <label
                    htmlFor={`key-fact-${idx}`}
                    className="font-mono-data w-7 shrink-0 text-xs text-[var(--text-muted)]"
                  >
                    0{idx + 1}
                  </label>
                  <input
                    id={`key-fact-${idx}`}
                    type="text"
                    value={fact}
                    onChange={(e) => updateKeyFact(idx, e.target.value)}
                    maxLength={140}
                    placeholder="Short factual phrase (e.g. EU data residency, Flat monthly pricing)"
                    className="ui-input flex-1 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  />
                  {keyFacts.length > MIN_KEY_FACTS && (
                    <button
                      type="button"
                      onClick={() => removeKeyFact(idx)}
                      aria-label={`Remove key fact ${idx + 1}`}
                      className="ui-btn-lift inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--signal-absent)] cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              ))}
            </div>

            {keyFacts.length < MAX_KEY_FACTS && (
              <button
                type="button"
                onClick={addKeyFact}
                className="ui-btn-lift mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add key fact</span>
              </button>
            )}

            {errors.keyFacts && (
              <p role="alert" className="mt-2.5 text-xs text-[var(--signal-absent)]">
                {errors.keyFacts}
              </p>
            )}
          </SpotlightCard>
        </ScrollRevealSection>

        {/* Section 3: Competitors (up to 5, name + domain + link preview cards) */}
        <ScrollRevealSection ariaLabelledBy="setup-competitors-heading" delayMs={60}>
          <SpotlightCard className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2
                  id="setup-competitors-heading"
                  className="font-display text-xl font-medium text-[var(--text-primary)]"
                >
                  03. Competitors
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Add up to {MAX_COMPETITORS} competitors with name and domain. Each domain loads a
                  verified preview card below on paste or blur.
                </p>
              </div>
              <span className="font-mono-data text-xs text-[var(--text-muted)]">
                {competitors.length} of {MAX_COMPETITORS} max
              </span>
            </div>

            {competitors.length === 0 ? (
              <p className="mt-4 text-xs text-[var(--text-muted)]">
                No competitors added yet. Adding competitors is optional.
              </p>
            ) : (
              <div className="mt-4 space-y-4">
                {competitors.map((comp, idx) => (
                  <div
                    key={comp.id ?? `comp-${idx}`}
                    className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/55 p-3"
                  >
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[1fr_1fr_auto] sm:items-center">
                      <input
                        type="text"
                        aria-label={`Competitor ${idx + 1} name`}
                        value={comp.name}
                        onChange={(e) => updateCompetitor(idx, { name: e.target.value })}
                        placeholder="Competitor name"
                        className="ui-input rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                      />
                      <input
                        type="text"
                        aria-label={`Competitor ${idx + 1} domain`}
                        value={comp.domain}
                        onChange={(e) => updateCompetitor(idx, { domain: e.target.value })}
                        onBlur={() => bumpCompetitorTrigger(idx)}
                        onPaste={() => bumpCompetitorTrigger(idx)}
                        placeholder="competitor.com"
                        className="ui-input font-mono-data rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                      />
                      <button
                        type="button"
                        onClick={() => removeCompetitor(idx)}
                        aria-label={`Remove competitor ${idx + 1}`}
                        className="ui-btn-lift inline-flex h-9 w-9 items-center justify-center rounded-[var(--radius-md)] border border-[var(--border-hairline)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--signal-absent)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>

                    <LinkPreviewCard
                      rawValue={comp.domain}
                      triggerCount={compPreviewTriggers[idx] ?? 0}
                      label={comp.name || `Competitor ${idx + 1}`}
                      getIdToken={getIdToken}
                    />
                  </div>
                ))}
              </div>
            )}

            {competitors.length < MAX_COMPETITORS && (
              <button
                type="button"
                onClick={addCompetitor}
                className="ui-btn-lift mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add competitor</span>
              </button>
            )}

            {errors.competitors && (
              <p role="alert" className="mt-2.5 text-xs text-[var(--signal-absent)]">
                {errors.competitors}
              </p>
            )}
          </SpotlightCard>
        </ScrollRevealSection>

        {/* Section 4: Target Prompts (up to 15) */}
        <ScrollRevealSection ariaLabelledBy="setup-prompts-heading" delayMs={80}>
          <SpotlightCard className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div>
                <h2
                  id="setup-prompts-heading"
                  className="font-display text-xl font-medium text-[var(--text-primary)]"
                >
                  04. Target prompts
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Add up to {MAX_SETUP_PROMPTS} real questions customers ask AI (live runs send up to {MAX_PROMPTS_PER_RUN} prompts per batch).
                </p>
              </div>
              <span className="font-mono-data text-xs text-[var(--text-muted)]">
                {filledPromptCount} of {MAX_SETUP_PROMPTS} prompts
              </span>
            </div>

            <div className="mt-4 space-y-3">
              {prompts.map((prompt, idx) => (
                <div
                  key={prompt.id ?? `prompt-${idx}`}
                  className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`setup-prompt-${idx}`}
                      className="font-mono-data text-xs text-[var(--text-muted)]"
                    >
                      Prompt {String(idx + 1).padStart(2, '0')}
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Intent for prompt ${idx + 1}`}
                        value={prompt.intent}
                        onChange={(e) =>
                          updatePrompt(idx, { intent: e.target.value as PromptIntent })
                        }
                        className="ui-input rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-secondary)]"
                      >
                        {INTENT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => removePrompt(idx)}
                        aria-label={`Remove prompt ${idx + 1}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--signal-absent)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <input
                    id={`setup-prompt-${idx}`}
                    type="text"
                    value={prompt.text}
                    onChange={(e) => updatePrompt(idx, { text: e.target.value })}
                    maxLength={500}
                    placeholder="Enter a question customers ask AI assistants..."
                    className="ui-input mt-2 w-full rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-sm text-[var(--text-primary)]"
                  />
                </div>
              ))}
            </div>

            {prompts.length < MAX_SETUP_PROMPTS && (
              <button
                type="button"
                onClick={addPrompt}
                className="ui-btn-lift mt-3 inline-flex min-h-[36px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add target prompt</span>
              </button>
            )}

            {errors.prompts && (
              <p role="alert" className="mt-2.5 text-xs text-[var(--signal-absent)]">
                {errors.prompts}
              </p>
            )}
          </SpotlightCard>
        </ScrollRevealSection>

        {/* Submit & Export Controls */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-hairline)] pt-6">
          <div className="min-w-0">
            {savedNotice && (
              <p role="status" className="text-xs font-medium text-[var(--signal-present)]">
                {savedNotice}
              </p>
            )}
            {Object.keys(errors).length > 0 && (
              <p role="alert" className="text-xs font-medium text-[var(--signal-absent)]">
                Fix the highlighted fields above before saving your project.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {projectIsReady && (
              <button
                type="button"
                onClick={onExportJson}
                className="ui-btn-lift inline-flex min-h-[40px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-2 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Export project JSON</span>
              </button>
            )}

            <MagneticButton
              type="submit"
              className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-5 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap"
            >
              Save project setup
            </MagneticButton>
          </div>
        </div>
      </form>
    </div>
  );
}
