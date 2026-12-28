import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Ban,
  CalendarClock,
  CheckCircle2,
  Clock,
  CreditCard,
  Loader2,
  Receipt,
  Save,
  Search,
  Settings,
  Sparkles,
  Store,
  Tag,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  adminModerateFeaturedDish,
  adminSaveFeaturedMenuSettings,
  buildCleanFeaturedPaymentIdMap,
  buildCleanSubscriptionIdMap,
  DEFAULT_FEATURED_MENU_SETTINGS,
  FEATURED_PLAN_KEYS,
  formatFeaturedDateTime,
  formatPhp,
  formatRemainingCountdown,
  getEffectiveFeaturedListingStatus,
  getEffectiveSubscriptionDisplayStatus,
  getListingExpiresAtMs,
  getSubscriptionExpiresAtMs,
  isListingCurrentlyExpired,
  roundMoney,
  subscribeToAllFeaturedDishes,
  subscribeToAllFeaturedMenuPayments,
  subscribeToAllFeaturedSubscriptions,
  subscribeToFeaturedMenuSettings,
} from '../lib/featuredMenu';
import { subscribeToAllStoresAdmin } from '../lib/marketplace';
import {
  adminSaveFeaturedStoreSettings,
  DEFAULT_FEATURED_STORE_SETTINGS,
  FEATURED_STORE_PLAN_KEYS,
  subscribeToAllFeaturedStorePaymentsAdmin,
  subscribeToAllFeaturedStoreSubscriptionsAdmin,
  subscribeToFeaturedStoreSettings,
} from '../lib/featuredStore';
import { getWalletTimestampMs } from '../lib/sellerWallet';
import type {
  FeaturedDishListing,
  FeaturedDishSlotType,
  FeaturedDishStatus,
  FeaturedDishSubscription,
  FeaturedDurationPlansMap,
  FeaturedMenuPayment,
  FeaturedMenuSettings,
  FeaturedPlanKey,
  FeaturedStorePayment,
  FeaturedStorePlanConfig,
  FeaturedStorePlanKey,
  FeaturedStoreSettings,
  FeaturedStoreSubscription,
  MarketplaceStore,
} from '../types';
import { AdminCategoryManager } from './AdminCategoryManager';
import { FoodImage } from './FoodImage';

export type AdminFeaturedSubTab =
  | 'subscriptions'
  | 'listings'
  | 'featured_stores'
  | 'sellers'
  | 'payments'
  | 'categories'
  | 'settings';

interface AdminFeaturedMenuPanelProps {
  adminUid: string;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  initialSubTab?: AdminFeaturedSubTab;
}
type AdminSubStatusFilter = 'all' | 'active' | 'expiring' | 'expired' | 'renewed';

