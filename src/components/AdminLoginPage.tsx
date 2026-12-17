import React, { useState } from 'react';
import {
  AlertCircle,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { BRAND_LOGO_URL } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';

export function AdminLoginPage() {
  const {
    user,
    isAdmin,
    authError,
    clearAuthError,
    signInWithGoogle,
    signInWithEmailPassword,
    signOut,
  } = useAuth();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [signingInGoogle, setSigningInGoogle] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const activeError = localError || authError;

  const handleGoogleLogin = async () => {
    setLocalError(null);
    clearAuthError();
    setSigningInGoogle(true);
    try {
      await signInWithGoogle();
    } finally {
      setSigningInGoogle(false);
    }
  };

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    clearAuthError();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail || !password) {
      setLocalError('Please enter your verified admin email address and password.');
      return;
    }
    setSubmitting(true);
    try {
      await signInWithEmailPassword(cleanEmail, password, rememberMe);
    } catch (err) {
      setLocalError(formatUserFriendlyError(err));
    } finally {
      setSubmitting(false);
    }
  };

  // Signed in, but account is NOT an authorized verified admin
  if (user && !isAdmin) {
    return (
      <div className="min-h-screen bg-[#141416] text-white flex items-center justify-center p-5">
        <div className="w-full max-w-md bg-[#1C1C20] border border-red-900/60 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-xl bg-[#991B1B]/25 border border-[#991B1B]/60 flex items-center justify-center shrink-0">
              <ShieldAlert className="w-6 h-6 text-red-400" />
            </div>
            <div>
              <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-amber-400">
                Bailen Food Hub Admin
              </p>
              <h1 className="font-display text-lg font-bold text-white">
                Admin Access Required
              </h1>
            </div>
          </div>

          <div className="rounded-xl bg-red-950/50 border border-red-800/60 p-4 text-sm text-red-100 leading-relaxed">
            This app is exclusively for authorized Bailen Food Hub administrators. Sign in with your
            verified admin Google account to manage orders, menu items, delivery areas, riders, and
            communications.
          </div>

          <p className="text-xs text-zinc-400 break-all">
            Signed in as{' '}
            <span className="text-zinc-200 font-semibold">
              {user.email || user.phoneNumber || user.uid}
            </span>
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
            className="w-full min-h-[48px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-sm font-bold flex items-center justify-center gap-2 transition-colors"
          >
            {signingOut ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <LogOut className="w-4 h-4" />
            )}
            <span>{signingOut ? 'Signing Out...' : 'Sign Out & Switch Account'}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#141416] text-white flex items-center justify-center p-5">
      <div className="w-full max-w-md bg-[#1C1C20] border border-zinc-800 rounded-2xl p-6 sm:p-8 shadow-2xl space-y-6">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center space-y-3">
          <img
            src={BRAND_LOGO_URL}
            alt="Bailen Food Hub logo"
            className="w-20 h-20 rounded-full object-cover border-2 border-amber-500/60 shadow-lg"
          />
          <div className="space-y-1">
            <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-amber-400 flex items-center justify-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>Authorized Administration</span>
            </p>
            <h1 className="font-display text-2xl font-bold tracking-tight text-white">
              Bailen Food Hub Admin
            </h1>
            <p className="text-xs text-zinc-400">
              Sign in with your authorized Bailen Food Hub admin account
            </p>
          </div>
        </div>

        {activeError && (
          <div className="rounded-xl bg-red-950/60 border border-red-800/70 p-3.5 text-xs text-red-100 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{activeError}</span>
          </div>
        )}

        {/* Primary Admin Google Sign-In */}
        <div className="space-y-2.5">
          <button
            type="button"
            disabled={signingInGoogle || submitting}
            onClick={handleGoogleLogin}
            className="w-full min-h-[50px] px-5 py-3 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-sm font-bold transition-colors flex items-center justify-center gap-2 shadow-md"
          >
            {signingInGoogle ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Signing in with Google...</span>
              </>
            ) : (
              <span>Sign In with Google (Admin)</span>
            )}
          </button>
          <p className="text-[11px] text-center text-zinc-400">
            Recommended: uses your verified Bailen Food Hub admin Google account.
          </p>
        </div>

        {/* Divider */}
        <div className="relative py-1">
          <div className="absolute inset-0 flex items-center">
            <div className="w-full border-t border-zinc-800" />
          </div>
          <div className="relative flex justify-center text-[11px] uppercase tracking-wider">
            <span className="bg-[#1C1C20] px-3 text-zinc-500 font-semibold">
              Or Verified Email
            </span>
          </div>
        </div>

        {/* Verified Email & Password Sign-In */}
        <form onSubmit={handleEmailLogin} className="space-y-3.5" noValidate>
          <div className="space-y-1">
            <label
              htmlFor="admin-login-email"
              className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5 text-amber-400" />
              <span>Admin Email</span>
            </label>
            <input
              id="admin-login-email"
              type="email"
              autoComplete="email"
              placeholder="admin@example.com"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (localError) setLocalError(null);
              }}
              className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-400"
            />
          </div>

          <div className="space-y-1">
            <label
              htmlFor="admin-login-password"
              className="text-xs font-semibold text-zinc-300 flex items-center gap-1.5"
            >
              <Lock className="w-3.5 h-3.5 text-amber-400" />
              <span>Password</span>
            </label>
            <div className="relative">
              <input
                id="admin-login-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (localError) setLocalError(null);
                }}
                className="w-full min-h-[46px] pl-3.5 pr-12 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-amber-500/30 focus:border-amber-400"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-1 top-1/2 -translate-y-1/2 w-10 h-10 rounded-lg text-zinc-400 hover:text-white flex items-center justify-center"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-400 cursor-pointer select-none min-h-[32px]">
            <input
              type="checkbox"
              checked={rememberMe}
              onChange={(e) => setRememberMe(e.target.checked)}
              className="w-4 h-4 rounded border-zinc-600 accent-[#991B1B]"
            />
            <span>Keep me signed in on this device</span>
          </label>

          <button
            type="submit"
            disabled={submitting || signingInGoogle}
            className="w-full min-h-[46px] px-5 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors flex items-center justify-center gap-2"
          >
            {submitting ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Signing In...</span>
              </>
            ) : (
              <span>Sign In with Email</span>
            )}
          </button>
        </form>
      </div>
    </div>
  );
}
