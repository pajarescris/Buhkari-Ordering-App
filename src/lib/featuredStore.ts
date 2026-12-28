import {
  Timestamp,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { assertOfficialLaunchModeClient } from './launchMode';
import { createSellerNotification } from './marketplace';
import {
  DEFAULT_FEATURED_MENU_SETTINGS,
  MS_PER_DAY,
  formatFeaturedDateTime,
  formatPhp,
  getFeaturedTimestampMs,
  roundMoney,
} from './featuredMenu';
import type {
  FeaturedStorePayment,
  FeaturedStorePlanConfig,
  FeaturedStorePlanKey,
  FeaturedStoreSettings,
  FeaturedStoreSubscription,
  MarketplaceStore,
} from '../types';

export const FEATURED_STORE_PLAN_KEYS: FeaturedStorePlanKey[] = ['1d', '7d', '30d'];

export const DEFAULT_FEATURED_STORE_PLANS: Record<FeaturedStorePlanKey, FeaturedStorePlanConfig> = {
  '1d': { planKey: '1d', durationDays: 1, label: '1 Day Spotlight', price: 50, enabled: true },
  '7d': { planKey: '7d', durationDays: 7, label: '7 Days (1 Week) Featured Store', price: 250, enabled: true },
  '30d': { planKey: '30d', durationDays: 30, label: '30 Days (1 Month) Featured Store', price: 800, enabled: true },
};

export const DEFAULT_FEATURED_STORE_SETTINGS: FeaturedStoreSettings = {
  settingId: 'default',
  enabled: true,
  defaultPriority: 10,
  plans: DEFAULT_FEATURED_STORE_PLANS,
  updatedByAdminUid: '',
  updatedAt: null,
};

function sanitizeFeaturedStoreId(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 110);
}

function clampString(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeFeaturedStoreSettings(
  data?: Record<string, unknown> | null
): FeaturedStoreSettings {
  if (!data) return DEFAULT_FEATURED_STORE_SETTINGS;
  const rawPlans =
    data.plans && typeof data.plans === 'object'
      ? (data.plans as Record<string, Record<string, unknown>>)
      : {};

  const plans = {} as Record<FeaturedStorePlanKey, FeaturedStorePlanConfig>;
  for (const key of FEATURED_STORE_PLAN_KEYS) {
    const def = DEFAULT_FEATURED_STORE_PLANS[key];
    const incoming = rawPlans[key] || {};
    const price = roundMoney(Number(incoming.price));
    plans[key] = {
      planKey: key,
      durationDays: def.durationDays,
      label: clampString(incoming.label, 80) || def.label,
      price: Number.isFinite(price) && price > 0 && price <= 100000 ? price : def.price,
      enabled: incoming.enabled !== false,
    };
  }

  const priority = Math.max(1, Math.min(999, Math.floor(Number(data.defaultPriority ?? 10))));
  return {
    settingId: 'default',
    enabled: data.enabled !== false,
    defaultPriority: Number.isFinite(priority) ? priority : 10,
    plans,
    updatedByAdminUid: clampString(data.updatedByAdminUid, 128),
    updatedAt: (data.updatedAt as FeaturedStoreSettings['updatedAt']) ?? null,
  };
}

export function isFeaturedStoreSubscriptionExpired(
  sub: Pick<FeaturedStoreSubscription, 'status' | 'expiresAt' | 'expiresAtMs'>,
  nowMs = Date.now()
): boolean {
  if (sub.status === 'expired' || sub.status === 'cancelled') return true;
  const expMs = getFeaturedTimestampMs(sub.expiresAt) || Number(sub.expiresAtMs || 0);
  return expMs > 0 && expMs <= nowMs;
}

export function subscribeToFeaturedStoreSettings(
  onData: (settings: FeaturedStoreSettings) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'featuredStoreSettings', 'default'),
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_FEATURED_STORE_SETTINGS);
        return;
      }
      onData(normalizeFeaturedStoreSettings(snap.data() as Record<string, unknown>));
    },
    (err) => {
      console.warn('Featured store settings subscription warning:', err);
      onData(DEFAULT_FEATURED_STORE_SETTINGS);
    }
  );
}

export function subscribeToSellerFeaturedStoreSubscriptions(
  sellerUid: string,
  onData: (items: FeaturedStoreSubscription[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'featuredStoreSubscriptions'),
    where('sellerUid', '==', sellerUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedStoreSubscription), subscriptionId: d.id }))
        .sort((a, b) => (b.purchasedAtMs || 0) - (a.purchasedAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Seller featured store subscriptions listener warning:', err);
    }
  );
}

