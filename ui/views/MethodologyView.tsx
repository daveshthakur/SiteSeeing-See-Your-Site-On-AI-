import { HONEST_LIMITS_COPY } from '../../config/methodology.ts';
import { wilson95 } from '../../analysis/engine.ts';
import { BrandEmblem } from '../components/BrandMark.tsx';

interface MethodologyViewProps {
  onBackToDashboard: () => void;
}

const REFERENCE_WILSON_EXAMPLES = [
  { successes: 0, total: 5, meaning: 'Zero mentions in 5 samples does not prove 0% visibility.' },
  { successes: 2, total: 3, meaning: '2 of 3 looks high as a percentage (67%), yet the 95% range spans 21% to 94%.' },
  { successes: 3, total: 5, meaning: '3 of 5 is directional signal with a wide 65-point interval.' },
  { successes: 5, total: 5, meaning: 'Even 5 of 5 leaves meaningful uncertainty down to 57%.' },
];

export function MethodologyView({ onBackToDashboard }: MethodologyViewProps) {
  return (
    <div className="space-y-10">
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 sm:flex-row sm:items-end">
        <div className="flex items-start gap-4">
          <BrandEmblem size={48} className="mt-0.5 hidden sm:block" />
          <div>
            <p className="font-mono-data text-xs text-[var(--accent)]">No black-box scores</p>
            <h1 className="font-display mt-2 text-3xl font-medium tracking-tight text-[var(--text-primary)]">
              Methodology &amp; honest limits
            </h1>
            <p className="mt-2 max-w-[68ch] text-sm text-[var(--text-secondary)]">
              Every number in SiteSeeing is computed by deterministic, unit-tested rules over the exact
              raw answers you saved. Here is how each calculation works in plain English.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onBackToDashboard}
          className="min-h-[38px] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-4 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] cursor-pointer whitespace-nowrap shrink-0"
        >
          Back to Dashboard
        </button>
      </div>

      {/* Calculations */}
      <div className="space-y-6">
        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            01. Mention detection
          </h2>
          <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
            detectMentions(text, brand, aliases)
          </p>
          <p className="mt-3 max-w-[68ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            Checks every answer case-insensitively for whole-word matches of your canonical brand
            name and any configured aliases. Punctuation adjacent to the name (such as{' '}
            <span className="font-mono-data text-[var(--text-primary)]">(Acme)</span> or{' '}
            <span className="font-mono-data text-[var(--text-primary)]">&quot;Acme,&quot;</span>)
            and English possessives (
            <span className="font-mono-data text-[var(--text-primary)]">Acme&apos;s</span> /{' '}
            <span className="font-mono-data text-[var(--text-primary)]">Acme’s</span>) are matched,
            while partial substrings inside other words (such as{' '}
            <span className="font-mono-data text-[var(--text-primary)]">Acmeville</span>) are never
            counted. Longer names take priority over shorter aliases to prevent double-counting.
          </p>
        </article>

        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            02. First appearance position
          </h2>
          <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
            firstPosition(text, brand, competitors)
          </p>
          <p className="mt-3 max-w-[68ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            Finds the earliest character offset where your brand (or an alias) appears and compares
            it against the earliest appearance of each tracked competitor. Position{' '}
            <span className="font-mono-data text-[var(--text-primary)]">#1</span> means your brand
            appeared before every mentioned competitor—or appeared alone with no tracked competitors
            in that answer. If the brand is absent, position is{' '}
            <span className="font-mono-data text-[var(--text-primary)]">null</span> and excluded
            from the average so absent answers do not distort rank averages. Each unique earlier
            competitor is counted once even if repeated several times.
          </p>
        </article>

        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            03. URL extraction &amp; domain citations
          </h2>
          <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
            extractUrls(text) · domainsFrom(urls) · brandDomainCited(urls, domain)
          </p>
          <p className="mt-3 max-w-[68ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            Extracts <span className="font-mono-data text-[var(--text-primary)]">http://</span> and{' '}
            <span className="font-mono-data text-[var(--text-primary)]">https://</span> links from
            the raw text while stripping trailing sentence punctuation (periods, commas, unbalanced
            parentheses) and preserving balanced parentheses in Wikipedia-style URLs. Hostnames are
            lowercased with leading{' '}
            <span className="font-mono-data text-[var(--text-primary)]">www.</span> removed. Domain
            citation checks match both your root domain and any subdomain (for example,{' '}
            <span className="font-mono-data text-[var(--text-primary)]">docs.acme.com</span> matches{' '}
            <span className="font-mono-data text-[var(--text-primary)]">acme.com</span>), while
            rejecting lookalike domains such as{' '}
            <span className="font-mono-data text-[var(--text-primary)]">notacme.com</span>.
          </p>
        </article>

        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            04. Raw counts &amp; the Wilson 95% confidence range
          </h2>
          <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
            rate(successes, total) · wilson95(successes, total)
          </p>
          <p className="mt-3 max-w-[68ch] text-sm leading-relaxed text-[var(--text-secondary)]">
            Small sample percentages mislead easily: seeing a brand in 2 of 3 answers produces 67%,
            yet another 3 answers could easily land at 1 of 3 or 3 of 3. SiteSeeing always prints the
            raw count first (e.g.,{' '}
            <span className="font-mono-data text-[var(--text-primary)]">2 of 3 answers</span>) and
            pairs it with a 95% Wilson score interval—a statistical range that works accurately even
            for tiny sample sizes and boundary counts like 0/5 or 5/5.
          </p>

          <div className="mt-5 overflow-x-auto rounded-[var(--radius-md)] border border-[var(--border-hairline)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                  <th className="px-3.5 py-2.5 font-medium whitespace-nowrap">Raw count</th>
                  <th className="px-3.5 py-2.5 text-right font-medium whitespace-nowrap">Wilson 95% range</th>
                  <th className="px-3.5 py-2.5 font-medium">Plain-English takeaway</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {REFERENCE_WILSON_EXAMPLES.map((ex) => {
                  const w = wilson95(ex.successes, ex.total);
                  return (
                    <tr key={`${ex.successes}/${ex.total}`}>
                      <td className="font-mono-data px-3.5 py-2.5 text-[var(--text-primary)] whitespace-nowrap">
                        {ex.successes} of {ex.total}
                      </td>
                      <td className="font-mono-data px-3.5 py-2.5 text-right text-[var(--accent)] whitespace-nowrap">
                        [{w.low.toFixed(2)}, {w.high.toFixed(2)}]
                      </td>
                      <td className="px-3.5 py-2.5 text-[var(--text-secondary)]">{ex.meaning}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </article>

        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            05. Sample stability &amp; key facts covered
          </h2>
          <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
            stability(samples) · keyFactsCovered(text, keyFacts)
          </p>
          <div className="mt-3 max-w-[68ch] space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            <p>
              <strong className="font-semibold text-[var(--text-primary)]">Stability</strong>{' '}
              classifies repeated answers to the same prompt:{' '}
              <span className="font-mono-data text-[var(--text-primary)]">too_few</span> when fewer
              than 3 samples exist,{' '}
              <span className="font-mono-data text-[var(--signal-present)]">consistent</span> when
              every sample agrees (all mention the brand, or none do), and{' '}
              <span className="font-mono-data text-[var(--signal-caution)]">mixed</span> when
              samples disagree.
            </p>
            <p>
              <strong className="font-semibold text-[var(--text-primary)]">
                Key facts covered
              </strong>{' '}
              checks each of your 3–6 configured short phrases using a two-step deterministic rule:
              exact case-insensitive phrase match first (ignoring punctuation and hyphenation
              differences), falling back to at least 70% overlap of meaningful non-stopword tokens
              (minimum 2 tokens for multi-word facts).
            </p>
          </div>
        </article>

        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            06. Variance Meter &amp; Reality Check
          </h2>
          <p className="font-mono-data mt-1 text-xs text-[var(--text-muted)]">
            buildVarianceMeter(project) · buildRealityCheck(project)
          </p>
          <div className="mt-3 max-w-[68ch] space-y-3 text-sm leading-relaxed text-[var(--text-secondary)]">
            <p>
              <strong className="font-semibold text-[var(--text-primary)]">Variance Meter</strong>{' '}
              renders each saved sample for a prompt as an individual dot (filled when your brand
              or an alias is mentioned, hollow when absent), paired with the raw mention rate,
              Wilson 95% range, stability label (
              <span className="font-mono-data text-[var(--signal-present)]">Consistent</span>,{' '}
              <span className="font-mono-data text-[var(--signal-caution)]">Mixed</span>, or{' '}
              <span className="font-mono-data text-[var(--text-primary)]">Too few</span>), and the
              mode tags present. Clicking any dot opens that exact raw answer.
            </p>
            <p>
              <strong className="font-semibold text-[var(--text-primary)]">Reality Check</strong>{' '}
              compares live server-side answers (
              <span className="font-mono-data text-[var(--text-primary)]">live_web</span> or{' '}
              <span className="font-mono-data text-[var(--text-primary)]">model_memory</span>)
              against pasted real-chat answers (
              <span className="font-mono-data text-[var(--text-primary)]">pasted</span>) on every
              prompt that has both. For each side, the prompt&apos;s majority verdict is{' '}
              <strong className="font-medium text-[var(--text-primary)]">brand named</strong> when
              at least half (<span className="font-mono-data">&ge; 50%</span>) of samples mention
              the brand. Any prompt where live and pasted majorities differ counts as drift.
            </p>
          </div>
        </article>

        <article className="rounded-[var(--radius-lg)] border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-6">
          <h2 className="font-display text-xl font-medium text-[var(--text-primary)]">
            07. Honest limits
          </h2>
          <ul className="mt-3 max-w-[68ch] space-y-2.5 text-sm leading-relaxed text-[var(--text-secondary)]">
            <li>• {HONEST_LIMITS_COPY.apiVsChat}</li>
            <li>• {HONEST_LIMITS_COPY.smallSample}</li>
            <li>
              • Every answer carries an explicit provenance tag (
              <span className="font-mono-data text-[var(--text-primary)]">pasted</span>,{' '}
              <span className="font-mono-data text-[var(--text-primary)]">live_web</span>, or{' '}
              <span className="font-mono-data text-[var(--text-primary)]">model_memory</span>) so
              manual consumer-chat observations and API checks are never silently blended.
            </li>
            <li>
              • Rule-based matching can miss heavily paraphrased claims or match an ambiguous short
              alias—always click any number to inspect the highlighted raw answers yourself.
            </li>
          </ul>
        </article>
      </div>
    </div>
  );
}
