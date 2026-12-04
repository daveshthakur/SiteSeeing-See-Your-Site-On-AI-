import crypto from 'node:crypto';
import { Router } from 'express';
import { compareFixVerification } from '../../analysis/verify.ts';
import type { FixAction, VerificationResult } from '../../analysis/types.ts';
import { getVerifiedAuthUser } from '../firebaseAuth.ts';
import { updateStore } from '../store.ts';
import { ValidationError, validateFixCreate, validateFixPatch } from '../validation.ts';

export const fixesRouter = Router();

fixesRouter.post('/fixes', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const input = validateFixCreate(req.body);
    const created = await updateStore<FixAction>(authUser.uid, (store) => {
      const fix: FixAction = {
        id: `fix_${crypto.randomUUID().slice(0, 8)}`,
        gapId: input.gapId,
        baselineRunId: input.baselineRunId,
        title: input.title,
        targetPromptIds: input.targetPromptIds,
        rationale: input.rationale,
        targetUrl: input.targetUrl,
        status: 'planned',
        createdAt: new Date().toISOString(),
        verifications: [],
      };
      store.fixes.unshift(fix);
      return fix;
    });
    res.status(201).json({ fix: created });
  } catch (err) {
    next(err);
  }
});

fixesRouter.patch('/fixes/:fixId', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const { fixId } = req.params;
    const patch = validateFixPatch(req.body);

    const updated = await updateStore<FixAction>(authUser.uid, (store) => {
      const fix = store.fixes.find((f) => f.id === fixId);
      if (!fix) throw new ValidationError('Fix not found.');

      if (patch.title !== undefined) fix.title = patch.title;
      if (patch.rationale !== undefined) fix.rationale = patch.rationale;
      if (patch.targetUrl !== undefined) fix.targetUrl = patch.targetUrl || undefined;
      if (patch.targetPromptIds !== undefined) fix.targetPromptIds = patch.targetPromptIds;
      if (patch.status !== undefined) {
        fix.status = patch.status;
        if (patch.status === 'shipped' && !fix.shippedAt) {
          fix.shippedAt = new Date().toISOString();
        }
      }
      return fix;
    });

    res.json({ fix: updated });
  } catch (err) {
    next(err);
  }
});

fixesRouter.delete('/fixes/:fixId', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const { fixId } = req.params;
    await updateStore(authUser.uid, (store) => {
      store.fixes = store.fixes.filter((f) => f.id !== fixId);
    });
    res.json({ deleted: true, fixId });
  } catch (err) {
    next(err);
  }
});

/**
 * Compares a baseline run against a follow-up check run on the fix's target prompts.
 */
fixesRouter.post('/fixes/:fixId/verify', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const { fixId } = req.params;
    const baselineRunId =
      typeof req.body?.baselineRunId === 'string' ? req.body.baselineRunId.trim() : '';
    const checkRunId = typeof req.body?.checkRunId === 'string' ? req.body.checkRunId.trim() : '';

    if (!baselineRunId || !checkRunId) {
      throw new ValidationError('Select both a baseline run and a follow-up check run.');
    }
    if (baselineRunId === checkRunId) {
      throw new ValidationError('Baseline run and follow-up check run must be different runs.');
    }

    const result = await updateStore<{ fix: FixAction; verification: VerificationResult }>(
      authUser.uid,
      (store) => {
        const fix = store.fixes.find((f) => f.id === fixId);
        if (!fix) throw new ValidationError('Fix not found.');

        const baselineRun = store.runs.find((r) => r.id === baselineRunId);
        const checkRun = store.runs.find((r) => r.id === checkRunId);
        if (!baselineRun || !checkRun) {
          throw new ValidationError('Selected baseline or follow-up run was not found.');
        }

        const verification = compareFixVerification({
          id: `ver_${crypto.randomUUID().slice(0, 8)}`,
          fix,
          baselineRun,
          checkRun,
          checkedAt: new Date().toISOString(),
        });

        fix.verifications.push(verification);
        if (fix.status === 'shipped') {
          fix.status = 'verified';
        }
        return { fix, verification };
      }
    );

    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

