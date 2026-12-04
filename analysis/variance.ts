import {
  detectMentions,
  rate,
  stability,
  wilson95,
  type RateResult,
  type StabilityLabel,
  type WilsonInterval,
} from './engine.ts';
import type {
  AnswerMode,
  PastedAnswerRecord,
  PastedEngineLabel,
  PromptIntent,
  SightlineProject,
} from './types.ts';

export interface VarianceSampleDot {
  answerId: string;
  sampleNumber: number;
  engineLabel: PastedEngineLabel;
  mode: AnswerMode;
  mentioned: boolean;
  capturedAt: string;
}

export interface PromptVarianceRow {
  promptId: string;
  promptText: string;
  intent: PromptIntent;
  dots: VarianceSampleDot[];
  mentionRate: RateResult;
  mentionWilson: WilsonInterval;
  stability: StabilityLabel;
  stabilityDisplay: 'Consistent' | 'Mixed' | 'Too few';
  modesPresent: AnswerMode[];
  allAnswerIds: string[];
  mentionedAnswerIds: string[];
  missingAnswerIds: string[];
}

export interface RealityCheckPromptRow {
  promptId: string;
  promptText: string;
  liveRate: RateResult;
  liveWilson: WilsonInterval;
  pastedRate: RateResult;
  pastedWilson: WilsonInterval;
  liveMajorityNamed: boolean;
  pastedMajorityNamed: boolean;
  agrees: boolean;
  liveModesPresent: AnswerMode[];
  liveAnswerIds: string[];
  pastedAnswerIds: string[];
  allAnswerIds: string[];
}

export interface RealityCheckReport {
  eligibleCount: number;
  agreedCount: number;
  driftedCount: number;
  agreementRate: RateResult;
  agreementWilson: WilsonInterval;
  driftStatement: string;
  rows: RealityCheckPromptRow[];
  disagreements: RealityCheckPromptRow[];
  agreedAnswerIds: string[];
  disagreementAnswerIds: string[];
  allComparedAnswerIds: string[];
}

export function isLiveAnswerMode(mode: AnswerMode): boolean {
  return mode === 'live_web' || mode === 'model_memory';
}

export function formatStabilityDisplay(label: StabilityLabel): 'Consistent' | 'Mixed' | 'Too few' {
  if (label === 'consistent') return 'Consistent';
  if (label === 'mixed') return 'Mixed';
  return 'Too few';
}

function compareSamples(a: PastedAnswerRecord, b: PastedAnswerRecord): number {
  const timeCmp = a.capturedAt.localeCompare(b.capturedAt);
  if (timeCmp !== 0) return timeCmp;
  if (a.sampleNumber !== b.sampleNumber) return a.sampleNumber - b.sampleNumber;
  return a.id.localeCompare(b.id);
}

/**
 * Computes per-prompt Variance Meter rows using only Phase 1B pure analysis primitives.
 * Each prompt exposes its ordered sample dots (brand named vs. not named), raw mention rate,
 * Wilson 95% confidence interval, stability classification, and all present mode tags.
 */
export function buildVarianceMeter(project: SightlineProject): PromptVarianceRow[] {
  const { brand, prompts, answers } = project;

  return prompts.map((prompt) => {
    const promptAnswers = answers
      .filter((a) => a.promptId === prompt.id)
      .sort(compareSamples);

    const dots: VarianceSampleDot[] = promptAnswers.map((answer) => {
      const m = detectMentions(answer.text, brand.name, brand.aliases);
      return {
        answerId: answer.id,
        sampleNumber: answer.sampleNumber,
        engineLabel: answer.engineLabel,
        mode: answer.mode,
        mentioned: m.mentioned,
        capturedAt: answer.capturedAt,
      };
    });

    const mentionFlags = dots.map((d) => d.mentioned);
    const mentionedIds = dots.filter((d) => d.mentioned).map((d) => d.answerId);
    const missingIds = dots.filter((d) => !d.mentioned).map((d) => d.answerId);
    const allIds = dots.map((d) => d.answerId);
    const modesPresent = Array.from(new Set(dots.map((d) => d.mode)));
    const stab = stability(mentionFlags);

    return {
      promptId: prompt.id,
      promptText: prompt.text,
      intent: prompt.intent,
      dots,
      mentionRate: rate(mentionedIds.length, dots.length),
      mentionWilson: wilson95(mentionedIds.length, dots.length),
      stability: stab,
      stabilityDisplay: formatStabilityDisplay(stab),
      modesPresent,
      allAnswerIds: allIds,
      mentionedAnswerIds: mentionedIds,
      missingAnswerIds: missingIds,
    };
  });
}

