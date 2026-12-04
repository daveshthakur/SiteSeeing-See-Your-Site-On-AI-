/**
 * Pure statistical helpers for honest, evidence-first visibility reporting.
 */

export interface RateResult {
  successes: number;
  total: number;
  rate: number;
}

export interface WilsonInterval {
  low: number;
  high: number;
}

export type StabilityLabel = 'consistent' | 'mixed' | 'too_few';

// Exact two-sided 95% standard normal quantile (Phi^-1(0.975))
const Z_95 = 1.959963984540054;
const Z_95_SQ = Z_95 * Z_95;

function clampCount(successes: number, total: number): { s: number; n: number } {
  if (!Number.isFinite(total) || total <= 0) {
    return { s: 0, n: 0 };
  }
  const n = Math.floor(total);
  const rawS = Number.isFinite(successes) ? Math.floor(successes) : 0;
  const s = Math.max(0, Math.min(n, rawS));
  return { s, n };
}

/**
 * Returns raw successes, total, and decimal rate in [0, 1].
 * Safely handles zero-sample division (total <= 0 -> rate = 0).
 */
export function rate(successes: number, total: number): RateResult {
  const { s, n } = clampCount(successes, total);
  if (n === 0) {
    return { successes: 0, total: 0, rate: 0 };
  }
  return {
    successes: s,
    total: n,
    rate: s / n,
  };
}

/**
 * Computes the 95% Wilson score confidence interval for a binomial proportion.
 * Safe at 0/0 ({ low: 0, high: 0 }), 0/n (low === 0, high > 0), and n/n (low < 1, high === 1).
 */
export function wilson95(successes: number, total: number): WilsonInterval {
  const { s, n } = clampCount(successes, total);
  if (n === 0) {
    return { low: 0, high: 0 };
  }

  const p = s / n;
  const denom = 1 + Z_95_SQ / n;
  const center = (p + Z_95_SQ / (2 * n)) / denom;
  const margin = (Z_95 * Math.sqrt((p * (1 - p)) / n + Z_95_SQ / (4 * n * n))) / denom;

  const low = s === 0 ? 0 : Math.max(0, Math.min(1, center - margin));
  const high = s === n ? 1 : Math.max(0, Math.min(1, center + margin));

  return { low, high };
}

/**
 * Classifies sample agreement across repeated runs of a prompt.
 * - 'too_few' when fewer than 3 samples exist
 * - 'consistent' when all samples have the same outcome
 * - 'mixed' when samples disagree
 */
export function stability<T>(samples: readonly T[]): StabilityLabel {
  if (samples.length < 3) {
    return 'too_few';
  }
  const first = samples[0];
  for (let i = 1; i < samples.length; i++) {
    if (!Object.is(samples[i], first)) {
      return 'mixed';
    }
  }
  return 'consistent';
}
