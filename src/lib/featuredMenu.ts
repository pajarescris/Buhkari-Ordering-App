import {
  Timestamp,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { assertOfficialLaunchModeClient } from './launchMode';
import { getWalletTimestampMs } from './sellerWallet';
import type {
  FeaturedDishListing,
  FeaturedDishStatus,
  FeaturedDishSubscription,
  FeaturedDurationPlansMap,
  FeaturedMenuPayment,
  FeaturedMenuSettings,
  FeaturedPlanKey,
  MarketplaceStore,
  VendorProduct,
} from '../types';

export const FEATURED_PLAN_KEYS: FeaturedPlanKey[] = ['1d', '3d', '7d', '14d', '15d', '30d'];
export const MS_PER_DAY = 24 * 60 * 60 * 1000;
export const MS_24_HOURS = 24 * 60 * 60 * 1000;
export const MS_1_HOUR = 60 * 60 * 1000;

export const DEFAULT_FEATURED_PLANS: FeaturedDurationPlansMap = {
  '1d': { planKey: '1d', durationDays: 1, label: '1 Day', price: 20, enabled: true },
  '3d': { planKey: '3d', durationDays: 3, label: '3 Days', price: 50, enabled: true },
  '7d': { planKey: '7d', durationDays: 7, label: '7 Days', price: 100, enabled: true },
  '14d': { planKey: '14d', durationDays: 14, label: '14 Days', price: 180, enabled: true },
  '15d': { planKey: '15d', durationDays: 15, label: '15 Days', price: 190, enabled: true },
  '30d': { planKey: '30d', durationDays: 30, label: '30 Days (1 Month)', price: 350, enabled: true },
};

export const DEFAULT_FEATURED_MENU_SETTINGS: FeaturedMenuSettings = {
  settingId: 'default',
  freeSlotsPerSeller: 1,
  paidSlotPrice: 20,
  paidSlotsEnabled: true,
  maxPaidFeaturedPerSeller: 5,
  maxFeaturedPerSeller: 6,
  plans: DEFAULT_FEATURED_PLANS,
  updatedByAdminUid: '',
  updatedAt: null,
};

export function roundMoney(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  return Math.round(amount * 100) / 100;
}

export function formatPhp(amount: number): string {
  const n = roundMoney(Number(amount) || 0);
  return `₱${n.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function getFeaturedTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (value instanceof Timestamp) return value.toMillis();
  if (typeof value === 'object' && value !== null && 'toMillis' in value) {
    const fn = (value as { toMillis?: () => number }).toMillis;
    if (typeof fn === 'function') return fn();
  }
  return getWalletTimestampMs(value as Parameters<typeof getWalletTimestampMs>[0]);
}

export function formatFeaturedDateTime(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '—';
  try {
    return new Intl.DateTimeFormat('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

export function formatRemainingCountdown(expiresAtMs: number, nowMs = Date.now()): string {
  if (!expiresAtMs || !Number.isFinite(expiresAtMs)) return 'Active';
  const diff = expiresAtMs - nowMs;
  if (diff <= 0) return 'Expired';
  const totalMinutes = Math.floor(diff / 60000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const mins = totalMinutes % 60;
  if (days >= 1) {
    return `${days}d ${hours}h left`;
  }
  if (hours >= 1) {
    return `${hours}h ${mins}m left`;
  }
  return `${Math.max(1, mins)}m left`;
}

export type FeaturedDisplayBadgeStatus =
  | 'FREE'
  | 'ACTIVE'
  | 'EXPIRING SOON'
  | 'EXPIRED'
  | 'RENEWED';

export function getListingExpiresAtMs(listing: FeaturedDishListing): number {
  return getFeaturedTimestampMs(listing.expiresAt) || Number(listing.expiresAtMs) || 0;
}

export function getSubscriptionExpiresAtMs(sub: FeaturedDishSubscription): number {
  return getFeaturedTimestampMs(sub.expiresAt) || Number(sub.expiresAtMs) || 0;
}

export function isListingCurrentlyExpired(listing: FeaturedDishListing, nowMs = Date.now()): boolean {
  if (listing.slotType === 'free') return false;
  if (listing.subscriptionStatus === 'expired') return true;
  const expMs = getListingExpiresAtMs(listing);
  return expMs > 0 && expMs <= nowMs;
}

export function getEffectiveFeaturedListingStatus(
  listing: FeaturedDishListing,
  nowMs = Date.now()
): FeaturedDisplayBadgeStatus {
  if (listing.slotType === 'free') return 'FREE';
  if (isListingCurrentlyExpired(listing, nowMs)) return 'EXPIRED';
  const expMs = getListingExpiresAtMs(listing);
  if (expMs > 0 && expMs - nowMs <= MS_24_HOURS) return 'EXPIRING SOON';
  if (listing.subscriptionStatus === 'renewed' || listing.isRenewed) return 'RENEWED';
  return 'ACTIVE';
}

export function getEffectiveSubscriptionDisplayStatus(
  sub: FeaturedDishSubscription,
  nowMs = Date.now()
): 'ACTIVE' | 'EXPIRING SOON' | 'EXPIRED' | 'RENEWED' {
  if (sub.status === 'renewed') return 'RENEWED';
  const expMs = getSubscriptionExpiresAtMs(sub);
  if (sub.status === 'expired' || (expMs > 0 && expMs <= nowMs)) return 'EXPIRED';
  if (expMs > 0 && expMs - nowMs <= MS_24_HOURS) return 'EXPIRING SOON';
  return 'ACTIVE';
}

const inFlightFeaturedPurchases = new Set<string>();

function sanitizeId(raw: string): string {
  return raw
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 110);
}

export function generateFeaturedIdempotencyKey(sellerUid: string, kind: 'buy' | 'ren' = 'buy'): string {
  const shortUid = sanitizeId(sellerUid).slice(0, 10);
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return sanitizeId(`${kind}_${ts}_${rand}_${shortUid}`);
}

function makeAuditLogId(prefix: string, refId: string): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 6);
  return sanitizeId(`${prefix}_${refId.slice(0, 24)}_${ts}_${rand}`);
}

function clampString(val: unknown, maxLen: number): string {
  return String(val ?? '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeFeaturedMenuSettings(
  data?: Record<string, unknown> | null
): FeaturedMenuSettings {
  if (!data) return DEFAULT_FEATURED_MENU_SETTINGS;

  const rawPlans = (data.plans && typeof data.plans === 'object'
    ? data.plans
    : {}) as Record<string, Record<string, unknown>>;

  const plans = {} as FeaturedDurationPlansMap;
  for (const key of FEATURED_PLAN_KEYS) {
    const def = DEFAULT_FEATURED_PLANS[key];
    const incoming = rawPlans[key] || {};
    const price = roundMoney(Number(incoming.price));
    plans[key] = {
      planKey: key,
      durationDays: def.durationDays,
      label: def.label,
      price: Number.isFinite(price) && price > 0 && price <= 100000 ? price : def.price,
      enabled: incoming.enabled !== false,
    };
  }

  const maxPaidRaw = Math.floor(Number(data.maxPaidFeaturedPerSeller));
  const maxFeaturedRaw = Math.floor(Number(data.maxFeaturedPerSeller));
  const maxPaidFeaturedPerSeller =
    Number.isFinite(maxPaidRaw) && maxPaidRaw >= 0 && maxPaidRaw <= 50
      ? maxPaidRaw
      : Number.isFinite(maxFeaturedRaw) && maxFeaturedRaw >= 1
      ? Math.max(0, Math.min(50, maxFeaturedRaw - 1))
      : DEFAULT_FEATURED_MENU_SETTINGS.maxPaidFeaturedPerSeller;

  const enabledPrices = FEATURED_PLAN_KEYS.map((k) => plans[k])
    .filter((p) => p.enabled)
    .map((p) => p.price);
  const fallbackLowest =
    enabledPrices.length > 0 ? Math.min(...enabledPrices) : DEFAULT_FEATURED_MENU_SETTINGS.paidSlotPrice;

  const paidSlotPrice = roundMoney(Number(data.paidSlotPrice));
  return {
    settingId: 'default',
    freeSlotsPerSeller: 1,
    paidSlotPrice:
      Number.isFinite(paidSlotPrice) && paidSlotPrice > 0
        ? Math.min(100000, paidSlotPrice)
        : fallbackLowest,
    paidSlotsEnabled: data.paidSlotsEnabled !== false,
    maxPaidFeaturedPerSeller,
    maxFeaturedPerSeller: Math.min(50, 1 + maxPaidFeaturedPerSeller),
    plans,
    updatedByAdminUid: clampString(data.updatedByAdminUid, 128),
    updatedAt: (data.updatedAt as FeaturedMenuSettings['updatedAt']) ?? null,
  };
}

/**
 * Generates clean, deterministic display transaction IDs (TXN-000001, TXN-000002, ...)
 * ordered chronologically while preserving underlying Firestore document references.
 */
export function buildCleanFeaturedPaymentIdMap(
  payments: FeaturedMenuPayment[]
): Map<string, string> {
  const sorted = [...payments].sort((a, b) => {
    const diff =
      getFeaturedTimestampMs(a.createdAt || a.createdAtMs) -
      getFeaturedTimestampMs(b.createdAt || b.createdAtMs);
    if (diff !== 0) return diff;
    return a.paymentId.localeCompare(b.paymentId);
  });
  const map = new Map<string, string>();
  sorted.forEach((p, idx) => {
    map.set(p.paymentId, `TXN-${String(idx + 1).padStart(6, '0')}`);
  });
  return map;
}

export function buildCleanSubscriptionIdMap(
  subs: FeaturedDishSubscription[]
): Map<string, string> {
  const sorted = [...subs].sort((a, b) => {
    const diff =
      getFeaturedTimestampMs(a.purchasedAt || a.purchasedAtMs) -
      getFeaturedTimestampMs(b.purchasedAt || b.purchasedAtMs);
    if (diff !== 0) return diff;
    return a.subscriptionId.localeCompare(b.subscriptionId);
  });
  const map = new Map<string, string>();
  sorted.forEach((s, idx) => {
    map.set(s.subscriptionId, `SUB-${String(idx + 1).padStart(6, '0')}`);
  });
  return map;
}

// ============================================================================
// REAL-TIME SUBSCRIPTIONS
// ============================================================================

export function subscribeToFeaturedMenuSettings(
  onData: (settings: FeaturedMenuSettings) => void
): Unsubscribe {
  const ref = doc(db, 'featuredMenuSettings', 'default');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onData(DEFAULT_FEATURED_MENU_SETTINGS);
        return;
      }
      onData(normalizeFeaturedMenuSettings(snap.data() as Record<string, unknown>));
    },
    (err) => {
      console.warn('Featured menu settings subscription warning:', err);
      onData(DEFAULT_FEATURED_MENU_SETTINGS);
    }
  );
}

export function subscribeToAllFeaturedDishes(
  onData: (items: FeaturedDishListing[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'featuredDishes');
  return onSnapshot(
    colRef,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedDishListing), featuredId: d.id }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.error('Featured dishes subscription error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerFeaturedDishes(
  sellerUid: string,
  onData: (items: FeaturedDishListing[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'featuredDishes'), where('sellerUid', '==', sellerUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedDishListing), featuredId: d.id }))
        .sort((a, b) => {
          if (a.slotType !== b.slotType) return a.slotType === 'free' ? -1 : 1;
          return (b.createdAtMs || 0) - (a.createdAtMs || 0);
        });
      onData(list);
    },
    (err) => {
      console.error('Seller featured dishes subscription error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerFeaturedSubscriptions(
  sellerUid: string,
  onData: (subs: FeaturedDishSubscription[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'featuredDishSubscriptions'), where('sellerUid', '==', sellerUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedDishSubscription), subscriptionId: d.id }))
        .sort((a, b) => (b.purchasedAtMs || 0) - (a.purchasedAtMs || 0));
      onData(list);
    },
    (err) => {
      console.error('Seller featured subscriptions error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllFeaturedSubscriptions(
  onData: (subs: FeaturedDishSubscription[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'featuredDishSubscriptions');
  return onSnapshot(
    colRef,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedDishSubscription), subscriptionId: d.id }))
        .sort((a, b) => (b.purchasedAtMs || 0) - (a.purchasedAtMs || 0));
      onData(list);
    },
    (err) => {
      console.error('All featured subscriptions error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerFeaturedMenuPayments(
  sellerUid: string,
  onData: (payments: FeaturedMenuPayment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'featuredMenuPayments'), where('sellerUid', '==', sellerUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedMenuPayment), paymentId: d.id }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.error('Seller featured payments subscription error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllFeaturedMenuPayments(
  onData: (payments: FeaturedMenuPayment[]) => void,
  onError?: (err: Error) => void
): Unsubscribe {
  const colRef = collection(db, 'featuredMenuPayments');
  return onSnapshot(
    colRef,
    (snap) => {
      const list = snap.docs
        .map((d) => ({ ...(d.data() as FeaturedMenuPayment), paymentId: d.id }))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.error('All featured payments subscription error:', err);
      onError?.(err);
    }
  );
}

// ============================================================================
// CLIENT-SIDE DETERMINISTIC FEATURED SELLER NOTIFICATION HELPER
// ============================================================================

async function createFeaturedSellerNotificationOnce(params: {
  notificationId: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  featuredId: string;
  type:
    | 'featured_activated'
    | 'featured_expiring_24h'
    | 'featured_expiring_1h'
    | 'featured_expired'
    | 'featured_renewed';
  title: string;
  message: string;
}): Promise<void> {
  const cleanId = sanitizeId(params.notificationId);
  try {
    await setDoc(doc(db, 'notifications', cleanId), {
      notificationId: cleanId,
      recipientUid: params.sellerUid,
      storeId: clampString(params.storeId, 128),
      storeName: clampString(params.storeName, 100) || 'Partner Store',
      type: params.type,
      title: clampString(params.title, 140),
      message: clampString(params.message, 600),
      relatedOrderId: clampString(params.featuredId, 128),
      orderNumber: '',
      actionTarget: 'featured_menu',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal: if already created by Cloud Function or prior check, rules prevent overwrite
  }
}

// ============================================================================
// SELLER ACTIONS: FREE SLOT, PAID PURCHASE, RENEWAL, EXPIRATION RECONCILIATION
// ============================================================================

/**
 * Sets or replaces the seller's permanent 1 FREE Featured Dish slot (₱0.00, never expires).
 */
export async function sellerSetFreeFeaturedDish(params: {
  store: MarketplaceStore;
  product: VendorProduct;
  existingSellerFeatured: FeaturedDishListing[];
}): Promise<FeaturedDishListing> {
  const { store, product, existingSellerFeatured } = params;
  if (store.approvalStatus !== 'APPROVED' || !store.isActive) {
    throw new Error('Only approved and active partner stores can manage Featured Menu dishes.');
  }
  if (
    product.storeId !== store.storeId ||
    (product.ownerUid && product.ownerUid !== store.ownerUid)
  ) {
    throw new Error('You can only feature dishes that belong to your own store menu.');
  }

  // Prevent featuring a dish in the free slot if it already has an active paid slot
  const alreadyPaid = existingSellerFeatured.find(
    (item) =>
      item.slotType === 'paid' &&
      item.productId === product.id &&
      item.status !== 'removed' &&
      !isListingCurrentlyExpired(item)
  );
  if (alreadyPaid) {
    throw new Error('This dish already has an active paid featured subscription.');
  }

  const featuredId = sanitizeId(`free_${store.ownerUid}`);
  const ref = doc(db, 'featuredDishes', featuredId);
  const nowMs = Date.now();

  const payload = {
    featuredId,
    sellerUid: store.ownerUid,
    storeId: store.storeId,
    storeName: clampString(store.name, 100) || 'Partner Store',
    productId: product.id,
    dishName: clampString(product.name, 120) || 'Featured Dish',
    category: clampString(product.category, 80) || 'Menu',
    ...(product.categoryId ? { categoryId: clampString(product.categoryId, 128) } : {}),
    description: clampString(product.description, 500),
    price: roundMoney(Number(product.price) || 0),
    servingSize: clampString(product.servingSize, 80),
    imageUrl: clampString(product.imageUrl, 2000),
    isAvailable: product.isAvailable !== false,
    slotType: 'free' as const,
    status: 'approved' as const,
    feePaid: 0,
    paymentId: '',
    activeSubscriptionId: '',
    planKey: '' as const,
    durationDays: 0,
    planLabel: 'Permanent Free Slot',
    subscriptionStatus: 'free' as const,
    purchasedAtMs: 0,
    activatedAtMs: 0,
    expiresAt: null,
    expiresAtMs: 0,
    isRenewed: false,
    renewalCount: 0,
    moderationReason: '',
    moderatedByAdminUid: '',
    updatedAt: serverTimestamp(),
  };

  try {
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      const existingData = existingSnap.data() as Record<string, unknown>;
      if (existingData.status === 'suspended') {
        throw new Error(
          'Your permanent Free Featured Dish slot is currently suspended by Admin. Please contact Admin to restore it.'
        );
      }
      const existingCreatedAt = existingData.createdAt;
      const existingCreatedAtMs = Number(existingData.createdAtMs) || nowMs;
      const canUpdateInPlace =
        (existingData.status === 'approved' || existingData.status === 'removed') &&
        existingData.slotType === 'free' &&
        existingData.sellerUid === store.ownerUid &&
        existingData.storeId === store.storeId &&
        Boolean(existingCreatedAt);

      if (canUpdateInPlace) {
        await updateDoc(ref, {
          ...payload,
          createdAtMs: existingCreatedAtMs,
        });
        return {
          ...payload,
          createdAt: (existingCreatedAt as FeaturedDishListing['createdAt']) ?? null,
          updatedAt: null,
          createdAtMs: existingCreatedAtMs,
        };
      }

      await deleteDoc(ref);
    }

    await setDoc(ref, {
      ...payload,
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });
    return {
      ...payload,
      createdAt: null,
      updatedAt: null,
      createdAtMs: nowMs,
    };
  } catch (err) {
    if (err instanceof Error && err.message.includes('suspended by Admin')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `featuredDishes/${featuredId}`);
  }
}

export interface PaidFeaturedPurchaseResult {
  featuredId: string;
  subscriptionId: string;
  paymentId: string;
  planKey: FeaturedPlanKey;
  durationDays: number;
  feePaid: number;
  previousBalance: number;
  newBalance: number;
  expiresAtMs: number;
  extendedExisting?: boolean;
  deduplicated?: boolean;
}

/**
 * Purchases an independent Paid Featured Dish duration subscription using the Seller's Wallet.
 */
export async function sellerPurchasePaidFeaturedDish(params: {
  store: MarketplaceStore;
  sellerName: string;
  product: VendorProduct;
  planKey: FeaturedPlanKey;
  idempotencyKey?: string;
  existingSellerFeatured: FeaturedDishListing[];
}): Promise<PaidFeaturedPurchaseResult> {
  await assertOfficialLaunchModeClient('Paid Featured Dish purchases');
  const { store, sellerName, product, planKey, existingSellerFeatured } = params;
  const idempotencyKey = sanitizeId(
    params.idempotencyKey || generateFeaturedIdempotencyKey(store.ownerUid, 'buy')
  );
  const lockKey = `buy:${store.ownerUid}:${product.id}`;

  if (inFlightFeaturedPurchases.has(lockKey)) {
    throw new Error('Payment is already being processed for this dish. Please wait a moment.');
  }

  if (store.approvalStatus !== 'APPROVED' || !store.isActive) {
    throw new Error('Only approved and active partner stores can purchase Featured Menu plans.');
  }
  if (
    product.storeId !== store.storeId ||
    (product.ownerUid && product.ownerUid !== store.ownerUid)
  ) {
    throw new Error('You can only feature dishes that belong to your own store menu.');
  }

  inFlightFeaturedPurchases.add(lockKey);
  try {
    // Hardened Atomic Firestore Transaction (enforced end-to-end by firestore.rules)
    const sellerUid = store.ownerUid;
    const featuredId = sanitizeId(`paid_${sellerUid}_${product.id}`);
    const freeFeaturedId = sanitizeId(`free_${sellerUid}`);
    const paymentId = sanitizeId(`fmpay_${idempotencyKey}`);
    const subscriptionId = sanitizeId(`fmsub_${idempotencyKey}`);
    const nowMs = Date.now();

    const settingsRef = doc(db, 'featuredMenuSettings', 'default');
    const walletRef = doc(db, 'sellerWallets', sellerUid);
    const productRef = doc(db, 'products', product.id);
    const freeRef = doc(db, 'featuredDishes', freeFeaturedId);
    const paidRef = doc(db, 'featuredDishes', featuredId);
    const walletTxRef = doc(db, 'walletTransactions', paymentId);
    const paymentRef = doc(db, 'featuredMenuPayments', paymentId);
    const subRef = doc(db, 'featuredDishSubscriptions', subscriptionId);

    const activePaidCountExcludingThis = existingSellerFeatured.filter(
      (item) =>
        item.slotType === 'paid' &&
        item.status !== 'removed' &&
        item.productId !== product.id &&
        !isListingCurrentlyExpired(item, nowMs)
    ).length;

    const txResult = await runTransaction(db, async (tx) => {
      const [existingPaySnap, settingsSnap, walletSnap, productSnap, freeSnap, paidSnap] =
        await Promise.all([
          tx.get(paymentRef),
          tx.get(settingsRef),
          tx.get(walletRef),
          tx.get(productRef),
          tx.get(freeRef),
          tx.get(paidRef),
        ]);

      if (existingPaySnap.exists()) {
        const existingPay = existingPaySnap.data() as Record<string, unknown>;
        const existingDays =
          Number(existingPay.durationDays) || DEFAULT_FEATURED_PLANS[planKey].durationDays;
        return {
          featuredId,
          subscriptionId: String(existingPay.subscriptionId || subscriptionId),
          paymentId,
          planKey: (existingPay.planKey || planKey) as FeaturedPlanKey,
          durationDays: existingDays,
          feePaid: roundMoney(Number(existingPay.amount) || 0),
          previousBalance: roundMoney(Number(existingPay.previousBalance) || 0),
          newBalance: roundMoney(Number(existingPay.newBalance) || 0),
          expiresAtMs:
            Number(existingPay.expiresAtMs) ||
            (Number(existingPay.createdAtMs) || nowMs) + existingDays * MS_PER_DAY,
          storeName: clampString(existingPay.storeName || store.name, 100),
          dishName: clampString(existingPay.dishName || product.name, 120),
          deduplicated: true,
        };
      }

      const settings = settingsSnap.exists()
        ? normalizeFeaturedMenuSettings(settingsSnap.data() as Record<string, unknown>)
        : DEFAULT_FEATURED_MENU_SETTINGS;
      const plan = settings.plans[planKey];

      if (!settings.paidSlotsEnabled) {
        throw new Error(
          'Paid featured dish plans are currently disabled by Admin. You can still use your permanent free slot.'
        );
      }
      if (!plan || !plan.enabled) {
        throw new Error(`The ${DEFAULT_FEATURED_PLANS[planKey].label} plan is currently disabled by Admin.`);
      }

      if (!productSnap.exists()) {
        throw new Error('This dish no longer exists in your Food Menu.');
      }
      const liveProd = productSnap.data() as Record<string, unknown>;
      if (
        liveProd.storeId !== store.storeId ||
        (liveProd.ownerUid && liveProd.ownerUid !== sellerUid)
      ) {
        throw new Error('You do not own this dish.');
      }

      if (
        freeSnap.exists() &&
        freeSnap.data()?.status === 'approved' &&
        freeSnap.data()?.productId === product.id
      ) {
        throw new Error('This dish is already featured in your permanent FREE slot.');
      }

      let reuseExistingPaidDoc = false;
      if (paidSnap.exists()) {
        const existingPaid = paidSnap.data() as Record<string, unknown>;
        if (existingPaid.status === 'suspended') {
          throw new Error(
            'This dish\'s paid featured slot is currently suspended by Admin. Please contact Admin.'
          );
        }
        const existingExpMs =
          getFeaturedTimestampMs(existingPaid.expiresAt) || Number(existingPaid.expiresAtMs) || 0;
        const isExistingStillActive =
          existingPaid.status === 'approved' &&
          existingPaid.subscriptionStatus !== 'expired' &&
          (existingExpMs === 0 || existingExpMs > nowMs);
        if (isExistingStillActive) {
          throw new Error(
            'This dish already has an active paid featured listing. Use the Renew button to extend it.'
          );
        }
        reuseExistingPaidDoc = true;
      }

      if (activePaidCountExcludingThis + 1 > settings.maxPaidFeaturedPerSeller) {
        throw new Error(
          `You have reached the maximum of ${settings.maxPaidFeaturedPerSeller} active paid featured dishes per store.`
        );
      }

      if (!walletSnap.exists()) {
        throw new Error(
          `Insufficient Top-Up Balance. Top-Up Balance is ₱0.00, while ${plan.label} costs ${formatPhp(plan.price)}. Please Cash In or transfer from your Earning Balance.`
        );
      }

      const wallet = walletSnap.data() as Record<string, unknown>;
      if (wallet.walletStatus !== 'active') {
        throw new Error(
          'Your Seller Wallet is currently suspended or inactive. Contact Admin before purchasing featured plans.'
        );
      }

      const fee = roundMoney(plan.price);
      const prevTopUp = roundMoney(Number(wallet.topUpBalance) || 0);
      const prevPromoSpent = roundMoney(Number(wallet.totalPromoSpent) || 0);
      if (prevTopUp < fee) {
        const shortfall = roundMoney(fee - prevTopUp);
        throw new Error(
          `Insufficient Top-Up Balance. You need ${formatPhp(fee)} (Top-Up Balance: ${formatPhp(prevTopUp)}, short by ${formatPhp(shortfall)}). Please Cash In or transfer from your Earning Balance.`
        );
      }

      const nextTopUp = roundMoney(prevTopUp - fee);
      const nextPromoSpent = roundMoney(prevPromoSpent + fee);
      const liveDishName = clampString(liveProd.name || product.name, 120) || 'Featured Dish';
      const liveStoreName = clampString(store.name, 100) || 'Partner Store';
      const resolvedSellerName =
        clampString(sellerName || store.ownerName || wallet.sellerName, 100) || 'Partner Seller';
      const expiresAtMs = nowMs + plan.durationDays * MS_PER_DAY;
      const expiresAtTs = Timestamp.fromMillis(expiresAtMs);

      // 1. Atomic Seller Top-Up Balance Deduction (NEVER touches Earning Balance)
      tx.update(walletRef, {
        topUpBalance: nextTopUp,
        totalPromoSpent: nextPromoSpent,
        lastTransactionId: paymentId,
        updatedAt: serverTimestamp(),
      });

      // 2. Immutable Wallet Transaction Record
      tx.set(walletTxRef, {
        transactionId: paymentId,
        sellerUid,
        storeId: store.storeId,
        storeName: liveStoreName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: '',
        type: 'featured_menu_fee',
        amount: -fee,
        grossAmount: fee,
        commissionDeduction: 0,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        status: 'completed',
        authorizedSource: 'featured_menu_payment',
        authorizedByUid: sellerUid,
        description: clampString(
          `Featured Menu (${plan.label}) for "${liveDishName}" paid via Top-Up Balance — ${formatPhp(fee)}.`,
          300
        ),
        payoutReference: clampString(featuredId, 120),
        walletBucket: 'topup',
        sourceWallet: 'topup',
        destinationWallet: 'platform_featured',
        idempotencyKey,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      // 3. Immutable Featured Menu Payment History Record (matches isValidFeaturedMenuPayment)
      tx.set(paymentRef, {
        paymentId,
        featuredId,
        subscriptionId,
        sellerUid,
        sellerName: resolvedSellerName,
        storeId: store.storeId,
        storeName: liveStoreName,
        productId: product.id,
        dishName: liveDishName,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        paymentType: 'initial',
        idempotencyKey,
        amount: fee,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        walletTransactionId: paymentId,
        status: 'completed',
        authorizedSource: 'featured_menu_payment',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      // 4. Independent Per-Dish Subscription Record
      tx.set(subRef, {
        subscriptionId,
        featuredId,
        sellerUid,
        sellerName: resolvedSellerName,
        storeId: store.storeId,
        storeName: liveStoreName,
        productId: product.id,
        dishName: liveDishName,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        amountPaid: fee,
        paymentId,
        walletTransactionId: paymentId,
        idempotencyKey,
        isRenewal: false,
        previousSubscriptionId: '',
        purchasedAt: serverTimestamp(),
        activatedAt: serverTimestamp(),
        expiresAt: expiresAtTs,
        purchasedAtMs: nowMs,
        activatedAtMs: nowMs,
        expiresAtMs,
        status: 'active',
        notified24hSent: false,
        notified1hSent: false,
        notifiedExpiredSent: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 5. Paid Featured Dish Listing (create new or cleanly reactivate removed/expired doc)
      const paidDocFields = {
        storeName: liveStoreName,
        dishName: liveDishName,
        category: clampString(liveProd.category || product.category, 80) || 'Menu',
        ...(liveProd.categoryId || product.categoryId
          ? { categoryId: clampString(liveProd.categoryId || product.categoryId, 128) }
          : {}),
        description: clampString(liveProd.description ?? product.description, 500),
        price: roundMoney(Number(liveProd.price ?? product.price) || 0),
        servingSize: clampString(liveProd.servingSize ?? product.servingSize, 80),
        imageUrl: clampString(liveProd.imageUrl ?? product.imageUrl, 2000),
        isAvailable: liveProd.isAvailable !== false,
        status: 'approved',
        feePaid: fee,
        paymentId,
        activeSubscriptionId: subscriptionId,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        subscriptionStatus: 'active',
        purchasedAtMs: nowMs,
        activatedAtMs: nowMs,
        expiresAt: expiresAtTs,
        expiresAtMs,
        isRenewed: false,
        renewalCount: 0,
        moderationReason: '',
        moderatedByAdminUid: '',
        updatedAt: serverTimestamp(),
      };

      if (reuseExistingPaidDoc) {
        tx.update(paidRef, paidDocFields);
      } else {
        tx.set(paidRef, {
          featuredId,
          sellerUid,
          storeId: store.storeId,
          productId: product.id,
          slotType: 'paid',
          ...paidDocFields,
          createdAt: serverTimestamp(),
          createdAtMs: nowMs,
        });
      }

      return {
        featuredId,
        subscriptionId,
        paymentId,
        planKey,
        durationDays: plan.durationDays,
        feePaid: fee,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        expiresAtMs,
        storeName: liveStoreName,
        dishName: liveDishName,
        deduplicated: false,
      };
    });

    if (!txResult.deduplicated) {
      await createFeaturedSellerNotificationOnce({
        notificationId: `fmsub_act_${txResult.paymentId}`,
        sellerUid,
        storeId: store.storeId,
        storeName: txResult.storeName,
        featuredId: txResult.featuredId,
        type: 'featured_activated',
        title: `Featured Dish Active (${DEFAULT_FEATURED_PLANS[txResult.planKey].label})`,
        message: `"${txResult.dishName}" is now featured on the Bailen Food Hub Customer Menu until ${formatFeaturedDateTime(txResult.expiresAtMs)}.`,
      });
    }

    return txResult;
  } finally {
    inFlightFeaturedPurchases.delete(lockKey);
  }
}

/**
 * Renews an active, expiring, or expired paid Featured Dish subscription.
 * - Renewing BEFORE expiration extends from the existing expiration date.
 * - Renewing AFTER expiration starts fresh from the renewal timestamp.
 * - Preserves all historical subscription & payment records.
 */
export async function sellerRenewFeaturedDish(params: {
  store: MarketplaceStore;
  sellerName: string;
  listing: FeaturedDishListing;
  product?: VendorProduct | null;
  planKey: FeaturedPlanKey;
  idempotencyKey?: string;
  existingSellerFeatured: FeaturedDishListing[];
}): Promise<PaidFeaturedPurchaseResult> {
  await assertOfficialLaunchModeClient('Paid Featured Dish renewals');
  const { store, sellerName, listing, product, planKey, existingSellerFeatured } = params;
  if (listing.slotType !== 'paid') {
    throw new Error('The permanent FREE Featured Dish does not expire and cannot be converted into a paid slot.');
  }
  const idempotencyKey = sanitizeId(
    params.idempotencyKey || generateFeaturedIdempotencyKey(store.ownerUid, 'ren')
  );
  const lockKey = `ren:${store.ownerUid}:${listing.productId}`;

  if (inFlightFeaturedPurchases.has(lockKey)) {
    throw new Error('Renewal payment is already being processed for this dish. Please wait a moment.');
  }
  if (store.approvalStatus !== 'APPROVED' || !store.isActive) {
    throw new Error('Only approved and active partner stores can renew Featured Menu plans.');
  }

  inFlightFeaturedPurchases.add(lockKey);
  try {
    // Hardened Atomic Firestore Transaction (enforced end-to-end by firestore.rules)
    const sellerUid = store.ownerUid;
    const featuredId = sanitizeId(`paid_${sellerUid}_${listing.productId}`);
    const paymentId = sanitizeId(`fmpay_${idempotencyKey}`);
    const subscriptionId = sanitizeId(`fmsub_${idempotencyKey}`);
    const nowMs = Date.now();

    const settingsRef = doc(db, 'featuredMenuSettings', 'default');
    const walletRef = doc(db, 'sellerWallets', sellerUid);
    const productRef = doc(db, 'products', listing.productId);
    const paidRef = doc(db, 'featuredDishes', featuredId);
    const walletTxRef = doc(db, 'walletTransactions', paymentId);
    const paymentRef = doc(db, 'featuredMenuPayments', paymentId);
    const subRef = doc(db, 'featuredDishSubscriptions', subscriptionId);

    const otherActivePaidCount = existingSellerFeatured.filter(
      (item) =>
        item.featuredId !== featuredId &&
        item.slotType === 'paid' &&
        item.status !== 'removed' &&
        !isListingCurrentlyExpired(item, nowMs)
    ).length;

    const txResult = await runTransaction(db, async (tx) => {
      const [existingPaySnap, settingsSnap, walletSnap, productSnap, paidSnap] = await Promise.all([
        tx.get(paymentRef),
        tx.get(settingsRef),
        tx.get(walletRef),
        tx.get(productRef),
        tx.get(paidRef),
      ]);

      if (existingPaySnap.exists()) {
        const existingPay = existingPaySnap.data() as Record<string, unknown>;
        const existingDays =
          Number(existingPay.durationDays) || DEFAULT_FEATURED_PLANS[planKey].durationDays;
        return {
          featuredId,
          subscriptionId: String(existingPay.subscriptionId || subscriptionId),
          paymentId,
          planKey: (existingPay.planKey || planKey) as FeaturedPlanKey,
          durationDays: existingDays,
          feePaid: roundMoney(Number(existingPay.amount) || 0),
          previousBalance: roundMoney(Number(existingPay.previousBalance) || 0),
          newBalance: roundMoney(Number(existingPay.newBalance) || 0),
          expiresAtMs:
            Number(existingPay.expiresAtMs) ||
            (Number(existingPay.createdAtMs) || nowMs) + existingDays * MS_PER_DAY,
          extendedExisting: Boolean(existingPay.extendedExisting),
          storeName: clampString(existingPay.storeName || store.name, 100),
          dishName: clampString(existingPay.dishName || listing.dishName, 120),
          deduplicated: true,
        };
      }

      if (!paidSnap.exists()) {
        throw new Error('This paid featured dish listing no longer exists.');
      }
      const existingPaid = paidSnap.data() as Record<string, unknown>;

      if (!productSnap.exists()) {
        throw new Error('This dish no longer exists in your Food Menu.');
      }
      const liveProd = productSnap.data() as Record<string, unknown>;
      if (
        liveProd.storeId !== store.storeId ||
        (liveProd.ownerUid && liveProd.ownerUid !== sellerUid)
      ) {
        throw new Error('You do not own this dish.');
      }

      const settings = settingsSnap.exists()
        ? normalizeFeaturedMenuSettings(settingsSnap.data() as Record<string, unknown>)
        : DEFAULT_FEATURED_MENU_SETTINGS;
      const plan = settings.plans[planKey];

      if (!settings.paidSlotsEnabled) {
        throw new Error('Paid featured dish plans are currently disabled by Admin.');
      }
      if (!plan || !plan.enabled) {
        throw new Error(`The ${DEFAULT_FEATURED_PLANS[planKey].label} plan is currently disabled by Admin.`);
      }

      const prevSubId = clampString(existingPaid.activeSubscriptionId, 128);
      const prevSubRef = prevSubId ? doc(db, 'featuredDishSubscriptions', prevSubId) : null;
      const prevSubSnap = prevSubRef ? await tx.get(prevSubRef) : null;
      const prevSubData = prevSubSnap?.exists()
        ? (prevSubSnap.data() as Record<string, unknown>)
        : null;

      const prevExpiresAtTs =
        prevSubData?.expiresAt instanceof Timestamp
          ? prevSubData.expiresAt
          : existingPaid.expiresAt instanceof Timestamp
          ? existingPaid.expiresAt
          : null;
      const prevExpiresAtMs = prevExpiresAtTs
        ? prevExpiresAtTs.toMillis()
        : Number(prevSubData?.expiresAtMs || existingPaid.expiresAtMs || 0);

      const isStillActiveBeforeExpiry = prevSubSnap?.exists() && prevExpiresAtMs > nowMs;

      if (!isStillActiveBeforeExpiry && otherActivePaidCount + 1 > settings.maxPaidFeaturedPerSeller) {
        throw new Error(
          `You have reached the maximum of ${settings.maxPaidFeaturedPerSeller} active paid featured dishes per store.`
        );
      }

      if (!walletSnap.exists()) {
        throw new Error(
          `Insufficient Top-Up Balance. Top-Up Balance is ₱0.00, while ${plan.label} costs ${formatPhp(plan.price)}. Please Cash In or transfer from your Earning Balance.`
        );
      }
      const wallet = walletSnap.data() as Record<string, unknown>;
      if (wallet.walletStatus !== 'active') {
        throw new Error('Your Seller Wallet is not active. Contact Admin.');
      }

      const fee = roundMoney(plan.price);
      const prevTopUp = roundMoney(Number(wallet.topUpBalance) || 0);
      const prevPromoSpent = roundMoney(Number(wallet.totalPromoSpent) || 0);
      if (prevTopUp < fee) {
        const shortfall = roundMoney(fee - prevTopUp);
        throw new Error(
          `Insufficient Top-Up Balance. You need ${formatPhp(fee)} (Top-Up Balance: ${formatPhp(prevTopUp)}, short by ${formatPhp(shortfall)}). Please Cash In or transfer from your Earning Balance.`
        );
      }

      const nextTopUp = roundMoney(prevTopUp - fee);
      const nextPromoSpent = roundMoney(prevPromoSpent + fee);
      const liveDishName =
        clampString(liveProd.name || product?.name || listing.dishName, 120) || 'Featured Dish';
      const liveStoreName = clampString(store.name, 100) || 'Partner Store';
      const resolvedSellerName =
        clampString(sellerName || store.ownerName || wallet.sellerName, 100) || 'Partner Seller';

      const baseActivationMs = isStillActiveBeforeExpiry ? prevExpiresAtMs : nowMs;
      const newExpiresAtMs = baseActivationMs + plan.durationDays * MS_PER_DAY;
      const newActivatedAtVal =
        isStillActiveBeforeExpiry && prevExpiresAtTs ? prevExpiresAtTs : serverTimestamp();
      const newExpiresAtTs = Timestamp.fromMillis(newExpiresAtMs);
      const prevRenewalCount = Math.max(0, Math.floor(Number(existingPaid.renewalCount) || 0));

      // 1. Atomic Seller Top-Up Balance Deduction (NEVER touches Earning Balance)
      tx.update(walletRef, {
        topUpBalance: nextTopUp,
        totalPromoSpent: nextPromoSpent,
        lastTransactionId: paymentId,
        updatedAt: serverTimestamp(),
      });

      // 2. Immutable Wallet Transaction Record
      tx.set(walletTxRef, {
        transactionId: paymentId,
        sellerUid,
        storeId: store.storeId,
        storeName: liveStoreName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: '',
        type: 'featured_menu_fee',
        amount: -fee,
        grossAmount: fee,
        commissionDeduction: 0,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        status: 'completed',
        authorizedSource: 'featured_menu_payment',
        authorizedByUid: sellerUid,
        description: clampString(
          `Featured Menu Renewal (${plan.label}) for "${liveDishName}" paid via Top-Up Balance — ${formatPhp(fee)}.`,
          300
        ),
        payoutReference: clampString(featuredId, 120),
        walletBucket: 'topup',
        sourceWallet: 'topup',
        destinationWallet: 'platform_featured',
        idempotencyKey,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      // 3. Immutable Featured Menu Payment Record (matches isValidFeaturedMenuPayment)
      tx.set(paymentRef, {
        paymentId,
        featuredId,
        subscriptionId,
        sellerUid,
        sellerName: resolvedSellerName,
        storeId: store.storeId,
        storeName: liveStoreName,
        productId: listing.productId,
        dishName: liveDishName,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        paymentType: 'renewal',
        idempotencyKey,
        amount: fee,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        walletTransactionId: paymentId,
        status: 'completed',
        authorizedSource: 'featured_menu_payment',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      // 4. Preserve prior subscription history (mark 'renewed' if still active)
      if (prevSubRef && prevSubSnap?.exists() && prevSubData?.status === 'active') {
        tx.update(prevSubRef, {
          status: 'renewed',
          updatedAt: serverTimestamp(),
        });
      }

      // 5. Create New Independent Subscription Record
      tx.set(subRef, {
        subscriptionId,
        featuredId,
        sellerUid,
        sellerName: resolvedSellerName,
        storeId: store.storeId,
        storeName: liveStoreName,
        productId: listing.productId,
        dishName: liveDishName,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        amountPaid: fee,
        paymentId,
        walletTransactionId: paymentId,
        idempotencyKey,
        isRenewal: true,
        previousSubscriptionId: prevSubSnap?.exists() ? prevSubId : '',
        purchasedAt: serverTimestamp(),
        activatedAt: newActivatedAtVal,
        expiresAt: newExpiresAtTs,
        purchasedAtMs: nowMs,
        activatedAtMs: baseActivationMs,
        expiresAtMs: newExpiresAtMs,
        status: 'active',
        notified24hSent: false,
        notified1hSent: false,
        notifiedExpiredSent: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // 6. Update Featured Dish with New Subscription & Expiration
      tx.update(paidRef, {
        storeName: liveStoreName,
        dishName: liveDishName,
        category: clampString(liveProd.category || listing.category, 80) || 'Menu',
        ...(liveProd.categoryId || listing.categoryId
          ? { categoryId: clampString(liveProd.categoryId || listing.categoryId, 128) }
          : {}),
        description: clampString(liveProd.description ?? listing.description, 500),
        price: roundMoney(Number(liveProd.price ?? listing.price) || 0),
        servingSize: clampString(liveProd.servingSize ?? listing.servingSize, 80),
        imageUrl: clampString(liveProd.imageUrl ?? listing.imageUrl, 2000),
        isAvailable: liveProd.isAvailable !== false,
        status: 'approved',
        feePaid: fee,
        paymentId,
        activeSubscriptionId: subscriptionId,
        planKey,
        durationDays: plan.durationDays,
        planLabel: plan.label,
        subscriptionStatus: 'renewed',
        purchasedAtMs: nowMs,
        activatedAtMs: baseActivationMs,
        expiresAt: newExpiresAtTs,
        expiresAtMs: newExpiresAtMs,
        isRenewed: true,
        renewalCount: prevRenewalCount + 1,
        moderationReason: '',
        moderatedByAdminUid: '',
        updatedAt: serverTimestamp(),
      });

      return {
        featuredId,
        subscriptionId,
        paymentId,
        planKey,
        durationDays: plan.durationDays,
        feePaid: fee,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        expiresAtMs: newExpiresAtMs,
        extendedExisting: isStillActiveBeforeExpiry,
        storeName: liveStoreName,
        dishName: liveDishName,
        deduplicated: false,
      };
    });

    if (!txResult.deduplicated) {
      await createFeaturedSellerNotificationOnce({
        notificationId: `fmsub_ren_${txResult.paymentId}`,
        sellerUid,
        storeId: store.storeId,
        storeName: txResult.storeName,
        featuredId: txResult.featuredId,
        type: 'featured_renewed',
        title: `Featured Dish Renewed (${DEFAULT_FEATURED_PLANS[txResult.planKey].label})`,
        message: `"${txResult.dishName}" has been renewed for ${DEFAULT_FEATURED_PLANS[txResult.planKey].label}. New expiration: ${formatFeaturedDateTime(txResult.expiresAtMs)}.`,
      });
    }

    return txResult;
  } finally {
    inFlightFeaturedPurchases.delete(lockKey);
  }
}

/**
 * Reconciles a seller's active subscriptions on dashboard load / interval:
 * - Transitions overdue subscriptions to 'expired' (both subscription & featuredDishes doc)
 * - Emits once-only 24-hour, 1-hour, and expired notifications using identical
 *   deterministic IDs as the Cloud Function scheduler so no duplicates can ever fire.
 * - NEVER auto-charges or touches Seller Wallet balance.
 */
export async function reconcileSellerFeaturedSubscriptions(params: {
  store: MarketplaceStore;
  subscriptions: FeaturedDishSubscription[];
}): Promise<void> {
  const { store, subscriptions } = params;
  if (store.approvalStatus !== 'APPROVED' || !store.isActive) return;

  const nowMs = Date.now();
  const activeSubs = subscriptions.filter((s) => s.status === 'active');

  for (const sub of activeSubs) {
    const expMs = getSubscriptionExpiresAtMs(sub);
    if (!expMs) continue;
    const remainingMs = expMs - nowMs;
    const subRef = doc(db, 'featuredDishSubscriptions', sub.subscriptionId);

    // 1. Overdue -> transition to expired & notify once
    if (remainingMs <= 0) {
      try {
        const shouldNotify = await runTransaction(db, async (tx) => {
          const snap = await tx.get(subRef);
          if (!snap.exists()) return false;
          const data = snap.data() as Record<string, unknown>;
          if (data.status !== 'active') return false;

          const featRef = doc(db, 'featuredDishes', sub.featuredId);
          const featSnap = await tx.get(featRef);

          tx.update(subRef, {
            status: 'expired',
            notifiedExpiredSent: true,
            updatedAt: serverTimestamp(),
          });

          if (featSnap.exists() && featSnap.data()?.activeSubscriptionId === sub.subscriptionId) {
            tx.update(featRef, {
              subscriptionStatus: 'expired',
              updatedAt: serverTimestamp(),
            });
          }

          return data.notifiedExpiredSent !== true;
        });

        if (shouldNotify) {
          await createFeaturedSellerNotificationOnce({
            notificationId: `fmsub_exp_${sub.subscriptionId}`,
            sellerUid: store.ownerUid,
            storeId: store.storeId,
            storeName: store.name,
            featuredId: sub.featuredId,
            type: 'featured_expired',
            title: `Featured Dish Expired: ${sub.dishName}`,
            message: `Your featured dish "${sub.dishName}" has expired and was removed from the Customer Featured Menu. Your dish remains in your Food Menu — tap Renew Now to feature it again.`,
          });
        }
      } catch {
        // Server clock might be slightly ahead/behind or already processed; retry on next tick
      }
      continue;
    }

    // 2. 1-Hour Reminder (once-only)
    if (remainingMs <= MS_1_HOUR && !sub.notified1hSent) {
      try {
        const claimed = await runTransaction(db, async (tx) => {
          const snap = await tx.get(subRef);
          if (!snap.exists()) return false;
          const data = snap.data() as Record<string, unknown>;
          if (data.status !== 'active' || data.notified1hSent === true) return false;
          tx.update(subRef, {
            notified1hSent: true,
            updatedAt: serverTimestamp(),
          });
          return true;
        });

        if (claimed) {
          const minsLeft = Math.max(1, Math.ceil(remainingMs / 60000));
          await createFeaturedSellerNotificationOnce({
            notificationId: `fmsub_1h_${sub.subscriptionId}`,
            sellerUid: store.ownerUid,
            storeId: store.storeId,
            storeName: store.name,
            featuredId: sub.featuredId,
            type: 'featured_expiring_1h',
            title: `1 Hour Left: ${sub.dishName}`,
            message: `Your featured dish "${sub.dishName}" expires in ${minsLeft} minute${minsLeft === 1 ? '' : 's'} (${formatFeaturedDateTime(expMs)}). Tap Renew Now to keep it featured without interruption.`,
          });
        }
      } catch {
        // Ignore transient conflicts
      }
      continue;
    }

    // 3. 24-Hour Reminder (once-only)
    if (remainingMs <= MS_24_HOURS && !sub.notified24hSent) {
      try {
        const claimed = await runTransaction(db, async (tx) => {
          const snap = await tx.get(subRef);
          if (!snap.exists()) return false;
          const data = snap.data() as Record<string, unknown>;
          if (data.status !== 'active' || data.notified24hSent === true) return false;
          tx.update(subRef, {
            notified24hSent: true,
            updatedAt: serverTimestamp(),
          });
          return true;
        });

        if (claimed) {
          await createFeaturedSellerNotificationOnce({
            notificationId: `fmsub_24h_${sub.subscriptionId}`,
            sellerUid: store.ownerUid,
            storeId: store.storeId,
            storeName: store.name,
            featuredId: sub.featuredId,
            type: 'featured_expiring_24h',
            title: `Expiring in 24 Hours: ${sub.dishName}`,
            message: `Your featured dish "${sub.dishName}" will expire on ${formatFeaturedDateTime(expMs)}. Tap Renew Now to extend your featured placement.`,
          });
        }
      } catch {
        // Ignore transient conflicts
      }
    }
  }
}

/**
 * Removes a dish from the seller's Featured Menu (preserves subscription & payment history).
 */
export async function sellerRemoveFeaturedDish(params: {
  store: MarketplaceStore;
  featuredId: string;
}): Promise<void> {
  const { store, featuredId } = params;
  if (store.approvalStatus !== 'APPROVED' || !store.isActive) {
    throw new Error('Only approved and active partner stores can manage Featured Menu dishes.');
  }
  try {
    await deleteDoc(doc(db, 'featuredDishes', featuredId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `featuredDishes/${featuredId}`);
  }
}

/**
 * Keeps any active featuredDish mirror synchronized immediately when a seller edits,
 * toggles availability, or deletes a product from their Food Menu.
 */
export async function syncFeaturedDishesForProductChange(params: {
  sellerUid: string;
  storeName?: string;
  productId: string;
  deleted?: boolean;
  updates?: {
    name?: string;
    category?: string;
    categoryId?: string;
    description?: string;
    price?: number;
    servingSize?: string;
    imageUrl?: string;
    isAvailable?: boolean;
  };
}): Promise<void> {
  const { sellerUid, storeName, productId, deleted, updates } = params;
  try {
    const q = query(
      collection(db, 'featuredDishes'),
      where('sellerUid', '==', sellerUid),
      where('productId', '==', productId)
    );
    const snap = await getDocs(q);
    if (snap.empty) return;

    const batch = writeBatch(db);
    let hasOps = false;
    for (const d of snap.docs) {
      if (deleted) {
        batch.delete(d.ref);
        hasOps = true;
      } else if (updates && d.data()?.status === 'approved') {
        const patch: Record<string, unknown> = { updatedAt: serverTimestamp() };
        if (storeName !== undefined) patch.storeName = clampString(storeName, 100) || 'Partner Store';
        if (updates.name !== undefined) patch.dishName = clampString(updates.name, 120) || 'Dish';
        if (updates.category !== undefined) patch.category = clampString(updates.category, 80) || 'Menu';
        if (updates.categoryId !== undefined) patch.categoryId = clampString(updates.categoryId, 128);
        if (updates.description !== undefined) patch.description = clampString(updates.description, 500);
        if (updates.price !== undefined) patch.price = roundMoney(Number(updates.price) || 0);
        if (updates.servingSize !== undefined) patch.servingSize = clampString(updates.servingSize, 80);
        if (updates.imageUrl !== undefined) patch.imageUrl = clampString(updates.imageUrl, 2000);
        if (updates.isAvailable !== undefined) patch.isAvailable = Boolean(updates.isAvailable);
        batch.update(d.ref, patch);
        hasOps = true;
      }
    }
    if (hasOps) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Featured dish mirror sync note:', err);
  }
}

// ============================================================================
// ADMIN ACTIONS: DURATION PLAN PRICING, SETTINGS & MODERATION
// ============================================================================

export async function adminSaveFeaturedMenuSettings(params: {
  adminUid: string;
  paidSlotsEnabled: boolean;
  maxPaidFeaturedPerSeller: number;
  plans: FeaturedDurationPlansMap;
}): Promise<void> {
  const { adminUid, paidSlotsEnabled, maxPaidFeaturedPerSeller, plans } = params;
  const cleanMaxPaid = Math.floor(Number(maxPaidFeaturedPerSeller));

  if (!Number.isFinite(cleanMaxPaid) || cleanMaxPaid < 0 || cleanMaxPaid > 50) {
    throw new Error('Maximum paid featured dishes per seller must be between 0 and 50.');
  }

  const normalizedPlans = {} as FeaturedDurationPlansMap;
  for (const key of FEATURED_PLAN_KEYS) {
    const def = DEFAULT_FEATURED_PLANS[key];
    const incoming = plans[key] || def;
    const price = roundMoney(Number(incoming.price));
    if (!Number.isFinite(price) || price <= 0 || price > 100000) {
      throw new Error(`${def.label} price must be greater than ₱0 and up to ₱100,000.`);
    }
    normalizedPlans[key] = {
      planKey: key,
      durationDays: def.durationDays,
      label: def.label,
      price,
      enabled: Boolean(incoming.enabled),
    };
  }

  const enabledPrices = FEATURED_PLAN_KEYS.map((k) => normalizedPlans[k])
    .filter((p) => p.enabled)
    .map((p) => p.price);
  const lowestPrice =
    enabledPrices.length > 0 ? Math.min(...enabledPrices) : normalizedPlans['3d'].price;
  const maxFeaturedPerSeller = Math.min(50, 1 + cleanMaxPaid);

  const settingsRef = doc(db, 'featuredMenuSettings', 'default');
  const nowMs = Date.now();
  const logId = makeAuditLogId('log_fmset', 'default');

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(settingsRef);
      const prevPrice = snap.exists()
        ? roundMoney(Number(snap.data()?.paidSlotPrice) || DEFAULT_FEATURED_MENU_SETTINGS.paidSlotPrice)
        : DEFAULT_FEATURED_MENU_SETTINGS.paidSlotPrice;

      tx.set(settingsRef, {
        settingId: 'default',
        freeSlotsPerSeller: 1,
        paidSlotPrice: lowestPrice,
        paidSlotsEnabled: Boolean(paidSlotsEnabled),
        maxPaidFeaturedPerSeller: cleanMaxPaid,
        maxFeaturedPerSeller,
        plans: normalizedPlans,
        updatedByAdminUid: adminUid,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'featured_menu_settings_updated',
        adminUid,
        sellerUid: '',
        storeId: '',
        relatedId: 'default',
        amount: lowestPrice,
        previousBalance: prevPrice,
        newBalance: lowestPrice,
        reason: `Admin updated Featured Menu plans (1d=${formatPhp(normalizedPlans['1d'].price)}, 3d=${formatPhp(normalizedPlans['3d'].price)}, 7d=${formatPhp(normalizedPlans['7d'].price)}, 14d=${formatPhp(normalizedPlans['14d'].price)}, 15d=${formatPhp(normalizedPlans['15d'].price)}, 30d=${formatPhp(normalizedPlans['30d'].price)}), paidEnabled=${Boolean(paidSlotsEnabled)}, maxPaidPerSeller=${cleanMaxPaid}.`,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'featuredMenuSettings/default');
  }
}

export async function adminModerateFeaturedDish(params: {
  adminUid: string;
  listing: FeaturedDishListing;
  nextStatus: FeaturedDishStatus;
  reason?: string;
}): Promise<void> {
  const { adminUid, listing, nextStatus, reason } = params;
  const cleanReason = clampString(reason, 300);
  const nowMs = Date.now();
  const logId = makeAuditLogId('log_fmmod', listing.featuredId);
  const dishRef = doc(db, 'featuredDishes', listing.featuredId);

  try {
    await runTransaction(db, async (tx) => {
      if (nextStatus === 'removed') {
        tx.delete(dishRef);
      } else {
        tx.update(dishRef, {
          status: nextStatus,
          moderationReason: nextStatus === 'approved' ? '' : cleanReason || 'Suspended by Admin',
          moderatedByAdminUid: adminUid,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'featured_dish_moderated',
        adminUid,
        sellerUid: listing.sellerUid,
        storeId: listing.storeId,
        relatedId: listing.featuredId,
        amount: listing.feePaid || 0,
        previousBalance: 0,
        newBalance: 0,
        reason: `Admin set featured dish "${listing.dishName}" (${listing.storeName}) to ${nextStatus}.${cleanReason ? ` Reason: ${cleanReason}` : ''}`,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `featuredDishes/${listing.featuredId}`);
  }
}
