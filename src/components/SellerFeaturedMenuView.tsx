import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildCleanFeaturedPaymentIdMap,
  DEFAULT_FEATURED_MENU_SETTINGS,
  FEATURED_PLAN_KEYS,
  formatFeaturedDateTime,
  formatPhp,
  formatRemainingCountdown,
  generateFeaturedIdempotencyKey,
  getEffectiveFeaturedListingStatus,
  getListingExpiresAtMs,
  isListingCurrentlyExpired,
  MS_PER_DAY,
  reconcileSellerFeaturedSubscriptions,
  roundMoney,
  sellerPurchasePaidFeaturedDish,
  sellerRemoveFeaturedDish,
  sellerRenewFeaturedDish,
  sellerSetFreeFeaturedDish,
  subscribeToFeaturedMenuSettings,
  subscribeToSellerFeaturedDishes,
  subscribeToSellerFeaturedMenuPayments,
  subscribeToSellerFeaturedSubscriptions,
  type FeaturedDisplayBadgeStatus,
} from '../lib/featuredMenu';
import { formatUserFriendlyError } from '../lib/firebase';
import { getWalletTimestampMs, subscribeToSellerWallet } from '../lib/sellerWallet';
import type {
  FeaturedDishListing,
  FeaturedDishSubscription,
  FeaturedMenuPayment,
  FeaturedMenuSettings,
  FeaturedPlanKey,
  MarketplaceStore,
  SellerWallet,
  VendorProduct,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { FoodImage } from './FoodImage';
import { SellerFeaturedStoreAdSection } from './SellerFeaturedStoreAdSection';

interface SellerFeaturedMenuViewProps {
  sellerUid: string;
  sellerName: string;
  store: MarketplaceStore;
  products: VendorProduct[];
  onNotify: (text: string, kind?: 'ok' | 'err') => void;
  onOpenWallet: () => void;
  onOpenCashIn?: () => void;
  initialRenewFeaturedId?: string | null;
  onConsumeRenewDeepLink?: () => void;
}

function formatDateOnly(msOrTs: unknown): string {
  const ms = getWalletTimestampMs(msOrTs);
  if (!ms) return 'Today';
  return new Date(ms).toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimeOnly(msOrTs: unknown): string {
  const ms = getWalletTimestampMs(msOrTs);
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleTimeString('en-PH', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

function getStatusBadgeClasses(status: FeaturedDisplayBadgeStatus): string {
  switch (status) {
    case 'FREE':
      return 'bg-emerald-600 text-white';
    case 'ACTIVE':
      return 'bg-emerald-600 text-white';
    case 'RENEWED':
      return 'bg-sky-600 text-white';
    case 'EXPIRING SOON':
      return 'bg-amber-500 text-zinc-950';
    case 'EXPIRED':
      return 'bg-[#991B1B] text-white';
  }
}

export function SellerFeaturedMenuView({
  sellerUid,
  sellerName,
  store,
  products,
  onNotify,
  onOpenWallet,
  onOpenCashIn,
  initialRenewFeaturedId,
  onConsumeRenewDeepLink,
}: SellerFeaturedMenuViewProps) {
  const { isPreLaunchMode } = useAuth();
  const [settings, setSettings] = useState<FeaturedMenuSettings>(DEFAULT_FEATURED_MENU_SETTINGS);
  const [featuredDishes, setFeaturedDishes] = useState<FeaturedDishListing[]>([]);
  const [subscriptions, setSubscriptions] = useState<FeaturedDishSubscription[]>([]);
  const [payments, setPayments] = useState<FeaturedMenuPayment[]>([]);
  const [wallet, setWallet] = useState<SellerWallet | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [paidFilter, setPaidFilter] = useState<'all' | 'active' | 'expiring' | 'expired'>('all');

  // Picker modal state
  const [pickerMode, setPickerMode] = useState<'free' | 'paid' | null>(null);
  const [pickerSearch, setPickerSearch] = useState('');

  // Paid purchase confirmation modal state (with plan selector + stable idempotencyKey)
  const [confirmPaidProduct, setConfirmPaidProduct] = useState<VendorProduct | null>(null);
  const [selectedBuyPlan, setSelectedBuyPlan] = useState<FeaturedPlanKey>('3d');
  const [buyIdempotencyKey, setBuyIdempotencyKey] = useState<string>('');

  // Renewal modal state
  const [renewTarget, setRenewTarget] = useState<FeaturedDishListing | null>(null);
  const [selectedRenewPlan, setSelectedRenewPlan] = useState<FeaturedPlanKey>('7d');
  const [renewIdempotencyKey, setRenewIdempotencyKey] = useState<string>('');

  // Remove confirmation modal state
  const [removeTarget, setRemoveTarget] = useState<FeaturedDishListing | null>(null);

  // Busy & inline modal error state
  const [submittingFree, setSubmittingFree] = useState(false);
  const [submittingProductId, setSubmittingProductId] = useState<string | null>(null);
  const [submittingPaid, setSubmittingPaid] = useState(false);
  const [submittingRenew, setSubmittingRenew] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);

  // Live ticker for countdowns & automatic expiration reflection
  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setLoading(true);
    let loadedCount = 0;
    const markReady = () => {
      loadedCount += 1;
      if (loadedCount >= 2) setLoading(false);
    };

    const unsubSettings = subscribeToFeaturedMenuSettings((s) => {
      setSettings(s);
    });
    const unsubFeatured = subscribeToSellerFeaturedDishes(sellerUid, (items) => {
      setFeaturedDishes(items);
      markReady();
    });
    const unsubSubs = subscribeToSellerFeaturedSubscriptions(sellerUid, (subs) => {
      setSubscriptions(subs);
    });
    const unsubPayments = subscribeToSellerFeaturedMenuPayments(sellerUid, (list) => {
      setPayments(list);
    });
    const unsubWallet = subscribeToSellerWallet(sellerUid, (w) => {
      setWallet(w);
      markReady();
    });

    const fallbackTimer = setTimeout(() => setLoading(false), 1500);
    return () => {
      clearTimeout(fallbackTimer);
      unsubSettings();
      unsubFeatured();
      unsubSubs();
      unsubPayments();
      unsubWallet();
    };
  }, [sellerUid]);

  // Client-side reconciliation for live expiration & once-only 24h / 1h / expired notifications
  useEffect(() => {
    if (subscriptions.length === 0) return;
    void reconcileSellerFeaturedSubscriptions({ store, subscriptions });
    const interval = setInterval(() => {
      void reconcileSellerFeaturedSubscriptions({ store, subscriptions });
    }, 60000);
    return () => clearInterval(interval);
  }, [store, subscriptions]);

  // First enabled duration plan helper
  const enabledPlans = useMemo(
    () => FEATURED_PLAN_KEYS.map((k) => settings.plans[k]).filter((p) => p && p.enabled),
    [settings.plans]
  );

  const defaultEnabledPlanKey: FeaturedPlanKey = useMemo(() => {
    if (settings.plans['3d']?.enabled) return '3d';
    if (enabledPlans.length > 0) return enabledPlans[0].planKey;
    return '3d';
  }, [settings.plans, enabledPlans]);

  // Live product map so cards always reflect latest dish name/price/photo/availability
  const productMap = useMemo(() => {
    const map = new Map<string, VendorProduct>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const activeFeatured = useMemo(
    () => featuredDishes.filter((item) => item.status !== 'removed'),
    [featuredDishes]
  );

  const freeListing = useMemo(
    () => activeFeatured.find((item) => item.slotType === 'free') || null,
    [activeFeatured]
  );

  const paidListings = useMemo(
    () => activeFeatured.filter((item) => item.slotType === 'paid'),
    [activeFeatured]
  );

  // Handle Renew Now deep-link from Seller Alerts tab
  useEffect(() => {
    if (!initialRenewFeaturedId || loading) return;
    const target = paidListings.find((item) => item.featuredId === initialRenewFeaturedId);
    if (target) {
      setSelectedRenewPlan(
        target.planKey && settings.plans[target.planKey]?.enabled
          ? target.planKey
          : defaultEnabledPlanKey
      );
      setRenewIdempotencyKey(generateFeaturedIdempotencyKey(sellerUid, 'ren'));
      setRenewTarget(target);
      onConsumeRenewDeepLink?.();
    } else if (featuredDishes.length > 0 || !loading) {
      onConsumeRenewDeepLink?.();
    }
  }, [
    initialRenewFeaturedId,
    loading,
    paidListings,
    featuredDishes.length,
    settings.plans,
    defaultEnabledPlanKey,
    sellerUid,
    onConsumeRenewDeepLink,
  ]);

  const activeNonExpiredPaidListings = useMemo(
    () => paidListings.filter((item) => !isListingCurrentlyExpired(item, nowMs)),
    [paidListings, nowMs]
  );

  const expiringSoonPaidListings = useMemo(
    () =>
      paidListings.filter(
        (item) => getEffectiveFeaturedListingStatus(item, nowMs) === 'EXPIRING SOON'
      ),
    [paidListings, nowMs]
  );

  const expiredPaidListings = useMemo(
    () => paidListings.filter((item) => isListingCurrentlyExpired(item, nowMs)),
    [paidListings, nowMs]
  );

  const filteredPaidListings = useMemo(() => {
    if (paidFilter === 'active') {
      return paidListings.filter((item) => {
        const st = getEffectiveFeaturedListingStatus(item, nowMs);
        return st === 'ACTIVE' || st === 'RENEWED' || st === 'EXPIRING SOON';
      });
    }
    if (paidFilter === 'expiring') {
      return expiringSoonPaidListings;
    }
    if (paidFilter === 'expired') {
      return expiredPaidListings;
    }
    return paidListings;
  }, [paidListings, paidFilter, expiringSoonPaidListings, expiredPaidListings, nowMs]);

  const featuredProductIds = useMemo(
    () => new Set(activeFeatured.map((item) => item.productId)),
    [activeFeatured]
  );

  const topUpBalance = roundMoney(wallet?.topUpBalance ?? 0);
  const walletActive = !wallet || wallet.walletStatus === 'active';
  const maxPaidAllowed = settings.maxPaidFeaturedPerSeller;
  const remainingPaidSlots = Math.max(0, maxPaidAllowed - activeNonExpiredPaidListings.length);
  const lowestEnabledPrice = useMemo(() => {
    if (enabledPlans.length === 0) return settings.paidSlotPrice;
    return Math.min(...enabledPlans.map((p) => p.price));
  }, [enabledPlans, settings.paidSlotPrice]);

  const canPurchaseMorePaid =
    !isPreLaunchMode &&
    settings.paidSlotsEnabled &&
    enabledPlans.length > 0 &&
    remainingPaidSlots > 0 &&
    walletActive;

  const cleanTxIdMap = useMemo(() => buildCleanFeaturedPaymentIdMap(payments), [payments]);

  // Eligible products for picker modal
  const pickerProducts = useMemo(() => {
    const q = pickerSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (pickerMode === 'free') {
        const isActivePaid = activeNonExpiredPaidListings.some((l) => l.productId === p.id);
        if (isActivePaid) return false;
        if (freeListing?.productId === p.id) return false;
      } else if (pickerMode === 'paid') {
        if (featuredProductIds.has(p.id)) return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
      );
    });
  }, [products, pickerMode, pickerSearch, activeNonExpiredPaidListings, freeListing, featuredProductIds]);

  const handleOpenAddFeatured = () => {
    setModalError(null);
    setPickerSearch('');
    if (!freeListing) {
      setPickerMode('free');
    } else if (isPreLaunchMode) {
      onNotify(
        'Paid featured dish plans are paused during Pre-Launch Mode. Your Permanent Free Featured Dish remains active.',
        'err'
      );
    } else {
      setPickerMode('paid');
    }
  };

  const handleSelectProductInPicker = async (product: VendorProduct) => {
    setModalError(null);
    if (pickerMode === 'free') {
      setSubmittingFree(true);
      setSubmittingProductId(product.id);
      try {
        await sellerSetFreeFeaturedDish({
          store,
          product,
          existingSellerFeatured: activeFeatured,
        });
        setPickerMode(null);
        setModalError(null);
        onNotify(
          freeListing
            ? `Permanent Free Featured Dish updated to "${product.name}" (₱0.00 charged).`
            : `"${product.name}" is now featured in your permanent Free Slot!`
        );
      } catch (err) {
        const msg = formatUserFriendlyError(err);
        setModalError(msg);
        onNotify(msg, 'err');
      } finally {
        setSubmittingFree(false);
        setSubmittingProductId(null);
      }
      return;
    }

    if (pickerMode === 'paid') {
      if (isPreLaunchMode) {
        setPickerMode(null);
        onNotify(
          'Paid featured dish purchases are disabled during Pre-Launch Mode (Official Launch in January 2027).',
          'err'
        );
        return;
      }
      setPickerMode(null);
      setModalError(null);
      setSelectedBuyPlan(defaultEnabledPlanKey);
      setBuyIdempotencyKey(generateFeaturedIdempotencyKey(sellerUid, 'buy'));
      setConfirmPaidProduct(product);
    }
  };

  const openRenewModal = (listing: FeaturedDishListing) => {
    if (isPreLaunchMode) {
      onNotify(
        'Paid featured dish renewals are disabled during Pre-Launch Mode (Official Launch in January 2027).',
        'err'
      );
      return;
    }
    const preferredKey =
      listing.planKey && settings.plans[listing.planKey]?.enabled
        ? listing.planKey
        : defaultEnabledPlanKey;
    setModalError(null);
    setSelectedRenewPlan(preferredKey);
    setRenewIdempotencyKey(generateFeaturedIdempotencyKey(sellerUid, 'ren'));
    setRenewTarget(listing);
  };

  const activeBuyPlan = settings.plans[selectedBuyPlan] || settings.plans[defaultEnabledPlanKey];
  const buyPlanPrice = roundMoney(activeBuyPlan?.price ?? settings.paidSlotPrice);
  const canAffordBuyPlan = topUpBalance >= buyPlanPrice;
  const buyShortfall = roundMoney(Math.max(0, buyPlanPrice - topUpBalance));

  const handleConfirmPaidPurchase = async () => {
    if (!confirmPaidProduct || submittingPaid || !activeBuyPlan) return;
    setModalError(null);
    if (isPreLaunchMode) {
      const msg =
        'Paid featured dish purchases are disabled during Pre-Launch Mode (Official Launch in January 2027).';
      setModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (!settings.paidSlotsEnabled || !activeBuyPlan.enabled) {
      const msg = 'This featured dish duration plan is currently disabled by Admin.';
      setModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (!canAffordBuyPlan) {
      const msg = `Insufficient Top-Up Balance. You need ${formatPhp(buyPlanPrice)} (short by ${formatPhp(buyShortfall)}). Please Cash In first.`;
      setModalError(msg);
      onNotify(msg, 'err');
      return;
    }

    setSubmittingPaid(true);
    try {
      const res = await sellerPurchasePaidFeaturedDish({
        store,
        sellerName,
        product: confirmPaidProduct,
        planKey: activeBuyPlan.planKey,
        idempotencyKey: buyIdempotencyKey,
        existingSellerFeatured: activeFeatured,
      });
      const addedName = confirmPaidProduct.name;
      setConfirmPaidProduct(null);
      setModalError(null);
      onNotify(
        `"${addedName}" is now featured for ${activeBuyPlan.label}! ${formatPhp(res.feePaid)} deducted from Top-Up Balance. Expires ${formatFeaturedDateTime(res.expiresAtMs)}.`
      );
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setModalError(msg);
      setBuyIdempotencyKey(generateFeaturedIdempotencyKey(sellerUid, 'buy'));
      onNotify(msg, 'err');
    } finally {
      setSubmittingPaid(false);
    }
  };

  const activeRenewPlan = settings.plans[selectedRenewPlan] || settings.plans[defaultEnabledPlanKey];
  const renewPlanPrice = roundMoney(activeRenewPlan?.price ?? settings.paidSlotPrice);
  const canAffordRenewPlan = topUpBalance >= renewPlanPrice;
  const renewShortfall = roundMoney(Math.max(0, renewPlanPrice - topUpBalance));

  const renewTargetCurrentExpMs = renewTarget ? getListingExpiresAtMs(renewTarget) : 0;
  const renewExtendsExisting = Boolean(
    renewTarget && renewTargetCurrentExpMs > nowMs && !isListingCurrentlyExpired(renewTarget, nowMs)
  );
  const renewPreviewNewExpMs = useMemo(() => {
    if (!activeRenewPlan) return 0;
    const baseMs = renewExtendsExisting ? renewTargetCurrentExpMs : nowMs;
    return baseMs + activeRenewPlan.durationDays * MS_PER_DAY;
  }, [activeRenewPlan, renewExtendsExisting, renewTargetCurrentExpMs, nowMs]);

  const handleConfirmRenewal = async () => {
    if (!renewTarget || submittingRenew || !activeRenewPlan) return;
    setModalError(null);
    if (isPreLaunchMode) {
      const msg =
        'Paid featured dish renewals are disabled during Pre-Launch Mode (Official Launch in January 2027).';
      setModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (!settings.paidSlotsEnabled || !activeRenewPlan.enabled) {
      const msg = 'This duration plan is currently disabled by Admin.';
      setModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (!canAffordRenewPlan) {
      const msg = `Insufficient Top-Up Balance. You need ${formatPhp(renewPlanPrice)} (short by ${formatPhp(renewShortfall)}). Please Cash In first.`;
      setModalError(msg);
      onNotify(msg, 'err');
      return;
    }

    setSubmittingRenew(true);
    try {
      const liveProd = productMap.get(renewTarget.productId) || null;
      const res = await sellerRenewFeaturedDish({
        store,
        sellerName,
        listing: renewTarget,
        product: liveProd,
        planKey: activeRenewPlan.planKey,
        idempotencyKey: renewIdempotencyKey,
        existingSellerFeatured: activeFeatured,
      });
      const dishName = liveProd?.name ?? renewTarget.dishName;
      setRenewTarget(null);
      setModalError(null);
      onNotify(
        `"${dishName}" renewed for ${activeRenewPlan.label}! ${formatPhp(res.feePaid)} deducted. New expiration: ${formatFeaturedDateTime(res.expiresAtMs)}.`
      );
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setModalError(msg);
      setRenewIdempotencyKey(generateFeaturedIdempotencyKey(sellerUid, 'ren'));
      onNotify(msg, 'err');
    } finally {
      setSubmittingRenew(false);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget || removingId) return;
    setModalError(null);
    setRemovingId(removeTarget.featuredId);
    try {
      const name = removeTarget.dishName;
      await sellerRemoveFeaturedDish({
        store,
        featuredId: removeTarget.featuredId,
      });
      setRemoveTarget(null);
      setModalError(null);
      onNotify(`Removed "${name}" from Featured Menu.`);
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setModalError(msg);
      onNotify(msg, 'err');
    } finally {
      setRemovingId(null);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
        <p className="text-xs">Loading Featured Menu subscriptions &amp; wallet balance...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <span>Featured Menu</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Promote your dishes on the Bailen Food Hub Customer Home Page. You get{' '}
            <span className="text-emerald-300 font-semibold">1 Permanent Free Featured Dish</span>{' '}
            (never expires) plus independent paid duration plans deducted from your Seller Wallet.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleOpenAddFeatured}
            disabled={
              products.length === 0 || (Boolean(freeListing) && !canPurchaseMorePaid)
            }
            className="px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>{!freeListing ? 'Add Free Featured Dish' : 'Add Paid Featured Dish'}</span>
          </button>
        </div>
      </div>

      {/* Urgent Expiring / Expired Action Banner */}
      {(expiringSoonPaidListings.length > 0 || expiredPaidListings.length > 0) && (
        <div className="rounded-2xl border border-amber-500/40 bg-amber-950/25 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-300">
            <BellRing className="w-4 h-4 shrink-0" />
            <p className="text-xs font-bold uppercase tracking-wide">
              Featured Subscription Alerts
            </p>
          </div>
          <div className="space-y-2">
            {expiringSoonPaidListings.map((item) => {
              const expMs = getListingExpiresAtMs(item);
              return (
                <div
                  key={`warn_${item.featuredId}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-zinc-950/70 border border-amber-500/25 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      {productMap.get(item.productId)?.name ?? item.dishName}{' '}
                      <span className="text-amber-300 font-bold">
                        · {formatRemainingCountdown(expMs, nowMs)}
                      </span>
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      Expires {formatFeaturedDateTime(expMs)}. Renew early to extend seamlessly.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRenewModal(item)}
                    className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Renew Now</span>
                  </button>
                </div>
              );
            })}
            {expiredPaidListings.map((item) => {
              const expMs = getListingExpiresAtMs(item);
              return (
                <div
                  key={`exp_${item.featuredId}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-red-950/35 border border-red-500/30 px-3.5 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-white">
                      {productMap.get(item.productId)?.name ?? item.dishName}{' '}
                      <span className="text-red-300 font-bold">· EXPIRED</span>
                    </p>
                    <p className="text-[11px] text-red-200/80">
                      Removed from Customer Featured Menu on {formatFeaturedDateTime(expMs)}. Still
                      active in your Food Menu.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => openRenewModal(item)}
                    className="px-3 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-[11px] font-bold inline-flex items-center gap-1 shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Renew Now</span>
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* KPI Summary Bar */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Free Slot (Permanent)
          </span>
          <p className="mt-2 text-2xl font-bold text-emerald-300 tabular-nums">
            {freeListing ? '1 / 1' : '0 / 1'}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            Never expires · Replace anytime at ₱0.00
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Active Paid Dishes
          </span>
          <p className="mt-2 text-2xl font-bold text-white tabular-nums">
            {activeNonExpiredPaidListings.length}{' '}
            <span className="text-xs font-normal text-zinc-500">/ {maxPaidAllowed} max</span>
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {expiringSoonPaidListings.length > 0
              ? `${expiringSoonPaidListings.length} expiring soon`
              : expiredPaidListings.length > 0
              ? `${expiredPaidListings.length} expired (ready to renew)`
              : 'Independent timer per dish'}
          </p>
        </div>

        <div className="rounded-2xl border border-amber-500/30 bg-[#141416] p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
              Top-Up Balance
            </span>
            <button
              type="button"
              disabled={isPreLaunchMode}
              onClick={onOpenCashIn || onOpenWallet}
              className="px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-300 hover:bg-amber-500/30 disabled:opacity-45 disabled:cursor-not-allowed"
            >
              {isPreLaunchMode ? 'Paused' : '+ Cash In'}
            </button>
          </div>
          <p className="mt-2 text-2xl font-bold text-amber-300 tabular-nums">
            {formatPhp(topUpBalance)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {walletActive
              ? 'Promo funds only · Earning Balance untouched'
              : 'Wallet currently inactive'}
          </p>
        </div>

        <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Paid Plans Starting At
          </span>
          <p className="mt-2 text-2xl font-bold text-white tabular-nums">
            {settings.paidSlotsEnabled && enabledPlans.length > 0
              ? formatPhp(lowestEnabledPrice)
              : 'Disabled'}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {enabledPlans.length} duration plan{enabledPlans.length === 1 ? '' : 's'} available
          </p>
        </div>
      </div>

      {/* Empty menu warning */}
      {products.length === 0 && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-5 flex items-start gap-3">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-200 space-y-1">
            <p className="font-semibold">Add dishes to your Food Menu first</p>
            <p className="text-amber-300/80">
              Your store has no dishes in Food Menu yet. Add at least one dish in the Food Menu tab,
              then return here to pick your permanent free featured dish.
            </p>
          </div>
        </div>
      )}

      {/* SECTION 0: PAID FEATURED STORE SPOTLIGHT (TOP-UP BALANCE ONLY) */}
      <SellerFeaturedStoreAdSection
        sellerUid={sellerUid}
        sellerName={sellerName}
        store={store}
        topUpBalance={topUpBalance}
        isPreLaunchMode={isPreLaunchMode}
        onNotify={onNotify}
        onOpenWallet={onOpenWallet}
        onOpenCashIn={onOpenCashIn}
      />

      {/* SECTION A: 1 PERMANENT FREE FEATURED DISH SLOT */}
      <section className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-bold uppercase tracking-wider">
                FREE · DOES NOT EXPIRE
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white">
                Permanent Free Featured Dish Slot
              </h3>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Select any dish from your Food Menu to feature on the Customer Home Page permanently.
              Replace anytime with ₱0.00 charge. Cannot be converted into a paid slot.
            </p>
          </div>

          <button
            type="button"
            disabled={products.length === 0}
            onClick={() => {
              setModalError(null);
              setPickerSearch('');
              setPickerMode('free');
            }}
            className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
          >
            {freeListing ? (
              <>
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Replace Free Dish (₱0.00)</span>
              </>
            ) : (
              <>
                <Plus className="w-3.5 h-3.5" />
                <span>Select Free Dish</span>
              </>
            )}
          </button>
        </div>

        {!freeListing ? (
          <div className="rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 p-6 text-center space-y-2">
            <Star className="w-7 h-7 text-zinc-600 mx-auto" />
            <p className="text-sm font-semibold text-zinc-300">No free featured dish selected yet</p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Pick one signature dish from your Food Menu to showcase to all Bailen customers
              permanently at no cost.
            </p>
          </div>
        ) : (
          (() => {
            const liveProd = productMap.get(freeListing.productId);
            const displayName = liveProd?.name ?? freeListing.dishName;
            const displayPrice = liveProd?.price ?? freeListing.price;
            const displayCategory = liveProd?.category ?? freeListing.category;
            const displayDesc = liveProd?.description ?? freeListing.description;
            const displayImg = liveProd?.imageUrl ?? freeListing.imageUrl;
            const isAvailable = liveProd ? liveProd.isAvailable : freeListing.isAvailable;

            return (
              <div className="rounded-2xl bg-white text-zinc-900 overflow-hidden shadow-sm flex flex-col sm:flex-row">
                <div className="relative w-full sm:w-44 aspect-square sm:aspect-auto sm:h-44 shrink-0 bg-zinc-100 overflow-hidden">
                  <FoodImage
                    src={displayImg}
                    alt={displayName}
                    aspectClass="w-full h-full"
                    className={!isAvailable ? 'brightness-[0.55] saturate-50' : ''}
                  />
                  {!isAvailable && (
                    <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                      <span className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-white text-[10px] font-extrabold uppercase tracking-wider">
                        SOLD OUT
                      </span>
                    </div>
                  )}
                  <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold uppercase tracking-wider">
                    FREE
                  </span>
                </div>

                <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-semibold uppercase tracking-wide text-[#991B1B]">
                        {displayCategory}
                      </span>
                      <div className="flex items-center gap-2">
                        {freeListing.status === 'suspended' ? (
                          <span className="px-2 py-0.5 rounded-md bg-red-100 text-[#991B1B] text-[10px] font-bold uppercase">
                            Suspended by Admin
                          </span>
                        ) : (
                          <span className="text-[11px] font-semibold text-emerald-700 inline-flex items-center gap-1">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            Permanent · Never Expires
                          </span>
                        )}
                      </div>
                    </div>
                    <h4 className="text-base font-bold text-zinc-900 mt-1">{displayName}</h4>
                    <p className="text-xs text-zinc-600 mt-1 line-clamp-2">
                      {displayDesc || 'Freshly prepared partner kitchen specialty.'}
                    </p>
                    {freeListing.status === 'suspended' && freeListing.moderationReason && (
                      <p className="text-xs text-[#991B1B] mt-2 font-medium">
                        Admin Note: {freeListing.moderationReason}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-zinc-100">
                    <div>
                      <p className="text-base font-bold text-[#991B1B] tabular-nums">
                        {formatPhp(displayPrice)}
                      </p>
                      <p className="text-[11px] text-zinc-500">
                        Status: {isAvailable ? 'Available' : 'Sold Out'} · Slot Fee: ₱0.00
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setPickerSearch('');
                          setPickerMode('free');
                        }}
                        className="px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-zinc-800 text-xs font-semibold flex items-center gap-1"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Replace</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setRemoveTarget(freeListing);
                        }}
                        className="px-3 py-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-[#991B1B] text-xs font-semibold flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()
        )}
      </section>

      {/* SECTION B: PAID FEATURED DISH SUBSCRIPTIONS (INDEPENDENT PER DISH) */}
      <section className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold uppercase tracking-wider">
                Duration Plans
              </span>
              <h3 className="text-sm sm:text-base font-bold text-white">
                Paid Featured Dishes ({paidListings.length})
              </h3>
            </div>
            <p className="text-xs text-zinc-400 mt-1">
              Each paid dish has its own independent duration plan, purchase date, expiration timer,
              and renewal control. Expired dishes automatically leave the Customer Featured Menu
              while staying safely in your Food Menu.
            </p>
          </div>

          <button
            type="button"
            disabled={isPreLaunchMode || products.length === 0 || !canPurchaseMorePaid}
            onClick={() => {
              if (isPreLaunchMode) return;
              setModalError(null);
              setPickerSearch('');
              setPickerMode('paid');
            }}
            className="px-3.5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5 transition-colors"
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>{isPreLaunchMode ? 'Paid Plans Paused (Jan 2027)' : 'Add Paid Featured Dish'}</span>
          </button>
        </div>

        {isPreLaunchMode && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 px-4 py-3 text-xs text-amber-200">
            Paid featured dish purchases and renewals are disabled during Pre-Launch Mode (Official Launch in January 2027). Your <strong>Permanent Free Featured Dish</strong> slot above remains fully active!
          </div>
        )}

        {/* Available Duration Plans Strip */}
        {settings.paidSlotsEnabled && enabledPlans.length > 0 && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
            {FEATURED_PLAN_KEYS.map((key) => {
              const plan = settings.plans[key];
              if (!plan) return null;
              return (
                <div
                  key={key}
                  className={`rounded-xl border px-3 py-2 text-center ${
                    plan.enabled
                      ? 'border-zinc-800 bg-zinc-950/70'
                      : 'border-zinc-900 bg-zinc-950/30 opacity-45'
                  }`}
                >
                  <p className="text-[11px] font-semibold text-zinc-300">{plan.label}</p>
                  <p className="text-sm font-bold text-amber-300 tabular-nums mt-0.5">
                    {plan.enabled ? formatPhp(plan.price) : 'Off'}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {/* Filter Bar */}
        {paidListings.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', `All (${paidListings.length})`],
                ['active', `Active (${activeNonExpiredPaidListings.length})`],
                ['expiring', `Expiring Soon (${expiringSoonPaidListings.length})`],
                ['expired', `Expired (${expiredPaidListings.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setPaidFilter(key)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                  paidFilter === key
                    ? 'bg-[#991B1B] text-white'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {!settings.paidSlotsEnabled && (
          <div className="rounded-xl border border-zinc-700 bg-zinc-900/70 px-4 py-3 text-xs text-zinc-300">
            Paid featured dish plans are currently disabled by Admin. Existing active subscriptions
            continue until their expiration date.
          </div>
        )}
        {settings.paidSlotsEnabled && remainingPaidSlots === 0 && (
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
            You have reached the maximum of {maxPaidAllowed} active paid featured dishes. You can
            still renew your existing active dishes anytime.
          </div>
        )}

        {filteredPaidListings.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-950/50 p-6 text-center space-y-1.5">
            <p className="text-sm font-semibold text-zinc-300">
              {paidListings.length === 0
                ? 'No paid featured dishes yet'
                : 'No dishes match this filter'}
            </p>
            <p className="text-xs text-zinc-500">
              {paidListings.length === 0
                ? 'Choose any dish and pick a 1-day to 30-day duration plan using your Seller Wallet.'
                : 'Switch filter tabs to view your other paid featured dishes.'}
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
            {filteredPaidListings.map((listing) => {
              const liveProd = productMap.get(listing.productId);
              const displayName = liveProd?.name ?? listing.dishName;
              const displayPrice = liveProd?.price ?? listing.price;
              const displayCategory = liveProd?.category ?? listing.category;
              const displayImg = liveProd?.imageUrl ?? listing.imageUrl;
              const isAvailable = liveProd ? liveProd.isAvailable : listing.isAvailable;

              const badgeStatus = getEffectiveFeaturedListingStatus(listing, nowMs);
              const isExpired = badgeStatus === 'EXPIRED';
              const expMs = getListingExpiresAtMs(listing);
              const purchasedMs =
                getWalletTimestampMs(listing.purchasedAt || listing.purchasedAtMs || listing.createdAtMs);
              const planLabel = listing.planLabel || (listing.durationDays ? `${listing.durationDays} Days` : 'Paid Slot');

              return (
                <article
                  key={listing.featuredId}
                  className={`rounded-2xl bg-white text-zinc-900 overflow-hidden shadow-sm border flex flex-col ${
                    isExpired ? 'border-red-300 opacity-95' : 'border-zinc-200/80'
                  }`}
                >
                  <div className="relative aspect-square w-full bg-zinc-100 overflow-hidden">
                    <FoodImage
                      src={displayImg}
                      alt={displayName}
                      aspectClass="w-full h-full"
                      className={!isAvailable || isExpired ? 'brightness-[0.55] saturate-50' : ''}
                    />
                    {!isAvailable && (
                      <div className="absolute inset-0 bg-black/40 flex items-center justify-center">
                        <span className="px-2.5 py-1 rounded-lg bg-[#991B1B] text-white text-[10px] font-extrabold uppercase tracking-wider">
                          SOLD OUT
                        </span>
                      </div>
                    )}
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase tracking-wider ${getStatusBadgeClasses(
                        badgeStatus
                      )}`}
                    >
                      {badgeStatus}
                    </span>
                    {listing.status === 'suspended' && (
                      <span className="absolute bottom-2 left-2 right-2 text-center px-2 py-0.5 rounded-md bg-[#991B1B] text-white text-[10px] font-bold uppercase">
                        Suspended by Admin
                      </span>
                    )}
                  </div>

                  <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#991B1B] truncate">
                        {displayCategory}
                      </p>
                      <h4 className="text-xs sm:text-sm font-bold text-zinc-900 line-clamp-2">
                        {displayName}
                      </h4>
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className="text-xs sm:text-sm font-bold text-[#991B1B] tabular-nums">
                          {formatPhp(displayPrice)}
                        </span>
                        <span className="text-[10px] font-semibold text-zinc-600">
                          {planLabel}
                        </span>
                      </div>
                    </div>

                    {/* Independent Subscription Dates & Countdown */}
                    <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 p-2 space-y-1 text-[10px] text-zinc-600">
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-zinc-500">Purchased</span>
                        <span className="font-semibold text-zinc-800 truncate">
                          {purchasedMs ? formatDateOnly(purchasedMs) : '—'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-zinc-500">
                          {isExpired ? 'Expired' : 'Expires'}
                        </span>
                        <span
                          className={`font-semibold truncate ${
                            isExpired
                              ? 'text-[#991B1B]'
                              : badgeStatus === 'EXPIRING SOON'
                              ? 'text-amber-700'
                              : 'text-zinc-800'
                          }`}
                        >
                          {expMs ? formatDateOnly(expMs) : 'Active'}
                        </span>
                      </div>
                      <div className="pt-1 border-t border-zinc-200/80 flex items-center gap-1 font-bold">
                        <Clock className="w-3 h-3 shrink-0 text-[#991B1B]" />
                        <span
                          className={
                            isExpired
                              ? 'text-[#991B1B]'
                              : badgeStatus === 'EXPIRING SOON'
                              ? 'text-amber-700'
                              : 'text-emerald-700'
                          }
                        >
                          {expMs ? formatRemainingCountdown(expMs, nowMs) : 'Active Slot'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 pt-1">
                      <button
                        type="button"
                        disabled={isPreLaunchMode || !settings.paidSlotsEnabled || enabledPlans.length === 0}
                        onClick={() => openRenewModal(listing)}
                        className="flex-1 py-1.5 px-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-[11px] font-semibold flex items-center justify-center gap-1 transition-colors"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{isPreLaunchMode ? 'Paused' : isExpired ? 'Renew Now' : 'Renew'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setModalError(null);
                          setRemoveTarget(listing);
                        }}
                        title="Remove from Featured Menu"
                        className="p-1.5 rounded-xl bg-red-50 hover:bg-red-100 text-[#991B1B] transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* SECTION C: FEATURED MENU PAYMENT HISTORY */}
      <section className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="text-sm sm:text-base font-bold text-white flex items-center gap-2">
              <Receipt className="w-4 h-4 text-amber-400" />
              <span>Featured Menu Payment History</span>
            </h3>
            <p className="text-xs text-zinc-400 mt-0.5">
              Permanent, immutable payment records synced automatically with your Seller Wallet.
            </p>
          </div>
          <span className="text-xs font-semibold text-zinc-400 tabular-nums">
            {payments.length} payment{payments.length === 1 ? '' : 's'}
          </span>
        </div>

        {payments.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-500">
            No paid featured dish transactions yet. Your permanent free featured slot is always ₱0.00.
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-zinc-800">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/70 text-[10px] uppercase tracking-wider text-zinc-400">
                  <th className="py-3 px-4">Transaction ID</th>
                  <th className="py-3 px-4">Dish &amp; Plan</th>
                  <th className="py-3 px-4">Date &amp; Time</th>
                  <th className="py-3 px-4 text-right">Amount Paid</th>
                  <th className="py-3 px-4 text-right">Wallet Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {payments.map((p) => (
                  <tr key={p.paymentId} className="hover:bg-zinc-900/40">
                    <td className="py-3 px-4 font-mono text-[11px] text-zinc-200 whitespace-nowrap">
                      {cleanTxIdMap.get(p.paymentId) || 'TXN-000001'}
                    </td>
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2">
                        <p className="font-semibold text-white">{p.dishName}</p>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                            p.isRenewal
                              ? 'bg-sky-500/20 text-sky-300'
                              : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {p.isRenewal ? 'Renewal' : 'Initial'}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-500">
                        {p.planLabel || (p.durationDays ? `${p.durationDays} Days` : 'Featured Menu Fee')}
                      </p>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap text-zinc-300">
                      <p>{formatDateOnly(p.createdAt || p.createdAtMs)}</p>
                      <p className="text-[11px] text-zinc-500">
                        {formatTimeOnly(p.createdAt || p.createdAtMs)}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-right font-bold text-red-300 tabular-nums whitespace-nowrap">
                      -{formatPhp(p.amount)}
                    </td>
                    <td className="py-3 px-4 text-right text-zinc-400 tabular-nums whitespace-nowrap">
                      {formatPhp(p.previousBalance)} →{' '}
                      <span className="text-zinc-100 font-semibold">{formatPhp(p.newBalance)}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ==================== MODAL 1: PICK DISH FROM FOOD MENU ==================== */}
      {pickerMode && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100 overflow-hidden shadow-2xl max-h-[88vh] flex flex-col">
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-serif text-lg font-bold text-white">
                  {pickerMode === 'free'
                    ? freeListing
                      ? 'Replace Permanent Free Dish (₱0.00)'
                      : 'Choose Your Permanent Free Featured Dish (₱0.00)'
                    : 'Select Dish for Paid Featured Plan'}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {pickerMode === 'free'
                    ? 'Select any dish from your store menu. Never expires and costs ₱0.00.'
                    : 'Next, choose your duration plan (1 to 30 days) and review payment confirmation.'}
                </p>
              </div>
              <button
                type="button"
                disabled={submittingFree}
                onClick={() => {
                  setModalError(null);
                  setPickerMode(null);
                }}
                className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-zinc-400 hover:text-white disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-5 py-3 border-b border-zinc-800 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={pickerSearch}
                  onChange={(e) => setPickerSearch(e.target.value)}
                  placeholder="Search your Food Menu dishes..."
                  className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
                />
              </div>
              {modalError && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{modalError}</span>
                </div>
              )}
            </div>

            <div className="p-5 overflow-y-auto flex-1">
              {pickerProducts.length === 0 ? (
                <div className="py-10 text-center space-y-1.5">
                  <p className="text-sm font-semibold text-zinc-300">No eligible dishes found</p>
                  <p className="text-xs text-zinc-500">
                    All of your current Food Menu dishes may already be featured (use Renew on
                    expired paid dishes), or try a different search keyword.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {pickerProducts.map((product) => {
                    const isSavingThis = submittingFree && submittingProductId === product.id;
                    return (
                      <button
                        key={product.id}
                        type="button"
                        disabled={submittingFree}
                        onClick={() => void handleSelectProductInPicker(product)}
                        className="text-left rounded-xl border border-zinc-800 hover:border-[#991B1B] bg-zinc-950/70 hover:bg-zinc-900 p-3 flex items-center gap-3 transition-colors disabled:opacity-60"
                      >
                        <div className="relative w-16 h-16 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                          <FoodImage
                            src={product.imageUrl}
                            alt={product.name}
                            aspectClass="w-full h-full"
                            className={!product.isAvailable ? 'brightness-50' : ''}
                          />
                          {!product.isAvailable && (
                            <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold text-white bg-black/50">
                              SOLD OUT
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-400 truncate">
                            {product.category}
                          </p>
                          <p className="text-sm font-bold text-white truncate">{product.name}</p>
                          <p className="text-xs text-zinc-400 tabular-nums mt-0.5 flex items-center gap-1.5">
                            {isSavingThis ? (
                              <span className="inline-flex items-center gap-1 text-amber-300 font-semibold">
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                Saving free slot...
                              </span>
                            ) : (
                              <>
                                <span>{formatPhp(product.price)} ·</span>
                                <span
                                  className={
                                    product.isAvailable ? 'text-emerald-400' : 'text-red-400'
                                  }
                                >
                                  {product.isAvailable ? 'Available' : 'Sold Out'}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 2: CHOOSE DURATION PLAN & CONFIRM PAYMENT ==================== */}
      {confirmPaidProduct && activeBuyPlan && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100 overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-amber-400" />
                <h3 className="font-serif text-base font-bold text-white">
                  Choose Duration &amp; Confirm Payment
                </h3>
              </div>
              <button
                type="button"
                disabled={submittingPaid}
                onClick={() => {
                  setModalError(null);
                  setConfirmPaidProduct(null);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Dish Preview */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 flex items-center gap-3">
                <div className="w-14 h-14 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                  <FoodImage
                    src={confirmPaidProduct.imageUrl}
                    alt={confirmPaidProduct.name}
                    aspectClass="w-full h-full"
                  />
                </div>
                <div className="min-w-0">
                  <p className="text-[10px] font-semibold uppercase text-amber-400">
                    {confirmPaidProduct.category}
                  </p>
                  <p className="text-sm font-bold text-white truncate">{confirmPaidProduct.name}</p>
                  <p className="text-xs text-zinc-400 tabular-nums">
                    Menu Price: {formatPhp(confirmPaidProduct.price)}
                  </p>
                </div>
              </div>

              {/* Duration Plan Grid */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Select Featured Duration
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {FEATURED_PLAN_KEYS.map((key) => {
                    const plan = settings.plans[key];
                    if (!plan) return null;
                    const isSelected = selectedBuyPlan === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={!plan.enabled || submittingPaid}
                        onClick={() => {
                          setModalError(null);
                          setSelectedBuyPlan(key);
                        }}
                        className={`rounded-xl border p-2.5 text-left transition-colors ${
                          isSelected
                            ? 'border-[#991B1B] bg-[#991B1B]/20 ring-1 ring-[#991B1B]'
                            : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                        } disabled:opacity-40`}
                      >
                        <p className="text-xs font-bold text-white">{plan.label}</p>
                        <p className="text-sm font-extrabold text-amber-300 tabular-nums mt-0.5">
                          {plan.enabled ? formatPhp(plan.price) : 'Disabled'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Payment Summary */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Selected Plan</span>
                  <span className="font-bold text-white">{activeBuyPlan.label}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Expected Expiration</span>
                  <span className="font-semibold text-zinc-200">
                    {formatFeaturedDateTime(nowMs + activeBuyPlan.durationDays * MS_PER_DAY)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Plan Price</span>
                  <span className="font-bold text-white tabular-nums">
                    {formatPhp(buyPlanPrice)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Current Top-Up Balance</span>
                  <span className="font-semibold text-amber-300 tabular-nums">
                    {formatPhp(topUpBalance)}
                  </span>
                </div>
                <div className="pt-2 border-t border-zinc-800 flex items-center justify-between">
                  <span className="text-zinc-300 font-semibold">Top-Up Balance After Payment</span>
                  <span
                    className={`font-bold tabular-nums ${
                      canAffordBuyPlan ? 'text-emerald-300' : 'text-red-400'
                    }`}
                  >
                    {canAffordBuyPlan
                      ? formatPhp(roundMoney(topUpBalance - buyPlanPrice))
                      : 'Insufficient Top-Up Balance'}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 pt-1">
                  Deducted strictly from your Top-Up Balance. Your withdrawable Earning Balance is never touched.
                </p>
              </div>

              {!canAffordBuyPlan && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3.5 text-xs text-red-200 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Insufficient Top-Up Balance</p>
                      <p className="text-red-300/90 mt-0.5">
                        This plan costs {formatPhp(buyPlanPrice)}, while your Top-Up Balance is{' '}
                        {formatPhp(topUpBalance)} (short by {formatPhp(buyShortfall)}). Cash in via GCash or transfer from your Earning Balance.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmPaidProduct(null);
                      if (onOpenCashIn) onOpenCashIn();
                      else onOpenWallet();
                    }}
                    className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>Cash In Now</span>
                  </button>
                </div>
              )}

              {modalError && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{modalError}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submittingPaid}
                  onClick={() => {
                    setModalError(null);
                    setConfirmPaidProduct(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submittingPaid || !canAffordBuyPlan || !activeBuyPlan.enabled}
                  onClick={() => void handleConfirmPaidPurchase()}
                  className="flex-1 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {submittingPaid ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Processing...</span>
                    </>
                  ) : (
                    <span>
                      Pay {formatPhp(buyPlanPrice)} · {activeBuyPlan.label}
                    </span>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 3: RENEW PAID FEATURED DISH ==================== */}
      {renewTarget && activeRenewPlan && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100 overflow-hidden shadow-2xl max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-amber-400" />
                <h3 className="font-serif text-base font-bold text-white">
                  Renew Featured Dish
                </h3>
              </div>
              <button
                type="button"
                disabled={submittingRenew}
                onClick={() => {
                  setModalError(null);
                  setRenewTarget(null);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 overflow-y-auto">
              {/* Target Dish Summary */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 flex items-center gap-3">
                <div className="w-14 h-14 rounded-lg overflow-hidden bg-zinc-900 shrink-0">
                  <FoodImage
                    src={productMap.get(renewTarget.productId)?.imageUrl ?? renewTarget.imageUrl}
                    alt={renewTarget.dishName}
                    aspectClass="w-full h-full"
                  />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-white truncate">
                    {productMap.get(renewTarget.productId)?.name ?? renewTarget.dishName}
                  </p>
                  <p className="text-[11px] text-zinc-400 mt-0.5">
                    Current Plan: {renewTarget.planLabel || 'Paid Slot'}
                  </p>
                  <p
                    className={`text-[11px] font-semibold mt-0.5 ${
                      renewExtendsExisting ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {renewExtendsExisting
                      ? `Active until ${formatFeaturedDateTime(renewTargetCurrentExpMs)} · Renewing extends this date`
                      : 'Expired · Renewing reactivates immediately from now'}
                  </p>
                </div>
              </div>

              {/* Renewal Duration Plan Selector */}
              <div className="space-y-2">
                <label className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                  Select Renewal Duration
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {FEATURED_PLAN_KEYS.map((key) => {
                    const plan = settings.plans[key];
                    if (!plan) return null;
                    const isSelected = selectedRenewPlan === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={!plan.enabled || submittingRenew}
                        onClick={() => {
                          setModalError(null);
                          setSelectedRenewPlan(key);
                        }}
                        className={`rounded-xl border p-2.5 text-left transition-colors ${
                          isSelected
                            ? 'border-[#991B1B] bg-[#991B1B]/20 ring-1 ring-[#991B1B]'
                            : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                        } disabled:opacity-40`}
                      >
                        <p className="text-xs font-bold text-white">{plan.label}</p>
                        <p className="text-sm font-extrabold text-amber-300 tabular-nums mt-0.5">
                          {plan.enabled ? formatPhp(plan.price) : 'Disabled'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Renewal Wallet Breakdown */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Renewal Mode</span>
                  <span className="font-semibold text-sky-300">
                    {renewExtendsExisting ? 'Extends Existing Expiration' : 'Starts Fresh Now'}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">New Expiration Date</span>
                  <span className="font-bold text-white">
                    {formatFeaturedDateTime(renewPreviewNewExpMs)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Renewal Price</span>
                  <span className="font-bold text-white tabular-nums">
                    {formatPhp(renewPlanPrice)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-zinc-400">Current Top-Up Balance</span>
                  <span className="font-semibold text-amber-300 tabular-nums">
                    {formatPhp(topUpBalance)}
                  </span>
                </div>
                <div className="pt-2 border-t border-zinc-800 flex items-center justify-between">
                  <span className="text-zinc-300 font-semibold">Top-Up Balance After Renewal</span>
                  <span
                    className={`font-bold tabular-nums ${
                      canAffordRenewPlan ? 'text-emerald-300' : 'text-red-400'
                    }`}
                  >
                    {canAffordRenewPlan
                      ? formatPhp(roundMoney(topUpBalance - renewPlanPrice))
                      : 'Insufficient Top-Up Balance'}
                  </span>
                </div>
                <p className="text-[11px] text-zinc-500 pt-1">
                  Deducted strictly from your Top-Up Balance. Your withdrawable Earning Balance is never touched.
                </p>
              </div>

              {!canAffordRenewPlan && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/40 p-3.5 text-xs text-red-200 space-y-2.5">
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Insufficient Top-Up Balance</p>
                      <p className="text-red-300/90 mt-0.5">
                        Renewal requires {formatPhp(renewPlanPrice)}, while your Top-Up Balance is{' '}
                        {formatPhp(topUpBalance)} (short by {formatPhp(renewShortfall)}). Cash in via GCash or transfer from your Earning Balance.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setRenewTarget(null);
                      if (onOpenCashIn) onOpenCashIn();
                      else onOpenWallet();
                    }}
                    className="w-full py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 font-bold text-xs flex items-center justify-center gap-1.5"
                  >
                    <Wallet className="w-3.5 h-3.5" />
                    <span>Cash In Now</span>
                  </button>
                </div>
              )}

              {modalError && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span className="leading-relaxed">{modalError}</span>
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={submittingRenew}
                  onClick={() => {
                    setModalError(null);
                    setRenewTarget(null);
                  }}
                  className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={submittingRenew || !canAffordRenewPlan || !activeRenewPlan.enabled}
                  onClick={() => void handleConfirmRenewal()}
                  className="flex-1 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {submittingRenew ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Renewing...</span>
                    </>
                  ) : (
                    <>
                      <Wallet className="w-3.5 h-3.5" />
                      <span>Confirm &amp; Pay {formatPhp(renewPlanPrice)}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL 4: REMOVE CONFIRMATION ==================== */}
      {removeTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl">
            <h3 className="font-serif text-base font-bold text-white">
              Remove from Featured Menu?
            </h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              <strong className="text-white">{removeTarget.dishName}</strong> will be removed from
              the Customer Featured Menu. Your dish remains untouched in your regular Food Menu, and
              all past subscription/payment history is preserved.
              {removeTarget.slotType === 'free'
                ? ' Your 1 Permanent Free Featured Slot will become available again immediately.'
                : ''}
            </p>
            {modalError && (
              <div className="rounded-xl border border-red-500/40 bg-red-950/50 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span className="leading-relaxed">{modalError}</span>
              </div>
            )}
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(removingId)}
                onClick={() => {
                  setModalError(null);
                  setRemoveTarget(null);
                }}
                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={Boolean(removingId)}
                onClick={() => void handleConfirmRemove()}
                className="flex-1 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                {removingId ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Remove Dish'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