function formatDateOnly(msOrTs: unknown): string {
  const ms = getWalletTimestampMs(msOrTs);
  if (!ms) return '—';
  return new Date(ms).toLocaleDateString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatTimeOnly(msOrTs: unknown): string {
  const ms = getWalletTimestampMs(msOrTs);
  if (!ms) return '';
  return new Date(ms).toLocaleTimeString('en-PH', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

export function AdminFeaturedMenuPanel({
  adminUid,
  onNotify,
  initialSubTab,
}: AdminFeaturedMenuPanelProps) {
  const [subTab, setSubTab] = useState<AdminFeaturedSubTab>(initialSubTab || 'subscriptions');

  useEffect(() => {
    if (initialSubTab) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab]);
  const [settings, setSettings] = useState<FeaturedMenuSettings>(DEFAULT_FEATURED_MENU_SETTINGS);
  const [listings, setListings] = useState<FeaturedDishListing[]>([]);
  const [subscriptions, setSubscriptions] = useState<FeaturedDishSubscription[]>([]);
  const [payments, setPayments] = useState<FeaturedMenuPayment[]>([]);
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  // Pricing & Plan Settings form state
  const [paidEnabledInput, setPaidEnabledInput] = useState(
    DEFAULT_FEATURED_MENU_SETTINGS.paidSlotsEnabled
  );
  const [maxPaidInput, setMaxPaidInput] = useState(
    String(DEFAULT_FEATURED_MENU_SETTINGS.maxPaidFeaturedPerSeller)
  );
  const [planDrafts, setPlanDrafts] = useState<
    Record<FeaturedPlanKey, { price: string; enabled: boolean }>
  >(() => ({
    '1d': { price: '20', enabled: true },
    '3d': { price: '50', enabled: true },
    '7d': { price: '100', enabled: true },
    '14d': { price: '180', enabled: true },
    '15d': { price: '190', enabled: true },
    '30d': { price: '350', enabled: true },
  }));
  const [savingSettings, setSavingSettings] = useState(false);

  // Filters
  const [subSearch, setSubSearch] = useState('');
  const [subStatusFilter, setSubStatusFilter] = useState<AdminSubStatusFilter>('all');
  const [subSellerFilter, setSubSellerFilter] = useState<string>('all');

  const [listingSearch, setListingSearch] = useState('');
  const [slotFilter, setSlotFilter] = useState<'all' | FeaturedDishSlotType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | FeaturedDishStatus>('all');
  const [sellerFilterId, setSellerFilterId] = useState<string>('all');

  const [paymentSearch, setPaymentSearch] = useState('');
  const [paymentSellerFilter, setPaymentSellerFilter] = useState<string>('all');

  // Featured Store Ads state
  const [storeAdSettings, setStoreAdSettings] = useState<FeaturedStoreSettings>(
    DEFAULT_FEATURED_STORE_SETTINGS
  );
  const [storeAdSubs, setStoreAdSubs] = useState<FeaturedStoreSubscription[]>([]);
  const [storeAdPayments, setStoreAdPayments] = useState<FeaturedStorePayment[]>([]);
  const [storeAdEnabledInput, setStoreAdEnabledInput] = useState(
    DEFAULT_FEATURED_STORE_SETTINGS.enabled
  );
  const [storeAdPriorityInput, setStoreAdPriorityInput] = useState(
    String(DEFAULT_FEATURED_STORE_SETTINGS.defaultPriority)
  );
  const [storeAdPlanDrafts, setStoreAdPlanDrafts] = useState<
    Record<FeaturedStorePlanKey, { price: string; enabled: boolean }>
  >(() => ({
    '1d': { price: '50', enabled: true },
    '7d': { price: '250', enabled: true },
    '30d': { price: '800', enabled: true },
  }));
  const [savingStoreAdSettings, setSavingStoreAdSettings] = useState(false);

  // Moderation modals
  const [suspendTarget, setSuspendTarget] = useState<FeaturedDishListing | null>(null);
  const [suspendReason, setSuspendReason] = useState('');
  const [removeTarget, setRemoveTarget] = useState<FeaturedDishListing | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowMs(Date.now()), 15000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    setLoading(true);
    let readyCount = 0;
    const markReady = () => {
      readyCount += 1;
      if (readyCount >= 2) setLoading(false);
    };

    const unsubSettings = subscribeToFeaturedMenuSettings((s) => {
      setSettings(s);
      setPaidEnabledInput(s.paidSlotsEnabled);
      setMaxPaidInput(String(s.maxPaidFeaturedPerSeller));
      const nextDrafts = {} as Record<FeaturedPlanKey, { price: string; enabled: boolean }>;
      for (const k of FEATURED_PLAN_KEYS) {
        const p = s.plans[k];
        nextDrafts[k] = {
          price: String(p.price),
          enabled: p.enabled,
        };
      }
      setPlanDrafts(nextDrafts);
    });
    const unsubListings = subscribeToAllFeaturedDishes((items) => {
      setListings(items);
      markReady();
    });
    const unsubSubs = subscribeToAllFeaturedSubscriptions((subs) => {
      setSubscriptions(subs);
    });
    const unsubPayments = subscribeToAllFeaturedMenuPayments((list) => {
      setPayments(list);
      markReady();
    });
    const unsubStores = subscribeToAllStoresAdmin((list) => {
      setStores(list);
    });
    const unsubStoreAdSettings = subscribeToFeaturedStoreSettings((s) => {
      setStoreAdSettings(s);
      setStoreAdEnabledInput(s.enabled);
      setStoreAdPriorityInput(String(s.defaultPriority));
      setStoreAdPlanDrafts({
        '1d': { price: String(s.plans['1d'].price), enabled: s.plans['1d'].enabled },
        '7d': { price: String(s.plans['7d'].price), enabled: s.plans['7d'].enabled },
        '30d': { price: String(s.plans['30d'].price), enabled: s.plans['30d'].enabled },
      });
    });
    const unsubStoreAdSubs = subscribeToAllFeaturedStoreSubscriptionsAdmin((list) => {
      setStoreAdSubs(list);
    });
    const unsubStoreAdPays = subscribeToAllFeaturedStorePaymentsAdmin((list) => {
      setStoreAdPayments(list);
    });

    const fallbackTimer = setTimeout(() => setLoading(false), 1500);
    return () => {
      clearTimeout(fallbackTimer);
      unsubSettings();
      unsubListings();
      unsubSubs();
      unsubPayments();
      unsubStores();
      unsubStoreAdSettings();
      unsubStoreAdSubs();
      unsubStoreAdPays();
    };
  }, []);

  const storeById = useMemo(() => {
    const map = new Map<string, MarketplaceStore>();
    for (const s of stores) map.set(s.storeId, s);
    return map;
  }, [stores]);

  const cleanTxIdMap = useMemo(() => buildCleanFeaturedPaymentIdMap(payments), [payments]);
  const cleanSubIdMap = useMemo(() => buildCleanSubscriptionIdMap(subscriptions), [subscriptions]);

  // Dashboard Report KPIs
  const metrics = useMemo(() => {
    const activeListings = listings.filter((l) => l.status !== 'removed');
    const totalFree = activeListings.filter((l) => l.slotType === 'free').length;
    const totalPaidDishes = activeListings.filter((l) => l.slotType === 'paid').length;

    let activeSubs = 0;
    let expiringSoonSubs = 0;
    let expiredSubs = 0;
    let renewedSubs = 0;

    for (const sub of subscriptions) {
      const displaySt = getEffectiveSubscriptionDisplayStatus(sub, nowMs);
      if (displaySt === 'ACTIVE') activeSubs += 1;
      else if (displaySt === 'EXPIRING SOON') {
        activeSubs += 1;
        expiringSoonSubs += 1;
      } else if (displaySt === 'EXPIRED') expiredSubs += 1;
      else if (displaySt === 'RENEWED') renewedSubs += 1;
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).getTime();

    let totalRevenue = 0;
    let todayRevenue = 0;
    let monthRevenue = 0;

    for (const p of payments) {
      const amt = roundMoney(Number(p.amount) || 0);
      totalRevenue = roundMoney(totalRevenue + amt);
      const ms = getWalletTimestampMs(p.createdAt || p.createdAtMs);
      if (ms >= startOfToday) todayRevenue = roundMoney(todayRevenue + amt);
      if (ms >= startOfMonth) monthRevenue = roundMoney(monthRevenue + amt);
    }

    const sellerIds = new Set<string>();
    for (const l of activeListings) sellerIds.add(l.sellerUid);
    for (const p of payments) sellerIds.add(p.sellerUid);

    return {
      totalFree,
      totalPaidDishes,
      activeSubs,
      expiringSoonSubs,
      expiredSubs,
      renewedSubs,
      totalRevenue,
      todayRevenue,
      monthRevenue,
      participatingSellersCount: sellerIds.size,
    };
  }, [listings, subscriptions, payments, nowMs]);

  // Per-seller revenue & usage breakdown
  const sellerSummaries = useMemo(() => {
    const map = new Map<
      string,
      {
        sellerUid: string;
        storeId: string;
        storeName: string;
        ownerName: string;
        storeApprovedActive: boolean;
        freeCount: number;
        activePaidCount: number;
        expiredPaidCount: number;
        totalPaidAmount: number;
        paymentCount: number;
      }
    >();

    const ensureEntry = (
      sellerUid: string,
      storeId: string,
      storeName: string,
      ownerName?: string
    ) => {
      let existing = map.get(sellerUid);
      if (!existing) {
        const liveStore = storeById.get(storeId);
        existing = {
          sellerUid,
          storeId,
          storeName: liveStore?.name || storeName || 'Partner Store',
          ownerName: liveStore?.ownerName || ownerName || 'Partner Seller',
          storeApprovedActive: liveStore
            ? liveStore.approvalStatus === 'APPROVED' && liveStore.isActive
            : true,
          freeCount: 0,
          activePaidCount: 0,
          expiredPaidCount: 0,
          totalPaidAmount: 0,
          paymentCount: 0,
        };
        map.set(sellerUid, existing);
      }
      return existing;
    };

    for (const l of listings) {
      if (l.status === 'removed') continue;
      const entry = ensureEntry(l.sellerUid, l.storeId, l.storeName);
      if (l.slotType === 'free') entry.freeCount += 1;
      else if (isListingCurrentlyExpired(l, nowMs)) entry.expiredPaidCount += 1;
      else entry.activePaidCount += 1;
    }

    for (const p of payments) {
      const entry = ensureEntry(p.sellerUid, p.storeId, p.storeName, p.sellerName);
      entry.totalPaidAmount = roundMoney(entry.totalPaidAmount + (Number(p.amount) || 0));
      entry.paymentCount += 1;
    }

    return Array.from(map.values()).sort(
      (a, b) =>
        b.totalPaidAmount - a.totalPaidAmount ||
        b.activePaidCount + b.freeCount - (a.activePaidCount + a.freeCount)
    );
  }, [listings, payments, storeById, nowMs]);

  const filteredSubscriptions = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return subscriptions.filter((sub) => {
      if (subSellerFilter !== 'all' && sub.sellerUid !== subSellerFilter) return false;
      const st = getEffectiveSubscriptionDisplayStatus(sub, nowMs);
      if (subStatusFilter === 'active' && st !== 'ACTIVE' && st !== 'EXPIRING SOON') return false;
      if (subStatusFilter === 'expiring' && st !== 'EXPIRING SOON') return false;
      if (subStatusFilter === 'expired' && st !== 'EXPIRED') return false;
      if (subStatusFilter === 'renewed' && st !== 'RENEWED') return false;
      if (!q) return true;
      const cleanId = (cleanSubIdMap.get(sub.subscriptionId) || '').toLowerCase();
      return (
        cleanId.includes(q) ||
        sub.subscriptionId.toLowerCase().includes(q) ||
        sub.dishName.toLowerCase().includes(q) ||
        sub.storeName.toLowerCase().includes(q) ||
        sub.sellerName.toLowerCase().includes(q)
      );
    });
  }, [subscriptions, subSearch, subStatusFilter, subSellerFilter, cleanSubIdMap, nowMs]);

  const filteredListings = useMemo(() => {
    const q = listingSearch.trim().toLowerCase();
    return listings.filter((l) => {
      if (l.status === 'removed') return false;
      if (slotFilter !== 'all' && l.slotType !== slotFilter) return false;
      if (statusFilter !== 'all' && l.status !== statusFilter) return false;
      if (sellerFilterId !== 'all' && l.sellerUid !== sellerFilterId) return false;
      if (!q) return true;
      return (
        l.dishName.toLowerCase().includes(q) ||
        l.storeName.toLowerCase().includes(q) ||
        l.category.toLowerCase().includes(q)
      );
    });
  }, [listings, listingSearch, slotFilter, statusFilter, sellerFilterId]);

  const filteredPayments = useMemo(() => {
    const q = paymentSearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (paymentSellerFilter !== 'all' && p.sellerUid !== paymentSellerFilter) return false;
      if (!q) return true;
      const cleanId = (cleanTxIdMap.get(p.paymentId) || '').toLowerCase();
      return (
        cleanId.includes(q) ||
        p.dishName.toLowerCase().includes(q) ||
        p.storeName.toLowerCase().includes(q) ||
        p.sellerName.toLowerCase().includes(q) ||
        (p.planLabel || '').toLowerCase().includes(q)
      );
    });
  }, [payments, paymentSearch, paymentSellerFilter, cleanTxIdMap]);

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      const plans = {} as FeaturedDurationPlansMap;
      for (const k of FEATURED_PLAN_KEYS) {
        const def = DEFAULT_FEATURED_MENU_SETTINGS.plans[k];
        const draft = planDrafts[k];
        plans[k] = {
          planKey: k,
          durationDays: def.durationDays,
          label: def.label,
          price: roundMoney(Number(draft.price)),
          enabled: Boolean(draft.enabled),
        };
      }

      await adminSaveFeaturedMenuSettings({
        adminUid,
        paidSlotsEnabled: paidEnabledInput,
        maxPaidFeaturedPerSeller: Number(maxPaidInput),
        plans,
      });
      onNotify(
        'Featured Menu duration plan prices and limits saved and synced live across all Seller Dashboards.'
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to save Featured Menu settings.',
        'error'
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveStoreAdSettings = async (e: FormEvent) => {
    e.preventDefault();
    setSavingStoreAdSettings(true);
    try {
      const plans = {} as Record<FeaturedStorePlanKey, FeaturedStorePlanConfig>;
      for (const k of FEATURED_STORE_PLAN_KEYS) {
        const def = DEFAULT_FEATURED_STORE_SETTINGS.plans[k];
        const draft = storeAdPlanDrafts[k];
        plans[k] = {
          planKey: k,
          durationDays: def.durationDays,
          label: def.label,
          price: roundMoney(Number(draft.price)),
          enabled: Boolean(draft.enabled),
        };
      }
      await adminSaveFeaturedStoreSettings({
        adminUid,
        enabled: storeAdEnabledInput,
        defaultPriority: Number(storeAdPriorityInput) || 10,
        plans,
      });
      onNotify('Featured Store Ad pricing & campaign settings updated live.');
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Unable to save Featured Store Ad settings.',
        'error'
      );
    } finally {
      setSavingStoreAdSettings(false);
    }
  };

  const handleApproveListing = async (listing: FeaturedDishListing) => {
    setBusyId(listing.featuredId);
    try {
      await adminModerateFeaturedDish({
        adminUid,
        listing,
        nextStatus: 'approved',
      });
      onNotify(`Approved "${listing.dishName}" (${listing.storeName}) for Featured Menu.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to approve dish.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmSuspend = async () => {
    if (!suspendTarget) return;
    setBusyId(suspendTarget.featuredId);
    try {
      await adminModerateFeaturedDish({
        adminUid,
        listing: suspendTarget,
        nextStatus: 'suspended',
        reason: suspendReason.trim() || 'Suspended by Admin review',
      });
      onNotify(`Suspended "${suspendTarget.dishName}" from Customer Featured Menu.`);
      setSuspendTarget(null);
      setSuspendReason('');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to suspend dish.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmRemove = async () => {
    if (!removeTarget) return;
    setBusyId(removeTarget.featuredId);
    try {
      await adminModerateFeaturedDish({
        adminUid,
        listing: removeTarget,
        nextStatus: 'removed',
        reason: 'Removed from Featured Menu by Admin',
      });
      onNotify(`Removed "${removeTarget.dishName}" from Featured Menu.`);
      setRemoveTarget(null);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Unable to remove dish.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-7 h-7 animate-spin text-amber-400" />
        <p className="text-xs">Loading Featured Menu Subscriptions &amp; Reports...</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-400" />
            <span>Featured Menu Management</span>
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Configure duration plan pricing (1 to 30 days), track active/expiring/expired
            subscriptions, moderate featured listings, and monitor wallet revenue.
          </p>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-300">
            Max Paid / Seller:{' '}
            <strong className="text-amber-300">{settings.maxPaidFeaturedPerSeller}</strong>
          </span>
          <span
            className={`px-3 py-1.5 rounded-xl border font-semibold ${
              settings.paidSlotsEnabled
                ? 'bg-emerald-950/50 border-emerald-500/30 text-emerald-300'
                : 'bg-zinc-900 border-zinc-700 text-zinc-400'
            }`}
          >
            Paid Plans: {settings.paidSlotsEnabled ? 'Enabled' : 'Disabled'}
          </span>
        </div>
      </div>

      {/* Revenue & Subscription KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Total Revenue
          </span>
          <p className="mt-2 text-xl font-bold text-white tabular-nums">
            {formatPhp(metrics.totalRevenue)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {payments.length} wallet payment{payments.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Revenue Today
          </span>
          <p className="mt-2 text-xl font-bold text-emerald-300 tabular-nums">
            {formatPhp(metrics.todayRevenue)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Collected today</p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            This Month
          </span>
          <p className="mt-2 text-xl font-bold text-sky-300 tabular-nums">
            {formatPhp(metrics.monthRevenue)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Current month</p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Active Paid Subs
          </span>
          <p className="mt-2 text-xl font-bold text-amber-300 tabular-nums">
            {metrics.activeSubs}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {metrics.totalPaidDishes} paid dish{metrics.totalPaidDishes === 1 ? '' : 'es'} total
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Expiring (≤24h)
          </span>
          <p className="mt-2 text-xl font-bold text-amber-400 tabular-nums">
            {metrics.expiringSoonSubs}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {metrics.expiredSubs} expired · {metrics.renewedSubs} renewed
          </p>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4">
          <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Free Featured
          </span>
          <p className="mt-2 text-xl font-bold text-emerald-300 tabular-nums">
            {metrics.totalFree}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {metrics.participatingSellersCount} seller
            {metrics.participatingSellersCount === 1 ? '' : 's'}
          </p>
        </div>
      </div>

      {/* Sub-navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1 border-b border-zinc-800">
        {(
          [
            ['subscriptions', `Subscriptions (${subscriptions.length})`, CalendarClock],
            ['listings', `Featured Dishes (${metrics.totalFree + metrics.totalPaidDishes})`, Sparkles],
            ['featured_stores', `Featured Store Ads (${storeAdSubs.length})`, Store],
            ['categories', 'Featured Categories', Tag],
            ['sellers', `Per-Seller Revenue (${sellerSummaries.length})`, Store],
            ['payments', `Payment History (${payments.length})`, Receipt],
            ['settings', 'Pricing & Duration Plans', Settings],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
              subTab === key
                ? 'bg-[#991B1B] text-white'
                : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
            }`}
          >
            <Icon className="w-3.5 h-3.5" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: SUBSCRIPTION MANAGEMENT ==================== */}
      {subTab === 'subscriptions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', `All (${subscriptions.length})`],
                ['active', `Active (${metrics.activeSubs})`],
                ['expiring', `Expiring Soon (${metrics.expiringSoonSubs})`],
                ['expired', `Expired (${metrics.expiredSubs})`],
                ['renewed', `Renewed (${metrics.renewedSubs})`],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setSubStatusFilter(k)}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
                  subStatusFilter === k
                    ? 'bg-[#991B1B] text-white'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={subSearch}
                onChange={(e) => setSubSearch(e.target.value)}
                placeholder="Search Subscription ID, seller, store, or dish..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
              />
            </div>

            <select
              value={subSellerFilter}
              onChange={(e) => setSubSellerFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <option value="all">All Sellers</option>
              {sellerSummaries.map((s) => (
                <option key={s.sellerUid} value={s.sellerUid}>
                  {s.storeName} ({s.activePaidCount} active)
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-950/60">
            {filteredSubscriptions.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-400">
                No featured dish subscriptions match your current filter.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 bg-zinc-950 text-[10px] uppercase tracking-wider text-zinc-400">
                    <th className="py-3 px-4">Subscription</th>
                    <th className="py-3 px-4">Seller / Dish</th>
                    <th className="py-3 px-4">Plan &amp; Fee</th>
                    <th className="py-3 px-4">Purchased → Expires</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4">Alerts Sent</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {filteredSubscriptions.map((sub) => {
                    const displayStatus = getEffectiveSubscriptionDisplayStatus(sub, nowMs);
                    const expMs = getSubscriptionExpiresAtMs(sub);
                    const cleanSubId = cleanSubIdMap.get(sub.subscriptionId) || 'SUB-000001';
                    return (
                      <tr key={sub.subscriptionId} className="hover:bg-zinc-900/40">
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-mono text-[11px] font-bold text-zinc-200">
                            {cleanSubId}
                          </p>
                          <span
                            className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase ${
                              sub.isRenewal
                                ? 'bg-sky-500/20 text-sky-300'
                                : 'bg-zinc-800 text-zinc-400'
                            }`}
                          >
                            {sub.isRenewal ? 'Renewal' : 'Initial'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <p className="font-semibold text-white">{sub.dishName}</p>
                          <p className="text-[11px] text-zinc-400">
                            {sub.storeName} · {sub.sellerName}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-semibold text-amber-300">{sub.planLabel}</p>
                          <p className="text-[11px] text-zinc-400 tabular-nums">
                            {formatPhp(sub.amountPaid)}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap text-zinc-300">
                          <p className="text-[11px]">
                            Bought: {formatDateOnly(sub.purchasedAt || sub.purchasedAtMs)}
                          </p>
                          <p className="text-[11px] text-zinc-400">
                            Expires: {formatFeaturedDateTime(expMs)}
                          </p>
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-md text-[10px] font-extrabold uppercase ${
                              displayStatus === 'ACTIVE'
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                                : displayStatus === 'EXPIRING SOON'
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/30'
                                : displayStatus === 'RENEWED'
                                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30'
                                : 'bg-red-500/20 text-red-300 border border-red-500/30'
                            }`}
                          >
                            {displayStatus}
                          </span>
                          {displayStatus !== 'RENEWED' && (
                            <p className="text-[10px] text-zinc-400 mt-1 flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatRemainingCountdown(expMs, nowMs)}
                            </p>
                          )}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <div className="flex items-center gap-1 text-[10px] font-mono">
                            <span
                              className={`px-1.5 py-0.5 rounded ${
                                sub.notified24hSent
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-zinc-900 text-zinc-600'
                              }`}
                            >
                              24h
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded ${
                                sub.notified1hSent
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-zinc-900 text-zinc-600'
                              }`}
                            >
                              1h
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded ${
                                sub.notifiedExpiredSent
                                  ? 'bg-red-500/20 text-red-300'
                                  : 'bg-zinc-900 text-zinc-600'
                              }`}
                            >
                              Exp
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: FEATURED DISH MODERATION ==================== */}
      {subTab === 'listings' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={listingSearch}
                onChange={(e) => setListingSearch(e.target.value)}
                placeholder="Search dish, store, or category..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
              />
            </div>

            <select
              value={sellerFilterId}
              onChange={(e) => setSellerFilterId(e.target.value)}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <option value="all">All Participating Sellers</option>
              {sellerSummaries.map((s) => (
                <option key={s.sellerUid} value={s.sellerUid}>
                  {s.storeName} ({s.freeCount + s.activePaidCount + s.expiredPaidCount})
                </option>
              ))}
            </select>

            <select
              value={slotFilter}
              onChange={(e) => setSlotFilter(e.target.value as 'all' | FeaturedDishSlotType)}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <option value="all">All Slot Types</option>
              <option value="free">Free Slots Only</option>
              <option value="paid">Paid Slots Only</option>
            </select>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as 'all' | FeaturedDishStatus)}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <option value="all">All Moderation Statuses</option>
              <option value="approved">Approved</option>
              <option value="suspended">Suspended</option>
            </select>
          </div>

          {filteredListings.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 p-10 text-center text-xs text-zinc-400">
              No featured dishes match your current filter.
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
              {filteredListings.map((item) => {
                const store = storeById.get(item.storeId);
                const isStoreActive = store
                  ? store.approvalStatus === 'APPROVED' && store.isActive
                  : true;
                const isBusy = busyId === item.featuredId;
                const subBadge = getEffectiveFeaturedListingStatus(item, nowMs);
                const expMs = getListingExpiresAtMs(item);

                return (
                  <div
                    key={item.featuredId}
                    className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="flex gap-3">
                      <div className="relative w-20 h-20 rounded-xl overflow-hidden bg-zinc-900 shrink-0">
                        <FoodImage
                          src={item.imageUrl}
                          alt={item.dishName}
                          aspectClass="w-full h-full"
                          className={!item.isAvailable || subBadge === 'EXPIRED' ? 'brightness-50' : ''}
                        />
                        {!item.isAvailable && (
                          <span className="absolute inset-0 flex items-center justify-center text-[9px] font-bold bg-black/55 text-white">
                            SOLD OUT
                          </span>
                        )}
                      </div>

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                              subBadge === 'FREE' || subBadge === 'ACTIVE'
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                                : subBadge === 'EXPIRING SOON'
                                ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                : subBadge === 'RENEWED'
                                ? 'bg-sky-500/15 text-sky-300 border border-sky-500/30'
                                : 'bg-red-500/15 text-red-300 border border-red-500/30'
                            }`}
                          >
                            {subBadge}
                          </span>
                          {item.slotType === 'paid' && item.planLabel && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-zinc-900 text-zinc-300 border border-zinc-800">
                              {item.planLabel}
                            </span>
                          )}
                          {item.status === 'suspended' && (
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold uppercase bg-red-500/20 text-red-300">
                              Suspended
                            </span>
                          )}
                        </div>

                        <h4 className="text-sm font-bold text-white truncate">{item.dishName}</h4>
                        <p className="text-xs text-zinc-400 truncate">
                          {store?.name || item.storeName} · {item.category}
                        </p>
                        <p className="text-xs font-semibold text-amber-300 tabular-nums">
                          {formatPhp(item.price)}
                          {item.slotType === 'paid' && expMs > 0 && (
                            <span className="ml-2 text-[10px] text-zinc-400 font-normal">
                              · {formatRemainingCountdown(expMs, nowMs)}
                            </span>
                          )}
                        </p>
                        {!isStoreActive && (
                          <p className="text-[10px] text-red-400">
                            Store inactive — hidden on customer app
                          </p>
                        )}
                      </div>
                    </div>

                    {item.status === 'suspended' && item.moderationReason && (
                      <p className="text-[11px] text-red-300 bg-red-950/30 border border-red-500/20 rounded-lg px-2.5 py-1.5">
                        Suspension reason: {item.moderationReason}
                      </p>
                    )}

                    <div className="flex items-center gap-2 pt-2 border-t border-zinc-800/80">
                      {item.status !== 'approved' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleApproveListing(item)}
                          className="flex-1 py-1.5 px-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold flex items-center justify-center gap-1"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>Approve</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            setSuspendTarget(item);
                            setSuspendReason(item.moderationReason || '');
                          }}
                          className="flex-1 py-1.5 px-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-[11px] font-semibold flex items-center justify-center gap-1"
                        >
                          <Ban className="w-3.5 h-3.5" />
                          <span>Suspend</span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setRemoveTarget(item)}
                        className="py-1.5 px-3 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 text-[11px] font-semibold flex items-center justify-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: PER-SELLER REVENUE BREAKDOWN ==================== */}
      {subTab === 'sellers' && (
        <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-950/60">
          {sellerSummaries.length === 0 ? (
            <div className="p-10 text-center text-xs text-zinc-400">
              No sellers have featured dishes or paid featured plans yet.
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950 text-[10px] uppercase tracking-wider text-zinc-400">
                  <th className="py-3 px-4">Store / Seller</th>
                  <th className="py-3 px-4 text-center">Free Slot</th>
                  <th className="py-3 px-4 text-center">Active Paid</th>
                  <th className="py-3 px-4 text-center">Expired Paid</th>
                  <th className="py-3 px-4 text-right">Total Revenue</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/70">
                {sellerSummaries.map((s) => (
                  <tr key={s.sellerUid} className="hover:bg-zinc-900/40">
                    <td className="py-3 px-4">
                      <p className="font-semibold text-white">{s.storeName}</p>
                      <p className="text-[11px] text-zinc-500">
                        {s.ownerName}
                        {!s.storeApprovedActive && ' · Store Inactive'}
                      </p>
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-emerald-300">
                      {s.freeCount} / 1
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-amber-300">
                      {s.activePaidCount}
                    </td>
                    <td className="py-3 px-4 text-center font-mono text-zinc-400">
                      {s.expiredPaidCount}
                    </td>
                    <td className="py-3 px-4 text-right font-bold text-white tabular-nums">
                      {formatPhp(s.totalPaidAmount)}
                      <span className="block text-[10px] font-normal text-zinc-500">
                        {s.paymentCount} payment{s.paymentCount === 1 ? '' : 's'}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            setSubSellerFilter(s.sellerUid);
                            setSubTab('subscriptions');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-[11px] font-semibold"
                        >
                          Subscriptions
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPaymentSellerFilter(s.sellerUid);
                            setSubTab('payments');
                          }}
                          className="px-2.5 py-1 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-amber-300 text-[11px] font-semibold"
                        >
                          Payments
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {/* ==================== TAB 4: PAYMENT HISTORY ==================== */}
      {subTab === 'payments' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={paymentSearch}
                onChange={(e) => setPaymentSearch(e.target.value)}
                placeholder="Search Transaction ID, seller, store, dish, or plan..."
                className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
              />
            </div>

            <select
              value={paymentSellerFilter}
              onChange={(e) => setPaymentSellerFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <option value="all">All Sellers</option>
              {sellerSummaries.map((s) => (
                <option key={s.sellerUid} value={s.sellerUid}>
                  {s.storeName} ({formatPhp(s.totalPaidAmount)})
                </option>
              ))}
            </select>
          </div>

          <div className="overflow-x-auto rounded-2xl border border-zinc-800 bg-zinc-950/60">
            {filteredPayments.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-400">
                No Featured Menu wallet payments found.
              </div>
            ) : (
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-zinc-800 bg-zinc-950 text-[10px] uppercase tracking-wider text-zinc-400">
                    <th className="py-3 px-4">Transaction ID</th>
                    <th className="py-3 px-4">Seller / Store</th>
                    <th className="py-3 px-4">Dish &amp; Plan</th>
                    <th className="py-3 px-4">Date &amp; Time</th>
                    <th className="py-3 px-4 text-right">Revenue</th>
                    <th className="py-3 px-4 text-right">Seller Wallet</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {filteredPayments.map((p) => (
                    <tr key={p.paymentId} className="hover:bg-zinc-900/40">
                      <td className="py-3 px-4 font-mono text-[11px] text-zinc-200 whitespace-nowrap">
                        {cleanTxIdMap.get(p.paymentId) || 'TXN-000001'}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-semibold text-white">{p.storeName}</p>
                        <p className="text-[11px] text-zinc-500">{p.sellerName}</p>
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-1.5">
                          <span className="font-medium text-zinc-100">{p.dishName}</span>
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
                          {p.planLabel || (p.durationDays ? `${p.durationDays} Days` : 'Paid Slot')}
                        </p>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap text-zinc-300">
                        <p>{formatDateOnly(p.createdAt || p.createdAtMs)}</p>
                        <p className="text-[11px] text-zinc-500">
                          {formatTimeOnly(p.createdAt || p.createdAtMs)}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-bold text-emerald-300 tabular-nums whitespace-nowrap">
                        +{formatPhp(p.amount)}
                      </td>
                      <td className="py-3 px-4 text-right text-zinc-400 tabular-nums whitespace-nowrap">
                        {formatPhp(p.previousBalance)} →{' '}
                        <span className="text-zinc-200">{formatPhp(p.newBalance)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 4B: FEATURED MENU CATEGORY MANAGEMENT ==================== */}
      {subTab === 'categories' && <AdminCategoryManager onNotify={onNotify} />}

      {/* ==================== TAB 4C: FEATURED STORE ADS (HOMEPAGE SPOTLIGHT) ==================== */}
      {subTab === 'featured_stores' && (
        <div className="space-y-6">
          <form
            onSubmit={(e) => void handleSaveStoreAdSettings(e)}
            className="max-w-3xl rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-5"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Store className="w-4 h-4 text-amber-400" />
                  <span>Paid Featured Store Ads (Homepage Spotlight)</span>
                </h3>
                <p className="text-xs text-zinc-400 mt-1">
                  Approved active stores can purchase homepage spotlight placement using strictly
                  their Top-Up Balance.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={storeAdEnabledInput}
                onClick={() => setStoreAdEnabledInput((p) => !p)}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold ${
                  storeAdEnabledInput
                    ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                    : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                }`}
              >
                {storeAdEnabledInput ? 'Store Ads Enabled' : 'Store Ads Disabled'}
              </button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              {FEATURED_STORE_PLAN_KEYS.map((key) => {
                const def = storeAdSettings.plans[key];
                const draft = storeAdPlanDrafts[key];
                return (
                  <div
                    key={key}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3.5 space-y-2.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-white">{def.label}</span>
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) =>
                          setStoreAdPlanDrafts((prev) => ({
                            ...prev,
                            [key]: { ...prev[key], enabled: e.target.checked },
                          }))
                        }
                        className="accent-emerald-500"
                      />
                    </div>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-amber-400">
                        ₱
                      </span>
                      <input
                        type="number"
                        min={1}
                        step="0.01"
                        required
                        value={draft.price}
                        onChange={(e) =>
                          setStoreAdPlanDrafts((prev) => ({
                            ...prev,
                            [key]: { ...prev[key], price: e.target.value },
                          }))
                        }
                        className="w-full pl-7 pr-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm font-bold text-white"
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-zinc-800">
              <div className="w-48">
                <label className="block text-xs font-semibold text-zinc-300 mb-1">
                  Default Spotlight Priority
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={storeAdPriorityInput}
                  onChange={(e) => setStoreAdPriorityInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white"
                />
              </div>
              <button
                type="submit"
                disabled={savingStoreAdSettings}
                className="px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold flex items-center gap-1.5"
              >
                {savingStoreAdSettings ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Save className="w-4 h-4" />
                )}
                <span>Save Featured Store Pricing</span>
              </button>
            </div>
          </form>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/60 overflow-x-auto">
            <div className="px-4 py-3 border-b border-zinc-800 flex items-center justify-between text-xs font-bold text-white">
              <span>Featured Store Campaigns ({storeAdSubs.length})</span>
              <span className="text-emerald-300">
                Revenue:{' '}
                {formatPhp(
                  storeAdPayments.reduce((s, p) => s + Number(p.amount || 0), 0)
                )}
              </span>
            </div>
            {storeAdSubs.length === 0 ? (
              <div className="p-8 text-center text-xs text-zinc-400">
                No Featured Store ad subscriptions purchased yet.
              </div>
            ) : (
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-zinc-800 text-[10px] uppercase text-zinc-400">
                    <th className="py-3 px-4">Store</th>
                    <th className="py-3 px-4">Plan &amp; Fee</th>
                    <th className="py-3 px-4">Expires</th>
                    <th className="py-3 px-4">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70">
                  {storeAdSubs.map((sub) => (
                    <tr key={sub.subscriptionId} className="hover:bg-zinc-900/40">
                      <td className="py-3 px-4 font-bold text-white">
                        {sub.storeName}
                        <span className="block text-[11px] font-normal text-zinc-400">
                          {sub.sellerName}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-amber-300 font-semibold">
                        {sub.planLabel} · {formatPhp(sub.amountPaid)}
                      </td>
                      <td className="py-3 px-4 text-zinc-300">
                        {formatFeaturedDateTime(sub.expiresAtMs)}
                      </td>
                      <td className="py-3 px-4 uppercase font-bold text-[10px] text-emerald-300">
                        {sub.status}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 5: PRICING & DURATION PLAN SETTINGS ==================== */}
      {subTab === 'settings' && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="max-w-3xl rounded-2xl border border-zinc-800 bg-zinc-950/70 p-5 space-y-6"
        >
          <div>
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-amber-400" />
              <span>Featured Menu Duration Plan Pricing &amp; Controls</span>
            </h3>
            <p className="text-xs text-zinc-400 mt-1">
              Set the price and availability for every paid featured duration plan. Every approved
              seller always retains <strong className="text-emerald-300">1 Permanent Free Slot</strong>{' '}
              that never expires. All rates are enforced server-side during Seller Wallet deductions.
            </p>
          </div>

          {/* 6 Duration Plans Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {FEATURED_PLAN_KEYS.map((key) => {
              const def = DEFAULT_FEATURED_MENU_SETTINGS.plans[key];
              const draft = planDrafts[key];
              return (
                <div
                  key={key}
                  className={`rounded-xl border p-4 space-y-3 transition-colors ${
                    draft.enabled
                      ? 'border-zinc-700 bg-zinc-900/70'
                      : 'border-zinc-800/80 bg-zinc-950/50 opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-white">{def.label}</p>
                      <p className="text-[10px] text-zinc-500">
                        {def.durationDays} day{def.durationDays === 1 ? '' : 's'} active
                      </p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={draft.enabled}
                      onClick={() =>
                        setPlanDrafts((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], enabled: !prev[key].enabled },
                        }))
                      }
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                        draft.enabled ? 'bg-emerald-500' : 'bg-zinc-700'
                      }`}
                    >
                      <span
                        className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                          draft.enabled ? 'translate-x-4.5' : 'translate-x-0.5'
                        }`}
                      />
                    </button>
                  </div>

                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-amber-400">
                      ₱
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={100000}
                      step="0.01"
                      required
                      value={draft.price}
                      onChange={(e) =>
                        setPlanDrafts((prev) => ({
                          ...prev,
                          [key]: { ...prev[key], price: e.target.value },
                        }))
                      }
                      className="w-full pl-7 pr-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm font-bold text-white tabular-nums focus:outline-none focus:border-[#991B1B]"
                    />
                  </div>
                </div>
              );
            })}
          </div>

          {/* Global Slot Limit & Master Switch */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-800">
            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Max Active Paid Featured Dishes per Seller
              </label>
              <input
                type="number"
                min={0}
                max={50}
                step={1}
                required
                value={maxPaidInput}
                onChange={(e) => setMaxPaidInput(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-sm font-semibold text-white tabular-nums focus:outline-none focus:border-[#991B1B]"
              />
              <p className="text-[11px] text-zinc-500 mt-1">
                In addition to each seller&apos;s 1 permanent Free Featured Dish slot.
              </p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <CreditCard className="w-3.5 h-3.5 text-amber-400" />
                  <span>Enable Paid Featured Plans</span>
                </p>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  Master toggle for paid duration purchases &amp; renewals.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={paidEnabledInput}
                onClick={() => setPaidEnabledInput((prev) => !prev)}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                  paidEnabledInput ? 'bg-emerald-500' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    paidEnabledInput ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={savingSettings}
            className="w-full py-2.5 px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {savingSettings ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Save className="w-4 h-4" />
            )}
            <span>Save Duration Plan Prices &amp; Settings</span>
          </button>
        </form>
      )}

      {/* ==================== SUSPEND MODAL ==================== */}
      {suspendTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-base font-bold text-white">
                Suspend Featured Dish Listing
              </h3>
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Suspending <strong className="text-white">{suspendTarget.dishName}</strong> (
              {suspendTarget.storeName}) immediately hides it from the Customer Featured Menu until
              re-approved.
            </p>
            <div>
              <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                Reason shown to seller
              </label>
              <textarea
                rows={3}
                value={suspendReason}
                onChange={(e) => setSuspendReason(e.target.value)}
                placeholder="e.g., Menu photo does not match the dish description"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white focus:outline-none focus:border-[#991B1B]"
              />
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSuspendTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === suspendTarget.featuredId}
                onClick={() => void handleConfirmSuspend()}
                className="flex-1 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                {busyId === suspendTarget.featuredId ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  'Confirm Suspend'
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== REMOVE MODAL ==================== */}
      {removeTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl">
            <h3 className="font-serif text-base font-bold text-white">Remove Featured Dish?</h3>
            <p className="text-xs text-zinc-400">
              Remove <strong className="text-white">{removeTarget.dishName}</strong> (
              {removeTarget.storeName}) from the Featured Menu. The dish remains in the seller&apos;s
              regular Food Menu, and all subscription and payment records remain permanently
              preserved.
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setRemoveTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === removeTarget.featuredId}
                onClick={() => void handleConfirmRemove()}
                className="flex-1 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                {busyId === removeTarget.featuredId ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  'Remove Listing'
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
