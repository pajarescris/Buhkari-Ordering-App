import React, { useState } from 'react';
import { CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import { BRAND_LOGO_URL } from '../lib/catalog';
import { STAY_SIGNED_IN_PROMPT_COPY } from '../lib/customerPersistence';

interface CustomerStaySignedInModalProps {
  open: boolean;
  onStaySignedIn: () => Promise<void> | void;
  onSessionOnly: () => Promise<void> | void;
}

export function CustomerStaySignedInModal({
  open,
  onStaySignedIn,
  onSessionOnly,
}: CustomerStaySignedInModalProps) {
  const [savingChoice, setSavingChoice] = useState<'local' | 'session' | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  if (!open) return null;

  const busy = savingChoice !== null;

  const handleConfirm = async () => {
    if (busy) return;
    setErrorMessage(null);
    setSavingChoice('local');
    try {
      await onStaySignedIn();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not update your sign-in preference. Please try again.'
      );
    } finally {
      setSavingChoice(null);
    }
  };

  const handleDecline = async () => {
    if (busy) return;
    setErrorMessage(null);
    setSavingChoice('session');
    try {
      await onSessionOnly();
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not update your sign-in preference. Please try again.'
      );
    } finally {
      setSavingChoice(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="stay-signed-in-title"
      aria-describedby="stay-signed-in-message"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl border border-zinc-200/80">
        {/* Brand Header */}
        <div className="bg-[#141416] text-white px-6 py-5 flex items-center gap-3.5 border-b border-zinc-800">
          <img
            src={BRAND_LOGO_URL}
            alt="Bailen Food Hub logo"
            className="w-11 h-11 rounded-full object-cover border border-amber-400/60 shrink-0"
          />
          <div className="min-w-0">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-300">
              Bailen Food Hub
            </p>
            <h2
              id="stay-signed-in-title"
              className="font-display text-lg font-bold text-white leading-snug"
            >
              {STAY_SIGNED_IN_PROMPT_COPY.title}
            </h2>
          </div>
        </div>

        {/* Body */}
        <div className="px-6 py-5 space-y-4">
          <p
            id="stay-signed-in-message"
            className="text-sm text-zinc-700 leading-relaxed"
          >
            {STAY_SIGNED_IN_PROMPT_COPY.message}
          </p>

          <div className="bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-zinc-600">
            <ShieldCheck className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" />
            <span className="leading-relaxed">
              Protected by Firebase Authentication. Your password is never saved on this device.
            </span>
          </div>

          {errorMessage && (
            <p className="text-xs text-[#991B1B] bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
              {errorMessage}
            </p>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleConfirm()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-300 disabled:text-zinc-600 transition-colors flex items-center justify-center gap-2"
            >
              {savingChoice === 'local' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Saving Preference...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{STAY_SIGNED_IN_PROMPT_COPY.confirmLabel}</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDecline()}
              className="w-full min-h-[46px] px-5 py-2.5 rounded-xl border border-zinc-300 bg-white text-zinc-800 text-sm font-semibold hover:bg-zinc-50 disabled:opacity-60 transition-colors flex items-center justify-center gap-2"
            >
              {savingChoice === 'session' ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Applying Session Mode...</span>
                </>
              ) : (
                <span>{STAY_SIGNED_IN_PROMPT_COPY.declineLabel}</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
