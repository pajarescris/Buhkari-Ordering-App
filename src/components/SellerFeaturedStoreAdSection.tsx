import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Crown,
  Loader2,
  Sparkles,
  Store,
  Wallet,
} from 'lucide-react';
import { formatFeaturedDateTime, formatPhp, formatRemainingCountdown, roundMoney } from '../lib/featuredMenu';
import {
  DEFAULT_FEATURED_STORE_PLANS,
  DEFAULT_FEATURED_STORE_SETTINGS,
  FEATURED_STORE_PLAN_KEYS,
  reconcileExpiredFeaturedStoreAd,
  sellerPurchaseFeaturedStoreAd,
  subscribeToFeaturedStoreSettings,
  subscribeToSellerFeaturedStorePayments,
  subscribeToSellerFeaturedStoreSubscriptions,
} from '../lib/featuredStore';
import { formatUserFriendlyError } from '../lib/firebase';
import type {
  FeaturedStorePayment,
  FeaturedStorePlanKey,
  FeaturedStoreSettings,
  FeaturedStoreSubscription,
  MarketplaceStore,
} from '../types';

interface SellerFeaturedStoreAdSectionProps {
  sellerUid: string;
  sellerName: string;
  store: MarketplaceStore;
  topUpBalance: number;
  isPreLaunchMode: boolean;
  onNotify: (text: string, kind?: 'ok' | 'err') => void;
  onOpenWallet: () => void;
  onOpenCashIn?: () => void;
}

