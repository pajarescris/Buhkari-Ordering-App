import { CalendarClock, ShieldAlert, Sparkles } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { DEFAULT_PRELAUNCH_TITLE } from '../lib/launchMode';

export type PreLaunchBannerVariant = 'customer' | 'seller' | 'rider' | 'admin';

interface PreLaunchAnnouncementBannerProps {
  variant: PreLaunchBannerVariant;
  className?: string;
}

const VARIANT_DETAIL: Record<PreLaunchBannerVariant, string> = {
  customer:
    'Browse all local partner stores and menus in Bailen today. Ordering, checkout, and deliveries will open on Official Launch Day in January 2027. Partner Store & Rider registration is open now.',
  seller:
    'Pre-Launch Mode is active: complete your store profile, upload menu items, set categories, and claim your free featured dish slot now. Incoming orders, withdrawals, cash-ins, and paid promotions are paused until January 2027 Official Launch.',
  rider:
    'Pre-Launch Mode is active: rider applications and profile verification are open. Order acceptance, delivery status transitions, and COD collection transactions remain disabled until Official Launch in January 2027.',
  admin:
    'Pre-Launch Mode is active across all portals: Store & Rider registration and review are open, while customer ordering, deliveries, payments, and withdrawals are enforced closed on Firebase and backend APIs.',
};

export function PreLaunchAnnouncementBanner({
  variant,
  className = '',
}: PreLaunchAnnouncementBannerProps) {
  const { isPreLaunchMode, launchSettings } = useAuth();
  if (!isPreLaunchMode) return null;

  const isDarkTheme = variant === 'rider' || variant === 'seller';
  const titleText = launchSettings.announcementTitle || DEFAULT_PRELAUNCH_TITLE;

  if (isDarkTheme) {
    return (
      <div
        role="status"
        aria-live="polite"
        className={`rounded-2xl border border-amber-500/40 bg-gradient-to-r from-[#281214] via-[#1C1612] to-[#1A1A1E] px-4 py-3.5 sm:px-5 shadow-lg ${className}`}
      >
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/40 flex items-center justify-center shrink-0 mt-0.5">
              <CalendarClock className="w-4.5 h-4.5 text-amber-300" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
                  Pre-Launch Mode
                </span>
                <span className="text-[10px] font-semibold text-zinc-400">
                  · Bailen, Cavite
                </span>
              </div>
              <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight mt-0.5">
                {titleText}
              </h2>
              <p className="text-xs text-zinc-300 leading-relaxed mt-0.5">
                {VARIANT_DETAIL[variant]}
              </p>
            </div>
          </div>

          <div className="shrink-0 inline-flex items-center gap-1.5 self-start sm:self-center px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-bold">
            <Sparkles className="w-3.5 h-3.5 text-amber-300" />
            <span>Target: {launchSettings.targetLaunchLabel || 'January 2027'}</span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className={`rounded-2xl border border-amber-400/60 bg-gradient-to-r from-[#141416] via-[#2B0E0E] to-[#1C1612] text-white px-4 py-3.5 sm:px-5 shadow-md ${className}`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-400/45 flex items-center justify-center shrink-0 mt-0.5">
            {variant === 'admin' ? (
              <ShieldAlert className="w-4.5 h-4.5 text-amber-300" />
            ) : (
              <CalendarClock className="w-4.5 h-4.5 text-amber-300" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-300">
                Pre-Launch Mode
              </span>
              <span className="text-[10px] font-semibold text-zinc-300/80">
                · Bailen Food Hub
              </span>
            </div>
            <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight mt-0.5">
              {titleText}
            </h2>
            <p className="text-xs text-zinc-200/90 leading-relaxed mt-0.5">
              {VARIANT_DETAIL[variant]}
            </p>
          </div>
        </div>

        <div className="shrink-0 inline-flex items-center gap-1.5 self-start sm:self-center px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold">
          <Sparkles className="w-3.5 h-3.5 text-amber-300" />
          <span>Launch: {launchSettings.targetLaunchLabel || 'January 2027'}</span>
        </div>
      </div>
    </div>
  );
}
