import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  setPersistence,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export { firebaseConfig };
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

// Keep customer, rider, and admin sessions persistent across reloads and Android restarts
setPersistence(auth, browserLocalPersistence).catch((err) => {
  console.warn('Auth persistence initialization note:', err);
});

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

  if (combined.includes('popup-closed-by-user')) {
    return 'Sign-in was cancelled before completion.';
  }
  if (
    combined.includes('operation-not-allowed') ||
    combined.includes('admin-restricted-operation')
  ) {
    return 'Email & Password sign-in is not enabled in Firebase Console yet. Enable Authentication > Sign-in method > Email/Password, or continue with Google.';
  }
  if (combined.includes('email-already-in-use') || combined.includes('credential-already-in-use')) {
    return 'This email address is already registered. Please sign in or use Forgot Password.';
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
    return 'This account is currently disabled. Please contact BUHKARI HOUSE support.';
  }
  if (combined.includes('requires-recent-login')) {
    return 'For your security, please sign in again before making this account change.';
  }
  if (combined.includes('too-many-requests')) {
    return 'Too many attempts right now. Please wait a minute and try again.';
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
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();
