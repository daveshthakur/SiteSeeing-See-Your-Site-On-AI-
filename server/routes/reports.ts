import { Router } from 'express';
import { buildRunJsonExport, buildWorkspaceJsonExport } from '../../reports/jsonExport.ts';
import { buildMarkdownReport } from '../../reports/markdown.ts';
import { getVerifiedAuthUser } from '../firebaseAuth.ts';
import { readStore } from '../store.ts';
import { ValidationError } from '../validation.ts';

export const reportsRouter = Router();

reportsRouter.get('/reports/workspace/json', async (_req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const store = await readStore(authUser.uid);
    res.json(buildWorkspaceJsonExport(store));
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/reports/:runId/markdown', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const store = await readStore(authUser.uid);
    const run = store.runs.find((r) => r.id === req.params.runId);
    if (!run) throw new ValidationError('Run not found.');
    const markdown = buildMarkdownReport(run, store.fixes);
    res.json({ runId: run.id, markdown });
  } catch (err) {
    next(err);
  }
});

reportsRouter.get('/reports/:runId/json', async (req, res, next) => {
  try {
    const authUser = getVerifiedAuthUser(res);
    const store = await readStore(authUser.uid);
    const run = store.runs.find((r) => r.id === req.params.runId);
    if (!run) throw new ValidationError('Run not found.');
    res.json(buildRunJsonExport(run, store.fixes));
  } catch (err) {
    next(err);
  }
});

