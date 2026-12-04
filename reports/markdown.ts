import { HONEST_LIMITS_COPY, METHODOLOGY_NOTES } from '../config/methodology.ts';
import { ASSISTANT_LABELS } from '../config/models.ts';
import { detectGaps } from '../analysis/gaps.ts';
import { formatRawCount, summarizeRun } from '../analysis/summarize.ts';
import type { AuditRun, FixAction } from '../analysis/types.ts';

/**
 * Generates an editorial, evidence-first Markdown audit report for a run.
 */
export function buildMarkdownReport(run: AuditRun, fixes: FixAction[] = []): string {
  const summary = summarizeRun(run);
  const gaps = detectGaps(run, summary);
  const lines: string[] = [];

  lines.push(`# Sightline Visibility Audit — ${run.brandSnapshot.name}`);
  lines.push('');
  lines.push(`- **Run:** ${run.label}`);
  lines.push(`- **Captured:** ${new Date(run.createdAt).toUTCString()}`);
  lines.push(`- **Domain:** ${run.brandSnapshot.domain || 'Not specified'}`);
  lines.push(`- **Total answers analyzed:** ${summary.totalAnswers}`);
  if (summary.byMode.length > 0) {
    const modeSummary = summary.byMode
      .map((m) => `\`${m.mode}\` (${m.totalAnswers})`)
      .join(', ');
    lines.push(`- **Answer modes:** ${modeSummary}`);
  }
  lines.push('');

  lines.push('## Honest Limits');
  lines.push('');
  lines.push(`> ${HONEST_LIMITS_COPY.apiVsChat}`);
  lines.push('>');
  lines.push(`> ${HONEST_LIMITS_COPY.smallSample}`);
  lines.push('');

  lines.push('## Summary Counts');
  lines.push('');
  lines.push('| Metric | Raw Count | Small-Sample Flag | Methodology |');
  lines.push('| :--- | :--- | :--- | :--- |');
  for (const m of summary.metrics) {
    const note = METHODOLOGY_NOTES[m.methodologyKey];
    const flag = m.smallSampleWarning ? 'Small sample (directional)' : 'Standard';
    lines.push(`| ${m.label} | **${m.countText}** | ${flag} | ${note?.formula ?? ''} |`);
  }
  lines.push('');

  lines.push('## Breakdown by Prompt');
  lines.push('');
  lines.push('| Prompt | Intent | Brand Mentioned | Own Domain Cited | Modes |');
  lines.push('| :--- | :--- | :--- | :--- | :--- |');
  for (const row of summary.byPrompt) {
    const modes = row.modesPresent.map((m) => `\`${m}\``).join(', ') || '—';
    lines.push(
      `| ${row.promptText.replace(/\|/g, '\\|')} | ${row.intent} | ${formatRawCount(row.mentionedCount, row.totalAnswers)} | ${formatRawCount(row.ownDomainCitedCount, row.totalAnswers)} | ${modes} |`
    );
  }
  lines.push('');

  if (summary.competitorCounts.length > 0) {
    lines.push('## Competitor Mentions');
    lines.push('');
    for (const comp of summary.competitorCounts) {
      lines.push(`- **${comp.name}:** ${formatRawCount(comp.mentionedIn, comp.denominator)}`);
    }
    lines.push('');
  }

  if (gaps.length > 0) {
    lines.push('## Detected Visibility Gaps');
    lines.push('');
    for (const gap of gaps) {
      lines.push(`- **${gap.headline}** — ${gap.suggestedAction}`);
    }
    lines.push('');
  }

  if (fixes.length > 0) {
    lines.push('## Tracked Fixes & Verification Checks');
    lines.push('');
    for (const fix of fixes) {
      const latest = fix.verifications[fix.verifications.length - 1];
      const checkSummary = latest
        ? ` — Latest check: **${latest.verdictLabel}** (${formatRawCount(latest.beforeCount.numerator, latest.beforeCount.denominator)} → ${formatRawCount(latest.afterCount.numerator, latest.afterCount.denominator)})`
        : '';
      lines.push(`- [${fix.status}] **${fix.title}**${checkSummary}`);
    }
    lines.push('');
  }

  lines.push('## Raw Answer Evidence');
  lines.push('');
  for (const answer of run.answers) {
    const analysis = summary.answerAnalyses[answer.id];
    lines.push(`### ${answer.promptText} (Sample #${answer.sampleIndex})`);
    lines.push('');
    lines.push(
      `Mode: \`${answer.mode}\` · Source: ${ASSISTANT_LABELS[answer.assistant]} · Model: \`${answer.modelId}\` · Brand mentioned: ${analysis?.brandMentioned ? 'Yes' : 'No'} · Domain cited: ${analysis?.ownDomainCited ? 'Yes' : 'No'}${answer.fromCache ? ' · Cached' : ''}`
    );
    if (answer.caveat) {
      lines.push(`Note: ${answer.caveat}`);
    }
    lines.push('');
    lines.push(answer.text);
    if (answer.citations.length > 0) {
      lines.push('');
      lines.push('Sources:');
      for (const c of answer.citations) {
        lines.push(`- ${c.title ? `${c.title}: ` : ''}${c.url}${c.isBrandDomain ? ' (brand domain)' : ''}`);
      }
    }
    lines.push('');
  }

  return lines.join('\n');
}