export function SellerFeaturedStoreAdSection({
  sellerUid,
  sellerName,
  store,
  topUpBalance,
  isPreLaunchMode,
  onNotify,
  onOpenWallet,
  onOpenCashIn,
}: SellerFeaturedStoreAdSectionProps) {
  const [settings, setSettings] = useState<FeaturedStoreSettings>(DEFAULT_FEATURED_STORE_SETTINGS);
  const [subs, setSubs] = useState<FeaturedStoreSubscription[]>([]);
  const [payments, setPayments] = useState<FeaturedStorePayment[]>([]);
  const [selectedPlan, setSelectedPlan] = useState<FeaturedStorePlanKey>('7d');
  const [purchasing, setPurchasing] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const u1 = subscribeToFeaturedStoreSettings(setSettings);
    const u2 = subscribeToSellerFeaturedStoreSubscriptions(sellerUid, setSubs);
    const u3 = subscribeToSellerFeaturedStorePayments(sellerUid, setPayments);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [sellerUid]);

  const activeSub = subs.find((s) => s.status === 'active') || null;
  const storeExpMs = Number(store.featuredStoreAdExpiresAtMs || activeSub?.expiresAtMs || 0);
  const isStoreSpotlightLive = Boolean(
    store.approvalStatus === 'APPROVED' &&
      store.isActive &&
      store.isFeatured &&
      store.featuredActive &&
      (!storeExpMs || storeExpMs > nowMs)
  );
  const isSuspendedOrInactive = store.approvalStatus !== 'APPROVED' || !store.isActive;

  useEffect(() => {
    if (storeExpMs > 0 && storeExpMs <= nowMs && (store.isFeatured || store.featuredActive)) {
      void reconcileExpiredFeaturedStoreAd({ store, activeSub });
    }
  }, [store, activeSub, storeExpMs, nowMs]);

  const chosenPlan = settings.plans[selectedPlan] || DEFAULT_FEATURED_STORE_PLANS[selectedPlan];
  const canAfford = roundMoney(topUpBalance) >= roundMoney(chosenPlan.price);
  const shortfall = roundMoney(Math.max(0, chosenPlan.price - topUpBalance));

  const handlePurchase = async () => {
    if (purchasing) return;
    if (isPreLaunchMode) {
      onNotify(
        'Featured Store Ad purchases are paused during Pre-Launch Mode (Official Launch in January 2027).',
        'err'
      );
      return;
    }
    if (isSuspendedOrInactive) {
      onNotify(
        'Suspended or inactive stores cannot purchase Featured Store promotions.',
        'err'
      );
      return;
    }
    if (!settings.enabled || !chosenPlan.enabled) {
      onNotify('This Featured Store plan is currently disabled by Admin.', 'err');
      return;
    }
    if (!canAfford) {
      onNotify(
        `Insufficient Top-Up Balance (${formatPhp(topUpBalance)}). Need ${formatPhp(chosenPlan.price)}.`,
        'err'
      );
      return;
    }

    setPurchasing(true);
    try {
      const res = await sellerPurchaseFeaturedStoreAd({
        store,
        sellerName,
        planKey: selectedPlan,
      });
      onNotify(
        res.isRenewal
          ? `Featured Store Ad extended (${chosenPlan.label})! New expiry: ${formatFeaturedDateTime(res.expiresAtMs)}.`
          : `"${store.name}" is now in Featured Stores until ${formatFeaturedDateTime(res.expiresAtMs)}!`,
        'ok'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'err');
    } finally {
      setPurchasing(false);
    }
  };

  return (
    <section className="rounded-2xl border border-amber-500/35 bg-gradient-to-br from-[#191614] via-[#141416] to-[#141416] p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <Crown className="w-5 h-5 text-amber-400" />
            <h3 className="font-serif text-base sm:text-lg font-bold text-white">
              Featured Store Spotlight (Store Ad)
            </h3>
            {isStoreSpotlightLive ? (
              <span className="px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold uppercase">
                LIVE ON HOMEPAGE
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-md bg-zinc-800 text-zinc-300 text-[10px] font-bold uppercase">
                STANDARD LISTING
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400">
            Boost <strong className="text-zinc-200">{store.name}</strong> in the Customer Homepage
            Featured Stores section. Deducted strictly from your Top-Up Balance and automatically
            expires at term end.
          </p>
        </div>

        {isStoreSpotlightLive && storeExpMs > nowMs && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/35 px-3.5 py-2 text-xs text-emerald-200">
            <span className="flex items-center gap-1.5 font-bold">
              <Clock className="w-3.5 h-3.5 text-emerald-400" />
              {formatRemainingCountdown(storeExpMs, nowMs)}
            </span>
            <span className="block text-[11px] text-emerald-300/80">
              Until {formatFeaturedDateTime(storeExpMs)}
            </span>
          </div>
        )}
      </div>

      {isSuspendedOrInactive && (
        <div className="rounded-xl border border-red-500/40 bg-red-950/35 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span>
            Featured Store promotions are blocked while your store status is{' '}
            <strong>{store.approvalStatus}</strong>.
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {FEATURED_STORE_PLAN_KEYS.map((key) => {
          const plan = settings.plans[key] || DEFAULT_FEATURED_STORE_PLANS[key];
          const isSelected = selectedPlan === key;
          return (
            <button
              key={key}
              type="button"
              disabled={!plan.enabled || purchasing || isSuspendedOrInactive}
              onClick={() => setSelectedPlan(key)}
              className={`rounded-xl border p-3.5 text-left transition-all ${
                isSelected
                  ? 'border-amber-400 bg-amber-500/15 ring-1 ring-amber-400/60'
                  : 'border-zinc-800 bg-zinc-950/80 hover:border-zinc-700'
              } disabled:opacity-45`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">{plan.label}</span>
                {isSelected && <CheckCircle2 className="w-4 h-4 text-amber-400 shrink-0" />}
              </div>
              <p className="mt-1.5 text-lg font-extrabold text-amber-300 tabular-nums">
                {plan.enabled ? formatPhp(plan.price) : 'Disabled'}
              </p>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                {plan.durationDays} day{plan.durationDays === 1 ? '' : 's'} · Paid via Top-Up
              </p>
            </button>
          );
        })}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
        <div className="text-xs text-zinc-300">
          <span>Top-Up Balance: </span>
          <strong className={`tabular-nums ${canAfford ? 'text-emerald-300' : 'text-red-300'}`}>
            {formatPhp(topUpBalance)}
          </strong>
          {!canAfford && (
            <span className="text-red-300 ml-2">
              (Short by {formatPhp(shortfall)} —{' '}
              <button
                type="button"
                onClick={onOpenCashIn || onOpenWallet}
                className="underline font-bold text-amber-300 hover:text-amber-200"
              >
                Cash In Top-Up
              </button>
              )
            </span>
          )}
        </div>

        <button
          type="button"
          disabled={
            purchasing ||
            isPreLaunchMode ||
            isSuspendedOrInactive ||
            !settings.enabled ||
            !chosenPlan.enabled ||
            !canAfford
          }
          onClick={() => void handlePurchase()}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 disabled:cursor-not-allowed text-zinc-950 text-xs font-extrabold transition-colors"
        >
          {purchasing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : isStoreSpotlightLive ? (
            <Sparkles className="w-4 h-4" />
          ) : (
            <Store className="w-4 h-4" />
          )}
          <span>
            {isPreLaunchMode
              ? 'Pre-Launch Locked'
              : isStoreSpotlightLive
              ? `Extend Store Ad · ${formatPhp(chosenPlan.price)}`
              : `Feature Store Now · ${formatPhp(chosenPlan.price)}`}
          </span>
        </button>
      </div>

      {payments.length > 0 && (
        <div className="pt-3 border-t border-zinc-800/80 space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400 flex items-center gap-1.5">
            <Wallet className="w-3.5 h-3.5 text-amber-400" />
            Recent Store Spotlight Payments
          </p>
          <div className="grid sm:grid-cols-2 gap-2">
            {payments.slice(0, 4).map((p) => (
              <div
                key={p.paymentId}
                className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3 py-2 flex items-center justify-between text-xs"
              >
                <div>
                  <p className="font-semibold text-white">{p.planLabel}</p>
                  <p className="text-[11px] text-zinc-500">
                    {formatFeaturedDateTime(p.createdAtMs)}
                  </p>
                </div>
                <span className="font-bold text-amber-300 tabular-nums">
                  {formatPhp(p.amount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
