import React, { useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bike,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Mail,
  ShieldAlert,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isRiderOnlyBuild } from '../lib/router';
import { sendRiderPasswordReset } from '../lib/riderService';
import { formatUserFriendlyError } from '../lib/firebase';
import { PreLaunchAnnouncementBanner } from './PreLaunchAnnouncementBanner';
import { RiderRegistrationModal } from './RiderRegistrationModal';

interface RiderLoginPageProps {
  onNavigate: (path: string, options?: { replace?: boolean }) => void;
}

export function RiderLoginPage({ onNavigate }: RiderLoginPageProps) {
  const {
    user,
    isRider,
    isInactiveRider,
    isAdmin,
    riderProfileLoading,
    signInWithEmailPassword,
    signOut,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [forgotMode, setForgotMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSentMsg, setResetSentMsg] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [riderRegOpen, setRiderRegOpen] = useState(false);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg('Please enter both your rider email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmailPassword(email.trim().toLowerCase(), password, rememberMe);
    } catch (err) {
      setErrorMsg(formatUserFriendlyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setResetSentMsg(null);
    const target = (resetEmail || email).trim().toLowerCase();
    if (!target || !target.includes('@')) {
      setErrorMsg('Please enter your registered rider email address.');
      return;
    }
    setResetBusy(true);
    try {
      await sendRiderPasswordReset(target);
      setResetSentMsg(
        `Password reset instructions have been sent to ${target}. Check your inbox or spam folder.`
      );
    } catch (err) {
      setErrorMsg(formatUserFriendlyError(err));
    } finally {
      setResetBusy(false);
    }
  };

  // Loading state while verifying rider role in Firestore after sign-in
  if (user && riderProfileLoading) {
    return (
      <div className="rider-login-safe bg-[#141416] text-white flex flex-col items-center justify-center">
        <div className="w-12 h-12 rounded-2xl bg-[#991B1B] border border-amber-400/40 flex items-center justify-center mb-4">
          <Bike className="w-6 h-6 text-amber-300" />
        </div>
        <p className="text-sm font-semibold text-amber-200 tracking-wide">
          Verifying Bailen Food Hub Rider Credentials...
        </p>
      </div>
    );
  }

  // Case 1: Signed-in user whose rider account has been deactivated by Administration
  if (user && isInactiveRider) {
    return (
      <div className="rider-login-safe bg-[#141416] text-white flex items-center justify-center">
        <div className="w-full max-w-md bg-[#1C1C20] border border-red-900/60 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-[#991B1B]/25 border border-[#991B1B]/60 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6 text-red-400" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-400">
                Bailen Food Hub Rider Portal
              </p>
              <h1 className="text-lg font-bold text-white">Account Inactive</h1>
            </div>
          </div>

          <div className="rounded-xl bg-red-950/50 border border-red-800/60 p-4 text-sm text-red-100 leading-relaxed font-medium">
            Your rider account is currently inactive. Please contact Bailen Food Hub administration.
          </div>

          <p className="text-xs text-zinc-400">
            Signed in as <span className="text-zinc-200 font-semibold">{user.email}</span>
          </p>

          <button
            type="button"
            disabled={signingOut}
            onClick={async () => {
              if (signingOut) return;
              setSigningOut(true);
              try {
                await signOut();
              } finally {
                setSigningOut(false);
              }
            }}
            className="w-full min-h-[48px] rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
          >
            {signingOut ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LogOut className="w-4 h-4" />
            )}
            <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
          </button>
        </div>
      </div>
    );
  }

  // Case 2: Signed-in customer or admin who is NOT an authorized active rider
  if (user && !isRider) {
    return (
      <div className="rider-login-safe bg-[#141416] text-white flex items-center justify-center">
        <div className="w-full max-w-md bg-[#1C1C20] border border-amber-500/30 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0">
              <Lock className="w-6 h-6 text-amber-400" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-400">
                Restricted Portal
              </p>
              <h1 className="text-lg font-bold text-white">Rider Account Required</h1>
            </div>
          </div>

          <p className="text-sm text-zinc-300 leading-relaxed">
            This portal is exclusively for authorized Bailen Food Hub delivery riders. The account{' '}
            <span className="text-white font-semibold">{user.email || user.phoneNumber}</span> does
            not have active rider access.
          </p>

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={signingOut}
              onClick={async () => {
                if (signingOut) return;
                setSigningOut(true);
                try {
                  await signOut();
                } finally {
                  setSigningOut(false);
                }
              }}
              className="w-full min-h-[48px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
            >
              {signingOut ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LogOut className="w-4 h-4" />
              )}
              <span>{signingOut ? 'Signing Out...' : 'Sign Out & Log In as Rider'}</span>
            </button>
            <button
              type="button"
              onClick={() => setRiderRegOpen(true)}
              className="w-full min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 text-[#141416] text-sm font-bold flex items-center justify-center gap-2 transition-colors"
            >
              <Bike className="w-4 h-4" />
              <span>Apply / Track Rider Application</span>
            </button>
            {!isRiderOnlyBuild() && (
              <button
                type="button"
                onClick={() => onNavigate(isAdmin ? '/admin' : '/')}
                className="w-full min-h-[46px] rounded-xl border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isAdmin ? 'Return to Admin Dashboard' : 'Return to Customer Storefront'}</span>
              </button>
            )}
          </div>
        </div>

        <RiderRegistrationModal
          open={riderRegOpen}
          onClose={() => setRiderRegOpen(false)}
          onRequireAuth={() => {
            setRiderRegOpen(false);
            onNavigate('/');
          }}
          onOpenRiderPortal={() => onNavigate('/rider/dashboard')}
        />
      </div>
    );
  }

  return (
    <div className="rider-login-safe bg-[#141416] text-white flex flex-col justify-between sm:p-6">
      <div className="max-w-md w-full mx-auto pt-4 sm:pt-10">
        {!isRiderOnlyBuild() && (
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-400 hover:text-amber-300 mb-6 min-h-[36px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back to Bailen Food Hub</span>
          </button>
        )}

        {/* Brand Identity */}
        <div className="mb-6 flex items-center gap-3.5">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#991B1B] to-[#5C0E0E] border border-amber-400/40 flex items-center justify-center shadow-lg shrink-0">
            <Bike className="w-7 h-7 text-amber-300" />
          </div>
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-amber-400">
              Bailen Food Hub
            </p>
            <h1 className="text-2xl font-extrabold tracking-tight text-white">
              Rider Portal
            </h1>
            <p className="text-xs text-zinc-400">
              Official Bailen, Cavite Delivery Operations
            </p>
          </div>
        </div>

        <PreLaunchAnnouncementBanner variant="rider" className="mb-5" />

        {/* Auth Card */}
        <div className="bg-[#1C1C20] border border-zinc-800 rounded-2xl p-6 shadow-2xl">
          {!forgotMode ? (
            <form onSubmit={handleLogin} className="space-y-4">
              <div>
                <h2 className="text-base font-bold text-white">Rider Sign In</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Sign in with your Bailen Food Hub rider credentials issued by administration.
                </p>
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-red-950/60 border border-red-800/70 p-3.5 flex items-start gap-2.5 text-xs text-red-100">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="rider@bailenfoodhub.com"
                    className="w-full min-h-[48px] pl-10 pr-4 rounded-xl bg-[#141416] border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-zinc-300">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setForgotMode(true);
                      setResetEmail(email);
                      setErrorMsg(null);
                      setResetSentMsg(null);
                    }}
                    className="text-xs font-semibold text-amber-400 hover:text-amber-300"
                  >
                    Forgot Password?
                  </button>
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full min-h-[48px] pl-10 pr-12 rounded-xl bg-[#141416] border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                  <button
                    type="button"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPassword((v) => !v)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-10 h-10 flex items-center justify-center text-zinc-400 hover:text-white"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#991B1B]"
                />
                <span>Keep me signed in on this delivery device</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="w-full min-h-[50px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-sm font-bold tracking-wide transition-colors shadow-lg shadow-red-950/40"
              >
                {submitting ? 'Signing In...' : 'Sign In to Rider Portal'}
              </button>

              <div className="pt-3 border-t border-zinc-800 space-y-2.5">
                <p className="text-[11px] text-zinc-400 leading-relaxed">
                  Want to deliver across Bailen, Cavite? Apply online and our Admin team will review
                  and activate your Rider Portal access.
                </p>
                {!isRiderOnlyBuild() && (
                  <button
                    type="button"
                    onClick={() => onNavigate('/?register=rider')}
                    className="w-full min-h-[44px] rounded-xl border border-amber-400/40 bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
                  >
                    <Bike className="w-4 h-4" />
                    <span>Apply as a Bailen Delivery Rider</span>
                  </button>
                )}
              </div>
            </form>
          ) : (
            <form onSubmit={handleResetPassword} className="space-y-4">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-5 h-5 text-amber-400 shrink-0" />
                <div>
                  <h2 className="text-base font-bold text-white">Reset Rider Password</h2>
                  <p className="text-xs text-zinc-400">
                    Receive a secure password recovery link via email.
                  </p>
                </div>
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-red-950/60 border border-red-800/70 p-3.5 flex items-start gap-2.5 text-xs text-red-100">
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}

              {resetSentMsg && (
                <div className="rounded-xl bg-emerald-950/60 border border-emerald-700/70 p-3.5 flex items-start gap-2.5 text-xs text-emerald-100">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{resetSentMsg}</span>
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Registered Rider Email
                </label>
                <input
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="rider@bailenfoodhub.com"
                  className="w-full min-h-[48px] px-4 rounded-xl bg-[#141416] border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <button
                type="submit"
                disabled={resetBusy}
                className="w-full min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#141416] text-sm font-bold transition-colors"
              >
                {resetBusy ? 'Sending Recovery Link...' : 'Send Password Reset Email'}
              </button>

              <button
                type="button"
                onClick={() => {
                  setForgotMode(false);
                  setErrorMsg(null);
                  setResetSentMsg(null);
                }}
                className="w-full min-h-[44px] rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-semibold text-zinc-300"
              >
                Back to Rider Login
              </button>
            </form>
          )}
        </div>
      </div>

      <footer className="max-w-md w-full mx-auto text-center py-6 text-[11px] text-zinc-500">
        Bailen Food Hub · Cash on Delivery Operations · Bailen, Cavite
      </footer>
    </div>
  );
}
