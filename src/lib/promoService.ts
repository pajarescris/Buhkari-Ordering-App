import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { apiRequest, isNativeBundledApp } from './api';
import { db, handleFirestoreError, OperationType } from './firebase';
import { roundPeso, makeSafeWalletId, formatPesoAmount } from './sellerWallet';
import {
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  type CartItem,
  type CartStoreGroup,
  type DishPromoBadgeInfo,
  type Order,
  type PromoCode,
  type PromoCustomerUsage,
  type PromoDiscountType,
  type PromoFundingSource,
  type PromoOwnerRole,
  type PromoRedemption,
  type PromoScope,
  type StorePromoEvaluation,
} from '../types';

function sanitizeStr(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

export function normalizePromoCode(raw: string): string {
  return String(raw ?? '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, 32);
}

export function isPromoCodeFormatValid(code: string): boolean {
  return /^[A-Z0-9_-]{3,32}$/.test(normalizePromoCode(code));
}

export function makePromoRedemptionId(orderId: string, promoId: string): string {
  return makeSafeWalletId('pr', `${orderId}_${normalizePromoCode(promoId)}`);
}

export function makePromoCustomerUsageId(promoId: string, customerId: string): string {
  return `${normalizePromoCode(promoId)}_${sanitizeStr(customerId, 128)}`
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
}

export function makePromoShippingReserveTxId(orderId: string): string {
  return makeSafeWalletId('pship_res', orderId);
}

export function makePromoShippingRefundTxId(orderId: string): string {
  return makeSafeWalletId('pship_rev', orderId);
}

export function makePromoShippingSettleTxId(orderId: string): string {
  return makeSafeWalletId('pship_set', orderId);
}

export function getPromoTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export type PromoLifecycleStatus =
  | 'active'
  | 'paused'
  | 'inactive'
  | 'scheduled'
  | 'expired'
  | 'exhausted';

export function getPromoLifecycleStatus(
  promo: PromoCode,
  nowMs: number = Date.now()
): PromoLifecycleStatus {
  if (!promo.isActive) return 'inactive';
  if (promo.isPaused) return 'paused';
  if (promo.startAtMs > 0 && nowMs < promo.startAtMs) return 'scheduled';
  if (promo.expiresAtMs > 0 && nowMs > promo.expiresAtMs) return 'expired';
  if (promo.maxTotalRedemptions > 0 && promo.usedCount >= promo.maxTotalRedemptions) {
    return 'exhausted';
  }
  return 'active';
}

export function isPromoCurrentlyValid(
  promo: PromoCode,
  nowMs: number = Date.now()
): { valid: boolean; reason?: string } {
  if (!promo.isActive) {
    return { valid: false, reason: `Promo code "${promo.code}" is currently inactive.` };
  }
  if (promo.isPaused) {
    return { valid: false, reason: `Promo code "${promo.code}" is temporarily paused.` };
  }
  if (promo.startAtMs > 0 && nowMs < promo.startAtMs) {
    return {
      valid: false,
      reason: `Promo code "${promo.code}" starts on ${new Date(promo.startAtMs).toLocaleString('en-PH')}.`,
    };
  }
  if (promo.expiresAtMs > 0 && nowMs > promo.expiresAtMs) {
    return { valid: false, reason: `Promo code "${promo.code}" has expired.` };
  }
  if (promo.maxTotalRedemptions > 0 && promo.usedCount >= promo.maxTotalRedemptions) {
    return {
      valid: false,
      reason: `Promo code "${promo.code}" has reached its maximum total redemption limit.`,
    };
  }
  return { valid: true };
}

export function formatPromoBadgeLabel(promo: PromoCode): string {
  if (promo.discountType === 'free_shipping') {
    return 'FREE SHIPPING';
  }
  if (promo.discountType === 'percentage') {
    const val = roundPeso(Number(promo.discountValue || 0));
    return `${val % 1 === 0 ? val.toFixed(0) : val}% OFF`;
  }
  const val = roundPeso(Number(promo.discountValue || 0));
  return `${formatPesoAmount(val).replace(/\.00$/, '')} OFF`;
}

export function formatPromoShortRule(promo: PromoCode): string {
  const parts: string[] = [];
  if (promo.minOrderAmount > 0) {
    parts.push(`Min. ${formatPesoAmount(promo.minOrderAmount).replace(/\.00$/, '')}`);
  }
  if (promo.discountType === 'percentage' && promo.maxDiscountAmount > 0) {
    parts.push(`Cap ${formatPesoAmount(promo.maxDiscountAmount).replace(/\.00$/, '')}`);
  }
  if (promo.fundingSource === 'seller') {
    parts.push(promo.storeName || 'Store Promo');
  } else {
    parts.push('Platform Promo');
  }
  return parts.join(' • ');
}

export function groupCartItemsByStore(
  items: CartItem[],
  resolveStoreMeta: (item: CartItem) => {
    storeId: string;
    storeName: string;
    storeOwnerUid: string;
    deliveryFee: number;
  }
): CartStoreGroup[] {
  const map = new Map<string, CartStoreGroup>();
  for (const item of items) {
    const meta = resolveStoreMeta(item);
    const storeId = sanitizeStr(meta.storeId || FLAGSHIP_STORE_ID, 128) || FLAGSHIP_STORE_ID;
    const storeName =
      sanitizeStr(meta.storeName || FLAGSHIP_STORE_NAME, 120) || FLAGSHIP_STORE_NAME;
    const storeOwnerUid = storeId === FLAGSHIP_STORE_ID ? '' : sanitizeStr(meta.storeOwnerUid, 128);
    const unitPrice = Math.max(
      0,
      roundPeso(Number(item.customizedUnitPrice ?? item.menuItem?.price ?? 0))
    );
    const qty = Math.max(1, Math.floor(Number(item.quantity || 1)));
    const lineTotal = roundPeso(unitPrice * qty);

    const existing = map.get(storeId);
    if (!existing) {
      map.set(storeId, {
        storeId,
        storeName,
        storeOwnerUid,
        items: [item],
        subtotal: lineTotal,
        deliveryFee: Math.max(0, roundPeso(Number(meta.deliveryFee || 0))),
      });
    } else {
      existing.items.push(item);
      existing.subtotal = roundPeso(existing.subtotal + lineTotal);
      if (!existing.storeOwnerUid && storeOwnerUid) {
        existing.storeOwnerUid = storeOwnerUid;
      }
    }
  }
  return Array.from(map.values());
}

export function doesPromoApplyToStore(promo: PromoCode, storeId: string): boolean {
  if (promo.scope === 'platform') return true;
  if (promo.ownerRole === 'seller') {
    return promo.storeId === storeId || promo.applicableStoreIds.includes(storeId);
  }
  if (promo.scope === 'store') {
    return promo.applicableStoreIds.length === 0 || promo.applicableStoreIds.includes(storeId);
  }
  // dish scope: check store restriction if specified
  if (promo.applicableStoreIds.length > 0 && !promo.applicableStoreIds.includes(storeId)) {
    return false;
  }
  return true;
}

export function doesPromoApplyToDish(
  promo: PromoCode,
  dishId: string,
  storeId: string
): boolean {
  if (!doesPromoApplyToStore(promo, storeId)) return false;
  if (promo.scope === 'dish') {
    return promo.applicableDishIds.includes(dishId);
  }
  return true;
}

export function evaluatePromoForStoreGroup(params: {
  promo: PromoCode;
  group: CartStoreGroup;
  customerUsageCount?: number;
  sellerEarningBalance?: number | null;
  nowMs?: number;
}): StorePromoEvaluation {
  const { promo, group, nowMs = Date.now() } = params;
  const baseEval: StorePromoEvaluation = {
    eligible: false,
    storeId: group.storeId,
    storeName: group.storeName,
    eligibleSubtotal: 0,
    foodDiscount: 0,
    shippingDiscount: 0,
    totalSavings: 0,
    sellerFundedAmount: 0,
    platformFundedAmount: 0,
    sellerFundedShippingAmount: 0,
    finalDeliveryFee: group.deliveryFee,
    finalPayable: roundPeso(group.subtotal + group.deliveryFee),
    discountedDishIds: [],
  };

  const lifecycle = isPromoCurrentlyValid(promo, nowMs);
  if (!lifecycle.valid) {
    return { ...baseEval, reason: lifecycle.reason };
  }

  const usageCount = Math.max(0, Math.floor(Number(params.customerUsageCount || 0)));
  if (promo.maxRedemptionsPerCustomer > 0 && usageCount >= promo.maxRedemptionsPerCustomer) {
    return {
      ...baseEval,
      reason: `You have already used "${promo.code}" the maximum number of times (${promo.maxRedemptionsPerCustomer}).`,
    };
  }

  if (!doesPromoApplyToStore(promo, group.storeId)) {
    return {
      ...baseEval,
      reason: `"${promo.code}" does not apply to ${group.storeName}.`,
    };
  }

  let eligibleSubtotal = 0;
  const discountedDishIds: string[] = [];

  if (promo.scope === 'dish') {
    for (const item of group.items) {
      const dishId = item.menuItem?.id || '';
      if (dishId && promo.applicableDishIds.includes(dishId)) {
        const unit = Math.max(0, Number(item.customizedUnitPrice ?? item.menuItem?.price ?? 0));
        const line = roundPeso(
          unit * Math.max(1, Math.floor(Number(item.quantity || 1)))
        );
        eligibleSubtotal = roundPeso(eligibleSubtotal + line);
        if (!discountedDishIds.includes(dishId)) {
          discountedDishIds.push(dishId);
        }
      }
    }
    if (eligibleSubtotal <= 0) {
      return {
        ...baseEval,
        reason: `Add an eligible dish from ${group.storeName} to use "${promo.code}".`,
      };
    }
  } else {
    eligibleSubtotal = roundPeso(group.subtotal);
    for (const item of group.items) {
      const dishId = item.menuItem?.id || '';
      if (dishId && !discountedDishIds.includes(dishId)) {
        discountedDishIds.push(dishId);
      }
    }
  }

  if (promo.minOrderAmount > 0 && group.subtotal < promo.minOrderAmount) {
    return {
      ...baseEval,
      eligibleSubtotal,
      reason: `Minimum order of ${formatPesoAmount(promo.minOrderAmount)} required at ${group.storeName} (current: ${formatPesoAmount(group.subtotal)}).`,
    };
  }

  let foodDiscount = 0;
  let shippingDiscount = 0;

  if (promo.discountType === 'free_shipping') {
    shippingDiscount = roundPeso(Math.max(0, group.deliveryFee));
    if (promo.maxDiscountAmount > 0) {
      shippingDiscount = Math.min(shippingDiscount, roundPeso(promo.maxDiscountAmount));
    }
    if (promo.fundingSource === 'seller' && group.storeId !== FLAGSHIP_STORE_ID) {
      if (
        typeof params.sellerEarningBalance === 'number' &&
        Number.isFinite(params.sellerEarningBalance) &&
        params.sellerEarningBalance < shippingDiscount
      ) {
        return {
          ...baseEval,
          eligibleSubtotal,
          reason: `Free shipping from ${group.storeName} is temporarily unavailable (seller promotional balance insufficient).`,
        };
      }
    }
  } else if (promo.discountType === 'fixed') {
    foodDiscount = roundPeso(Math.max(0, promo.discountValue));
    if (promo.maxDiscountAmount > 0) {
      foodDiscount = Math.min(foodDiscount, roundPeso(promo.maxDiscountAmount));
    }
    foodDiscount = Math.min(foodDiscount, eligibleSubtotal);
  } else if (promo.discountType === 'percentage') {
    const pct = Math.max(0, Math.min(100, Number(promo.discountValue || 0)));
    foodDiscount = roundPeso((eligibleSubtotal * pct) / 100);
    if (promo.maxDiscountAmount > 0) {
      foodDiscount = Math.min(foodDiscount, roundPeso(promo.maxDiscountAmount));
    }
    foodDiscount = Math.min(foodDiscount, eligibleSubtotal);
  }

  const totalSavings = roundPeso(foodDiscount + shippingDiscount);
  const sellerFundedAmount = promo.fundingSource === 'seller' ? totalSavings : 0;
  const platformFundedAmount = promo.fundingSource === 'platform' ? totalSavings : 0;
  const sellerFundedShippingAmount = promo.fundingSource === 'seller' ? shippingDiscount : 0;
  const finalDeliveryFee = roundPeso(Math.max(0, group.deliveryFee - shippingDiscount));
  const finalPayable = roundPeso(
    Math.max(0, group.subtotal - foodDiscount + group.deliveryFee - shippingDiscount)
  );

  return {
    eligible: totalSavings > 0,
    reason: totalSavings > 0 ? undefined : `No discount applies to your current items.`,
    storeId: group.storeId,
    storeName: group.storeName,
    eligibleSubtotal,
    foodDiscount,
    shippingDiscount,
    totalSavings,
    sellerFundedAmount,
    platformFundedAmount,
    sellerFundedShippingAmount,
    finalDeliveryFee,
    finalPayable,
    discountedDishIds,
  };
}

export function evaluatePromoAcrossStoreGroups(params: {
  promo: PromoCode;
  storeGroups: CartStoreGroup[];
  customerUsageMap?: Record<string, number>;
  sellerEarningBalances?: Record<string, number>;
  nowMs?: number;
}): {
  eligible: boolean;
  reason?: string;
  byStoreId: Record<string, StorePromoEvaluation>;
  totalFoodDiscount: number;
  totalShippingDiscount: number;
  totalSavings: number;
} {
  const { promo, storeGroups, customerUsageMap = {}, sellerEarningBalances = {}, nowMs = Date.now() } =
    params;

  const byStoreId: Record<string, StorePromoEvaluation> = {};
  let anyEligible = false;
  let firstError = '';
  let totalFoodDiscount = 0;
  let totalShippingDiscount = 0;

  // For multi-store orders using a single-use code, apply to eligible stores fairly
  const usageCount = customerUsageMap[promo.promoId] || 0;

  for (const group of storeGroups) {
    const sellerBalance =
      group.storeOwnerUid && group.storeOwnerUid in sellerEarningBalances
        ? sellerEarningBalances[group.storeOwnerUid]
        : null;
    const evaluation = evaluatePromoForStoreGroup({
      promo,
      group,
      customerUsageCount: usageCount,
      sellerEarningBalance: sellerBalance,
      nowMs,
    });
    byStoreId[group.storeId] = evaluation;
    if (evaluation.eligible) {
      anyEligible = true;
      totalFoodDiscount = roundPeso(totalFoodDiscount + evaluation.foodDiscount);
      totalShippingDiscount = roundPeso(totalShippingDiscount + evaluation.shippingDiscount);
    } else if (!firstError && evaluation.reason) {
      firstError = evaluation.reason;
    }
  }

  return {
    eligible: anyEligible,
    reason: anyEligible ? undefined : firstError || `"${promo.code}" is not eligible for your cart.`,
    byStoreId,
    totalFoodDiscount,
    totalShippingDiscount,
    totalSavings: roundPeso(totalFoodDiscount + totalShippingDiscount),
  };
}

export function getStoreActivePromos(
  promos: PromoCode[],
  storeId: string,
  nowMs: number = Date.now()
): PromoCode[] {
  return promos.filter((p) => {
    if (!isPromoCurrentlyValid(p, nowMs).valid) return false;
    return doesPromoApplyToStore(p, storeId);
  });
}

export function getBestDishPromoBadge(
  promos: PromoCode[],
  dishId: string,
  storeId: string,
  originalPrice: number,
  nowMs: number = Date.now()
): DishPromoBadgeInfo | null {
  const safePrice = Math.max(0, roundPeso(Number(originalPrice || 0)));
  if (safePrice <= 0) return null;

  let bestFood: DishPromoBadgeInfo | null = null;
  let freeShipPromo: PromoCode | null = null;

  for (const promo of promos) {
    if (!isPromoCurrentlyValid(promo, nowMs).valid) continue;
    if (!doesPromoApplyToDish(promo, dishId, storeId)) continue;

    if (promo.discountType === 'free_shipping') {
      if (!freeShipPromo) freeShipPromo = promo;
      continue;
    }

    // Prefer dish-specific over store-wide/platform if savings tie
    let discountAmount = 0;
    if (promo.discountType === 'fixed') {
      discountAmount = roundPeso(Math.max(0, promo.discountValue));
    } else if (promo.discountType === 'percentage') {
      const pct = Math.max(0, Math.min(100, Number(promo.discountValue || 0)));
      discountAmount = roundPeso((safePrice * pct) / 100);
    }
    if (promo.maxDiscountAmount > 0) {
      discountAmount = Math.min(discountAmount, roundPeso(promo.maxDiscountAmount));
    }
    discountAmount = Math.min(discountAmount, safePrice);
    if (discountAmount <= 0) continue;

    const discountedPrice = roundPeso(Math.max(0, safePrice - discountAmount));
    const candidate: DishPromoBadgeInfo = {
      promo,
      badgeText: formatPromoBadgeLabel(promo),
      originalPrice: safePrice,
      discountedPrice,
      discountAmount,
      isFreeShipping: false,
    };

    if (
      !bestFood ||
      candidate.discountAmount > bestFood.discountAmount ||
      (candidate.discountAmount === bestFood.discountAmount &&
        candidate.promo.scope === 'dish' &&
        bestFood.promo.scope !== 'dish')
    ) {
      bestFood = candidate;
    }
  }

  if (bestFood) return bestFood;
  if (freeShipPromo) {
    return {
      promo: freeShipPromo,
      badgeText: 'FREE SHIPPING',
      originalPrice: safePrice,
      discountedPrice: safePrice,
      discountAmount: 0,
      isFreeShipping: true,
    };
  }
  return null;
}

// === Firestore Normalization ===

export function normalizePromoCodeDoc(
  docId: string,
  raw: Record<string, unknown>
): PromoCode {
  const code = normalizePromoCode(String(raw.code || docId));
  const discountType: PromoDiscountType =
    raw.discountType === 'percentage' || raw.discountType === 'free_shipping'
      ? raw.discountType
      : 'fixed';
  const scope: PromoScope =
    raw.scope === 'store' || raw.scope === 'dish' ? raw.scope : 'platform';
  const fundingSource: PromoFundingSource =
    raw.fundingSource === 'seller' ? 'seller' : 'platform';
  const ownerRole: PromoOwnerRole = raw.ownerRole === 'seller' ? 'seller' : 'admin';

  return {
    promoId: code || docId,
    code,
    title: sanitizeStr(raw.title || code, 80) || code,
    description: sanitizeStr(raw.description, 320),
    ownerRole,
    fundingSource,
    ownerUid: sanitizeStr(raw.ownerUid, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 120),
    scope,
    applicableStoreIds: Array.isArray(raw.applicableStoreIds)
      ? raw.applicableStoreIds.map((x) => sanitizeStr(x, 128)).filter(Boolean)
      : [],
    applicableDishIds: Array.isArray(raw.applicableDishIds)
      ? raw.applicableDishIds.map((x) => sanitizeStr(x, 128)).filter(Boolean)
      : [],
    discountType,
    discountValue: Math.max(0, roundPeso(Number(raw.discountValue || 0))),
    minOrderAmount: Math.max(0, roundPeso(Number(raw.minOrderAmount || 0))),
    maxDiscountAmount: Math.max(0, roundPeso(Number(raw.maxDiscountAmount || 0))),
    allowStacking: Boolean(raw.allowStacking),
    startAtMs: Math.max(0, Math.floor(Number(raw.startAtMs || 0))),
    expiresAtMs: Math.max(0, Math.floor(Number(raw.expiresAtMs || 0))),
    maxTotalRedemptions: Math.max(0, Math.floor(Number(raw.maxTotalRedemptions || 0))),
    maxRedemptionsPerCustomer: Math.max(0, Math.floor(Number(raw.maxRedemptionsPerCustomer || 0))),
    usedCount: Math.max(0, Math.floor(Number(raw.usedCount || 0))),
    totalDiscountGranted: Math.max(0, roundPeso(Number(raw.totalDiscountGranted || 0))),
    totalShippingDiscountGranted: Math.max(
      0,
      roundPeso(Number(raw.totalShippingDiscountGranted || 0))
    ),
    isActive: raw.isActive !== false,
    isPaused: Boolean(raw.isPaused),
    createdByUid: sanitizeStr(raw.createdByUid, 128),
    createdAt: (raw.createdAt as PromoCode['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as PromoCode['updatedAt']) ?? null,
  };
}

export function normalizePromoRedemptionDoc(
  docId: string,
  raw: Record<string, unknown>
): PromoRedemption {
  return {
    redemptionId: sanitizeStr(raw.redemptionId || docId, 160),
    promoId: sanitizeStr(raw.promoId, 64),
    promoCode: normalizePromoCode(String(raw.promoCode || raw.promoId || '')),
    promoTitle: sanitizeStr(raw.promoTitle, 80),
    discountType:
      raw.discountType === 'percentage' || raw.discountType === 'free_shipping'
        ? raw.discountType
        : 'fixed',
    fundingSource: raw.fundingSource === 'seller' ? 'seller' : 'platform',
    scope: raw.scope === 'store' || raw.scope === 'dish' ? raw.scope : 'platform',
    orderId: sanitizeStr(raw.orderId, 128),
    orderNumber: sanitizeStr(raw.orderNumber, 40),
    customerId: sanitizeStr(raw.customerId, 128),
    customerName: sanitizeStr(raw.customerName, 120),
    customerEmail: sanitizeStr(raw.customerEmail, 160),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 120),
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    foodSubtotal: Math.max(0, roundPeso(Number(raw.foodSubtotal || 0))),
    originalDeliveryFee: Math.max(0, roundPeso(Number(raw.originalDeliveryFee || 0))),
    foodDiscountAmount: Math.max(0, roundPeso(Number(raw.foodDiscountAmount || 0))),
    shippingDiscountAmount: Math.max(0, roundPeso(Number(raw.shippingDiscountAmount || 0))),
    totalDiscountAmount: Math.max(0, roundPeso(Number(raw.totalDiscountAmount || 0))),
    sellerFundedAmount: Math.max(0, roundPeso(Number(raw.sellerFundedAmount || 0))),
    platformFundedAmount: Math.max(0, roundPeso(Number(raw.platformFundedAmount || 0))),
    walletDeductionStatus:
      raw.walletDeductionStatus === 'pending_acceptance' ||
      raw.walletDeductionStatus === 'reserved' ||
      raw.walletDeductionStatus === 'settled' ||
      raw.walletDeductionStatus === 'reversed' ||
      raw.walletDeductionStatus === 'blocked_insufficient_balance'
        ? raw.walletDeductionStatus
        : 'not_applicable',
    walletTransactionId: sanitizeStr(raw.walletTransactionId, 160),
    reversalTransactionId: sanitizeStr(raw.reversalTransactionId, 160),
    status:
      raw.status === 'cancelled' || raw.status === 'refunded' ? raw.status : 'active',
    createdAt: (raw.createdAt as PromoRedemption['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as PromoRedemption['updatedAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs || 0) || getPromoTimestampMs(raw.createdAt),
  };
}

// === Real-Time Subscriptions ===

export function subscribeToPublicActivePromos(
  onPromos: (promos: PromoCode[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'promoCodes'),
    where('isActive', '==', true),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePromoCodeDoc(d.id, d.data() as Record<string, unknown>))
        .filter((p) => p.isActive && !p.isPaused)
        .sort((a, b) => getPromoTimestampMs(b.updatedAt) - getPromoTimestampMs(a.updatedAt));
      onPromos(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Public promo listener note:', err);
    }
  );
}

export function subscribeToAllPromoCodesAdmin(
  onPromos: (promos: PromoCode[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'promoCodes'), limit(400));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePromoCodeDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getPromoTimestampMs(b.updatedAt) - getPromoTimestampMs(a.updatedAt));
      onPromos(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Admin promo listener note:', err);
    }
  );
}

export function subscribeToSellerPromoCodes(
  ownerUid: string,
  onPromos: (promos: PromoCode[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!ownerUid) {
    onPromos([]);
    return () => {};
  }
  const q = query(
    collection(db, 'promoCodes'),
    where('ownerUid', '==', ownerUid),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePromoCodeDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getPromoTimestampMs(b.updatedAt) - getPromoTimestampMs(a.updatedAt));
      onPromos(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Seller promo listener note:', err);
    }
  );
}

export function subscribeToAllPromoRedemptionsAdmin(
  onRedemptions: (rows: PromoRedemption[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'promoRedemptions'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePromoRedemptionDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onRedemptions(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Admin promo redemptions listener note:', err);
    }
  );
}

export function subscribeToSellerPromoRedemptions(
  sellerUid: string,
  onRedemptions: (rows: PromoRedemption[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!sellerUid) {
    onRedemptions([]);
    return () => {};
  }
  const q = query(
    collection(db, 'promoRedemptions'),
    where('sellerUid', '==', sellerUid),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePromoRedemptionDoc(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onRedemptions(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Seller promo redemptions listener note:', err);
    }
  );
}

export function subscribeToCustomerPromoUsage(
  customerId: string,
  onUsageMap: (usageMap: Record<string, number>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  if (!customerId) {
    onUsageMap({});
    return () => {};
  }
  const q = query(
    collection(db, 'promoCustomerUsage'),
    where('customerId', '==', customerId),
    limit(300)
  );
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, number> = {};
      for (const d of snap.docs) {
        const data = d.data() as Record<string, unknown>;
        const promoId = normalizePromoCode(String(data.promoId || data.promoCode || ''));
        if (promoId) {
          map[promoId] = Math.max(0, Math.floor(Number(data.count || 0)));
        }
      }
      onUsageMap(map);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Customer promo usage listener note:', err);
    }
  );
}

export async function fetchSellerEarningBalanceOnce(sellerUid: string): Promise<number> {
  if (!sellerUid) return 0;
  try {
    const snap = await getDoc(doc(db, 'sellerWallets', sellerUid));
    if (!snap.exists()) return 0;
    return Math.max(0, roundPeso(Number(snap.data().availableBalance || 0)));
  } catch {
    return 0;
  }
}

// === CRUD Operations ===

export interface SavePromoCodeInput {
  isEditing: boolean;
  code: string;
  title: string;
  description: string;
  ownerRole: PromoOwnerRole;
  fundingSource: PromoFundingSource;
  ownerUid: string;
  storeId: string;
  storeName: string;
  scope: PromoScope;
  applicableStoreIds: string[];
  applicableDishIds: string[];
  discountType: PromoDiscountType;
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount: number;
  allowStacking: boolean;
  startAtMs: number;
  expiresAtMs: number;
  maxTotalRedemptions: number;
  maxRedemptionsPerCustomer: number;
  isActive: boolean;
  isPaused: boolean;
  actorUid: string;
}

export async function savePromoCode(input: SavePromoCodeInput): Promise<PromoCode> {
  const code = normalizePromoCode(input.code);
  if (!isPromoCodeFormatValid(code)) {
    throw new Error('Promo code must be 3–32 characters using only letters, numbers, "-" or "_".');
  }

  const title = sanitizeStr(input.title, 80);
  if (title.length < 2) {
    throw new Error('Please enter a promotion title (at least 2 characters).');
  }

  const discountValue =
    input.discountType === 'free_shipping'
      ? 0
      : roundPeso(Math.max(0, Number(input.discountValue || 0)));

  if (input.discountType === 'fixed' && discountValue <= 0) {
    throw new Error('Fixed discount amount must be greater than ₱0.');
  }
  if (input.discountType === 'percentage' && (discountValue <= 0 || discountValue > 100)) {
    throw new Error('Percentage discount must be between 1% and 100%.');
  }

  const minOrderAmount = roundPeso(Math.max(0, Number(input.minOrderAmount || 0)));
  const maxDiscountAmount = roundPeso(Math.max(0, Number(input.maxDiscountAmount || 0)));
  const maxTotalRedemptions = Math.max(0, Math.floor(Number(input.maxTotalRedemptions || 0)));
  const maxRedemptionsPerCustomer = Math.max(
    0,
    Math.floor(Number(input.maxRedemptionsPerCustomer || 0))
  );
  const startAtMs = Math.max(0, Math.floor(Number(input.startAtMs || 0)));
  const expiresAtMs = Math.max(0, Math.floor(Number(input.expiresAtMs || 0)));

  if (startAtMs > 0 && expiresAtMs > 0 && expiresAtMs <= startAtMs) {
    throw new Error('Expiration date must be after the start date.');
  }

  // Enforce strict role isolation
  const isSeller = input.ownerRole === 'seller';
  const fundingSource: PromoFundingSource = isSeller ? 'seller' : input.fundingSource;
  const scope: PromoScope =
    isSeller && input.scope === 'platform' ? 'store' : input.scope;
  const storeId = isSeller
    ? sanitizeStr(input.storeId, 128)
    : sanitizeStr(input.storeId || (input.applicableStoreIds[0] ?? ''), 128);
  const storeName = sanitizeStr(input.storeName, 120);

  if (isSeller && (!storeId || !input.ownerUid)) {
    throw new Error('Seller promotion must belong to your approved store.');
  }

  const applicableStoreIds = isSeller
    ? [storeId]
    : Array.from(new Set(input.applicableStoreIds.map((s) => sanitizeStr(s, 128)).filter(Boolean)));
  const applicableDishIds =
    scope === 'dish'
      ? Array.from(new Set(input.applicableDishIds.map((s) => sanitizeStr(s, 128)).filter(Boolean)))
      : [];

  if (scope === 'store' && applicableStoreIds.length === 0) {
    throw new Error('Please select at least one store for this store-specific promotion.');
  }
  if (scope === 'dish' && applicableDishIds.length === 0) {
    throw new Error('Please select at least one dish for this dish-specific promotion.');
  }

  const ref = doc(db, 'promoCodes', code);
  const existingSnap = await getDoc(ref);

  if (!input.isEditing && existingSnap.exists()) {
    throw new Error(`Promo code "${code}" already exists. Please choose a different code.`);
  }

  if (existingSnap.exists()) {
    const existingData = normalizePromoCodeDoc(
      existingSnap.id,
      existingSnap.data() as Record<string, unknown>
    );
    if (isSeller && existingData.ownerUid !== input.actorUid) {
      throw new Error('You can only edit promotions belonging to your own store.');
    }
    const patch = {
      title,
      description: sanitizeStr(input.description, 320),
      fundingSource,
      storeId: isSeller ? existingData.storeId : storeId,
      storeName: isSeller ? existingData.storeName : storeName,
      scope,
      applicableStoreIds,
      applicableDishIds,
      discountType: input.discountType,
      discountValue,
      minOrderAmount,
      maxDiscountAmount,
      allowStacking: isSeller ? false : Boolean(input.allowStacking),
      startAtMs,
      expiresAtMs,
      maxTotalRedemptions,
      maxRedemptionsPerCustomer,
      isActive: Boolean(input.isActive),
      isPaused: Boolean(input.isPaused),
      updatedAt: serverTimestamp(),
    };
    try {
      await updateDoc(ref, patch);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `promoCodes/${code}`);
    }
    return {
      ...existingData,
      ...patch,
      updatedAt: Date.now(),
    };
  }

  const payload = {
    promoId: code,
    code,
    title,
    description: sanitizeStr(input.description, 320),
    ownerRole: input.ownerRole,
    fundingSource,
    ownerUid: isSeller ? input.actorUid : sanitizeStr(input.ownerUid || input.actorUid, 128),
    storeId,
    storeName,
    scope,
    applicableStoreIds,
    applicableDishIds,
    discountType: input.discountType,
    discountValue,
    minOrderAmount,
    maxDiscountAmount,
    allowStacking: isSeller ? false : Boolean(input.allowStacking),
    startAtMs,
    expiresAtMs,
    maxTotalRedemptions,
    maxRedemptionsPerCustomer,
    usedCount: 0,
    totalDiscountGranted: 0,
    totalShippingDiscountGranted: 0,
    isActive: Boolean(input.isActive),
    isPaused: Boolean(input.isPaused),
    createdByUid: sanitizeStr(input.actorUid, 128),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(ref, payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `promoCodes/${code}`);
  }

  return {
    ...payload,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export async function togglePromoCodeFlags(
  promoId: string,
  patch: { isActive?: boolean; isPaused?: boolean }
): Promise<void> {
  const code = normalizePromoCode(promoId);
  try {
    await updateDoc(doc(db, 'promoCodes', code), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `promoCodes/${code}`);
  }
}

export async function deleteUnusedPromoCode(promo: PromoCode): Promise<void> {
  if (promo.usedCount > 0) {
    throw new Error(
      `Cannot delete "${promo.code}" because it has already been redeemed ${promo.usedCount} time(s). Deactivate it instead.`
    );
  }
  const code = normalizePromoCode(promo.promoId || promo.code);
  try {
    await deleteDoc(doc(db, 'promoCodes', code));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `promoCodes/${code}`);
  }
}

// === Notifications Helpers ===

export async function emitPromoSellerNotification(params: {
  notificationId: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  type: 'promo_redeemed' | 'promo_expiring';
  title: string;
  message: string;
  orderId?: string;
  orderNumber?: string;
}): Promise<void> {
  if (!params.sellerUid) return;
  const notifId = makeSafeWalletId('sn_promo', params.notificationId);
  try {
    await setDoc(doc(db, 'seller_notifications', notifId), {
      notificationId: notifId,
      recipientUid: sanitizeStr(params.sellerUid, 128),
      storeId: sanitizeStr(params.storeId, 128),
      storeName: sanitizeStr(params.storeName, 120),
      type: params.type,
      title: sanitizeStr(params.title, 120),
      message: sanitizeStr(params.message, 400),
      relatedOrderId: sanitizeStr(params.orderId || '', 128),
      orderNumber: sanitizeStr(params.orderNumber || '', 40),
      actionTarget: 'orders',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Promo seller notification note:', err);
  }
}

export async function emitPromoAdminNotification(params: {
  notificationId: string;
  title: string;
  message: string;
  customerId?: string;
  customerName?: string;
  orderId?: string;
  orderNumber?: string;
  totalAmount?: number;
}): Promise<void> {
  const notifId = makeSafeWalletId('an_promo', params.notificationId);
  try {
    await setDoc(doc(db, 'admin_notifications', notifId), {
      notificationId: notifId,
      dedupeKey: notifId,
      category: 'promo',
      title: sanitizeStr(params.title, 120),
      message: sanitizeStr(params.message, 400),
      customerName: sanitizeStr(params.customerName || 'Customer', 100),
      customerId: sanitizeStr(params.customerId || '', 128),
      orderId: sanitizeStr(params.orderId || '', 128),
      orderNumber: sanitizeStr(params.orderNumber || '', 40),
      riderName: '',
      previousStatus: '',
      newStatus: '',
      totalAmount: Math.max(0, roundPeso(Number(params.totalAmount || 0))),
      actionTarget: 'orders',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Promo admin notification note:', err);
  }
}

export async function broadcastPromoAvailableToCustomerPush(params: {
  title: string;
  message: string;
  promoCode: string;
}): Promise<void> {
  if (isNativeBundledApp()) return;
  try {
    await apiRequest('/api/push/send', {
      method: 'POST',
      body: JSON.stringify({
        title: params.title,
        body: params.message,
        target: 'customers',
        data: { type: 'promo_available', promoCode: params.promoCode },
      }),
    });
  } catch {
    // Non-blocking push hint
  }
}

// === Atomic Promo Redemption (Order Placement) ===

export async function recordPromoRedemptionAtomic(params: {
  order: Order;
  promo: PromoCode;
  customerId: string;
  customerName: string;
  customerEmail: string;
  evaluation: StorePromoEvaluation;
}): Promise<{ redemptionId: string; alreadyRecorded: boolean }> {
  const { order, promo, customerId, customerName, customerEmail, evaluation } = params;
  const promoId = normalizePromoCode(promo.promoId || promo.code);
  const redemptionId = makePromoRedemptionId(order.id, promoId);
  const usageId = makePromoCustomerUsageId(promoId, customerId);

  const promoRef = doc(db, 'promoCodes', promoId);
  const redemptionRef = doc(db, 'promoRedemptions', redemptionId);
  const usageRef = doc(db, 'promoCustomerUsage', usageId);
  const nowMs = Date.now();

  let alreadyRecorded = false;
  try {
    await runTransaction(db, async (tx) => {
      const existingRedemption = await tx.get(redemptionRef);
      if (existingRedemption.exists()) {
        alreadyRecorded = true;
        return;
      }

      const [promoSnap, usageSnap] = await Promise.all([tx.get(promoRef), tx.get(usageRef)]);
      if (!promoSnap.exists()) {
        throw new Error(`Promo code "${promoId}" no longer exists.`);
      }
      const livePromo = normalizePromoCodeDoc(
        promoSnap.id,
        promoSnap.data() as Record<string, unknown>
      );
      const validCheck = isPromoCurrentlyValid(livePromo, nowMs);
      if (!validCheck.valid) {
        throw new Error(validCheck.reason || `Promo code "${promoId}" is no longer valid.`);
      }

      const currentUsage = usageSnap.exists()
        ? Math.max(0, Math.floor(Number(usageSnap.data().count || 0)))
        : 0;
      if (
        livePromo.maxRedemptionsPerCustomer > 0 &&
        currentUsage >= livePromo.maxRedemptionsPerCustomer
      ) {
        throw new Error(
          `You have already reached the usage limit for "${promoId}".`
        );
      }

      const isSellerFreeShip =
        livePromo.fundingSource === 'seller' && evaluation.sellerFundedShippingAmount > 0;

      tx.update(promoRef, {
        usedCount: livePromo.usedCount + 1,
        totalDiscountGranted: roundPeso(
          livePromo.totalDiscountGranted + evaluation.foodDiscount
        ),
        totalShippingDiscountGranted: roundPeso(
          livePromo.totalShippingDiscountGranted + evaluation.shippingDiscount
        ),
        updatedAt: serverTimestamp(),
      });

      tx.set(usageRef, {
        usageId,
        promoId,
        promoCode: promoId,
        customerId: sanitizeStr(customerId, 128),
        count: currentUsage + 1,
        lastOrderId: order.id,
        updatedAt: serverTimestamp(),
      });

      tx.set(redemptionRef, {
        redemptionId,
        promoId,
        promoCode: promoId,
        promoTitle: livePromo.title,
        discountType: livePromo.discountType,
        fundingSource: livePromo.fundingSource,
        scope: livePromo.scope,
        orderId: order.id,
        orderNumber: order.orderNumber || order.id,
        customerId: sanitizeStr(customerId, 128),
        customerName: sanitizeStr(customerName, 120) || 'Customer',
        customerEmail: sanitizeStr(customerEmail, 160),
        storeId: order.storeId,
        storeName: order.storeName,
        sellerUid: order.storeOwnerUid || livePromo.ownerUid || '',
        foodSubtotal: roundPeso(order.subtotal),
        originalDeliveryFee: roundPeso(order.originalDeliveryFee ?? order.deliveryFee),
        foodDiscountAmount: roundPeso(evaluation.foodDiscount),
        shippingDiscountAmount: roundPeso(evaluation.shippingDiscount),
        totalDiscountAmount: roundPeso(evaluation.totalSavings),
        sellerFundedAmount: roundPeso(evaluation.sellerFundedAmount),
        platformFundedAmount: roundPeso(evaluation.platformFundedAmount),
        walletDeductionStatus: isSellerFreeShip ? 'pending_acceptance' : 'not_applicable',
        walletTransactionId: '',
        reversalTransactionId: '',
        status: 'active',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('limit') ||
        err.message.includes('valid') ||
        err.message.includes('no longer'))
    ) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `promoRedemptions/${redemptionId}`);
  }

  if (!alreadyRecorded) {
    const sellerTargetUid = order.storeOwnerUid || promo.ownerUid;
    if (sellerTargetUid && promo.fundingSource === 'seller') {
      void emitPromoSellerNotification({
        notificationId: `${order.id}_${promoId}`,
        sellerUid: sellerTargetUid,
        storeId: order.storeId || '',
        storeName: order.storeName || '',
        type: 'promo_redeemed',
        title: `Promo Used: ${promoId}`,
        message:
          evaluation.sellerFundedShippingAmount > 0
            ? `Order #${order.orderNumber} used seller-funded FREE SHIPPING (${formatPesoAmount(evaluation.sellerFundedShippingAmount)}). This amount will be reserved from your Earning Balance when you accept the order.`
            : `Order #${order.orderNumber} redeemed promo ${promoId} (${formatPesoAmount(evaluation.totalSavings)} seller-funded discount).`,
        orderId: order.id,
        orderNumber: order.orderNumber,
      });
    }
    void emitPromoAdminNotification({
      notificationId: `${order.id}_${promoId}`,
      title: `Promo Redeemed: ${promoId}`,
      message: `${customerName || 'Customer'} redeemed ${promoId} on Order #${order.orderNumber} (${order.storeName}) — ${formatPesoAmount(evaluation.totalSavings)} off (${promo.fundingSource}-funded).`,
      customerId,
      customerName,
      orderId: order.id,
      orderNumber: order.orderNumber,
      totalAmount: evaluation.totalSavings,
    });
  }

  return { redemptionId, alreadyRecorded };
}

// === Seller Wallet Free-Shipping Promo Reserve / Reversal / Settlement ===

/**
 * Reserves seller-funded free shipping strictly from the seller's Earning Balance (`availableBalance`).
 * NEVER touches `topUpBalance` and NEVER allows a negative balance.
 * Strictly idempotent by `pship_res_${orderId}`.
 */
export async function reserveSellerShippingPromoAtomic(params: {
  order: Order;
  actorUid: string;
}): Promise<{ reserved: boolean; alreadyReserved: boolean; txId: string; amount: number }> {
  const { order, actorUid } = params;
  const sellerUid = sanitizeStr(order.storeOwnerUid, 128);
  const fee = roundPeso(
    Math.max(0, Number(order.sellerFundedShippingAmount || 0))
  );
  const txId = makePromoShippingReserveTxId(order.id);
  if (!sellerUid || fee <= 0) {
    return { reserved: false, alreadyReserved: false, txId, amount: 0 };
  }

  const walletRef = doc(db, 'sellerWallets', sellerUid);
  const txRef = doc(db, 'walletTransactions', txId);
  const promoCode = normalizePromoCode(order.promoCode || order.shippingPromoCode || '');
  const redemptionId = promoCode ? makePromoRedemptionId(order.id, promoCode) : '';
  const redemptionRef = redemptionId ? doc(db, 'promoRedemptions', redemptionId) : null;
  const originalDeliveryFee = roundPeso(
    Math.max(fee, Number(order.originalDeliveryFee ?? order.deliveryFee ?? fee))
  );
  const nowMs = Date.now();

  let alreadyReserved = false;
  try {
    await runTransaction(db, async (tx) => {
      const existingTx = await tx.get(txRef);
      if (existingTx.exists()) {
        alreadyReserved = true;
        return;
      }

      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) {
        throw new Error(
          `Insufficient Earning Balance to fund ${formatPesoAmount(fee)} free shipping for Order #${order.orderNumber}. Your Earning Balance is ₱0.00 (Top-Up Balance cannot be used for free shipping).`
        );
      }

      const walletData = walletSnap.data() as Record<string, unknown>;
      const prevAvailable = roundPeso(Number(walletData.availableBalance || 0));
      const prevReservedPromo = roundPeso(Number(walletData.reservedPromoBalance || 0));

      if (prevAvailable < fee) {
        throw new Error(
          `Insufficient Earning Balance to accept Order #${order.orderNumber}. Required free shipping reserve: ${formatPesoAmount(fee)}. Available Earning Balance: ${formatPesoAmount(prevAvailable)}. (Top-Up Balance is excluded.)`
        );
      }

      const newAvailable = roundPeso(prevAvailable - fee);
      const newReservedPromo = roundPeso(prevReservedPromo + fee);

      tx.update(walletRef, {
        availableBalance: newAvailable,
        reservedPromoBalance: newReservedPromo,
        lastTransactionId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.set(txRef, {
        transactionId: txId,
        sellerUid,
        storeId: order.storeId,
        storeName: order.storeName,
        orderId: order.id,
        orderNumber: order.orderNumber || order.id,
        withdrawalRequestId: '',
        type: 'promo_shipping_reserve',
        amount: -fee,
        grossAmount: originalDeliveryFee,
        commissionDeduction: 0,
        previousBalance: prevAvailable,
        newBalance: newAvailable,
        status: 'reserved',
        authorizedSource: 'promo_shipping_reserve',
        authorizedByUid: sanitizeStr(actorUid, 128),
        walletBucket: 'earning',
        promoCode,
        originalDeliveryFee,
        description: `Seller-funded free shipping reserved for Order #${order.orderNumber} (${promoCode || 'FREE SHIPPING'}). Delivery fee ${formatPesoAmount(originalDeliveryFee)} covered from Earning Balance.`,
        payoutReference: '',
        idempotencyKey: txId,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      if (redemptionRef) {
        const redSnap = await tx.get(redemptionRef);
        if (redSnap.exists()) {
          tx.update(redemptionRef, {
            walletDeductionStatus: 'reserved',
            walletTransactionId: txId,
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Insufficient Earning Balance')) {
      throw err;
    }
    handleFirestoreError(err, OperationType.WRITE, `walletTransactions/${txId}`);
  }

  return { reserved: !alreadyReserved, alreadyReserved, txId, amount: fee };
}

/**
 * Reverses a previously reserved seller-funded free shipping deduction back to Earning Balance
 * when an order is rejected or cancelled before delivery. Strictly idempotent.
 */
export async function reverseSellerShippingPromoAtomic(params: {
  order: Order;
  actorUid: string;
  reason?: string;
}): Promise<{ reversed: boolean; alreadyReversed: boolean; txId: string; amount: number }> {
  const { order, actorUid } = params;
  const sellerUid = sanitizeStr(order.storeOwnerUid, 128);
  const fee = roundPeso(
    Math.max(0, Number(order.sellerFundedShippingAmount || 0))
  );
  const resTxId = makePromoShippingReserveTxId(order.id);
  const revTxId = makePromoShippingRefundTxId(order.id);
  const setTxId = makePromoShippingSettleTxId(order.id);
  if (!sellerUid || fee <= 0) {
    return { reversed: false, alreadyReversed: false, txId: revTxId, amount: 0 };
  }

  const walletRef = doc(db, 'sellerWallets', sellerUid);
  const resTxRef = doc(db, 'walletTransactions', resTxId);
  const revTxRef = doc(db, 'walletTransactions', revTxId);
  const setTxRef = doc(db, 'walletTransactions', setTxId);
  const promoCode = normalizePromoCode(order.promoCode || order.shippingPromoCode || '');
  const redemptionId = promoCode ? makePromoRedemptionId(order.id, promoCode) : '';
  const redemptionRef = redemptionId ? doc(db, 'promoRedemptions', redemptionId) : null;
  const originalDeliveryFee = roundPeso(
    Math.max(fee, Number(order.originalDeliveryFee ?? order.deliveryFee ?? fee))
  );
  const nowMs = Date.now();

  let reversed = false;
  let alreadyReversed = false;
  try {
    await runTransaction(db, async (tx) => {
      const [existingRev, existingRes, existingSet] = await Promise.all([
        tx.get(revTxRef),
        tx.get(resTxRef),
        tx.get(setTxRef),
      ]);
      if (existingRev.exists()) {
        alreadyReversed = true;
        return;
      }
      if (existingSet.exists()) {
        // Already settled on delivered order — do not auto-reverse via cancel hook
        return;
      }
      if (!existingRes.exists()) {
        // Never reserved yet (cancelled while pending_acceptance): mark redemption cancelled
        if (redemptionRef) {
          const redSnap = await tx.get(redemptionRef);
          if (redSnap.exists()) {
            tx.update(redemptionRef, {
              status: 'cancelled',
              walletDeductionStatus: 'reversed',
              updatedAt: serverTimestamp(),
            });
          }
        }
        return;
      }

      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) return;
      const walletData = walletSnap.data() as Record<string, unknown>;
      const prevAvailable = roundPeso(Number(walletData.availableBalance || 0));
      const prevReservedPromo = roundPeso(Number(walletData.reservedPromoBalance || 0));
      const newAvailable = roundPeso(prevAvailable + fee);
      const newReservedPromo = roundPeso(Math.max(0, prevReservedPromo - fee));

      tx.update(walletRef, {
        availableBalance: newAvailable,
        reservedPromoBalance: newReservedPromo,
        lastTransactionId: revTxId,
        updatedAt: serverTimestamp(),
      });

      tx.set(revTxRef, {
        transactionId: revTxId,
        sellerUid,
        storeId: order.storeId,
        storeName: order.storeName,
        orderId: order.id,
        orderNumber: order.orderNumber || order.id,
        withdrawalRequestId: '',
        type: 'promo_shipping_refund',
        amount: fee,
        grossAmount: originalDeliveryFee,
        commissionDeduction: 0,
        previousBalance: prevAvailable,
        newBalance: newAvailable,
        status: 'reversed',
        authorizedSource: 'promo_shipping_refund',
        authorizedByUid: sanitizeStr(actorUid, 128),
        walletBucket: 'earning',
        promoCode,
        originalDeliveryFee,
        description: sanitizeStr(
          `Free shipping reserve refunded for cancelled Order #${order.orderNumber} (${promoCode || 'FREE SHIPPING'}). ${params.reason || ''}`,
          280
        ),
        payoutReference: '',
        idempotencyKey: revTxId,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      if (redemptionRef) {
        const redSnap = await tx.get(redemptionRef);
        if (redSnap.exists()) {
          tx.update(redemptionRef, {
            status: 'cancelled',
            walletDeductionStatus: 'reversed',
            reversalTransactionId: revTxId,
            updatedAt: serverTimestamp(),
          });
        }
      }
      reversed = true;
    });
  } catch (err) {
    console.warn('Promo shipping reversal note:', err);
  }

  return { reversed, alreadyReversed, txId: revTxId, amount: reversed ? fee : 0 };
}

/**
 * Finalizes a reserved seller-funded free shipping expense when an order is delivered/COD-settled.
 * Moves amount out of `reservedPromoBalance` into `totalPromoShippingSpent` with amount: 0
 * audit transaction so `availableBalance` is NEVER double-deducted.
 */
export async function settleSellerShippingPromoAtomic(params: {
  orderId: string;
  orderNumber: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  promoCode: string;
  originalDeliveryFee: number;
  sellerFundedShippingAmount: number;
  actorUid: string;
}): Promise<{ settled: boolean; alreadySettled: boolean; txId: string }> {
  const sellerUid = sanitizeStr(params.sellerUid, 128);
  const fee = roundPeso(Math.max(0, Number(params.sellerFundedShippingAmount || 0)));
  const resTxId = makePromoShippingReserveTxId(params.orderId);
  const revTxId = makePromoShippingRefundTxId(params.orderId);
  const setTxId = makePromoShippingSettleTxId(params.orderId);
  if (!sellerUid || fee <= 0) {
    return { settled: false, alreadySettled: false, txId: setTxId };
  }

  const walletRef = doc(db, 'sellerWallets', sellerUid);
  const resTxRef = doc(db, 'walletTransactions', resTxId);
  const revTxRef = doc(db, 'walletTransactions', revTxId);
  const setTxRef = doc(db, 'walletTransactions', setTxId);
  const promoCode = normalizePromoCode(params.promoCode || '');
  const redemptionId = promoCode ? makePromoRedemptionId(params.orderId, promoCode) : '';
  const redemptionRef = redemptionId ? doc(db, 'promoRedemptions', redemptionId) : null;
  const nowMs = Date.now();

  let settled = false;
  let alreadySettled = false;

  try {
    await runTransaction(db, async (tx) => {
      const [existingSet, existingRev, existingRes] = await Promise.all([
        tx.get(setTxRef),
        tx.get(revTxRef),
        tx.get(resTxRef),
      ]);
      if (existingSet.exists()) {
        alreadySettled = true;
        return;
      }
      if (existingRev.exists() || !existingRes.exists()) {
        return;
      }

      const walletSnap = await tx.get(walletRef);
      if (!walletSnap.exists()) return;
      const walletData = walletSnap.data() as Record<string, unknown>;
      const curAvailable = roundPeso(Number(walletData.availableBalance || 0));
      const prevReservedPromo = roundPeso(Number(walletData.reservedPromoBalance || 0));
      const prevShippingSpent = roundPeso(Number(walletData.totalPromoShippingSpent || 0));

      tx.update(walletRef, {
        reservedPromoBalance: roundPeso(Math.max(0, prevReservedPromo - fee)),
        totalPromoShippingSpent: roundPeso(prevShippingSpent + fee),
        lastTransactionId: setTxId,
        updatedAt: serverTimestamp(),
      });

      tx.set(setTxRef, {
        transactionId: setTxId,
        sellerUid,
        storeId: params.storeId,
        storeName: params.storeName,
        orderId: params.orderId,
        orderNumber: params.orderNumber || params.orderId,
        withdrawalRequestId: '',
        type: 'promo_shipping_settled',
        amount: 0,
        grossAmount: roundPeso(Math.max(fee, params.originalDeliveryFee || fee)),
        commissionDeduction: 0,
        previousBalance: curAvailable,
        newBalance: curAvailable,
        status: 'completed',
        authorizedSource: 'promo_shipping_settlement',
        authorizedByUid: sanitizeStr(params.actorUid, 128),
        walletBucket: 'earning',
        promoCode,
        originalDeliveryFee: roundPeso(Math.max(fee, params.originalDeliveryFee || fee)),
        description: `Seller-funded free shipping settled for delivered Order #${params.orderNumber} (${promoCode || 'FREE SHIPPING'} — ${formatPesoAmount(fee)} already reserved on acceptance, no duplicate deduction).`,
        payoutReference: '',
        idempotencyKey: setTxId,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      if (redemptionRef) {
        const redSnap = await tx.get(redemptionRef);
        if (redSnap.exists()) {
          tx.update(redemptionRef, {
            walletDeductionStatus: 'settled',
            updatedAt: serverTimestamp(),
          });
        }
      }
      settled = true;
    });
  } catch (err) {
    console.warn('Promo shipping settlement note:', err);
  }

  return { settled, alreadySettled, txId: setTxId };
}

// === Financial & Promotion Reporting Aggregations ===

export type PromoReportPeriod = 'daily' | 'weekly' | 'monthly' | 'all';

export interface PromoFinancialReport {
  period: PromoReportPeriod;
  totalRedemptions: number;
  activeRedemptions: number;
  cancelledRedemptions: number;
  totalPromotionalExpenses: number;
  totalPlatformFundedDiscounts: number;
  totalSellerFundedDiscounts: number;
  totalSellerFundedFreeShipping: number;
  totalPlatformFreeShipping: number;
  ordersGeneratedCount: number;
  perSeller: Array<{
    storeId: string;
    storeName: string;
    sellerUid: string;
    redemptionCount: number;
    foodDiscountTotal: number;
    freeShippingTotal: number;
    sellerFundedTotal: number;
    platformFundedTotal: number;
    grossSalesGenerated: number;
  }>;
  perCustomer: Array<{
    customerId: string;
    customerName: string;
    customerEmail: string;
    redemptionCount: number;
    totalSaved: number;
  }>;
  topCodes: Array<{
    promoCode: string;
    promoTitle: string;
    fundingSource: PromoFundingSource;
    discountType: PromoDiscountType;
    redemptionCount: number;
    totalDiscountGranted: number;
    shippingDiscountGranted: number;
    ordersGenerated: number;
  }>;
}

export function filterRedemptionsByPeriod(
  redemptions: PromoRedemption[],
  period: PromoReportPeriod,
  nowMs: number = Date.now()
): PromoRedemption[] {
  if (period === 'all') return redemptions;
  const msMap: Record<Exclude<PromoReportPeriod, 'all'>, number> = {
    daily: 24 * 60 * 60 * 1000,
    weekly: 7 * 24 * 60 * 60 * 1000,
    monthly: 30 * 24 * 60 * 60 * 1000,
  };
  const cutoff = nowMs - msMap[period];
  return redemptions.filter((r) => (r.createdAtMs || 0) >= cutoff);
}

export function buildPromoFinancialReport(
  redemptions: PromoRedemption[],
  period: PromoReportPeriod = 'all',
  nowMs: number = Date.now()
): PromoFinancialReport {
  const scoped = filterRedemptionsByPeriod(redemptions, period, nowMs);

  let activeRedemptions = 0;
  let cancelledRedemptions = 0;
  let totalPlatformFundedDiscounts = 0;
  let totalSellerFundedDiscounts = 0;
  let totalSellerFundedFreeShipping = 0;
  let totalPlatformFreeShipping = 0;

  const orderIds = new Set<string>();
  const sellerMap = new Map<
    string,
    {
      storeId: string;
      storeName: string;
      sellerUid: string;
      redemptionCount: number;
      foodDiscountTotal: number;
      freeShippingTotal: number;
      sellerFundedTotal: number;
      platformFundedTotal: number;
      grossSalesGenerated: number;
    }
  >();
  const customerMap = new Map<
    string,
    {
      customerId: string;
      customerName: string;
      customerEmail: string;
      redemptionCount: number;
      totalSaved: number;
    }
  >();
  const codeMap = new Map<
    string,
    {
      promoCode: string;
      promoTitle: string;
      fundingSource: PromoFundingSource;
      discountType: PromoDiscountType;
      redemptionCount: number;
      totalDiscountGranted: number;
      shippingDiscountGranted: number;
      orderIds: Set<string>;
    }
  >();

  for (const r of scoped) {
    if (r.status === 'cancelled' || r.status === 'refunded') {
      cancelledRedemptions += 1;
      continue;
    }
    activeRedemptions += 1;
    if (r.orderId) orderIds.add(r.orderId);

    totalPlatformFundedDiscounts = roundPeso(
      totalPlatformFundedDiscounts + r.platformFundedAmount
    );
    totalSellerFundedDiscounts = roundPeso(totalSellerFundedDiscounts + r.sellerFundedAmount);
    if (r.fundingSource === 'seller') {
      totalSellerFundedFreeShipping = roundPeso(
        totalSellerFundedFreeShipping + r.shippingDiscountAmount
      );
    } else {
      totalPlatformFreeShipping = roundPeso(
        totalPlatformFreeShipping + r.shippingDiscountAmount
      );
    }

    const sKey = r.storeId || r.storeName || 'unknown';
    const existingSeller = sellerMap.get(sKey) || {
      storeId: r.storeId,
      storeName: r.storeName || 'Store',
      sellerUid: r.sellerUid,
      redemptionCount: 0,
      foodDiscountTotal: 0,
      freeShippingTotal: 0,
      sellerFundedTotal: 0,
      platformFundedTotal: 0,
      grossSalesGenerated: 0,
    };
    existingSeller.redemptionCount += 1;
    existingSeller.foodDiscountTotal = roundPeso(
      existingSeller.foodDiscountTotal + r.foodDiscountAmount
    );
    existingSeller.freeShippingTotal = roundPeso(
      existingSeller.freeShippingTotal + r.shippingDiscountAmount
    );
    existingSeller.sellerFundedTotal = roundPeso(
      existingSeller.sellerFundedTotal + r.sellerFundedAmount
    );
    existingSeller.platformFundedTotal = roundPeso(
      existingSeller.platformFundedTotal + r.platformFundedAmount
    );
    existingSeller.grossSalesGenerated = roundPeso(
      existingSeller.grossSalesGenerated + r.foodSubtotal
    );
    sellerMap.set(sKey, existingSeller);

    const cKey = r.customerId || r.customerEmail || r.customerName || 'unknown';
    const existingCustomer = customerMap.get(cKey) || {
      customerId: r.customerId,
      customerName: r.customerName || 'Customer',
      customerEmail: r.customerEmail,
      redemptionCount: 0,
      totalSaved: 0,
    };
    existingCustomer.redemptionCount += 1;
    existingCustomer.totalSaved = roundPeso(existingCustomer.totalSaved + r.totalDiscountAmount);
    customerMap.set(cKey, existingCustomer);

    const pKey = r.promoCode || r.promoId;
    const existingCode = codeMap.get(pKey) || {
      promoCode: pKey,
      promoTitle: r.promoTitle || pKey,
      fundingSource: r.fundingSource,
      discountType: r.discountType,
      redemptionCount: 0,
      totalDiscountGranted: 0,
      shippingDiscountGranted: 0,
      orderIds: new Set<string>(),
    };
    existingCode.redemptionCount += 1;
    existingCode.totalDiscountGranted = roundPeso(
      existingCode.totalDiscountGranted + r.totalDiscountAmount
    );
    existingCode.shippingDiscountGranted = roundPeso(
      existingCode.shippingDiscountGranted + r.shippingDiscountAmount
    );
    if (r.orderId) existingCode.orderIds.add(r.orderId);
    codeMap.set(pKey, existingCode);
  }

  return {
    period,
    totalRedemptions: scoped.length,
    activeRedemptions,
    cancelledRedemptions,
    totalPromotionalExpenses: roundPeso(
      totalPlatformFundedDiscounts + totalSellerFundedDiscounts
    ),
    totalPlatformFundedDiscounts,
    totalSellerFundedDiscounts,
    totalSellerFundedFreeShipping,
    totalPlatformFreeShipping,
    ordersGeneratedCount: orderIds.size,
    perSeller: Array.from(sellerMap.values()).sort(
      (a, b) => b.sellerFundedTotal + b.platformFundedTotal - (a.sellerFundedTotal + a.platformFundedTotal)
    ),
    perCustomer: Array.from(customerMap.values()).sort((a, b) => b.totalSaved - a.totalSaved),
    topCodes: Array.from(codeMap.values())
      .map((c) => ({
        promoCode: c.promoCode,
        promoTitle: c.promoTitle,
        fundingSource: c.fundingSource,
        discountType: c.discountType,
        redemptionCount: c.redemptionCount,
        totalDiscountGranted: c.totalDiscountGranted,
        shippingDiscountGranted: c.shippingDiscountGranted,
        ordersGenerated: c.orderIds.size,
      }))
      .sort((a, b) => b.redemptionCount - a.redemptionCount),
  };
}
