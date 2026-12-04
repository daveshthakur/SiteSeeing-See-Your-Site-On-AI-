import { DAILY_LIVE_ANSWER_CAP } from '../config/limits.ts';
import type { DailyBudgetState } from '../analysis/types.ts';

export class DailyLiveCapError extends Error {
  readonly statusCode = 429;
  readonly budget: DailyBudgetState;
  readonly neededCalls: number;

  constructor(neededCalls: number, budget: DailyBudgetState) {
    const remainingText =
      budget.remaining === 0
        ? `Today's live answer cap (${budget.dailyCap} per UTC day) has been reached.`
        : `This run needs ${neededCalls} uncached live answers, but only ${budget.remaining} of ${budget.dailyCap} remain today.`;
    super(
      `${remainingText} Reduce prompts or samples, use cached answers, or paste real chat answers (pasted answers never count against the daily cap).`
    );
    this.name = 'DailyLiveCapError';
    this.budget = budget;
    this.neededCalls = neededCalls;
  }
}

export function getUtcDateKey(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function getNextUtcMidnightIso(now = new Date()): string {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0)
  );
  return next.toISOString();
}

export function getBudgetState(
  dailyUsage: Record<string, number>,
  now = new Date()
): DailyBudgetState {
  const dateUtc = getUtcDateKey(now);
  const liveAnswersUsed = Math.max(0, dailyUsage[dateUtc] ?? 0);
  const remaining = Math.max(0, DAILY_LIVE_ANSWER_CAP - liveAnswersUsed);
  return {
    dateUtc,
    liveAnswersUsed,
    dailyCap: DAILY_LIVE_ANSWER_CAP,
    remaining,
    resetsAtUtc: getNextUtcMidnightIso(now),
  };
}

export function assertWithinDailyCap(
  dailyUsage: Record<string, number>,
  neededLiveCalls: number,
  now = new Date()
): DailyBudgetState {
  const budget = getBudgetState(dailyUsage, now);
  if (neededLiveCalls > budget.remaining) {
    throw new DailyLiveCapError(neededLiveCalls, budget);
  }
  return budget;
}
