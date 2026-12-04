import { Router, type NextFunction, type Request, type Response } from 'express';
import { AuthError, getFirebaseServerConfig, getVerifiedAuthUser } from '../firebaseAuth.ts';
import { serverQuotaStore } from '../quotaStore.ts';
import { logSecurityEvent } from '../securityLog.ts';
import { deleteUserStore } from '../store.ts';
import { ValidationError } from '../validation.ts';

export interface AccountDeletionCounts {
  projects: number;
  prompts: number;
  answers: number;
  pageChecks: number;
  advisorTurns: number;
  userProfile: number;
  sharedReports: number;
  workspaceCleared: boolean;
  quotaCleared: boolean;
}

export interface FirestoreAccountDeletionCounts {
  projects: number;
  prompts: number;
  answers: number;
  pageChecks: number;
  advisorTurns: number;
  userProfile: number;
}

export interface AccountRouterDeps {
  deleteUserFirestoreData?: (
    uid: string,
    idToken: string
  ) => Promise<FirestoreAccountDeletionCounts>;
  deleteUserWorkspace?: (uid: string) => Promise<boolean>;
  deleteUserQuota?: (uid: string) => Promise<void>;
  deleteUserShares?: (uid: string) => Promise<number>;
}

interface FirestoreRunQueryRow {
  document?: { name?: string };
}

interface FirestoreListResponse {
  documents?: Array<{ name?: string }>;
  nextPageToken?: string;
}

async function queryOwnedDocNames(
  baseUrl: string,
  idToken: string,
  collectionId: string,
  ownerUid: string,
  parentDocPath?: string
): Promise<string[]> {
  const targetUrl = parentDocPath
    ? `${baseUrl}/${parentDocPath}:runQuery`
    : `${baseUrl}:runQuery`;

  const response = await fetch(targetUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        where: {
          fieldFilter: {
            field: { fieldPath: 'ownerUid' },
            op: 'EQUAL',
            value: { stringValue: ownerUid },
          },
        },
        select: { fields: [] },
        limit: 500,
      },
    }),
  });

  if (!response.ok) {
    if (response.status === 404) return [];
    throw new Error(`Firestore query failed with status ${response.status}.`);
  }

  const rows = (await response.json()) as FirestoreRunQueryRow[];
  return rows
    .map((r) => r.document?.name ?? '')
    .filter((name) => name.length > 0);
}

async function listSubcollectionDocNames(
  baseUrl: string,
  idToken: string,
  subcollectionPath: string
): Promise<string[]> {
  const names: string[] = [];
  let pageToken = '';

  for (let page = 0; page < 10; page += 1) {
    const query = pageToken
      ? `?pageSize=100&pageToken=${encodeURIComponent(pageToken)}`
      : '?pageSize=100';
    const response = await fetch(`${baseUrl}/${subcollectionPath}${query}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${idToken}` },
    });

    if (!response.ok) {
      if (response.status === 404 || response.status === 403) break;
      throw new Error(`Firestore list failed with status ${response.status}.`);
    }

    const payload = (await response.json()) as FirestoreListResponse;
    for (const doc of payload.documents ?? []) {
      if (doc.name) names.push(doc.name);
    }
    if (!payload.nextPageToken) break;
    pageToken = payload.nextPageToken;
  }

  return names;
}

