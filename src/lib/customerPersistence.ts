import {
  browserLocalPersistence,
  browserSessionPersistence,
  setPersistence,
  type Auth,
  type Persistence,
} from 'firebase/auth';

export type CustomerAuthPersistenceMode = 'local' | 'session';

export const STAY_SIGNED_IN_PROMPT_COPY = {
  title: 'Save Login for Next Time?',
  message:
    "Would you like to stay signed in on this device? You won't need to enter your login details every time you open the app.",
  confirmLabel: 'Yes, Stay Signed In',
  declineLabel: 'No, Not Now',
} as const;

export function resolveFirebasePersistence(mode: CustomerAuthPersistenceMode): Persistence {
  return mode === 'local' ? browserLocalPersistence : browserSessionPersistence;
}

export function resolveInitialRegistrationPersistenceMode(): CustomerAuthPersistenceMode {
  return 'session';
}

export function resolveLoginPersistenceMode(rememberMe: boolean): CustomerAuthPersistenceMode {
  return rememberMe ? 'local' : 'session';
}

export function resolveGoogleSignInPersistenceMode(options: {
  mode?: 'login' | 'signup' | 'forgot';
  rememberMe?: boolean;
}): CustomerAuthPersistenceMode {
  if (options.mode === 'signup') {
    return 'session';
  }
  return options.rememberMe === false ? 'session' : 'local';
}

export function shouldShowStaySignedInPrompt(params: {
  isNewRegistration: boolean;
  isAdmin: boolean;
  isRider: boolean;
}): boolean {
  return Boolean(params.isNewRegistration && !params.isAdmin && !params.isRider);
}

export async function applyFirebaseAuthPersistence(
  authInstance: Auth,
  mode: CustomerAuthPersistenceMode
): Promise<void> {
  await setPersistence(authInstance, resolveFirebasePersistence(mode));
}
