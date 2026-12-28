import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Phone,
  RefreshCw,
  User as UserIcon,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BRAND_LOGO_URL } from '../lib/catalog';
import {
  canSubmitCustomerRegistration,
  CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
  CURRENT_CUSTOMER_TERMS_VERSION,
  CUSTOMER_SIGNUP_AGREEMENT_MIDDLE,
  CUSTOMER_SIGNUP_AGREEMENT_PREFIX,
  CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE,
  CUSTOMER_SIGNUP_AGREEMENT_SUFFIX,
  CUSTOMER_SIGNUP_PRIVACY_LINK_TEXT,
  CUSTOMER_SIGNUP_TERMS_LINK_TEXT,
  detectLegalAcceptancePlatform,
  saveCustomerLegalAcceptance,
} from '../lib/customerLegal';
import {
  resolveGoogleSignInPersistenceMode,
  resolveInitialRegistrationPersistenceMode,
} from '../lib/customerPersistence';
import {
  auth,
  formatPhoneDisplay,
  formatUserFriendlyError,
  isValidEmailAddress,
  normalizePhoneToE164,
} from '../lib/firebase';
import { FIELD_LIMITS, type CustomerLegalAcceptance } from '../types';
import { CustomerPrivacyPolicyModal } from './CustomerPrivacyPolicyModal';
import { CustomerTermsAcceptanceModal } from './CustomerTermsAcceptanceModal';

export type CustomerAuthMode = 'login' | 'signup' | 'forgot';

export interface CustomerAuthSuccessInfo {
  method: 'login' | 'signup' | 'google';
  isNewRegistration: boolean;
  legalAccepted?: CustomerLegalAcceptance | null;
}

export interface CustomerAuthModalProps {
  open: boolean;
  initialMode?: CustomerAuthMode;
  onClose: () => void;
  onAuthenticated?: (result: CustomerAuthSuccessInfo) => void;
  onLegalAccepted?: (acceptance: CustomerLegalAcceptance) => void;
  contextMessage?: string;
}

