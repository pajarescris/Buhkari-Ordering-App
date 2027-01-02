import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
} from 'firebase/auth';
import {
  doc,
  type Firestore,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { getDatabase, type Database } from 'firebase/database';
import { getStorage } from 'firebase/storage';
import firebaseConfig from '../../firebase-applet-config.json';

export { firebaseConfig };
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);

export function resolveRealtimeDatabaseUrl(): string {
  const fromEnv =
    typeof import.meta !== 'undefined' && import.meta.env
      ? String(import.meta.env.VITE_FIREBASE_DATABASE_URL || '').trim()
      : '';
  const fromJson = String(
    (firebaseConfig as { databaseURL?: string }).databaseURL || ''
  ).trim();
  if (fromEnv) return fromEnv;
  if (fromJson) return fromJson;
  return `https://${firebaseConfig.projectId}-default-rtdb.firebaseio.com`;
}

function initRtdbClient(): Database | null {
  try {
    const databaseUrl = resolveRealtimeDatabaseUrl();
    if (!databaseUrl) return null;
    return getDatabase(app, databaseUrl);
  } catch (err) {
    console.warn('Firebase Realtime Database initialization note:', err);
    return null;
  }
}

function initFirestoreClient(): Firestore {
  const databaseId = firebaseConfig.firestoreDatabaseId;
  if (typeof window !== 'undefined') {
    try {
      return initializeFirestore(
        app,
        {
          // Force HTTP long-polling so Firestore does not fail the initial WebChannel stream
          // with `[code=unavailable]` inside sandboxed iframes, proxies, or mobile WebViews.
          experimentalForceLongPolling: true,
          localCache: persistentLocalCache({
            tabManager: persistentMultipleTabManager(),
          }),
        },
        databaseId
      );
    } catch {
      try {
        return initializeFirestore(
          app,
          { experimentalForceLongPolling: true },
          databaseId
        );
      } catch {
        // Fall through to getFirestore if already initialized
      }
    }
  }
  return getFirestore(app, databaseId);
}

export const db = initFirestoreClient();
export const storage = getStorage(app);
export const rtdb = initRtdbClient();

