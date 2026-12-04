import { Router } from 'express';
import { LIMITS_SNAPSHOT } from '../../config/limits.ts';
import { getBudgetState } from '../../engines/budget.ts';
import { getVerifiedAuthUser } from '../firebaseAuth.ts';
import { readStore } from '../store.ts';

export const budgetRouter = Router();

budgetRouter.get('/budget', async (_req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const store = await readStore(authUser.uid);
    const budget = getBudgetState(store.dailyUsage);
    res.json({
      budget,
      limits: LIMITS_SNAPSHOT,
      cacheEntries: Object.keys(store.cache).length,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
    });
  } catch (err) {
    next(err);
  }
});

