import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { SocialLogin } from '@capgo/capacitor-social-login';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  getAdditionalUserInfo,
  GoogleAuthProvider,
  linkWithCredential,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendPasswordResetEmail,
  setPersistence,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut as firebaseSignOut,
  updateProfile,
  verifyBeforeUpdateEmail,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import {
  auth,
  db,
  firebaseConfig,
  formatUserFriendlyError,
  googleProvider,
  isValidEmailAddress,
  normalizePhoneToE164,
} from '../lib/firebase';
import { apiRequest, isNativeBundledApp } from '../lib/api';
import {
  applyFirebaseAuthPersistence,
  resolveLoginPersistenceMode,
  type CustomerAuthPersistenceMode,
} from '../lib/customerPersistence';
import {
  linkRiderAuthUidInFirestore,
  subscribeToOwnRiderApplications,
  subscribeToOwnRiderProfile,
} from '../lib/riderService';
import {
  isStoreEligibleForMarketplace,
  subscribeToOwnerStore,
  subscribeToOwnerStoreApplications,
} from '../lib/marketplace';
import {
  DEFAULT_LAUNCH_SETTINGS,
  subscribeToLaunchSettings,
} from '../lib/launchMode';
import {
  FIELD_LIMITS,
  type MarketplaceStore,
  type PlatformLaunchMode,
  type PlatformLaunchSettings,
  type Rider,
  type RiderApplication,
  type StoreApplication,
  type UserProfile,
} from '../types';

interface SessionResponse {
  profile: UserProfile;
  isAdmin: boolean;
  riderProfile: Rider | null;
}

interface AvailabilityResponse {
  emailTaken: boolean;
  mobileTaken: boolean;
}