// Auth persistence is selected explicitly during sign-in/registration (`local` vs `session`).
// Leaving `getAuth(app)` defaults intact ensures session-only logins remain in sessionStorage
// across page reloads while remembered logins restore automatically across restarts and reboots.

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
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function emailToId(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

/**
 * Normalizes Philippine (and valid international E.164) mobile numbers into E.164 format.
 * Examples:
 * - "0917 123 4567" -> "+639171234567"
 * - "9171234567"    -> "+639171234567"
 * - "+639171234567" -> "+639171234567"
 */
export function normalizePhoneToE164(raw: string): string | null {
  const cleaned = raw.replace(/[\s\-().]/g, '').trim();
  if (!cleaned) return null;

  if (/^\+639\d{9}$/.test(cleaned)) {
    return cleaned;
  }
  if (/^\+6309\d{9}$/.test(cleaned)) {
    return `+63${cleaned.slice(4)}`;
  }
  if (/^639\d{9}$/.test(cleaned)) {
    return `+${cleaned}`;
  }
  if (/^6309\d{9}$/.test(cleaned)) {
    return `+63${cleaned.slice(3)}`;
  }
  if (/^09\d{9}$/.test(cleaned)) {
    return `+63${cleaned.slice(1)}`;
  }
  if (/^9\d{9}$/.test(cleaned)) {
    return `+63${cleaned}`;
  }
  // Allow valid international E.164 numbers (10-15 digits) if user explicitly enters +countryCode
  if (/^\+[1-9]\d{9,14}$/.test(cleaned)) {
    return cleaned;
  }
  return null;
}

export function formatPhoneDisplay(e164: string): string {
  const m = /^\+63(9\d{2})(\d{3})(\d{4})$/.exec(e164.trim());
  if (m) {
    return `+63 ${m[1]} ${m[2]} ${m[3]}`;
  }
  return e164;
}

export function isValidEmailAddress(raw: string): boolean {
  const email = raw.trim().toLowerCase();
  return email.length >= 5 && email.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function formatUserFriendlyError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const raw = error instanceof Error ? error.message : String(error);
  const combined = `${code} ${raw}`.toLowerCase();

  if (
    combined.includes('popup-closed-by-user') ||
    combined.includes('cancelled-popup-request') ||
    combined.includes('user_cancelled')
  ) {
    return 'Sign-in was cancelled before completion.';
  }
  if (combined.includes('popup-blocked')) {
    return 'The sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
  }
  if (combined.includes('account-exists-with-different-credential')) {
    return 'An account already exists with this email address. Please sign in with your existing method first.';
  }
  if (combined.includes('unauthorized-domain')) {
    return 'This website domain is not authorized for social sign-in in Firebase Console yet.';
  }
  if (
    combined.includes('operation-not-allowed') ||
    combined.includes('admin-restricted-operation')
  ) {
    return 'This sign-in method is not enabled in Firebase Console yet. Enable it in Authentication > Sign-in method, or sign in with Email & Password.';
  }
  if (combined.includes('email-already-in-use') || combined.includes('credential-already-in-use')) {
    return 'This email address or login credential is already linked to another account.';
  }
  if (combined.includes('invalid-email')) {
    return 'Please enter a valid email address.';
  }
  if (combined.includes('weak-password')) {
    return 'Password is too weak. Please choose a password with at least 8 characters.';
  }
  if (
    combined.includes('invalid-credential') ||
    combined.includes('wrong-password') ||
    combined.includes('user-not-found') ||
    combined.includes('invalid-login-credentials')
  ) {
    return 'Incorrect email address or password. Please check your credentials and try again.';
  }
  if (combined.includes('user-disabled')) {
    return 'This account is currently disabled. Please contact Bailen Food Hub support.';
  }
  if (combined.includes('requires-recent-login')) {
    return 'For your security, please sign in again before making this account change.';
  }
  if (combined.includes('too-many-requests')) {
    return 'Too many attempts right now. Please wait a minute and try again.';
  }
  if (combined.includes('storage/unauthorized')) {
    return 'Upload permission denied by Firebase Storage. Please sign in with your verified Admin account and ensure Firebase Storage rules allow advertisements/videos/.';
  }
  if (combined.includes('storage/unauthenticated')) {
    return 'Your Admin session has expired. Please sign in again before uploading.';
  }
  if (combined.includes('storage/canceled')) {
    return 'Upload was cancelled before completion.';
  }
  if (combined.includes('storage/quota-exceeded')) {
    return 'Firebase Storage quota has been reached. Please free up storage space or upgrade your plan.';
  }
  if (combined.includes('storage/retry-limit-exceeded')) {
    return 'Upload timed out due to a slow or unstable network connection. Please try again.';
  }
  if (combined.includes('storage/invalid-checksum')) {
    return 'The uploaded file did not match the checksum. Please try uploading again.';
  }
  if (combined.includes('storage/object-not-found')) {
    return 'The requested file could not be found in Firebase Storage.';
  }
  if (combined.includes('storage/bucket-not-found') || combined.includes('storage/project-not-found')) {
    return 'Firebase Storage is not configured for this project. Please verify Firebase Storage is enabled in Firebase Console.';
  }
  if (combined.includes('storage/unknown')) {
    return 'Firebase Storage encountered an unexpected upload error. Please check your connection and Storage setup.';
  }
  if (combined.includes('network-request-failed')) {
    return 'Network connection error. Please check your internet connection and try again.';
  }
  if (raw.includes('"operationType"') && raw.includes('"error"')) {
    try {
      const parsed = JSON.parse(raw) as { error?: string };
      if (parsed.error?.toLowerCase().includes('permission')) {
        return 'You do not have permission to perform this action. Please verify your account.';
      }
      return parsed.error || 'Could not sync data. Please try again.';
    } catch {
      return 'Could not sync data. Please try again.';
    }
  }
  return raw || 'Something went wrong. Please try again.';
}

async function testConnection() {
  if (typeof window === 'undefined') return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

  const probe = () => getDocFromServer(doc(db, 'test', 'connection'));
  try {
    await probe();
  } catch (firstError) {
    const firstMsg = (firstError instanceof Error ? firstError.message : String(firstError)).toLowerCase();
    if (!firstMsg.includes('the client is offline') && !firstMsg.includes('unavailable')) {
      return;
    }
    // Wait briefly and retry once before reporting a configuration issue
    await new Promise((resolve) => window.setTimeout(resolve, 2500));
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      await probe();
    } catch (retryError) {
      const retryMsg = (retryError instanceof Error ? retryError.message : String(retryError)).toLowerCase();
      if (retryMsg.includes('the client is offline')) {
        console.error('Please check your Firebase configuration.');
      }
    }
  }
}
void testConnection();