/**
 * Reality Check compares automated live answers (live_web or model_memory) against
 * pasted real-chat answers on the same prompt.
 *
 * Agreement rule (majority per prompt):
 * - A mode's verdict is "brand named" iff the brand is mentioned in at least half (>= 50%)
 *   of its samples for that prompt (2 * successes >= total).
 * - Live and pasted agree when both produce the same majority verdict.
 * - Prompts missing either live or pasted answers are excluded from the eligible set (Y).
 */
export function buildRealityCheck(project: SightlineProject): RealityCheckReport {
  const { brand, prompts, answers } = project;
  const rows: RealityCheckPromptRow[] = [];

  for (const prompt of prompts) {
    const promptAnswers = answers
      .filter((a) => a.promptId === prompt.id)
      .sort(compareSamples);

    const liveAnswers = promptAnswers.filter((a) => isLiveAnswerMode(a.mode));
    const pastedAnswers = promptAnswers.filter((a) => a.mode === 'pasted');

    if (liveAnswers.length === 0 || pastedAnswers.length === 0) {
      continue;
    }

    const liveMentionedCount = liveAnswers.filter(
      (a) => detectMentions(a.text, brand.name, brand.aliases).mentioned
    ).length;
    const pastedMentionedCount = pastedAnswers.filter(
      (a) => detectMentions(a.text, brand.name, brand.aliases).mentioned
    ).length;

    const liveRate = rate(liveMentionedCount, liveAnswers.length);
    const pastedRate = rate(pastedMentionedCount, pastedAnswers.length);

    // Exact integer check avoids any floating-point drift at exactly 50% (e.g., 1 of 2)
    const liveMajorityNamed = liveMentionedCount * 2 >= liveAnswers.length;
    const pastedMajorityNamed = pastedMentionedCount * 2 >= pastedAnswers.length;
    const agrees = liveMajorityNamed === pastedMajorityNamed;

    const liveAnswerIds = liveAnswers.map((a) => a.id);
    const pastedAnswerIds = pastedAnswers.map((a) => a.id);

    rows.push({
      promptId: prompt.id,
      promptText: prompt.text,
      liveRate,
      liveWilson: wilson95(liveMentionedCount, liveAnswers.length),
      pastedRate,
      pastedWilson: wilson95(pastedMentionedCount, pastedAnswers.length),
      liveMajorityNamed,
      pastedMajorityNamed,
      agrees,
      liveModesPresent: Array.from(new Set(liveAnswers.map((a) => a.mode))),
      liveAnswerIds,
      pastedAnswerIds,
      allAnswerIds: [...liveAnswerIds, ...pastedAnswerIds],
    });
  }

  const eligibleCount = rows.length;
  const disagreements = rows.filter((r) => !r.agrees);
  const driftedCount = disagreements.length;
  const agreedCount = eligibleCount - driftedCount;

  const agreedAnswerIds = rows.filter((r) => r.agrees).flatMap((r) => r.allAnswerIds);
  const disagreementAnswerIds = disagreements.flatMap((r) => r.allAnswerIds);
  const allComparedAnswerIds = rows.flatMap((r) => r.allAnswerIds);

  const driftStatement = `Live results drifted from real chat answers on ${driftedCount} of ${eligibleCount} ${
    eligibleCount === 1 ? 'prompt' : 'prompts'
  }`;

  return {
    eligibleCount,
    agreedCount,
    driftedCount,
    agreementRate: rate(agreedCount, eligibleCount),
    agreementWilson: wilson95(agreedCount, eligibleCount),
    driftStatement,
    rows,
    disagreements,
    agreedAnswerIds,
    disagreementAnswerIds,
    allComparedAnswerIds,
  };
}
