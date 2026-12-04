import { initializeApp } from 'firebase/app';
import { GoogleAuthProvider, getAuth } from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

// CRITICAL: pass firestoreDatabaseId from firebase-applet-config.json so the named database is used
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? 'unknown')
      : 'unknown';
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  // Log only operation type, collection path prefix, and error code (never email, UID, or user data)
  const safePath = path ? path.split('/').slice(0, 2).join('/') : 'unknown';
  console.error(`[SiteSeeing Firestore] op=${operationType} path=${safePath} code=${code}`);
  throw new Error(formatFriendlyFirebaseError(rawMessage || code));
}

/**
 * Extracts a calm, plain-English error message for offline, permission, quota,
 * or Google Sign-In popup failures without leaking raw stack traces.
 */
export function formatFriendlyFirebaseError(error: unknown): string {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  let innerMessage = rawMessage;

  try {
    const parsed = JSON.parse(rawMessage) as Partial<FirestoreErrorInfo>;
    if (typeof parsed.error === 'string') {
      innerMessage = parsed.error;
    }
  } catch {
    // Not a JSON-wrapped FirestoreErrorInfo
  }

  const lower = innerMessage.toLowerCase();

  if (
    lower.includes('free daily read units per project') ||
    lower.includes('quota exceeded')
  ) {
    const upgradeUrl = `https://console.firebase.google.com/project/${firebaseConfig.projectId}/firestore/databases/${firebaseConfig.firestoreDatabaseId}/data?openUpgradeDialog=true`;
    return `Daily Firestore free-tier quota has been reached. Quota resets tomorrow, or you can review database limits at ${upgradeUrl}.`;
  }

  if (
    lower.includes('the client is offline') ||
    lower.includes('unavailable') ||
    lower.includes('network-request-failed') ||
    lower.includes('failed to get document because the client is offline')
  ) {
    return 'You appear to be offline or unable to reach Firestore. Check your internet connection and try again.';
  }

  if (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  ) {
    return 'Permission denied by Firestore security rules. Make sure you are signed in with your verified Google account and accessing only your own projects.';
  }

  if (lower.includes('auth/popup-closed-by-user') || lower.includes('auth/cancelled-popup-request')) {
    return 'Sign-in was cancelled before completion. Click Sign in to try again.';
  }

  if (lower.includes('auth/popup-blocked')) {
    return 'Your browser blocked the Google Sign-In popup. Allow popups for this page and try again.';
  }

  if (lower.includes('auth/unauthorized-domain')) {
    return 'This host domain is not authorized for Firebase Authentication yet.';
  }

  return innerMessage || 'Something went wrong while communicating with Firebase.';
}

let connectionChecked = false;

export async function testConnection(): Promise<{ offline: boolean }> {
  if (connectionChecked) return { offline: false };
  connectionChecked = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return { offline: false };
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return { offline: true };
    }
    // A permission-denied response here confirms live server connectivity under default-deny rules.
    return { offline: false };
  }
}

void testConnection();
