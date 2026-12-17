import React, { useState } from 'react';
import { ArrowRight, Loader2, Sparkles, UtensilsCrossed } from 'lucide-react';
import { BRAND_LOGO_URL } from '../lib/catalog';

interface CustomerWelcomeModalProps {
  open: boolean;
  customerName?: string | null;
  onStartOrdering: () => Promise<void> | void;
}

export function CustomerWelcomeModal({
  open,
  customerName,
  onStartOrdering,
}: CustomerWelcomeModalProps) {
  const [submitting, setSubmitting] = useState(false);

  if (!open) return null;

  const cleanName = (customerName || '').trim();
  const hasPersonalizedName =
    cleanName.length >= 2 && cleanName.toLowerCase() !== 'customer';

  const handleConfirm = async () => {
    if (submitting) return;
    setSubmitting(true);
    try {
      await onStartOrdering();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="customer-welcome-title"
    >
      <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl max-h-[92vh] overflow-y-auto shadow-2xl border border-zinc-200/80">
        {/* Obsidian & Gold Brand Header */}
        <div className="relative bg-[#141416] text-white px-6 pt-7 pb-6 text-center overflow-hidden">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 left-1/2 -translate-x-1/2 w-64 h-64 rounded-full bg-amber-500/15 blur-3xl"
          />
          <div className="relative flex flex-col items-center space-y-3">
            <div className="relative">
              <img
                src={BRAND_LOGO_URL}
                alt="Bailen Food Hub logo"
                className="w-20 h-20 rounded-full object-cover border-2 border-amber-400/70 shadow-lg"
              />
              <span className="absolute -bottom-1 -right-1 w-7 h-7 rounded-full bg-[#991B1B] border-2 border-[#141416] flex items-center justify-center text-amber-300 shadow">
                <Sparkles className="w-3.5 h-3.5" />
              </span>
            </div>

            {hasPersonalizedName && (
              <p className="text-xs font-semibold tracking-wide text-amber-300">
                Hi, {cleanName}!
              </p>
            )}

            <h2
              id="customer-welcome-title"
              className="font-display text-2xl sm:text-[26px] font-bold tracking-tight text-white leading-snug"
            >
              Welcome to Bailen Food Hub! 🎉
            </h2>
          </div>
        </div>

        {/* Personalized Welcome Message Body */}
        <div className="px-6 py-6 space-y-5">
          <div className="space-y-3.5 text-sm text-zinc-700 leading-relaxed text-center">
            <p className="font-semibold text-zinc-900">
              Thank you for joining our growing food-loving community!
            </p>
            <p>
              We&apos;re excited to serve you delicious and authentic meals. Explore our menu,
              discover your favorites, and enjoy the convenience of ordering your favorite food
              right from your phone.
            </p>
            <p className="text-zinc-800 font-medium">
              Thank you for choosing Bailen Food Hub!
            </p>
            <p className="text-base font-display font-bold text-[#991B1B]">
              Happy ordering! ❤️
            </p>
          </div>

          <div className="pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={handleConfirm}
              className="w-full min-h-[50px] px-5 py-3.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold tracking-wide hover:bg-[#7F1D1D] active:scale-[0.99] disabled:bg-zinc-300 disabled:text-zinc-500 transition-all shadow-md shadow-[#991B1B]/20 flex items-center justify-center gap-2"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Opening Menu...</span>
                </>
              ) : (
                <>
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>START ORDERING</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
