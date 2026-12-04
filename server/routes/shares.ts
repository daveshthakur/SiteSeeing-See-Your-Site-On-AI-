import { Router, type NextFunction, type Request, type Response } from 'express';
import { getVerifiedAuthUser } from '../firebaseAuth.ts';
import {
  sanitizePublicReportPayload,
  serverShareStore,
  SHARE_TOKEN_REGEX,
  type ShareStore,
} from '../shareStore.ts';
import { ValidationError } from '../validation.ts';

export interface SharesRouterDeps {
  shareStore?: ShareStore;
  nowMs?: () => number;
}

/**
 * Public read-only share report endpoint (mounted in the signed-out public allowlist,
 * protected by strict per-IP publicReport rate limits and X-Robots-Tag: noindex, nofollow).
 */
export function createPublicSharesRouter(deps: SharesRouterDeps = {}) {
  const router = Router();
  const store = deps.shareStore ?? serverShareStore;
  const getNowMs = deps.nowMs ?? (() => Date.now());

  router.get('/public/reports/:token', async (req: Request, res: Response, next: NextFunction) => {
    try {
      res.setHeader('X-Robots-Tag', 'noindex, nofollow');
      res.setHeader('Cache-Control', 'no-store');

      const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
      if (!SHARE_TOKEN_REGEX.test(token)) {
        res.status(404).json({
          error: 'This shared report link is invalid, expired, or has been revoked.',
          code: 'SHARE_NOT_FOUND',
        });
        return;
      }

      const shared = await store.getPublicShare(token, getNowMs());
      if (!shared) {
        res.status(404).json({
          error: 'This shared report link is invalid, expired, or has been revoked.',
          code: 'SHARE_NOT_FOUND',
        });
        return;
      }

      res.json(shared);
    } catch (error) {
      next(error);
    }
  });

  return router;
}

/**
 * Authenticated owner-only share link management endpoints:
 * - GET /api/shares (lists only the signed-in user's active shares)
 * - POST /api/shares (creates a 192-bit CSPRNG share link with optional expiry)
 * - DELETE /api/shares/:token (revokes a share link owned by the signed-in user)
 */
export function createAuthenticatedSharesRouter(deps: SharesRouterDeps = {}) {
  const router = Router();
  const store = deps.shareStore ?? serverShareStore;
  const getNowMs = deps.nowMs ?? (() => Date.now());

  router.get('/shares', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = getVerifiedAuthUser(res);
      const projectId =
        typeof req.query.projectId === 'string' && req.query.projectId.trim()
          ? req.query.projectId.trim()
          : undefined;
      const shares = await store.listSharesByOwner(authUser.uid, projectId, getNowMs());
      res.json({ shares });
    } catch (error) {
      next(error);
    }
  });

  router.post('/shares', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = getVerifiedAuthUser(res);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : 'default';

      let expiresInDays: number | null = null;
      if (body.expiresInDays !== undefined && body.expiresInDays !== null && body.expiresInDays !== '') {
        const parsed = Number(body.expiresInDays);
        if (!Number.isInteger(parsed) || parsed < 1 || parsed > 365) {
          throw new ValidationError('Expiry must be between 1 and 365 days, or null for no expiry.');
        }
        expiresInDays = parsed;
      }

      const report = sanitizePublicReportPayload(body.report);
      const created = await store.createShare({
        ownerUid: authUser.uid,
        projectId,
        expiresInDays,
        report,
        nowMs: getNowMs(),
      });

      res.status(201).json({
        share: {
          token: created.token,
          projectId: created.projectId,
          brandName: created.report.brandName,
          totalAnswers: created.report.totalAnswers,
          createdAt: created.createdAt,
          expiresAt: created.expiresAt,
        },
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/shares/:token', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = getVerifiedAuthUser(res);
      const token = typeof req.params.token === 'string' ? req.params.token.trim() : '';
      const result = await store.revokeShare(authUser.uid, token, getNowMs());

      if (result === 'forbidden') {
        res.status(403).json({
          error: 'You do not have permission to revoke this share link.',
          code: 'SHARE_FORBIDDEN',
        });
        return;
      }
      if (result === 'not_found') {
        res.status(404).json({
          error: 'Share link not found or already revoked.',
          code: 'SHARE_NOT_FOUND',
        });
        return;
      }

      res.json({ revoked: true });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