export function subscribeToAllFeaturedStoreSubscriptionsAdmin(
  onData: (items: FeaturedStoreSubscription[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'featuredStoreSubscriptions'), limit(150)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedStoreSubscription), subscriptionId: d.id }))
        .sort((a, b) => (b.purchasedAtMs || 0) - (a.purchasedAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Admin featured store subscriptions listener warning:', err);
    }
  );
}

export function subscribeToSellerFeaturedStorePayments(
  sellerUid: string,
  onData: (items: FeaturedStorePayment[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'featuredStorePayments'),
    where('sellerUid', '==', sellerUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedStorePayment), paymentId: d.id }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Seller featured store payments listener warning:', err);
    }
  );
}

export function subscribeToAllFeaturedStorePaymentsAdmin(
  onData: (items: FeaturedStorePayment[]) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'featuredStorePayments'), limit(150)),
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedStorePayment), paymentId: d.id }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Admin featured store payments listener warning:', err);
    }
  );
}

export async function adminSaveFeaturedStoreSettings(params: {
  adminUid: string;
  enabled: boolean;
  defaultPriority: number;
  plans: Record<FeaturedStorePlanKey, FeaturedStorePlanConfig>;
}): Promise<void> {
  const cleanPlans = {} as Record<FeaturedStorePlanKey, FeaturedStorePlanConfig>;
  for (const key of FEATURED_STORE_PLAN_KEYS) {
    const p = params.plans[key];
    const price = roundMoney(Number(p.price));
    if (!Number.isFinite(price) || price <= 0 || price > 100000) {
      throw new Error(`Invalid price for ${DEFAULT_FEATURED_STORE_PLANS[key].label}. Must be ₱1 to ₱100,000.`);
    }
    cleanPlans[key] = {
      planKey: key,
      durationDays: DEFAULT_FEATURED_STORE_PLANS[key].durationDays,
      label: clampString(p.label, 80) || DEFAULT_FEATURED_STORE_PLANS[key].label,
      price,
      enabled: Boolean(p.enabled),
    };
  }

  try {
    await setDoc(doc(db, 'featuredStoreSettings', 'default'), {
      settingId: 'default',
      enabled: Boolean(params.enabled),
      defaultPriority: Math.max(1, Math.min(999, Math.floor(Number(params.defaultPriority || 10)))),
      plans: cleanPlans,
      updatedByAdminUid: clampString(params.adminUid, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'featuredStoreSettings/default');
  }
}

export interface FeaturedStorePurchaseResult {
  subscriptionId: string;
  paymentId: string;
  planKey: FeaturedStorePlanKey;
  durationDays: number;
  feePaid: number;
  previousTopUpBalance: number;
  newTopUpBalance: number;
  expiresAtMs: number;
  isRenewal: boolean;
  deduplicated: boolean;
}

const inFlightStoreAdPurchases = new Set<string>();

/**
 * Purchases or extends a Featured Store / Seller Ad strictly from the seller's Top-Up Balance.
 * Never touches withdrawable Earning Balance (`availableBalance`).
 * Suspended or inactive stores are strictly blocked.
 */
export async function sellerPurchaseFeaturedStoreAd(params: {
  store: MarketplaceStore;
  sellerName: string;
  planKey: FeaturedStorePlanKey;
  idempotencyKey?: string;
}): Promise<FeaturedStorePurchaseResult> {
  await assertOfficialLaunchModeClient('Paid Featured Store Ads');
  const { store, sellerName, planKey } = params;

  if (store.approvalStatus !== 'APPROVED' || !store.isActive) {
    throw new Error(
      'Only active approved partner stores can purchase Featured Store advertisements. Suspended or pending stores are blocked from buying promotions.'
    );
  }

  const rand = Math.random().toString(36).slice(2, 8);
  const idempotencyKey = sanitizeFeaturedStoreId(
    params.idempotencyKey || `fsad_${Date.now().toString(36)}_${rand}_${store.ownerUid.slice(0, 10)}`
  );
  const lockKey = `storead:${store.ownerUid}:${store.storeId}`;
  if (inFlightStoreAdPurchases.has(lockKey)) {
    throw new Error('Your Featured Store payment is already being processed. Please wait a moment.');
  }

  inFlightStoreAdPurchases.add(lockKey);
  try {
    const sellerUid = store.ownerUid;
    const paymentId = sanitizeFeaturedStoreId(`fspay_${idempotencyKey}`);
    const subscriptionId = sanitizeFeaturedStoreId(`fssub_${idempotencyKey}`);
    const nowMs = Date.now();

    const settingsRef = doc(db, 'featuredStoreSettings', 'default');
    const walletRef = doc(db, 'sellerWallets', sellerUid);
    const storeRef = doc(db, 'stores', store.storeId);
    const paymentRef = doc(db, 'featuredStorePayments', paymentId);
    const subRef = doc(db, 'featuredStoreSubscriptions', subscriptionId);
    const walletTxRef = doc(db, 'walletTransactions', paymentId);

    const txRes = await runTransaction(db, async (tx) => {
      const [existingPaySnap, settingsSnap, walletSnap, storeSnap] = await Promise.all([
        tx.get(paymentRef),
        tx.get(settingsRef),
        tx.get(walletRef),
        tx.get(storeRef),
      ]);

      if (existingPaySnap.exists()) {
        const prev = existingPaySnap.data() as Record<string, unknown>;
        return {
          subscriptionId: String(prev.subscriptionId || subscriptionId),
          paymentId,
          planKey: (prev.planKey || planKey) as FeaturedStorePlanKey,
          durationDays: Number(prev.durationDays) || DEFAULT_FEATURED_STORE_PLANS[planKey].durationDays,
          feePaid: roundMoney(Number(prev.amount) || 0),
          previousTopUpBalance: roundMoney(Number(prev.previousBalance) || 0),
          newTopUpBalance: roundMoney(Number(prev.newBalance) || 0),
          expiresAtMs: Number(prev.expiresAtMs) || nowMs + MS_PER_DAY,
          isRenewal: prev.paymentType === 'renewal',
          deduplicated: true,
        };
      }

      if (!storeSnap.exists()) {
        throw new Error('Store record could not be found.');
      }
      const liveStore = storeSnap.data() as Record<string, unknown>;
      if (liveStore.ownerUid !== sellerUid) {
        throw new Error('You do not own this store.');
      }
      if (liveStore.approvalStatus !== 'APPROVED' || liveStore.isActive !== true) {
        throw new Error('Only active approved partner stores can purchase Featured Store advertisements.');
      }

      const settings = settingsSnap.exists()
        ? normalizeFeaturedStoreSettings(settingsSnap.data() as Record<string, unknown>)
        : DEFAULT_FEATURED_STORE_SETTINGS;
      if (!settings.enabled) {
        throw new Error('Featured Store Ads are currently disabled by Admin.');
      }
      const plan = settings.plans[planKey];
      if (!plan || !plan.enabled) {
        throw new Error(`The ${DEFAULT_FEATURED_STORE_PLANS[planKey].label} plan is currently unavailable.`);
      }

      if (!walletSnap.exists()) {
        throw new Error(
          `Insufficient Top-Up Balance. Please Cash In or transfer funds to your Top-Up Balance (needed: ${formatPhp(plan.price)}).`
        );
      }
      const wallet = walletSnap.data() as Record<string, unknown>;
      if (wallet.walletStatus !== 'active') {
        throw new Error('Your Seller Wallet is not active. Please contact Admin.');
      }

      const fee = roundMoney(plan.price);
      const prevTopUp = roundMoney(Number(wallet.topUpBalance || 0));
      const prevPromoSpent = roundMoney(Number(wallet.totalPromoSpent || 0));
      if (prevTopUp < fee) {
        const shortfall = roundMoney(fee - prevTopUp);
        throw new Error(
          `Insufficient Top-Up Balance. You need ${formatPhp(fee)} (available Top-Up Balance: ${formatPhp(prevTopUp)}, short by ${formatPhp(shortfall)}). Note: Withdraw-only Earning Balance cannot be used unless transferred to Top-Up Balance.`
        );
      }

      const nextTopUp = roundMoney(prevTopUp - fee);
      const nextPromoSpent = roundMoney(prevPromoSpent + fee);

      const liveExpMs = Number(liveStore.featuredStoreAdExpiresAtMs || 0);
      const hasActiveCampaign = Boolean(liveStore.isFeatured && liveStore.featuredActive && liveExpMs > nowMs);
      const activatedAtMs = hasActiveCampaign ? liveExpMs : nowMs;
      const expiresAtMs = activatedAtMs + plan.durationDays * MS_PER_DAY;
      const expiresAtTs = Timestamp.fromMillis(expiresAtMs);
      const liveStoreName = clampString(liveStore.name || store.name, 100) || 'Partner Store';
      const resolvedSellerName =
        clampString(sellerName || store.ownerName || wallet.sellerName, 100) || 'Partner Seller';

      // 1. Atomic Top-Up Balance debit (NEVER touches availableBalance)
      tx.update(walletRef, {
        topUpBalance: nextTopUp,
        totalPromoSpent: nextPromoSpent,
        lastTransactionId: paymentId,
        updatedAt: serverTimestamp(),
      });

      // 2. Immutable Wallet Transaction Log
      tx.set(walletTxRef, {
        transactionId: paymentId,
        sellerUid,
        storeId: store.storeId,
        storeName: liveStoreName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: '',
        type: 'store_featured_fee',
        amount: -fee,
        grossAmount: fee,
        commissionDeduction: 0,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        status: 'completed',
        authorizedSource: 'featured_store_payment',
        authorizedByUid: sellerUid,
        description: clampString(
          `Featured Store Ad (${plan.label}) for "${liveStoreName}" paid via Top-Up Balance — ${formatPhp(fee)}.`,
          300
        ),
        payoutReference: subscriptionId,
        walletBucket: 'topup',
        sourceWallet: 'topup',
        destinationWallet: 'platform_featured',
        idempotencyKey,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      // 3. Immutable Featured Store Payment Log
      tx.set(paymentRef, {
        paymentId,
        subscriptionId,
        sellerUid,
        sellerName: resolvedSellerName,
        storeId: store.storeId,
        storeName: liveStoreName,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        paymentType: hasActiveCampaign ? 'renewal' : 'initial',
        idempotencyKey,
        amount: fee,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        walletTransactionId: paymentId,
        expiresAtMs,
        status: 'completed',
        authorizedSource: 'featured_store_payment',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      // 4. Featured Store Subscription Record
      tx.set(subRef, {
        subscriptionId,
        sellerUid,
        sellerName: resolvedSellerName,
        storeId: store.storeId,
        storeName: liveStoreName,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        amountPaid: fee,
        paymentId,
        walletTransactionId: paymentId,
        idempotencyKey,
        isRenewal: hasActiveCampaign,
        purchasedAt: serverTimestamp(),
        activatedAt: serverTimestamp(),
        expiresAt: expiresAtTs,
        purchasedAtMs: nowMs,
        activatedAtMs,
        expiresAtMs,
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 5. Activate Store Homepage Spotlight
      tx.update(storeRef, {
        isFeatured: true,
        featuredActive: true,
        featuredPriority: settings.defaultPriority || DEFAULT_FEATURED_MENU_SETTINGS.freeSlotsPerSeller * 10,
        featuredStoreAdExpiresAtMs: expiresAtMs,
        featuredStoreAdPlanKey: planKey,
        updatedAt: serverTimestamp(),
      });

      return {
        subscriptionId,
        paymentId,
        planKey,
        durationDays: plan.durationDays,
        feePaid: fee,
        previousTopUpBalance: prevTopUp,
        newTopUpBalance: nextTopUp,
        expiresAtMs,
        isRenewal: hasActiveCampaign,
        deduplicated: false,
      };
    });

    if (!txRes.deduplicated) {
      await createSellerNotification({
        notificationId: `fsad_${txRes.paymentId}`,
        recipientUid: sellerUid,
        storeId: store.storeId,
        storeName: store.name,
        type: 'store_featured_activated',
        title: `Featured Store Ad Active (${DEFAULT_FEATURED_STORE_PLANS[txRes.planKey].label})`,
        message: `"${store.name}" is now featured in the Bailen Food Hub Homepage Spotlight until ${formatFeaturedDateTime(txRes.expiresAtMs)}. Paid ${formatPhp(txRes.feePaid)} from Top-Up Balance.`,
        actionTarget: 'seller',
      });
    }

    return txRes;
  } finally {
    inFlightStoreAdPurchases.delete(lockKey);
  }
}

export async function reconcileExpiredFeaturedStoreAd(params: {
  store: MarketplaceStore;
  activeSub?: FeaturedStoreSubscription | null;
}): Promise<boolean> {
  const { store, activeSub } = params;
  const nowMs = Date.now();
  const storeExp = Number(store.featuredStoreAdExpiresAtMs || 0);
  if (!storeExp || storeExp > nowMs || (!store.isFeatured && !store.featuredActive)) {
    return false;
  }

  try {
    await runTransaction(db, async (tx) => {
      const storeRef = doc(db, 'stores', store.storeId);
      const storeSnap = await tx.get(storeRef);
      if (!storeSnap.exists()) return;
      const liveExp = Number(storeSnap.data().featuredStoreAdExpiresAtMs || 0);
      if (!liveExp || liveExp > nowMs) return;

      tx.update(storeRef, {
        isFeatured: false,
        featuredActive: false,
        updatedAt: serverTimestamp(),
      });

      if (activeSub && activeSub.status === 'active') {
        tx.update(doc(db, 'featuredStoreSubscriptions', activeSub.subscriptionId), {
          status: 'expired',
          updatedAt: serverTimestamp(),
        });
      }
    });

    await createSellerNotification({
      notificationId: `fsexp_${store.storeId}_${storeExp}`,
      recipientUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'store_featured_expired',
      title: `Featured Store Ad Expired (${store.name})`,
      message: `Your Featured Store spotlight period for "${store.name}" has ended. Renew anytime using your Top-Up Balance in Featured Menu & Ads.`,
      actionTarget: 'seller',
    });
    return true;
  } catch (err) {
    console.warn('Featured store expiry reconcile note:', err);
    return false;
  }
}
