import { useEffect, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { BrandProfile, PromptIntent, PromptItem } from '../../analysis/types.ts';
import { api, type LimitsConfig } from '../api/client.ts';

interface BrandSetupViewProps {
  brand: BrandProfile | null;
  prompts: PromptItem[];
  limits: LimitsConfig;
  onBrandSaved: (brand: BrandProfile) => void;
  onPromptsSaved: (prompts: PromptItem[]) => void;
  onStartRun: () => void;
}

const INTENT_OPTIONS: Array<{ value: PromptIntent; label: string }> = [
  { value: 'discovery', label: 'Discovery' },
  { value: 'comparison', label: 'Comparison' },
  { value: 'brand_check', label: 'Brand check' },
  { value: 'use_case', label: 'Use case' },
];

interface DraftPrompt {
  id?: string;
  text: string;
  intent: PromptIntent;
  createdAt?: string;
}

function parseListInput(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

function parseLinesInput(raw: string): string[] {
  return raw
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function BrandSetupView({
  brand,
  prompts,
  limits,
  onBrandSaved,
  onPromptsSaved,
  onStartRun,
}: BrandSetupViewProps) {
  const [name, setName] = useState(brand?.name ?? '');
  const [domain, setDomain] = useState(brand?.domain ?? '');
  const [category, setCategory] = useState(brand?.category ?? '');
  const [aliasesText, setAliasesText] = useState(brand?.aliases.join(', ') ?? '');
  const [competitorsText, setCompetitorsText] = useState(brand?.competitors.join(', ') ?? '');
  const [keyFactsText, setKeyFactsText] = useState(brand?.keyFacts.join('\n') ?? '');

  const [draftPrompts, setDraftPrompts] = useState<DraftPrompt[]>(
    prompts.length > 0 ? prompts : [{ text: '', intent: 'discovery' }]
  );

  const [savingBrand, setSavingBrand] = useState(false);
  const [brandMessage, setBrandMessage] = useState<string | null>(null);
  const [brandError, setBrandError] = useState<string | null>(null);

  const [savingPrompts, setSavingPrompts] = useState(false);
  const [promptsMessage, setPromptsMessage] = useState<string | null>(null);
  const [promptsError, setPromptsError] = useState<string | null>(null);

  useEffect(() => {
    if (!brand) return;
    setName(brand.name);
    setDomain(brand.domain);
    setCategory(brand.category);
    setAliasesText(brand.aliases.join(', '));
    setCompetitorsText(brand.competitors.join(', '));
    setKeyFactsText(brand.keyFacts.join('\n'));
  }, [brand]);

  useEffect(() => {
    if (prompts.length > 0) {
      setDraftPrompts(prompts);
    }
  }, [prompts]);

  const handleSaveBrand = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBrand(true);
    setBrandMessage(null);
    setBrandError(null);
    try {
      const { brand: saved } = await api.saveBrand({
        name: name.trim(),
        domain: domain.trim(),
        category: category.trim(),
        aliases: parseListInput(aliasesText),
        competitors: parseListInput(competitorsText),
        keyFacts: parseLinesInput(keyFactsText),
      });
      onBrandSaved(saved);
      setBrandMessage('Brand profile saved.');
    } catch (err) {
      setBrandError(err instanceof Error ? err.message : 'Unable to save brand profile.');
    } finally {
      setSavingBrand(false);
    }
  };

  const handleSavePrompts = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftPrompts
      .map((p) => ({ ...p, text: p.text.trim() }))
      .filter((p) => p.text.length > 0);
    if (cleaned.length === 0) {
      setPromptsError('Enter at least one prompt before saving.');
      return;
    }
    setSavingPrompts(true);
    setPromptsMessage(null);
    setPromptsError(null);
    try {
      const { prompts: saved } = await api.savePrompts(cleaned);
      onPromptsSaved(saved);
      setDraftPrompts(saved);
      setPromptsMessage(`Saved ${saved.length} ${saved.length === 1 ? 'prompt' : 'prompts'}.`);
    } catch (err) {
      setPromptsError(err instanceof Error ? err.message : 'Unable to save prompts.');
    } finally {
      setSavingPrompts(false);
    }
  };

  const updateDraftPrompt = (idx: number, patch: Partial<DraftPrompt>) => {
    setDraftPrompts((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));
  };

  const addPromptRow = () => {
    if (draftPrompts.length >= limits.MAX_SETUP_PROMPTS) return;
    setDraftPrompts((prev) => [...prev, { text: '', intent: 'discovery' }]);
  };

  const removePromptRow = (idx: number) => {
    setDraftPrompts((prev) => {
      const next = prev.filter((_, i) => i !== idx);
      return next.length > 0 ? next : [{ text: '', intent: 'discovery' }];
    });
  };

  const readyToRun = Boolean(brand && prompts.length > 0);

  return (
    <div className="space-y-10">
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div>
          <h1 className="font-display text-3xl font-medium tracking-tight text-[var(--text-primary)]">
            Brand &amp; prompt setup
          </h1>
          <p className="mt-2 max-w-[66ch] text-sm text-[var(--text-secondary)]">
            Define the exact names, domain, competitors, and facts SiteSeeing checks in raw answers.
            Matching is deterministic and transparent—no hidden scoring weights.
          </p>
        </div>

        {readyToRun && (
          <button
            type="button"
            onClick={onStartRun}
            className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer whitespace-nowrap shrink-0"
          >
            Start visibility run
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Brand Profile Form */}
        <section
          aria-labelledby="brand-profile-heading"
          className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 lg:col-span-6"
        >
          <h2
            id="brand-profile-heading"
            className="font-display text-xl font-medium text-[var(--text-primary)]"
          >
            Brand profile
          </h2>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Short aliases (4 characters or fewer) require exact capitalization to avoid matching common words.
          </p>

          <form onSubmit={handleSaveBrand} className="mt-5 space-y-4">
            <div>
              <label htmlFor="brand-name" className="block text-xs font-medium text-[var(--text-secondary)]">
                Canonical brand name *
              </label>
              <input
                id="brand-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Northstar Ledger"
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="brand-domain" className="block text-xs font-medium text-[var(--text-secondary)]">
                  Primary domain
                </label>
                <input
                  id="brand-domain"
                  type="text"
                  value={domain}
                  onChange={(e) => setDomain(e.target.value)}
                  placeholder="e.g. northstarledger.com"
                  className="font-mono-data mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>

              <div>
                <label htmlFor="brand-category" className="block text-xs font-medium text-[var(--text-secondary)]">
                  Category
                </label>
                <input
                  id="brand-category"
                  type="text"
                  value={category}
                  onChange={(e) => setCategory(e.target.value)}
                  placeholder="e.g. B2B accounting software"
                  className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
                />
              </div>
            </div>

            <div>
              <label htmlFor="brand-aliases" className="block text-xs font-medium text-[var(--text-secondary)]">
                Aliases or alternate names (comma-separated)
              </label>
              <input
                id="brand-aliases"
                type="text"
                value={aliasesText}
                onChange={(e) => setAliasesText(e.target.value)}
                placeholder="e.g. Northstar, NSL"
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label htmlFor="brand-competitors" className="block text-xs font-medium text-[var(--text-secondary)]">
                Tracked competitors (comma-separated)
              </label>
              <input
                id="brand-competitors"
                type="text"
                value={competitorsText}
                onChange={(e) => setCompetitorsText(e.target.value)}
                placeholder="e.g. QuickBooks, Xero, Puzzle"
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-3 py-2 text-sm text-[var(--text-primary)]"
              />
            </div>

            <div>
              <label htmlFor="brand-facts" className="block text-xs font-medium text-[var(--text-secondary)]">
                Key concrete facts to verify (one per line)
              </label>
              <textarea
                id="brand-facts"
                rows={4}
                value={keyFactsText}
                onChange={(e) => setKeyFactsText(e.target.value)}
                placeholder={"SOC 2 Type II certified\nFlat monthly pricing\nMulti-entity consolidation"}
                className="mt-1.5 w-full rounded-[var(--radius-md)] border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3 text-sm leading-relaxed text-[var(--text-primary)]"
              />
            </div>

            {brandError && (
              <p role="alert" className="text-xs text-[var(--signal-absent)]">
                {brandError}
              </p>
            )}
            {brandMessage && (
              <p role="status" className="text-xs text-[var(--signal-present)]">
                {brandMessage}
              </p>
            )}

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingBrand || !name.trim()}
                className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-45"
              >
                {savingBrand ? 'Saving profile…' : 'Save brand profile'}
              </button>
            </div>
          </form>
        </section>

        {/* Prompt Suite Editor */}
        <section
          aria-labelledby="prompt-suite-heading"
          className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6 lg:col-span-6"
        >
          <div className="flex items-baseline justify-between gap-4">
            <h2
              id="prompt-suite-heading"
              className="font-display text-xl font-medium text-[var(--text-primary)]"
            >
              Prompt suite
            </h2>
            <span className="font-mono-data text-xs text-[var(--text-muted)]">
              {draftPrompts.length} of {limits.MAX_PROMPTS_PER_RUN} max
            </span>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Write realistic buyer questions. Keeping suites capped at {limits.MAX_PROMPTS_PER_RUN} prompts ensures every answer stays human-inspectable and respects daily live caps.
          </p>

          <form onSubmit={handleSavePrompts} className="mt-5 space-y-4">
            <div className="space-y-3">
              {draftPrompts.map((prompt, idx) => (
                <div
                  key={prompt.id ?? `draft-${idx}`}
                  className="rounded-[var(--radius-md)] border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor={`prompt-text-${idx}`}
                      className="font-mono-data text-xs text-[var(--text-muted)]"
                    >
                      Prompt 0{idx + 1}
                    </label>
                    <div className="flex items-center gap-2">
                      <select
                        aria-label={`Intent for prompt ${idx + 1}`}
                        value={prompt.intent}
                        onChange={(e) =>
                          updateDraftPrompt(idx, { intent: e.target.value as PromptIntent })
                        }
                        className="rounded-[var(--radius-sm)] border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2 py-1 text-xs text-[var(--text-secondary)]"
                      >
                        {INTENT_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => removePromptRow(idx)}
                        aria-label={`Remove prompt ${idx + 1}`}
                        className="inline-flex h-8 w-8 items-center justify-center rounded-[var(--radius-sm)] text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--signal-absent)] cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                  <textarea
                    id={`prompt-text-${idx}`}
                    rows={2}
                    value={prompt.text}
                    onChange={(e) => updateDraftPrompt(idx, { text: e.target.value })}
                    placeholder="e.g. What are the best accounting tools for multi-entity startups?"
                    className="mt-2 w-full rounded-[var(--radius-sm)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-2.5 text-sm text-[var(--text-primary)]"
                  />
                </div>
              ))}
            </div>

            {draftPrompts.length < limits.MAX_PROMPTS_PER_RUN && (
              <button
                type="button"
                onClick={addPromptRow}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[var(--radius-md)] border border-[var(--border-strong)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add prompt</span>
              </button>
            )}

            {promptsError && (
              <p role="alert" className="text-xs text-[var(--signal-absent)]">
                {promptsError}
              </p>
            )}
            {promptsMessage && (
              <p role="status" className="text-xs text-[var(--signal-present)]">
                {promptsMessage}
              </p>
            )}

            <div className="pt-2">
              <button
                type="submit"
                disabled={savingPrompts}
                className="min-h-[40px] rounded-[var(--radius-md)] bg-[var(--accent)] px-4 py-2 text-xs font-semibold text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] cursor-pointer disabled:opacity-45"
              >
                {savingPrompts ? 'Saving prompts…' : 'Save prompt suite'}
              </button>
            </div>
          </form>
        </section>
      </div>
    </div>
  );
}
