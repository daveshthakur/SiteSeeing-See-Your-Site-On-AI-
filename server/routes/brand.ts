import crypto from 'node:crypto';
import { Router } from 'express';
import { LIMITS_SNAPSHOT } from '../../config/limits.ts';
import type { BrandProfile, PromptItem, WorkspaceStore } from '../../analysis/types.ts';
import { getBudgetState } from '../../engines/budget.ts';
import { getVerifiedAuthUser } from '../firebaseAuth.ts';
import { readStore, updateStore } from '../store.ts';
import {
  ValidationError,
  validateBrandInput,
  validateImportedFixes,
  validateImportedRuns,
  validatePromptsInput,
} from '../validation.ts';

export const brandRouter = Router();

brandRouter.get('/workspace', async (_req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const store = await readStore(authUser.uid);
    const budget = getBudgetState(store.dailyUsage);
    res.json({
      brand: store.brand,
      prompts: store.prompts,
      runs: store.runs,
      fixes: store.fixes,
      budget,
      limits: LIMITS_SNAPSHOT,
      geminiConfigured: Boolean(process.env.GEMINI_API_KEY?.trim()),
      cacheEntries: Object.keys(store.cache).length,
    });
  } catch (err) {
    next(err);
  }
});

brandRouter.put('/brand', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const input = validateBrandInput(req.body);
    const updated = await updateStore<BrandProfile>(authUser.uid, (store) => {
      const nextBrand: BrandProfile = {
        id: store.brand?.id ?? `brand_${crypto.randomUUID().slice(0, 8)}`,
        ...input,
        updatedAt: new Date().toISOString(),
      };
      store.brand = nextBrand;
      return nextBrand;
    });
    res.json({ brand: updated });
  } catch (err) {
    next(err);
  }
});

brandRouter.put('/prompts', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const validated = validatePromptsInput(req.body);
    const updated = await updateStore<PromptItem[]>(authUser.uid, (store) => {
      const now = new Date().toISOString();
      const nextPrompts: PromptItem[] = validated.map((p) => ({
        id: p.id ?? `prm_${crypto.randomUUID().slice(0, 8)}`,
        text: p.text,
        intent: p.intent,
        createdAt: p.createdAt ?? now,
      }));
      store.prompts = nextPrompts;
      return nextPrompts;
    });
    res.json({ prompts: updated });
  } catch (err) {
    next(err);
  }
});

brandRouter.post('/workspace/import', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const raw = req.body as Partial<WorkspaceStore>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ValidationError('Imported workspace must be a valid JSON object.');
    }

    const cleanBrand = raw.brand !== undefined ? validateBrandInput(raw.brand) : null;
    const cleanPrompts =
      raw.prompts !== undefined ? validatePromptsInput({ prompts: raw.prompts }) : null;
    const cleanRuns = raw.runs !== undefined ? validateImportedRuns(raw.runs) : null;
    const cleanFixes = raw.fixes !== undefined ? validateImportedFixes(raw.fixes) : null;

    const imported = await updateStore(authUser.uid, (store) => {
      const now = new Date().toISOString();
      if (cleanBrand) {
        const rawBrandId =
          raw.brand && typeof raw.brand.id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(raw.brand.id)
            ? raw.brand.id
            : `brand_${crypto.randomUUID().slice(0, 8)}`;
        store.brand = {
          id: rawBrandId,
          ...cleanBrand,
          updatedAt: now,
        };
      }
      if (cleanPrompts) {
        store.prompts = cleanPrompts.map((p) => ({
          id: p.id ?? `prm_${crypto.randomUUID().slice(0, 8)}`,
          text: p.text,
          intent: p.intent,
          createdAt: p.createdAt ?? now,
        }));
      }
      if (cleanRuns) {
        store.runs = cleanRuns;
      }
      if (cleanFixes) {
        store.fixes = cleanFixes;
      }
      return {
        brand: store.brand,
        prompts: store.prompts,
        runs: store.runs,
        fixes: store.fixes,
      };
    });
    res.json(imported);
  } catch (err) {
    next(err);
  }
});

