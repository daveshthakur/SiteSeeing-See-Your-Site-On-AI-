import { SMALL_SAMPLE_THRESHOLD } from '../config/limits.ts';
import type {
  AnswerMode,
  AuditRun,
  FixAction,
  VerificationResult,
  VerificationVerdict,
} from './types.ts';
import { analyzeAnswer, formatRawCount } from './summarize.ts';

function normalizePromptText(text: string): string {
  return text.replace(/\s+/g, ' ').trim().toLowerCase();
}

function getScopedAnswers(run: AuditRun, targetPromptIds: string[], targetPromptTexts: Set<string>) {
  if (targetPromptIds.length === 0 && targetPromptTexts.size === 0) {
    return run.answers;
  }
  return run.answers.filter(
    (a) =>
      targetPromptIds.includes(a.promptId) ||
      targetPromptTexts.has(normalizePromptText(a.promptText))
  );
}

/**
 * Pure before/after comparison for fix verification checks.
 * Uses raw counts, flags mode mismatches, and never hides small-sample uncertainty.
 */
export function compareFixVerification(params: {
  id: string;
  fix: FixAction;
  baselineRun: AuditRun;
  checkRun: AuditRun;
  checkedAt: string;
}): VerificationResult {
  const { id, fix, baselineRun, checkRun, checkedAt } = params;

  const targetTexts = new Set(
    baselineRun.prompts
      .filter((p) => fix.targetPromptIds.includes(p.id))
      .map((p) => normalizePromptText(p.text))
  );

  const beforeAnswers = getScopedAnswers(baselineRun, fix.targetPromptIds, targetTexts);
  const afterAnswers = getScopedAnswers(checkRun, fix.targetPromptIds, targetTexts);

  const beforeMentioned = beforeAnswers.filter(
    (a) => analyzeAnswer(a, baselineRun.brandSnapshot).brandMentioned
  );
  const afterMentioned = afterAnswers.filter(
    (a) => analyzeAnswer(a, checkRun.brandSnapshot).brandMentioned
  );

  const beforeModes: AnswerMode[] = Array.from(new Set(beforeAnswers.map((a) => a.mode))).sort();
  const afterModes: AnswerMode[] = Array.from(new Set(afterAnswers.map((a) => a.mode))).sort();
  const modeMismatchWarning =
    beforeModes.length > 0 &&
    afterModes.length > 0 &&
    beforeModes.join(',') !== afterModes.join(',');

  const beforeRate = beforeAnswers.length > 0 ? beforeMentioned.length / beforeAnswers.length : 0;
  const afterRate = afterAnswers.length > 0 ? afterMentioned.length / afterAnswers.length : 0;

  let verdictLabel: VerificationVerdict = 'Mixed / inconclusive';
  if (beforeAnswers.length === 0 || afterAnswers.length === 0) {
    verdictLabel = 'Mixed / inconclusive';
  } else if (afterRate > beforeRate) {
    verdictLabel = 'Observed increase';
  } else if (afterRate < beforeRate) {
    verdictLabel = 'Observed decrease';
  } else {
    verdictLabel = 'No observed change';
  }

  const notes: string[] = [
    `Compared ${formatRawCount(beforeMentioned.length, beforeAnswers.length)} before against ${formatRawCount(afterMentioned.length, afterAnswers.length)} after.`,
  ];

  if (modeMismatchWarning) {
    notes.push(
      `Answer modes differ (${beforeModes.join(', ')} before vs. ${afterModes.join(', ')} after); compare with caution.`
    );
  }

  if (
    beforeAnswers.length < SMALL_SAMPLE_THRESHOLD ||
    afterAnswers.length < SMALL_SAMPLE_THRESHOLD
  ) {
    notes.push(
      'Small sample size: model responses vary between runs, so treat this check as directional evidence.'
    );
  }

  return {
    id,
    fixId: fix.id,
    baselineRunId: baselineRun.id,
    checkRunId: checkRun.id,
    checkedAt,
    beforeCount: {
      numerator: beforeMentioned.length,
      denominator: beforeAnswers.length,
    },
    afterCount: {
      numerator: afterMentioned.length,
      denominator: afterAnswers.length,
    },
    beforeAnswerIds: beforeAnswers.map((a) => a.id),
    afterAnswerIds: afterAnswers.map((a) => a.id),
    beforeModes,
    afterModes,
    verdictLabel,
    honestNote: notes.join(' '),
    modeMismatchWarning,
  };
}