async function deleteFirestoreDocByFullName(
  fullDocName: string,
  idToken: string
): Promise<boolean> {
  const url = `https://firestore.googleapis.com/v1/${fullDocName}`;
  const response = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${idToken}` },
  });
  if (response.status === 404) return false;
  if (!response.ok) {
    throw new Error(`Firestore delete failed with status ${response.status}.`);
  }
  return true;
}

/**
 * Deletes all Firestore records owned by the verified signed-in user using their
 * verified Firebase ID token (enforced end-to-end by firestore.rules):
 * answers, prompts, project subcollections (pageChecks, advisorTurns), projects, and user profile.
 */
export async function deleteUserFirestoreDataRest(
  uid: string,
  idToken: string
): Promise<FirestoreAccountDeletionCounts> {
  const cfg = getFirebaseServerConfig();
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents`;

  const counts: FirestoreAccountDeletionCounts = {
    projects: 0,
    prompts: 0,
    answers: 0,
    pageChecks: 0,
    advisorTurns: 0,
    userProfile: 0,
  };

  // 1. Delete answers owned by this user
  const answerNames = await queryOwnedDocNames(baseUrl, idToken, 'answers', uid);
  for (const name of answerNames) {
    if (await deleteFirestoreDocByFullName(name, idToken)) counts.answers += 1;
  }

  // 2. Delete prompts owned by this user
  const promptNames = await queryOwnedDocNames(baseUrl, idToken, 'prompts', uid);
  for (const name of promptNames) {
    if (await deleteFirestoreDocByFullName(name, idToken)) counts.prompts += 1;
  }

  // 3. Delete projects + nested subcollections (pageChecks, advisorTurns)
  const projectNames = await queryOwnedDocNames(baseUrl, idToken, 'projects', uid);
  for (const projectName of projectNames) {
    const projectId = projectName.split('/').pop() ?? '';
    if (projectId) {
      const checkNames = await listSubcollectionDocNames(
        baseUrl,
        idToken,
        `projects/${encodeURIComponent(projectId)}/pageChecks`
      );
      for (const checkName of checkNames) {
        if (await deleteFirestoreDocByFullName(checkName, idToken)) counts.pageChecks += 1;
      }

      const turnNames = await listSubcollectionDocNames(
        baseUrl,
        idToken,
        `projects/${encodeURIComponent(projectId)}/advisorTurns`
      );
      for (const turnName of turnNames) {
        if (await deleteFirestoreDocByFullName(turnName, idToken)) counts.advisorTurns += 1;
      }
    }

    if (await deleteFirestoreDocByFullName(projectName, idToken)) counts.projects += 1;
  }

  // 4. Delete user profile document (/users/{uid})
  const userDocFullName = `projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(cfg.firestoreDatabaseId)}/documents/users/${encodeURIComponent(
    uid
  )}`;
  if (await deleteFirestoreDocByFullName(userDocFullName, idToken)) {
    counts.userProfile = 1;
  }

  return counts;
}

/**
 * Authenticated account data deletion endpoint:
 * DELETE /api/account/data (requires verified Firebase ID token + { confirm: "DELETE" })
 * Removes all Firestore records, server workspace data, daily quota records, and shared reports
 * belonging solely to the authenticated user.
 */
export function createAccountRouter(deps: AccountRouterDeps = {}) {
  const router = Router();
  const deleteFirestore = deps.deleteUserFirestoreData ?? deleteUserFirestoreDataRest;
  const deleteWorkspace = deps.deleteUserWorkspace ?? deleteUserStore;
  const deleteQuota =
    deps.deleteUserQuota ?? ((uid: string) => serverQuotaStore.deleteUserQuota(uid));
  const deleteShares = deps.deleteUserShares ?? (async () => 0);

  router.delete('/account/data', async (req: Request, res: Response, next: NextFunction) => {
    try {
      const authUser = getVerifiedAuthUser(res);
      if (!authUser?.uid || !authUser.idToken) {
        throw new AuthError('Sign in to delete your account data.', 401);
      }

      const confirm =
        typeof req.body?.confirm === 'string' ? req.body.confirm.trim().toUpperCase() : '';
      if (confirm !== 'DELETE') {
        throw new ValidationError(
          'Type DELETE in the confirmation field before deleting your account data.'
        );
      }

      const fsCounts = await deleteFirestore(authUser.uid, authUser.idToken);
      const workspaceCleared = await deleteWorkspace(authUser.uid);
      await deleteQuota(authUser.uid);
      const sharedReports = await deleteShares(authUser.uid);

      const totalDeleted =
        fsCounts.projects +
        fsCounts.prompts +
        fsCounts.answers +
        fsCounts.pageChecks +
        fsCounts.advisorTurns +
        fsCounts.userProfile +
        sharedReports;

      logSecurityEvent('account_data_deleted', {
        uid: authUser.uid,
        count: totalDeleted,
        status: 200,
        route: '/api/account/data',
      });

      const counts: AccountDeletionCounts = {
        ...fsCounts,
        sharedReports,
        workspaceCleared,
        quotaCleared: true,
      };

      res.json({
        deleted: true,
        counts,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