export function CustomerAuthModal({
  open,
  initialMode = 'login',
  onClose,
  onAuthenticated,
  onLegalAccepted,
  contextMessage,
}: CustomerAuthModalProps) {
  const {
    user,
    signInWithGoogle,
    registerWithEmailPassword,
    signInWithEmailPassword,
    sendPasswordReset,
    signOut,
    authError,
    clearAuthError,
  } = useAuth();

  const [mode, setMode] = useState<CustomerAuthMode>(initialMode);
  const [lastSubmittedMethod, setLastSubmittedMethod] = useState<
    'login' | 'signup' | 'google'
  >('login');

  // Inline Create Account legal agreement checkbox & document viewer modals
  const [signupTermsAccepted, setSignupTermsAccepted] = useState(false);
  const [termsValidationHighlight, setTermsValidationHighlight] = useState(false);
  const [showTermsModal, setShowTermsModal] = useState(false);
  const [showPrivacyModal, setShowPrivacyModal] = useState(false);

  // Interrupted legal acceptance recovery state
  const [pendingLegalUid, setPendingLegalUid] = useState<string | null>(null);
  const [legalSaveError, setLegalSaveError] = useState<string | null>(null);
  const [retryingLegalSave, setRetryingLegalSave] = useState(false);

  // Login fields
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [showLoginPassword, setShowLoginPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);

  // Manual Signup fields
  const [fullName, setFullName] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showSignupPassword, setShowSignupPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  // Forgot Password fields
  const [resetEmail, setResetEmail] = useState('');
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);

  // Action states
  const [submitting, setSubmitting] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Sync mode & clear stale errors ONLY when the modal transitions between closed and open
  const wasOpenRef = useRef(false);
  const authNotifiedRef = useRef(false);
  const lastAuthWasNewRegistrationRef = useRef(false);
  const savedLegalAcceptanceRef = useRef<CustomerLegalAcceptance | null>(null);
  const signupSubmittingRef = useRef(false);
  const googleSubmittingRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      wasOpenRef.current = true;
      authNotifiedRef.current = false;
      lastAuthWasNewRegistrationRef.current = false;
      savedLegalAcceptanceRef.current = null;
      signupSubmittingRef.current = false;
      googleSubmittingRef.current = false;
      setMode(initialMode);
      setSignupTermsAccepted(false);
      setTermsValidationHighlight(false);
      setShowTermsModal(false);
      setShowPrivacyModal(false);
      setPendingLegalUid(null);
      setLegalSaveError(null);
      setLocalError(null);
      setResetSentTo(null);
      clearAuthError();
    } else if (!open && wasOpenRef.current) {
      wasOpenRef.current = false;
      authNotifiedRef.current = false;
      lastAuthWasNewRegistrationRef.current = false;
      savedLegalAcceptanceRef.current = null;
      signupSubmittingRef.current = false;
      googleSubmittingRef.current = false;
      setSignupTermsAccepted(false);
      setTermsValidationHighlight(false);
      setShowTermsModal(false);
      setShowPrivacyModal(false);
      setPendingLegalUid(null);
      setLegalSaveError(null);
      setLoginPassword('');
      setSignupPassword('');
      setConfirmPassword('');
      setShowLoginPassword(false);
      setShowSignupPassword(false);
      setShowConfirmPassword(false);
      setLocalError(null);
      setResetSentTo(null);
      clearAuthError();
    }
  }, [open, initialMode, clearAuthError]);

  // Automatically close once authentication AND legal acceptance save finish cleanly
  useEffect(() => {
    if (
      open &&
      user &&
      !submitting &&
      !signingInGoogle &&
      !retryingLegalSave &&
      !pendingLegalUid &&
      !authNotifiedRef.current
    ) {
      authNotifiedRef.current = true;
      onAuthenticated?.({
        method: lastSubmittedMethod,
        isNewRegistration: lastAuthWasNewRegistrationRef.current,
        legalAccepted: savedLegalAcceptanceRef.current,
      });
      onClose();
    }
  }, [
    open,
    user,
    submitting,
    signingInGoogle,
    retryingLegalSave,
    pendingLegalUid,
    lastSubmittedMethod,
    onAuthenticated,
    onClose,
  ]);

  if (!open) return null;

  const activeError = localError || authError;
  const mobilePreview = normalizePhoneToE164(mobileNumber);

  const switchMode = (next: CustomerAuthMode) => {
    setMode(next);
    setLocalError(null);
    setTermsValidationHighlight(false);
    setResetSentTo(null);
    clearAuthError();
    if (next !== 'signup') {
      setSignupTermsAccepted(false);
    }
    if (next === 'forgot' && loginEmail.trim() && !resetEmail.trim()) {
      setResetEmail(loginEmail.trim());
    }
  };

  const persistAcceptanceForUid = async (uid: string): Promise<boolean> => {
    try {
      const saved = await saveCustomerLegalAcceptance({
        uid,
        termsVersion: CURRENT_CUSTOMER_TERMS_VERSION,
        privacyPolicyVersion: CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
        platform: detectLegalAcceptancePlatform(),
      });
      savedLegalAcceptanceRef.current = saved;
      setPendingLegalUid(null);
      setLegalSaveError(null);
      onLegalAccepted?.(saved);
      return true;
    } catch (err) {
      setPendingLegalUid(uid);
      setLegalSaveError(
        `Your account was authenticated, but we could not save your Terms & Privacy Policy acceptance (${formatUserFriendlyError(err)}). Please tap Retry Saving Agreement to continue.`
      );
      return false;
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();

    const cleanEmail = loginEmail.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    if (!loginPassword) {
      setLocalError('Please enter your password.');
      return;
    }

    lastAuthWasNewRegistrationRef.current = false;
    setLastSubmittedMethod('login');
    setSubmitting(true);
    try {
      await signInWithEmailPassword(cleanEmail, loginPassword, rememberMe);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to sign in. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (signupSubmittingRef.current || submitting || signingInGoogle) {
      return;
    }
    setLocalError(null);
    clearAuthError();

    if (!canSubmitCustomerRegistration({ termsAccepted: signupTermsAccepted, isSubmitting: false })) {
      setTermsValidationHighlight(true);
      setLocalError(CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE);
      return;
    }

    const cleanName = fullName.trim();
    const cleanEmail = signupEmail.trim().toLowerCase();
    const canonicalMobile = normalizePhoneToE164(mobileNumber);

    if (cleanName.length < 2) {
      setLocalError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!canonicalMobile) {
      setLocalError('Please enter a valid Philippine mobile number (e.g., 0917 123 4567).');
      return;
    }
    if (!isValidEmailAddress(cleanEmail)) {
      setLocalError('Please enter a valid email address.');
      return;
    }
    if (signupPassword.length < 8) {
      setLocalError('Password must be at least 8 characters long.');
      return;
    }
    if (signupPassword !== confirmPassword) {
      setLocalError('Password and Confirm Password do not match.');
      return;
    }

    signupSubmittingRef.current = true;
    lastAuthWasNewRegistrationRef.current = true;
    setLastSubmittedMethod('signup');
    setSubmitting(true);
    try {
      // Start newly registered accounts in session-only persistence until the user chooses
      // "Yes, Stay Signed In" or "No, Not Now" in the post-registration confirmation dialog.
      await registerWithEmailPassword({
        fullName: cleanName,
        mobileNumber: canonicalMobile,
        email: cleanEmail,
        password: signupPassword,
        rememberMe: resolveInitialRegistrationPersistenceMode() === 'local',
      });

      const signedUid = auth.currentUser?.uid;
      if (signedUid) {
        await persistAcceptanceForUid(signedUid);
      }
    } catch (err) {
      lastAuthWasNewRegistrationRef.current = false;
      setLocalError(
        err instanceof Error ? err.message : 'Unable to create your account right now.'
      );
    } finally {
      signupSubmittingRef.current = false;
      setSubmitting(false);
    }
  };

  const handleForgotSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setResetSentTo(null);
    clearAuthError();

    const cleanEmail = resetEmail.trim().toLowerCase();
    if (!isValidEmailAddress(cleanEmail)) {
      setLocalError('Please enter a valid registered email address.');
      return;
    }

    setSubmitting(true);
    try {
      await sendPasswordReset(cleanEmail);
      setResetSentTo(cleanEmail);
    } catch (err) {
      setLocalError(
        err instanceof Error ? err.message : 'Unable to send password reset email right now.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    if (googleSubmittingRef.current || signingInGoogle || submitting) {
      return;
    }
    setLocalError(null);
    clearAuthError();
    if (mode === 'signup' && !signupTermsAccepted) {
      setTermsValidationHighlight(true);
      setLocalError(CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE);
      return;
    }

    googleSubmittingRef.current = true;
    lastAuthWasNewRegistrationRef.current = false;
    setLastSubmittedMethod('google');
    setSigningInGoogle(true);
    try {
      const targetPersistenceMode = resolveGoogleSignInPersistenceMode({ mode, rememberMe });
      const result = await signInWithGoogle({
        rememberMe: targetPersistenceMode === 'local',
      });
      if (result.signedIn) {
        lastAuthWasNewRegistrationRef.current = mode === 'signup' || result.isNewUser;
        if (mode === 'signup' && signupTermsAccepted && auth.currentUser?.uid) {
          await persistAcceptanceForUid(auth.currentUser.uid);
        }
      }
    } finally {
      googleSubmittingRef.current = false;
      setSigningInGoogle(false);
    }
  };

  const handleRetryLegalSave = async () => {
    const uidToSave = pendingLegalUid || auth.currentUser?.uid;
    if (!uidToSave || retryingLegalSave) return;
    setRetryingLegalSave(true);
    try {
      await persistAcceptanceForUid(uidToSave);
    } finally {
      setRetryingLegalSave(false);
    }
  };

  const handleCancelPendingLegal = async () => {
    setPendingLegalUid(null);
    setLegalSaveError(null);
    setSignupTermsAccepted(false);
    await signOut().catch(() => undefined);
    setMode('login');
  };

  const titleText = pendingLegalUid
    ? 'Confirm Legal Agreement'
    : mode === 'signup'
    ? 'Create Customer Account'
    : mode === 'forgot'
    ? 'Reset Password'
    : 'Customer Sign In';

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-auth-title"
      >
        <div className="w-full md:max-w-md bg-white rounded-t-3xl md:rounded-2xl max-h-[92vh] flex flex-col overflow-hidden shadow-2xl transition-all">
          {/* Header */}
          <div className="px-5 py-4 border-b border-zinc-100 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src={BRAND_LOGO_URL}
                alt="Bailen Food Hub logo"
                className="w-9 h-9 rounded-full object-cover border border-amber-500/40 shrink-0"
              />
              <div className="min-w-0">
                <h2
                  id="customer-auth-title"
                  className="font-display text-lg font-bold text-zinc-900 leading-tight truncate"
                >
                  {titleText}
                </h2>
                <p className="text-[11px] text-zinc-500 truncate">
                  Bailen Food Hub · General Emilio Aguinaldo (Bailen)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close sign in dialog"
              className="w-10 h-10 rounded-xl text-zinc-500 hover:bg-zinc-100 flex items-center justify-center shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Mode Switcher Tabs (Sign In / Create Account) */}
          {mode !== 'forgot' && !pendingLegalUid && (
            <div className="px-5 pt-3 pb-2 shrink-0">
              <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-zinc-100">
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
                    mode === 'login'
                      ? 'bg-white text-zinc-900 shadow-sm'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('signup')}
                  className={`min-h-[40px] rounded-lg text-xs font-bold transition-colors ${
                    mode === 'signup'
                      ? 'bg-white text-zinc-900 shadow-sm'
                      : 'text-zinc-600 hover:text-zinc-900'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </div>
          )}

          {/* ================= INTERRUPTED LEGAL SAVE RECOVERY ================= */}
          {pendingLegalUid ? (
            <div className="p-5 space-y-4 overflow-y-auto">
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2 text-xs text-amber-950">
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" />
                  <div className="space-y-1 leading-relaxed">
                    <p className="font-bold text-sm text-zinc-900">
                      Almost Done — Save Your Agreement
                    </p>
                    <p>{legalSaveError}</p>
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-2.5">
                <button
                  type="button"
                  disabled={retryingLegalSave}
                  onClick={() => void handleRetryLegalSave()}
                  className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-300 flex items-center justify-center gap-2"
                >
                  {retryingLegalSave ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Saving Agreement...</span>
                    </>
                  ) : (
                    <>
                      <RefreshCw className="w-4 h-4" />
                      <span>Retry Saving Agreement</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={retryingLegalSave}
                  onClick={() => void handleCancelPendingLegal()}
                  className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-300 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                >
                  Sign Out and Return to Login
                </button>
              </div>
            </div>
          ) : (
            /* ================= LOGIN / CREATE ACCOUNT FORM / FORGOT PASSWORD ================= */
            <div className="p-5 overflow-y-auto space-y-4">
              {contextMessage && mode !== 'forgot' && (
                <p className="text-xs text-zinc-600 leading-relaxed">{contextMessage}</p>
              )}

              {activeError && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3.5 text-xs text-[#991B1B] flex items-start gap-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{activeError}</span>
                </div>
              )}

              {/* ================= LOGIN FORM ================= */}
              {mode === 'login' && (
                <form onSubmit={handleLoginSubmit} className="space-y-3.5" noValidate>
                  <div className="space-y-1">
                    <label
                      htmlFor="login-email-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <Mail className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Email Address</span>
                    </label>
                    <input
                      id="login-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={FIELD_LIMITS.email}
                      placeholder="you@example.com"
                      value={loginEmail}
                      onChange={(e) => {
                        setLoginEmail(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="login-password-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Password</span>
                    </label>
                    <div className="relative">
                      <input
                        id="login-password-input"
                        type={showLoginPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        required
                        placeholder="Enter your password"
                        value={loginPassword}
                        onChange={(e) => {
                          setLoginPassword(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        className="w-full min-h-[46px] pl-3.5 pr-12 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowLoginPassword((v) => !v)}
                        aria-label={showLoginPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg text-zinc-500 hover:text-zinc-800 flex items-center justify-center"
                      >
                        {showLoginPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-0.5">
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-700 cursor-pointer select-none min-h-[36px]">
                      <input
                        id="login-remember-me-checkbox"
                        type="checkbox"
                        checked={rememberMe}
                        onChange={(e) => setRememberMe(e.target.checked)}
                        className="w-4 h-4 rounded border-zinc-300 accent-[#991B1B]"
                      />
                      <span>Remember Me</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => switchMode('forgot')}
                      className="text-xs font-semibold text-[#991B1B] hover:underline min-h-[36px] px-1"
                    >
                      Forgot Password?
                    </button>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting || signingInGoogle}
                    className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-2"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Signing In...</span>
                      </>
                    ) : (
                      <span>Sign In</span>
                    )}
                  </button>
                </form>
              )}

              {/* ================= MANUAL REGISTRATION FORM ================= */}
              {mode === 'signup' && (
                <form onSubmit={handleSignupSubmit} className="space-y-3" noValidate>

                  <div className="space-y-1">
                    <label
                      htmlFor="signup-fullname-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <UserIcon className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Full Name *</span>
                    </label>
                    <input
                      id="signup-fullname-input"
                      type="text"
                      autoComplete="name"
                      required
                      minLength={2}
                      maxLength={FIELD_LIMITS.displayName}
                      placeholder="Juan Dela Cruz"
                      value={fullName}
                      onChange={(e) => {
                        setFullName(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="signup-mobile-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <Phone className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Mobile Number *</span>
                    </label>
                    <div className="flex items-stretch gap-2">
                      <div className="min-h-[46px] px-3 rounded-xl border border-zinc-200 bg-zinc-50 text-xs font-semibold text-zinc-700 flex items-center shrink-0 font-mono-num">
                        PH +63
                      </div>
                      <input
                        id="signup-mobile-input"
                        type="tel"
                        inputMode="tel"
                        autoComplete="tel"
                        required
                        maxLength={FIELD_LIMITS.mobileNumber}
                        placeholder="0917 123 4567"
                        value={mobileNumber}
                        onChange={(e) => {
                          setMobileNumber(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        className="flex-1 min-w-0 min-h-[46px] px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm font-mono-num text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                      />
                    </div>
                    {mobilePreview && (
                      <p className="text-[11px] text-emerald-700 font-mono-num">
                        Valid mobile format: {formatPhoneDisplay(mobilePreview)}
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="signup-email-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <Mail className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Email Address *</span>
                    </label>
                    <input
                      id="signup-email-input"
                      type="email"
                      autoComplete="email"
                      required
                      maxLength={FIELD_LIMITS.email}
                      placeholder="you@example.com"
                      value={signupEmail}
                      onChange={(e) => {
                        setSignupEmail(e.target.value);
                        if (localError) setLocalError(null);
                      }}
                      className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                    />
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="signup-password-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Password *</span>
                    </label>
                    <div className="relative">
                      <input
                        id="signup-password-input"
                        type={showSignupPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        placeholder="Minimum 8 characters"
                        value={signupPassword}
                        onChange={(e) => {
                          setSignupPassword(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        className="w-full min-h-[46px] pl-3.5 pr-12 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignupPassword((v) => !v)}
                        aria-label={showSignupPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg text-zinc-500 hover:text-zinc-800 flex items-center justify-center"
                      >
                        {showSignupPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    <p
                      className={`text-[11px] ${
                        signupPassword.length >= 8 ? 'text-emerald-700' : 'text-zinc-500'
                      }`}
                    >
                      {signupPassword.length >= 8
                        ? 'Password length meets minimum 8-character requirement.'
                        : 'Use at least 8 characters.'}
                    </p>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="signup-confirm-password-input"
                      className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                    >
                      <Lock className="w-3.5 h-3.5 text-[#991B1B]" />
                      <span>Confirm Password *</span>
                    </label>
                    <div className="relative">
                      <input
                        id="signup-confirm-password-input"
                        type={showConfirmPassword ? 'text' : 'password'}
                        autoComplete="new-password"
                        required
                        minLength={8}
                        placeholder="Re-enter your password"
                        value={confirmPassword}
                        onChange={(e) => {
                          setConfirmPassword(e.target.value);
                          if (localError) setLocalError(null);
                        }}
                        className="w-full min-h-[46px] pl-3.5 pr-12 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                      />
                      <button
                        type="button"
                        onClick={() => setShowConfirmPassword((v) => !v)}
                        aria-label={
                          showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'
                        }
                        className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg text-zinc-500 hover:text-zinc-800 flex items-center justify-center"
                      >
                        {showConfirmPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {confirmPassword.length > 0 && confirmPassword !== signupPassword && (
                      <p className="text-[11px] text-[#991B1B] font-medium">
                        Passwords do not match yet.
                      </p>
                    )}
                  </div>

                  {/* Inline Agreement Checkbox (Required Before Account Creation) */}
                  <div
                    className={`rounded-xl border p-3.5 transition-colors ${
                      termsValidationHighlight && !signupTermsAccepted
                        ? 'bg-red-50/70 border-[#991B1B]'
                        : signupTermsAccepted
                        ? 'bg-emerald-50/40 border-emerald-200'
                        : 'bg-zinc-50 border-zinc-200'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        id="signup-terms-checkbox"
                        type="checkbox"
                        checked={signupTermsAccepted}
                        disabled={submitting || signingInGoogle}
                        onChange={(e) => {
                          const nextChecked = e.target.checked;
                          setSignupTermsAccepted(nextChecked);
                          if (nextChecked) {
                            setTermsValidationHighlight(false);
                            if (localError === CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE) {
                              setLocalError(null);
                            }
                          }
                        }}
                        className="mt-0.5 w-4 h-4 rounded border-zinc-300 accent-[#991B1B] shrink-0 cursor-pointer"
                      />
                      <label
                        htmlFor="signup-terms-checkbox"
                        className="text-xs text-zinc-700 leading-relaxed select-none cursor-pointer flex-1"
                      >
                        {CUSTOMER_SIGNUP_AGREEMENT_PREFIX}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setShowTermsModal(true);
                          }}
                          className="font-semibold text-[#991B1B] hover:text-[#7F1D1D] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]/30 rounded"
                        >
                          {CUSTOMER_SIGNUP_TERMS_LINK_TEXT}
                        </button>
                        {CUSTOMER_SIGNUP_AGREEMENT_MIDDLE}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setShowPrivacyModal(true);
                          }}
                          className="font-semibold text-[#991B1B] hover:text-[#7F1D1D] underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]/30 rounded"
                        >
                          {CUSTOMER_SIGNUP_PRIVACY_LINK_TEXT}
                        </button>
                        {CUSTOMER_SIGNUP_AGREEMENT_SUFFIX}
                      </label>
                    </div>
                  </div>

                  <div
                    onClick={() => {
                      if (!signupTermsAccepted && !submitting && !signingInGoogle) {
                        setTermsValidationHighlight(true);
                        setLocalError(CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE);
                      }
                    }}
                    className={!signupTermsAccepted ? 'cursor-not-allowed' : undefined}
                  >
                    <button
                      type="submit"
                      disabled={submitting || signingInGoogle || !signupTermsAccepted}
                      className={`w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-2 ${
                        !signupTermsAccepted ? 'pointer-events-none' : ''
                      }`}
                    >
                      {submitting ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Creating Account...</span>
                        </>
                      ) : (
                        <span>Create Account</span>
                      )}
                    </button>
                  </div>
                </form>
              )}

              {/* ================= FORGOT PASSWORD FORM ================= */}
              {mode === 'forgot' && (
                <div className="space-y-4">
                  <button
                    type="button"
                    onClick={() => switchMode('login')}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-600 hover:text-zinc-900 min-h-[36px]"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>Back to Sign In</span>
                  </button>

                  {resetSentTo ? (
                    <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-3">
                      <div className="flex items-start gap-2.5 text-emerald-900">
                        <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
                        <div className="space-y-1 text-xs leading-relaxed">
                          <p className="font-bold text-sm">Password Reset Email Sent</p>
                          <p>
                            We sent a password recovery link to{' '}
                            <strong className="break-all">{resetSentTo}</strong>. Open the link in
                            your email (check Spam/Promotions if needed) to set a new password.
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setLoginEmail(resetSentTo);
                          switchMode('login');
                        }}
                        className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                      >
                        Return to Sign In
                      </button>
                    </div>
                  ) : (
                    <form onSubmit={handleForgotSubmit} className="space-y-4" noValidate>
                      <p className="text-xs text-zinc-600 leading-relaxed">
                        Enter your registered email address and we will send you a secure password
                        reset link via email.
                      </p>
                      <div className="space-y-1">
                        <label
                          htmlFor="reset-email-input"
                          className="text-xs font-semibold text-zinc-800 flex items-center gap-1.5"
                        >
                          <Mail className="w-3.5 h-3.5 text-[#991B1B]" />
                          <span>Registered Email Address</span>
                        </label>
                        <input
                          id="reset-email-input"
                          type="email"
                          autoComplete="email"
                          required
                          maxLength={FIELD_LIMITS.email}
                          placeholder="you@example.com"
                          value={resetEmail}
                          onChange={(e) => {
                            setResetEmail(e.target.value);
                            if (localError) setLocalError(null);
                          }}
                          className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                        />
                      </div>
                      <button
                        type="submit"
                        disabled={submitting}
                        className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-2"
                      >
                        {submitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Sending Reset Email...</span>
                          </>
                        ) : (
                          <span>Send Password Reset Email</span>
                        )}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Social Sign-In Options (Google) */}
              {mode !== 'forgot' && (
                <>
                  <div className="relative py-1">
                    <div className="absolute inset-0 flex items-center">
                      <div className="w-full border-t border-zinc-200" />
                    </div>
                    <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
                      <span className="bg-white px-3 text-zinc-400 font-semibold">Or</span>
                    </div>
                  </div>

                  <div className="space-y-2.5">
                    <button
                      type="button"
                      disabled={signingInGoogle || submitting}
                      onClick={handleGoogleSignIn}
                      className="w-full min-h-[46px] px-5 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                    >
                      {signingInGoogle ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>Opening Google Sign-In...</span>
                        </>
                      ) : (
                        <span>Continue with Google</span>
                      )}
                    </button>
                    <p className="text-[11px] text-center text-zinc-500">
                      Customers can sign in with Google or Email &amp; Password. Admin &amp;
                      registered delivery riders should continue with Google.
                    </p>
                  </div>
                </>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Clickable Read-Only Customer Terms & Conditions Document Viewer */}
      <CustomerTermsAcceptanceModal
        open={showTermsModal}
        mode="readonly"
        title="Customer Terms and Conditions"
        closeLabel="Back to Registration"
        onCloseReadOnly={() => setShowTermsModal(false)}
        onOpenPrivacyPolicy={() => setShowPrivacyModal(true)}
      />

      {/* Dedicated Separate Privacy Policy Document Viewer */}
      <CustomerPrivacyPolicyModal
        open={showPrivacyModal}
        closeLabel={showTermsModal ? 'Back to Terms & Conditions' : 'Back to Registration'}
        onClose={() => setShowPrivacyModal(false)}
      />
    </>
  );
}
