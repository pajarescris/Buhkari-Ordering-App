import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { browserLocalPersistence, browserSessionPersistence } from 'firebase/auth';
import {
  resolveFirebasePersistence,
  resolveGoogleSignInPersistenceMode,
  resolveInitialRegistrationPersistenceMode,
  resolveLoginPersistenceMode,
  shouldShowStaySignedInPrompt,
  STAY_SIGNED_IN_PROMPT_COPY,
} from '../src/lib/customerPersistence';

test('STAY_SIGNED_IN_PROMPT_COPY matches required user-facing copy', () => {
  assert.equal(STAY_SIGNED_IN_PROMPT_COPY.title, 'Save Login for Next Time?');
  assert.equal(
    STAY_SIGNED_IN_PROMPT_COPY.message,
    "Would you like to stay signed in on this device? You won't need to enter your login details every time you open the app."
  );
  assert.equal(STAY_SIGNED_IN_PROMPT_COPY.confirmLabel, 'Yes, Stay Signed In');
  assert.equal(STAY_SIGNED_IN_PROMPT_COPY.declineLabel, 'No, Not Now');
});

test('resolveFirebasePersistence maps local and session to Firebase Auth persistence mechanisms', () => {
  assert.equal(resolveFirebasePersistence('local'), browserLocalPersistence);
  assert.equal(resolveFirebasePersistence('session'), browserSessionPersistence);
});

test('new customer registration defaults to session persistence until user chooses YES or NO', () => {
  assert.equal(resolveInitialRegistrationPersistenceMode(), 'session');
  assert.equal(resolveGoogleSignInPersistenceMode({ mode: 'signup', rememberMe: true }), 'session');
});

test('customer login Remember Me option switches cleanly between persistent and session-only auth', () => {
  assert.equal(resolveLoginPersistenceMode(true), 'local');
  assert.equal(resolveLoginPersistenceMode(false), 'session');

  assert.equal(resolveGoogleSignInPersistenceMode({ mode: 'login', rememberMe: true }), 'local');
  assert.equal(resolveGoogleSignInPersistenceMode({ mode: 'login', rememberMe: false }), 'session');
  assert.equal(resolveGoogleSignInPersistenceMode({}), 'local');
});

test('Stay Signed In prompt displays only for newly registered customers and never for Admin or Rider', () => {
  assert.equal(
    shouldShowStaySignedInPrompt({ isNewRegistration: true, isAdmin: false, isRider: false }),
    true
  );
  assert.equal(
    shouldShowStaySignedInPrompt({ isNewRegistration: false, isAdmin: false, isRider: false }),
    false
  );
  assert.equal(
    shouldShowStaySignedInPrompt({ isNewRegistration: true, isAdmin: true, isRider: false }),
    false
  );
  assert.equal(
    shouldShowStaySignedInPrompt({ isNewRegistration: true, isAdmin: false, isRider: true }),
    false
  );
});

test('firebase.ts does not override session persistence on page reload and stores zero raw credentials', () => {
  const root = process.cwd();
  const firebaseSource = fs.readFileSync(path.join(root, 'src/lib/firebase.ts'), 'utf8');
  assert.equal(
    firebaseSource.includes('setPersistence(auth, browserLocalPersistence)'),
    false,
    'firebase.ts must not unconditionally override session persistence at module load'
  );

  const authFiles = [
    'src/lib/customerPersistence.ts',
    'src/components/CustomerAuthModal.tsx',
    'src/components/CustomerStaySignedInModal.tsx',
  ];
  for (const rel of authFiles) {
    const src = fs.readFileSync(path.join(root, rel), 'utf8');
    assert.equal(src.includes('localStorage.setItem'), false, `${rel} must not write localStorage`);
    assert.equal(src.includes('sessionStorage.setItem'), false, `${rel} must not write sessionStorage`);
  }
});