export interface ManualSignupInput {
  fullName: string;
  mobileNumber: string;
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface GoogleSignInResult {
  signedIn: boolean;
  isNewUser: boolean;
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  riderProfile: Rider | null;
  riderProfileLoading: boolean;
  riderApplications: RiderApplication[];
  sellerStore: MarketplaceStore | null;
  sellerApplications: StoreApplication[];
  sellerLoading: boolean;
  isAdmin: boolean;
  isRider: boolean;
  isApprovedSeller: boolean;
  isInactiveRider: boolean;
  hasPasswordProvider: boolean;
  isLegacyPhoneOnlyUser: boolean;
  launchSettings: PlatformLaunchSettings;
  launchMode: PlatformLaunchMode;
  isPreLaunchMode: boolean;
  isOfficialLaunchMode: boolean;
  launchSettingsLoading: boolean;
  loading: boolean;
  startupPhase: 'initializing' | 'connecting' | 'ready';
  authError: string | null;
  signInWithGoogle: (options?: { rememberMe?: boolean }) => Promise<GoogleSignInResult>;
  registerWithEmailPassword: (input: ManualSignupInput) => Promise<void>;
  signInWithEmailPassword: (email: string, password: string, rememberMe: boolean) => Promise<void>;
  setCustomerAuthPersistence: (mode: CustomerAuthPersistenceMode) => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  requestEmailChange: (newEmail: string, currentPassword: string) => Promise<void>;
  linkEmailPasswordToLegacyAccount: (
    email: string,
    password: string,
    fullName?: string
  ) => Promise<void>;
  signOut: () => Promise<void>;
  updateProfileContact: (displayName: string, mobileNumber: string) => Promise<void>;
  acknowledgeWelcomeMessage: () => Promise<void>;
  refreshSession: () => Promise<void>;
  retryStartup: () => Promise<void>;
  clearAuthError: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function hasValidAuthenticatedCustomerOrStaffSession(
  firebaseUser: User | null
): firebaseUser is User {
  if (!firebaseUser || firebaseUser.isAnonymous) return false;
  return Boolean(
    firebaseUser.email || firebaseUser.phoneNumber || firebaseUser.providerData.length > 0
  );
}

function isRecentlyCreatedFirebaseUser(firebaseUser: User | null): boolean {
  const creationTime = firebaseUser?.metadata?.creationTime;
  if (!creationTime) return false;
  const createdMs = Date.parse(creationTime);
  if (!Number.isFinite(createdMs)) return false;
  return Math.abs(Date.now() - createdMs) <= 2 * 60 * 1000;
}

const inflightProfileSyncByUid = new Map<string, Promise<{ welcome_message_shown: boolean }>>();

async function syncCustomerProfileToFirestore(params: {
  uid: string;
  displayName: string;
  email: string;
  mobileNumber: string;
  photoURL?: string;
  isNewRegistration?: boolean;
}): Promise<{ welcome_message_shown: boolean }> {
  const existingInflight = inflightProfileSyncByUid.get(params.uid);
  if (existingInflight) {
    return existingInflight;
  }

  const runSync = (async () => {
    try {
      const userRef = doc(db, 'users', params.uid);
      const snap = await getDoc(userRef);
      const cleanName = params.displayName.trim().slice(0, FIELD_LIMITS.displayName) || 'Customer';
      const cleanEmail = params.email.trim().toLowerCase().slice(0, FIELD_LIMITS.email);
      const cleanMobile = params.mobileNumber.trim().slice(0, FIELD_LIMITS.mobileNumber);
      const cleanPhoto = (params.photoURL || '').trim().slice(0, 500);

      if (!snap.exists()) {
        // Newly registered accounts default to welcome_message_shown = false so the welcome
        // message appears once; legacy accounts backfilled on login default to true.
        const welcomeShown = params.isNewRegistration ? false : true;
        await setDoc(userRef, {
          uid: params.uid,
          displayName: cleanName,
          email: cleanEmail,
          mobileNumber: cleanMobile,
          role: 'customer',
          accountStatus: 'active',
          welcome_message_shown: welcomeShown,
          ...(cleanPhoto ? { photoURL: cleanPhoto } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        return { welcome_message_shown: welcomeShown };
      } else {
        const existingData = snap.data() as Record<string, unknown>;
        const existingWelcomeShown =
          typeof existingData.welcome_message_shown === 'boolean'
            ? existingData.welcome_message_shown
            : true;
        const existingName =
          typeof existingData.displayName === 'string' ? existingData.displayName.trim() : '';
        const existingMobile =
          typeof existingData.mobileNumber === 'string' ? existingData.mobileNumber.trim() : '';
        const resolvedName =
          existingName && existingName !== 'Customer' ? existingName : cleanName;
        const resolvedMobile = existingMobile || cleanMobile;
        const patch: Record<string, unknown> = {
          displayName: resolvedName,
          mobileNumber: resolvedMobile,
          updatedAt: serverTimestamp(),
        };
        if (cleanEmail && existingData.email !== cleanEmail) {
          patch.email = cleanEmail;
        }
        if (cleanPhoto && existingData.photoURL !== cleanPhoto) {
          patch.photoURL = cleanPhoto;
        }
        await updateDoc(userRef, patch);
        return { welcome_message_shown: existingWelcomeShown };
      }
    } catch (err) {
      // Firestore sync is secondary to Firebase Auth & Cloud SQL — log clearly without breaking login
      console.warn('Firestore customer profile sync note:', err);
      return { welcome_message_shown: params.isNewRegistration ? false : true };
    } finally {
      inflightProfileSyncByUid.delete(params.uid);
    }
  })();

  inflightProfileSyncByUid.set(params.uid, runSync);
  return runSync;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [sqlRiderProfile, setSqlRiderProfile] = useState<Rider | null>(null);
  const [firestoreRiderProfile, setFirestoreRiderProfile] = useState<Rider | null>(null);
  const [riderProfileLoading, setRiderProfileLoading] = useState(false);
  const [riderApplications, setRiderApplications] = useState<RiderApplication[]>([]);
  const [sellerStore, setSellerStore] = useState<MarketplaceStore | null>(null);
  const [sellerApplications, setSellerApplications] = useState<StoreApplication[]>([]);
  const [sellerLoading, setSellerLoading] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  const [launchSettings, setLaunchSettings] =
    useState<PlatformLaunchSettings>(DEFAULT_LAUNCH_SETTINGS);
  const [launchSettingsLoading, setLaunchSettingsLoading] = useState(true);
  const [loading, setLoading] = useState(true);
  const [startupPhase, setStartupPhase] = useState<'initializing' | 'connecting' | 'ready'>(
    'initializing'
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const registrationInFlightRef = useRef(false);
  const nativeSocialInitRef = useRef<Promise<void> | null>(null);

  useEffect(() => {
    const unsubLaunch = subscribeToLaunchSettings(
      (next) => {
        setLaunchSettings(next);
        setLaunchSettingsLoading(false);
      },
      () => {
        setLaunchSettingsLoading(false);
      }
    );
    return () => unsubLaunch();
  }, []);

  const ensureNativeSocialAuthInitialized = useCallback(async () => {
    if (!Capacitor.isNativePlatform()) return;
    if (!nativeSocialInitRef.current) {
      const webClientId = (firebaseConfig.oAuthClientId || '').trim();
      if (!webClientId) {
        throw new Error('Google Web Client ID is missing from Firebase configuration.');
      }
      nativeSocialInitRef.current = SocialLogin.initialize({
        google: {
          webClientId,
          mode: 'online',
          skipAuthOnlyAuthorizationAfterSignIn: true,
        },
      }).catch((err) => {
        nativeSocialInitRef.current = null;
        throw err;
      });
    }
    await nativeSocialInitRef.current;
  }, []);

  const loadSessionFromFirestore = useCallback(async (firebaseUser: User): Promise<SessionResponse> => {
    const emailLower = (firebaseUser.email || '').trim().toLowerCase();
    const userRef = doc(db, 'users', firebaseUser.uid);
    const snap = await getDoc(userRef);

    let loadedProfile: UserProfile;
    if (snap.exists()) {
      const raw = snap.data() as Record<string, unknown>;
      loadedProfile = {
        uid: firebaseUser.uid,
        displayName: String(raw.displayName || firebaseUser.displayName || 'Customer'),
        email: String(raw.email || emailLower),
        mobileNumber: String(raw.mobileNumber || firebaseUser.phoneNumber || ''),
        welcome_message_shown:
          typeof raw.welcome_message_shown === 'boolean' ? raw.welcome_message_shown : true,
        createdAt: (raw.createdAt as UserProfile['createdAt']) ?? null,
        updatedAt: (raw.updatedAt as UserProfile['updatedAt']) ?? null,
      };
    } else {
      const cleanName = (firebaseUser.displayName || emailLower.split('@')[0] || 'Customer').slice(
        0,
        FIELD_LIMITS.displayName
      );
      const isNewReg = isRecentlyCreatedFirebaseUser(firebaseUser);
      const fsSync = await syncCustomerProfileToFirestore({
        uid: firebaseUser.uid,
        displayName: cleanName,
        email: emailLower,
        mobileNumber: firebaseUser.phoneNumber || '',
        photoURL: firebaseUser.photoURL || '',
        isNewRegistration: isNewReg,
      });
      loadedProfile = {
        uid: firebaseUser.uid,
        displayName: cleanName,
        email: emailLower,
        mobileNumber: firebaseUser.phoneNumber || '',
        welcome_message_shown: fsSync.welcome_message_shown,
        createdAt: null,
        updatedAt: null,
      };
    }

    let adminFlag =
      Boolean(firebaseUser.emailVerified) && emailLower === 'pajareschristopher@gmail.com';
    if (!adminFlag && firebaseUser.emailVerified) {
      try {
        const adminSnap = await getDoc(doc(db, 'admins', firebaseUser.uid));
        adminFlag = adminSnap.exists();
      } catch {
        adminFlag = false;
      }
    }

    setProfile(loadedProfile);
    setIsAdmin(adminFlag);
    setSqlRiderProfile(null);
    return {
      profile: loadedProfile,
      isAdmin: adminFlag,
      riderProfile: null,
    };
  }, []);

  const loadSessionFromServer = useCallback(async () => {
    if (isNativeBundledApp() && auth.currentUser) {
      return loadSessionFromFirestore(auth.currentUser);
    }
    const data = await apiRequest<SessionResponse>('/api/me', {
      requireAuth: true,
    });
    setProfile(data.profile);
    setIsAdmin(Boolean(data.isAdmin));
    setSqlRiderProfile(data.riderProfile);
    return data;
  }, [loadSessionFromFirestore]);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, async (firebaseUser) => {
      // Skip intermediate state updates while manual registration is completing
      // updateProfile + /api/me/register + Firestore profile write, so the auth modal
      // never closes prematurely or hides errors if registration rolls back.
      if (registrationInFlightRef.current) {
        return;
      }

      setUser(firebaseUser);
      if (!hasValidAuthenticatedCustomerOrStaffSession(firebaseUser)) {
        setProfile(null);
        setSqlRiderProfile(null);
        setFirestoreRiderProfile(null);
        setRiderProfileLoading(false);
        setIsAdmin(false);
        setStartupPhase('ready');
        setLoading(false);
        return;
      }

      setStartupPhase('connecting');

      if (firebaseUser.email) {
        setRiderProfileLoading(true);
      } else {
        setFirestoreRiderProfile(null);
        setRiderProfileLoading(false);
      }

      try {
        if (isNativeBundledApp()) {
          await loadSessionFromFirestore(firebaseUser);
        } else {
          const session = await loadSessionFromServer();
          if (session?.profile) {
            const fsSync = await syncCustomerProfileToFirestore({
              uid: firebaseUser.uid,
              displayName: session.profile.displayName || firebaseUser.displayName || 'Customer',
              email: firebaseUser.email || session.profile.email || '',
              mobileNumber: session.profile.mobileNumber || firebaseUser.phoneNumber || '',
              photoURL: firebaseUser.photoURL || '',
              isNewRegistration: isRecentlyCreatedFirebaseUser(firebaseUser),
            });
            setProfile((prev) =>
              prev && prev.uid === firebaseUser.uid
                ? { ...prev, welcome_message_shown: fsSync.welcome_message_shown }
                : prev
            );
          }
        }
      } catch (err) {
        // Non-fatal fallback to Firestore session when SQL API is unreachable (e.g. bundled APK)
        console.warn('Session server sync note:', err);
        try {
          await loadSessionFromFirestore(firebaseUser);
        } catch {
          setAuthError(formatUserFriendlyError(err));
        }
      } finally {
        setStartupPhase('ready');
        setLoading(false);
      }
    });

    return () => unsubAuth();
  }, [loadSessionFromFirestore, loadSessionFromServer]);

  // Real-time Firestore listener for the authenticated user's own `/riders/{emailId}` document.
  // Authoritative across both dev and deployed hosts; immediately detects activation/deactivation
  // and online/offline availability changes.
  useEffect(() => {
    if (!user?.email) {
      setFirestoreRiderProfile(null);
      setRiderProfileLoading(false);
      return;
    }

    setRiderProfileLoading(true);
    const unsub = subscribeToOwnRiderProfile(
      user.email,
      (fsRider) => {
        setFirestoreRiderProfile(fsRider);
        setRiderProfileLoading(false);
        if (fsRider && fsRider.isActive && (!fsRider.uid || !fsRider.authUid)) {
          void linkRiderAuthUidInFirestore(fsRider, user.uid);
        }
      },
      () => {
        setRiderProfileLoading(false);
      }
    );

    return () => unsub();
  }, [user?.email, user?.uid]);

  // Real-time Firestore listener for the authenticated user's own store & store applications
  useEffect(() => {
    if (!user?.uid) {
      setSellerStore(null);
      setSellerApplications([]);
      setRiderApplications([]);
      setSellerLoading(false);
      return;
    }

    setSellerLoading(true);
    let storeLoaded = false;
    let appsLoaded = false;
    const markLoaded = () => {
      if (storeLoaded && appsLoaded) setSellerLoading(false);
    };

    const unsubStore = subscribeToOwnerStore(
      user.uid,
      (store) => {
        setSellerStore(store);
        storeLoaded = true;
        markLoaded();
      },
      () => {
        storeLoaded = true;
        markLoaded();
      }
    );

    const unsubApps = subscribeToOwnerStoreApplications(
      user.uid,
      (apps) => {
        setSellerApplications(apps);
        appsLoaded = true;
        markLoaded();
      },
      () => {
        appsLoaded = true;
        markLoaded();
      }
    );

    const unsubRiderApps = subscribeToOwnRiderApplications(
      user.uid,
      (apps) => setRiderApplications(apps),
      () => setRiderApplications([])
    );

    return () => {
      unsubStore();
      unsubApps();
      unsubRiderApps();
    };
  }, [user?.uid]);

  const signInWithGoogle = async (options?: {
    rememberMe?: boolean;
  }): Promise<GoogleSignInResult> => {
    setAuthError(null);
    const shouldRemember =
      options &&
      typeof options === 'object' &&
      'rememberMe' in options &&
      typeof options.rememberMe === 'boolean'
        ? options.rememberMe
        : true;
    try {
      await applyFirebaseAuthPersistence(auth, resolveLoginPersistenceMode(shouldRemember));

      if (Capacitor.isNativePlatform()) {
        await ensureNativeSocialAuthInitialized();
        const response = await SocialLogin.login({
          provider: 'google',
          options: {},
        });
        const idToken =
          response.result && response.result.responseType === 'online'
            ? response.result.idToken
            : null;
        if (!idToken) {
          throw new Error('Google did not return a sign-in token. Please try again.');
        }
        const credential = GoogleAuthProvider.credential(idToken);
        const nativeCred = await signInWithCredential(auth, credential);
        const isNewUser = Boolean(getAdditionalUserInfo(nativeCred)?.isNewUser);
        if (isNewUser) {
          const fsSync = await syncCustomerProfileToFirestore({
            uid: nativeCred.user.uid,
            displayName: nativeCred.user.displayName || 'Customer',
            email: nativeCred.user.email || '',
            mobileNumber: nativeCred.user.phoneNumber || '',
            photoURL: nativeCred.user.photoURL || '',
            isNewRegistration: true,
          });
          setProfile((prev) =>
            prev && prev.uid === nativeCred.user.uid
              ? { ...prev, welcome_message_shown: fsSync.welcome_message_shown }
              : prev
          );
        }
        return { signedIn: true, isNewUser };
      }
      const popupCred = await signInWithPopup(auth, googleProvider);
      const isNewUser = Boolean(getAdditionalUserInfo(popupCred)?.isNewUser);
      if (isNewUser) {
        const fsSync = await syncCustomerProfileToFirestore({
          uid: popupCred.user.uid,
          displayName: popupCred.user.displayName || 'Customer',
          email: popupCred.user.email || '',
          mobileNumber: popupCred.user.phoneNumber || '',
          photoURL: popupCred.user.photoURL || '',
          isNewRegistration: true,
        });
        setProfile((prev) =>
          prev && prev.uid === popupCred.user.uid
            ? { ...prev, welcome_message_shown: fsSync.welcome_message_shown }
            : prev
        );
      }
      return { signedIn: true, isNewUser };
    } catch (err) {
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code || '')
          : '';
      const rawMsg = err instanceof Error ? err.message : String(err);
      const lower = `${errCode} ${rawMsg}`.toLowerCase();

      if (errCode === 'USER_CANCELLED' || lower.includes('cancel')) {
        setAuthError('Sign-in was cancelled before completion.');
        return { signedIn: false, isNewUser: false };
      }
      if (
        Capacitor.isNativePlatform() &&
        (lower.includes('28444') ||
          lower.includes('developer console') ||
          lower.includes('nocredential') ||
          lower.includes('no credentials') ||
          lower.includes('sha-1') ||
          lower.includes('10:') ||
          lower.includes('12500') ||
          lower.includes('not configured') ||
          lower.includes('cannot find a matching credential'))
      ) {
        setAuthError(
          'Google Sign-In inside the Android APK requires registering this APK package name and SHA-1 fingerprint (shown in your GitHub Actions build summary) in Firebase Console, or you can sign in with Email & Password below.'
        );
        return { signedIn: false, isNewUser: false };
      }
      setAuthError(formatUserFriendlyError(err));
      return { signedIn: false, isNewUser: false };
    }
  };

  const registerWithEmailPassword = useCallback(async (input: ManualSignupInput) => {
    setAuthError(null);

    const cleanName = input.fullName.trim().slice(0, FIELD_LIMITS.displayName);
    const cleanEmail = input.email.trim().toLowerCase().slice(0, FIELD_LIMITS.email);
    const canonicalMobile = normalizePhoneToE164(input.mobileNumber);

    if (cleanName.length < 2) {
      throw new Error('Please enter your full name (at least 2 characters).');
    }
    if (!isValidEmailAddress(cleanEmail)) {
      throw new Error('Please enter a valid email address.');
    }
    if (!canonicalMobile) {
      throw new Error('Please enter a valid Philippine mobile number (e.g., 0917 123 4567).');
    }
    if (input.password.length < 8) {
      throw new Error('Password must be at least 8 characters long.');
    }

    const nativeBundled = isNativeBundledApp();

    // 1. Pre-check duplicate email & duplicate mobile number on server before creating auth account (web mode)
    if (!nativeBundled) {
      let availability: AvailabilityResponse;
      try {
        availability = await apiRequest<AvailabilityResponse>('/api/auth/check-availability', {
          method: 'POST',
          body: { email: cleanEmail, mobileNumber: canonicalMobile },
        });
      } catch (firstErr) {
        // Retry once on transient cold-start / network blip
        await new Promise((resolve) => window.setTimeout(resolve, 600));
        availability = await apiRequest<AvailabilityResponse>('/api/auth/check-availability', {
          method: 'POST',
          body: { email: cleanEmail, mobileNumber: canonicalMobile },
        }).catch(() => {
          throw firstErr;
        });
      }
      if (availability.emailTaken) {
        throw new Error('This email address is already registered. Please sign in instead.');
      }
      if (availability.mobileTaken) {
        throw new Error('This mobile number is already registered to another customer account.');
      }
    }

    registrationInFlightRef.current = true;
    let createdFirebaseUser: User | null = null;
    try {
      await setPersistence(
        auth,
        input.rememberMe === false ? browserSessionPersistence : browserLocalPersistence
      );

      // 2. Create account securely in Firebase Authentication (password never stored in DB)
      const cred = await createUserWithEmailAndPassword(auth, cleanEmail, input.password);
      createdFirebaseUser = cred.user;

      await updateProfile(cred.user, { displayName: cleanName });
      await cred.user.getIdToken(true);

      // 3. Persist profile in Cloud SQL when web backend is present; otherwise Firestore directly
      let session: SessionResponse;
      if (nativeBundled) {
        await syncCustomerProfileToFirestore({
          uid: cred.user.uid,
          displayName: cleanName,
          email: cleanEmail,
          mobileNumber: canonicalMobile,
          isNewRegistration: true,
        });
        session = {
          profile: {
            uid: cred.user.uid,
            displayName: cleanName,
            email: cleanEmail,
            mobileNumber: canonicalMobile,
            welcome_message_shown: false,
            createdAt: null,
            updatedAt: null,
          },
          isAdmin: false,
          riderProfile: null,
        };
      } else {
        try {
          session = await apiRequest<SessionResponse>('/api/me/register', {
            method: 'POST',
            requireAuth: true,
            body: {
              displayName: cleanName,
              mobileNumber: canonicalMobile,
            },
          });
        } catch (regErr) {
          const msg = regErr instanceof Error ? regErr.message.toLowerCase() : '';
          if (msg.includes('already registered') || msg.includes('valid ')) {
            throw regErr;
          }
          await new Promise((resolve) => window.setTimeout(resolve, 700));
          await cred.user.getIdToken(true);
          session = await apiRequest<SessionResponse>('/api/me/register', {
            method: 'POST',
            requireAuth: true,
            body: {
              displayName: cleanName,
              mobileNumber: canonicalMobile,
            },
          });
        }

        // 4. Persist Customer Profile in Firestore (/users/{uid}) with welcome_message_shown: false
        const fsSync = await syncCustomerProfileToFirestore({
          uid: cred.user.uid,
          displayName: cleanName,
          email: cleanEmail,
          mobileNumber: canonicalMobile,
          isNewRegistration: true,
        });
        session = {
          ...session,
          profile: {
            ...session.profile,
            welcome_message_shown: fsSync.welcome_message_shown,
          },
        };
      }

      setUser(cred.user);
      setProfile(session.profile);
      setIsAdmin(Boolean(session.isAdmin));
      setSqlRiderProfile(session.riderProfile);
    } catch (err) {
      // Roll back freshly created Firebase Auth user if server registration rejected (e.g., race duplicate mobile)
      if (createdFirebaseUser) {
        try {
          await deleteUser(createdFirebaseUser);
        } catch {
          try {
            await firebaseSignOut(auth);
          } catch {
            // Ignore secondary signout errors
          }
        }
      }
      const friendly = formatUserFriendlyError(err);
      setAuthError(friendly);
      throw new Error(friendly);
    } finally {
      registrationInFlightRef.current = false;
    }
  }, []);

  const signInWithEmailPassword = useCallback(
    async (email: string, password: string, rememberMe: boolean) => {
      setAuthError(null);
      const cleanEmail = email.trim().toLowerCase();
      if (!isValidEmailAddress(cleanEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      if (!password) {
        throw new Error('Please enter your password.');
      }

      try {
        await applyFirebaseAuthPersistence(auth, resolveLoginPersistenceMode(rememberMe));
        await signInWithEmailAndPassword(auth, cleanEmail, password);
      } catch (err) {
        const friendly = formatUserFriendlyError(err);
        setAuthError(friendly);
        throw new Error(friendly);
      }
    },
    []
  );

  const setCustomerAuthPersistence = useCallback(async (mode: CustomerAuthPersistenceMode) => {
    await applyFirebaseAuthPersistence(auth, mode);
  }, []);

  const sendPasswordReset = useCallback(async (email: string) => {
    setAuthError(null);
    const cleanEmail = email.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      throw new Error('Please enter a valid registered email address.');
    }
    try {
      await sendPasswordResetEmail(auth, cleanEmail);
    } catch (err) {
      const friendly = formatUserFriendlyError(err);
      setAuthError(friendly);
      throw new Error(friendly);
    }
  }, []);

  const requestEmailChange = useCallback(async (newEmail: string, currentPassword: string) => {
    setAuthError(null);
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.email) {
      throw new Error('Please sign in with your email and password account first.');
    }

    const cleanNewEmail = newEmail.trim().toLowerCase().slice(0, FIELD_LIMITS.email);
    if (!isValidEmailAddress(cleanNewEmail)) {
      throw new Error('Please enter a valid new email address.');
    }
    if (cleanNewEmail === currentUser.email.toLowerCase()) {
      throw new Error('New email address must be different from your current email.');
    }
    if (!currentPassword) {
      throw new Error('Please enter your current password to confirm this email change.');
    }

    const availability = await apiRequest<AvailabilityResponse>('/api/auth/check-availability', {
      method: 'POST',
      body: { email: cleanNewEmail, mobileNumber: '' },
    });
    if (availability.emailTaken) {
      throw new Error('That email address is already registered to another account.');
    }

    try {
      const credential = EmailAuthProvider.credential(currentUser.email, currentPassword);
      await reauthenticateWithCredential(currentUser, credential);
      await verifyBeforeUpdateEmail(currentUser, cleanNewEmail);
    } catch (err) {
      const friendly = formatUserFriendlyError(err);
      setAuthError(friendly);
      throw new Error(friendly);
    }
  }, []);

  const linkEmailPasswordToLegacyAccount = useCallback(
    async (email: string, password: string, fullName?: string) => {
      setAuthError(null);
      const currentUser = auth.currentUser;
      if (!currentUser) {
        throw new Error('You must be signed in to upgrade your account.');
      }

      const cleanEmail = email.trim().toLowerCase().slice(0, FIELD_LIMITS.email);
      if (!isValidEmailAddress(cleanEmail)) {
        throw new Error('Please enter a valid email address.');
      }
      if (password.length < 8) {
        throw new Error('Password must be at least 8 characters long.');
      }

      const availability = await apiRequest<AvailabilityResponse>('/api/auth/check-availability', {
        method: 'POST',
        body: { email: cleanEmail, mobileNumber: '' },
      });
      if (availability.emailTaken) {
        throw new Error('This email address is already registered to another account.');
      }

      try {
        const credential = EmailAuthProvider.credential(cleanEmail, password);
        await linkWithCredential(currentUser, credential);
        const targetName =
          fullName?.trim() || profile?.displayName || currentUser.displayName || 'Customer';
        if (targetName && targetName !== currentUser.displayName) {
          await updateProfile(currentUser, { displayName: targetName });
        }
        await currentUser.getIdToken(true);

        const targetMobile =
          profile?.mobileNumber || currentUser.phoneNumber || '';
        const session = targetMobile
          ? await apiRequest<SessionResponse>('/api/me/register', {
              method: 'POST',
              requireAuth: true,
              body: {
                displayName: targetName,
                mobileNumber: targetMobile,
              },
            })
          : await loadSessionFromServer();

        await syncCustomerProfileToFirestore({
          uid: currentUser.uid,
          displayName: session.profile.displayName,
          email: cleanEmail,
          mobileNumber: session.profile.mobileNumber,
        });

        setUser({ ...currentUser } as User);
        setProfile(session.profile);
        setIsAdmin(Boolean(session.isAdmin));
        setSqlRiderProfile(session.riderProfile);
      } catch (err) {
        const friendly = formatUserFriendlyError(err);
        setAuthError(friendly);
        throw new Error(friendly);
      }
    },
    [loadSessionFromServer, profile?.displayName, profile?.mobileNumber]
  );

  const signOut = async () => {
    setAuthError(null);
    try {
      if (Capacitor.isNativePlatform()) {
        await SocialLogin.logout({ provider: 'google' }).catch(() => {
          // Ignore if user signed in with another provider
        });
      }
      await firebaseSignOut(auth);
    } catch (err) {
      setAuthError(formatUserFriendlyError(err));
    }
  };

  const updateProfileContact = async (displayName: string, mobileNumber: string) => {
    const currentUser = auth.currentUser;
    let updated: UserProfile;
    if (isNativeBundledApp() && currentUser) {
      const cleanName = displayName.trim().slice(0, FIELD_LIMITS.displayName) || 'Customer';
      const cleanMobile =
        normalizePhoneToE164(mobileNumber) || mobileNumber.trim().slice(0, FIELD_LIMITS.mobileNumber);
      updated = {
        uid: currentUser.uid,
        displayName: cleanName,
        email: currentUser.email || profile?.email || '',
        mobileNumber: cleanMobile,
        welcome_message_shown: profile?.welcome_message_shown,
        createdAt: profile?.createdAt ?? null,
        updatedAt: Date.now(),
      };
    } else {
      updated = await apiRequest<UserProfile>('/api/me', {
        method: 'PATCH',
        requireAuth: true,
        body: { displayName, mobileNumber },
      });
      updated = {
        ...updated,
        welcome_message_shown: profile?.welcome_message_shown,
      };
    }
    setProfile(updated);

    if (currentUser) {
      if (updated.displayName && updated.displayName !== currentUser.displayName) {
        try {
          await updateProfile(currentUser, { displayName: updated.displayName });
        } catch {
          // Ignore non-fatal Auth profile display name sync error
        }
      }
      await syncCustomerProfileToFirestore({
        uid: currentUser.uid,
        displayName: updated.displayName,
        email: currentUser.email || updated.email || '',
        mobileNumber: updated.mobileNumber,
        photoURL: currentUser.photoURL || '',
      });
    }
  };

  const acknowledgeWelcomeMessage = useCallback(async () => {
    const currentUser = auth.currentUser;
    if (!currentUser) return;

    setProfile((prev) =>
      prev && prev.uid === currentUser.uid ? { ...prev, welcome_message_shown: true } : prev
    );

    const userRef = doc(db, 'users', currentUser.uid);
    try {
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        await updateDoc(userRef, {
          welcome_message_shown: true,
          updatedAt: serverTimestamp(),
        });
      } else {
        const cleanName = (profile?.displayName || currentUser.displayName || 'Customer')
          .trim()
          .slice(0, FIELD_LIMITS.displayName);
        const cleanEmail = (currentUser.email || profile?.email || '')
          .trim()
          .toLowerCase()
          .slice(0, FIELD_LIMITS.email);
        const cleanMobile = (profile?.mobileNumber || currentUser.phoneNumber || '')
          .trim()
          .slice(0, FIELD_LIMITS.mobileNumber);
        await setDoc(userRef, {
          uid: currentUser.uid,
          displayName: cleanName || 'Customer',
          email: cleanEmail,
          mobileNumber: cleanMobile,
          role: 'customer',
          accountStatus: 'active',
          welcome_message_shown: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      console.warn('Could not persist welcome_message_shown status:', err);
    }
  }, [profile?.displayName, profile?.email, profile?.mobileNumber]);

  const refreshSession = useCallback(async () => {
    if (!auth.currentUser) return;
    const session = await loadSessionFromServer();
    if (!isNativeBundledApp() && session?.profile) {
      const fsSync = await syncCustomerProfileToFirestore({
        uid: auth.currentUser.uid,
        displayName: session.profile.displayName || auth.currentUser.displayName || 'Customer',
        email: auth.currentUser.email || session.profile.email || '',
        mobileNumber: session.profile.mobileNumber || auth.currentUser.phoneNumber || '',
        photoURL: auth.currentUser.photoURL || '',
      });
      setProfile((prev) =>
        prev && prev.uid === auth.currentUser?.uid
          ? { ...prev, welcome_message_shown: fsSync.welcome_message_shown }
          : prev
      );
    }
  }, [loadSessionFromServer]);

  const retryStartup = useCallback(async () => {
    setAuthError(null);
    const current = auth.currentUser;
    if (!hasValidAuthenticatedCustomerOrStaffSession(current)) {
      setStartupPhase('ready');
      setLoading(false);
      return;
    }

    setStartupPhase('connecting');
    setLoading(true);
    try {
      if (isNativeBundledApp()) {
        await loadSessionFromFirestore(current);
      } else {
        const session = await loadSessionFromServer();
        if (session?.profile) {
          const fsSync = await syncCustomerProfileToFirestore({
            uid: current.uid,
            displayName: session.profile.displayName || current.displayName || 'Customer',
            email: current.email || session.profile.email || '',
            mobileNumber: session.profile.mobileNumber || current.phoneNumber || '',
            photoURL: current.photoURL || '',
          });
          setProfile((prev) =>
            prev && prev.uid === current.uid
              ? { ...prev, welcome_message_shown: fsSync.welcome_message_shown }
              : prev
          );
        }
      }
      setStartupPhase('ready');
    } catch (err) {
      try {
        await loadSessionFromFirestore(current);
        setStartupPhase('ready');
      } catch {
        setAuthError(formatUserFriendlyError(err));
        setStartupPhase('ready');
      }
    } finally {
      setLoading(false);
    }
  }, [loadSessionFromFirestore, loadSessionFromServer]);

  const riderProfile = firestoreRiderProfile ?? sqlRiderProfile;
  const isRider = Boolean(
    riderProfile &&
      riderProfile.isActive &&
      riderProfile.accountStatus !== 'inactive'
  );
  const isInactiveRider = Boolean(
    riderProfile &&
      (!riderProfile.isActive || riderProfile.accountStatus === 'inactive')
  );
  const isApprovedSeller = Boolean(sellerStore && isStoreEligibleForMarketplace(sellerStore));
  const hasPasswordProvider = Boolean(
    user?.providerData?.some((p) => p.providerId === 'password')
  );
  const isLegacyPhoneOnlyUser = Boolean(user && !user.email && user.phoneNumber);

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const launchMode: PlatformLaunchMode = launchSettings.mode;
  const isOfficialLaunchMode = launchMode === 'official_launch';
  const isPreLaunchMode = !isOfficialLaunchMode;

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        riderProfile,
        riderProfileLoading,
        riderApplications,
        sellerStore,
        sellerApplications,
        sellerLoading,
        isAdmin,
        isRider,
        isApprovedSeller,
        isInactiveRider,
        hasPasswordProvider,
        isLegacyPhoneOnlyUser,
        launchSettings,
        launchMode,
        isPreLaunchMode,
        isOfficialLaunchMode,
        launchSettingsLoading,
        loading,
        startupPhase,
        authError,
        signInWithGoogle,
        registerWithEmailPassword,
        signInWithEmailPassword,
        setCustomerAuthPersistence,
        sendPasswordReset,
        requestEmailChange,
        linkEmailPasswordToLegacyAccount,
        signOut,
        updateProfileContact,
        acknowledgeWelcomeMessage,
        refreshSession,
        retryStartup,
        clearAuthError,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
