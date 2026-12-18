import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from './firebase';
import { assertOfficialLaunchModeClient } from './launchMode';
import { apiRequest, isNativeBundledApp } from './api';
import {
  calculateRiderDeliveryFeeCommission,
  clampNumber,
  DEFAULT_FIXED_RIDER_COMMISSION,
  DEFAULT_PLATFORM_COMMISSION_PERCENT,
  DEFAULT_RIDER_COMMISSION_METHOD,
  DEFAULT_RIDER_COMMISSION_PERCENT,
  resolveEffectiveCommissionSetting,
  roundCurrency,
} from './riderCommissionMath';
import type {
  Order,
  Rider,
  RiderCodCollection,
  RiderCommissionCalculationResult,
  RiderCommissionMethod,
  RiderCommissionSetting,
  RiderDeliveryFeeTransaction,
} from '../types';

const COMMISSION_SETTINGS_COLLECTION = 'rider_commission_settings';
const DELIVERY_FEE_TRANSACTIONS_COLLECTION = 'rider_delivery_fee_transactions';

export function normalizeRiderCommissionSetting(
  docId: string,
  raw: Record<string, any>
): RiderCommissionSetting {
  const riderPct = roundCurrency(
    clampNumber(Number(raw.riderCommissionPercent ?? DEFAULT_RIDER_COMMISSION_PERCENT), 0, 100)
  );
  const platformPct = roundCurrency(100 - riderPct);
  const scope: 'default' | 'rider' = raw.scope === 'rider' || docId !== 'default' ? 'rider' : 'default';

  return {
    settingId: String(raw.settingId || docId),
    scope,
    riderDocId: scope === 'default' ? '' : String(raw.riderDocId || docId),
    riderId: String(raw.riderId || ''),
    riderName: String(raw.riderName || ''),
    useDefault: scope === 'default' ? false : Boolean(raw.useDefault),
    commissionMethod: raw.commissionMethod === 'fixed' ? 'fixed' : 'percentage',
    riderCommissionPercent: riderPct,
    platformCommissionPercent: platformPct,
    fixedRiderCommission: roundCurrency(
      clampNumber(Number(raw.fixedRiderCommission ?? DEFAULT_FIXED_RIDER_COMMISSION), 0, 10000)
    ),
    updatedByUid: String(raw.updatedByUid || ''),
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt || '',
  };
}

export function normalizeRiderDeliveryFeeTransaction(
  docId: string,
  raw: Record<string, any>
): RiderDeliveryFeeTransaction {
  const deliveryFee = roundCurrency(Number(raw.deliveryFee || 0));
  const riderEarnings = roundCurrency(Number(raw.riderEarnings || 0));
  const platformCommission = roundCurrency(Number(raw.platformCommission || 0));

  return {
    transactionId: String(raw.transactionId || docId),
    orderId: String(raw.orderId || docId),
    orderNumber: String(raw.orderNumber || ''),
    riderDocId: String(raw.riderDocId || ''),
    riderId: String(raw.riderId || ''),
    riderAuthUid: String(raw.riderAuthUid || ''),
    riderName: String(raw.riderName || 'Rider'),
    customerName: String(raw.customerName || 'Customer'),
    barangay: String(raw.barangay || ''),
    storeName: String(raw.storeName || ''),
    deliveryFee,
    totalOrderAmount: roundCurrency(Number(raw.totalOrderAmount || 0)),
    totalAmountCollected: roundCurrency(Number(raw.totalAmountCollected || 0)),
    commissionMethod: raw.commissionMethod === 'fixed' ? 'fixed' : 'percentage',
    rateSource: raw.rateSource === 'rider_override' ? 'rider_override' : 'default',
    riderCommissionPercent: roundCurrency(Number(raw.riderCommissionPercent || 0)),
    platformCommissionPercent: roundCurrency(Number(raw.platformCommissionPercent || 0)),
    fixedRiderCommission: roundCurrency(Number(raw.fixedRiderCommission || 0)),
    riderEarnings,
    platformCommission,
    netDeliveryFeeAfterCommission: roundCurrency(
      Number(raw.netDeliveryFeeAfterCommission ?? riderEarnings)
    ),
    calculationDetails: String(raw.calculationDetails || ''),
    collectionStatus: 'collected',
    orderStatus: 'delivered',
    deliveredAtMs: Number(raw.deliveredAtMs || 0),
    collectedAtMs: Number(raw.collectedAtMs || 0),
    collectedAt: raw.collectedAt || '',
    calculatedBy: raw.calculatedBy === 'backend' ? 'backend' : 'verified_rules',
    createdAt: raw.createdAt || '',
    updatedAt: raw.updatedAt || '',
  };
}

export function subscribeToRiderCommissionSettings(
  onUpdate: (settings: Record<string, RiderCommissionSetting>) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, COMMISSION_SETTINGS_COLLECTION), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, RiderCommissionSetting> = {};
      for (const docSnap of snap.docs) {
        map[docSnap.id] = normalizeRiderCommissionSetting(docSnap.id, docSnap.data());
      }
      onUpdate(map);
    },
    (err) => {
      console.error('Rider commission settings listener error:', err);
      onError?.(err);
    }
  );
}

export async function getEffectiveRiderCommissionSettingFromFirestore(riderDocId: string) {
  const settingsById: Record<string, RiderCommissionSetting> = {};

  try {
    const defSnap = await getDoc(doc(db, COMMISSION_SETTINGS_COLLECTION, 'default'));
    if (defSnap.exists()) {
      settingsById.default = normalizeRiderCommissionSetting(defSnap.id, defSnap.data());
    }
  } catch (err) {
    console.warn('Could not fetch default rider commission setting, using fallback 80/20:', err);
  }

  if (riderDocId && riderDocId !== 'default') {
    try {
      const riderSnap = await getDoc(doc(db, COMMISSION_SETTINGS_COLLECTION, riderDocId));
      if (riderSnap.exists()) {
        settingsById[riderDocId] = normalizeRiderCommissionSetting(
          riderSnap.id,
          riderSnap.data()
        );
      }
    } catch (err) {
      console.warn(`Could not fetch individual commission override for ${riderDocId}:`, err);
    }
  }

  return resolveEffectiveCommissionSetting(riderDocId, settingsById);
}

export async function saveDefaultRiderCommissionSetting(input: {
  commissionMethod: RiderCommissionMethod;
  riderCommissionPercent: number;
  fixedRiderCommission: number;
  adminUid: string;
}): Promise<RiderCommissionSetting> {
  const method: RiderCommissionMethod =
    input.commissionMethod === 'fixed' ? 'fixed' : DEFAULT_RIDER_COMMISSION_METHOD;
  const riderPct = roundCurrency(
    clampNumber(Number(input.riderCommissionPercent ?? DEFAULT_RIDER_COMMISSION_PERCENT), 0, 100)
  );
  const platformPct = roundCurrency(100 - riderPct);
  const fixedAmt = roundCurrency(
    clampNumber(Number(input.fixedRiderCommission ?? DEFAULT_FIXED_RIDER_COMMISSION), 0, 10000)
  );

  const ref = doc(db, COMMISSION_SETTINGS_COLLECTION, 'default');
  const existing = await getDoc(ref);
  const nowTs = serverTimestamp();

  const payload = {
    settingId: 'default',
    scope: 'default' as const,
    riderDocId: '',
    riderId: '',
    riderName: '',
    useDefault: false,
    commissionMethod: method,
    riderCommissionPercent: riderPct,
    platformCommissionPercent: platformPct,
    fixedRiderCommission: fixedAmt,
    updatedByUid: input.adminUid,
    createdAt: existing.exists() ? existing.data().createdAt || nowTs : nowTs,
    updatedAt: nowTs,
  };

  await setDoc(ref, payload);
  return normalizeRiderCommissionSetting('default', {
    ...payload,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

export async function saveIndividualRiderCommissionSetting(input: {
  rider: Pick<Rider, 'id' | 'riderId' | 'fullName'>;
  useDefault: boolean;
  commissionMethod: RiderCommissionMethod;
  riderCommissionPercent: number;
  fixedRiderCommission: number;
  adminUid: string;
}): Promise<RiderCommissionSetting | null> {
  const riderDocId = input.rider.id;
  if (!riderDocId || riderDocId === 'default') {
    throw new Error('Invalid rider identifier.');
  }

  const ref = doc(db, COMMISSION_SETTINGS_COLLECTION, riderDocId);
  if (input.useDefault) {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await deleteDoc(ref);
    }
    return null;
  }

  const method: RiderCommissionMethod =
    input.commissionMethod === 'fixed' ? 'fixed' : DEFAULT_RIDER_COMMISSION_METHOD;
  const riderPct = roundCurrency(
    clampNumber(Number(input.riderCommissionPercent ?? DEFAULT_RIDER_COMMISSION_PERCENT), 0, 100)
  );
  const platformPct = roundCurrency(100 - riderPct);
  const fixedAmt = roundCurrency(
    clampNumber(Number(input.fixedRiderCommission ?? DEFAULT_FIXED_RIDER_COMMISSION), 0, 10000)
  );

  const existing = await getDoc(ref);
  const nowTs = serverTimestamp();
  const riderDisplayName = String(input.rider.fullName || 'Rider').slice(0, 100);
  const payload = {
    settingId: riderDocId,
    scope: 'rider' as const,
    riderDocId,
    riderId: String(input.rider.riderId || riderDocId).slice(0, 40),
    riderName: riderDisplayName,
    useDefault: false,
    commissionMethod: method,
    riderCommissionPercent: riderPct,
    platformCommissionPercent: platformPct,
    fixedRiderCommission: fixedAmt,
    updatedByUid: input.adminUid,
    createdAt: existing.exists() ? existing.data().createdAt || nowTs : nowTs,
    updatedAt: nowTs,
  };

  await setDoc(ref, payload);
  return normalizeRiderCommissionSetting(riderDocId, {
    ...payload,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
}

async function computeAuthoritativeCommission(input: {
  deliveryFee: number;
  commissionMethod: RiderCommissionMethod;
  riderCommissionPercent: number;
  fixedRiderCommission: number;
  rateSource: 'default' | 'rider_override';
}): Promise<RiderCommissionCalculationResult> {
  if (!isNativeBundledApp()) {
    try {
      const serverResult = await apiRequest<RiderCommissionCalculationResult>(
        '/api/rider/delivery-fee-commission/calculate',
        {
          method: 'POST',
          body: {
            deliveryFee: input.deliveryFee,
            commissionMethod: input.commissionMethod,
            riderCommissionPercent: input.riderCommissionPercent,
            fixedRiderCommission: input.fixedRiderCommission,
            rateSource: input.rateSource,
          },
          requireAuth: true,
        }
      );
      if (
        serverResult &&
        Number.isFinite(serverResult.riderEarnings) &&
        Number.isFinite(serverResult.platformCommission)
      ) {
        return serverResult;
      }
    } catch (err) {
      console.warn(
        'Backend rider commission calculation unavailable; falling back to verified deterministic calculation:',
        err
      );
    }
  }

  return calculateRiderDeliveryFeeCommission({
    deliveryFee: input.deliveryFee,
    commissionMethod: input.commissionMethod,
    riderCommissionPercent: input.riderCommissionPercent,
    fixedRiderCommission: input.fixedRiderCommission,
    rateSource: input.rateSource,
    calculatedBy: 'verified_rules',
  });
}

/**
 * Automatically creates an immutable 1-to-1 delivery fee commission record keyed by orderId.
 * Strict financial safeguards:
 * 1. Only runs for successfully delivered orders with confirmed COD collection.
 * 2. Idempotent by orderId: never creates duplicate commission records or overwrites existing ones.
 * 3. Stores a permanent historical snapshot of commission rate & calculation details.
 */
export async function recordRiderDeliveryFeeTransaction(input: {
  order: Order;
  riderDocId: string;
  riderId?: string;
  riderAuthUid?: string;
  riderName: string;
  collectedAmount?: number;
  collectedAtMs?: number;
  confirmedCollected?: boolean;
}): Promise<{
  recorded: boolean;
  alreadyRecorded: boolean;
  reason?: string;
  transaction: RiderDeliveryFeeTransaction | null;
}> {
  const { order } = input;
  if (!order?.id) {
    return { recorded: false, alreadyRecorded: false, reason: 'missing_order_id', transaction: null };
  }
  if (order.status !== 'delivered') {
    return {
      recorded: false,
      alreadyRecorded: false,
      reason: 'order_not_delivered',
      transaction: null,
    };
  }
  if (!input.confirmedCollected && order.paymentStatus !== 'collected') {
    return {
      recorded: false,
      alreadyRecorded: false,
      reason: 'cod_not_collected',
      transaction: null,
    };
  }
  if (!input.riderDocId) {
    return {
      recorded: false,
      alreadyRecorded: false,
      reason: 'missing_rider_id',
      transaction: null,
    };
  }

  const txRef = doc(db, DELIVERY_FEE_TRANSACTIONS_COLLECTION, order.id);
  const existingSnap = await getDoc(txRef);
  if (existingSnap.exists()) {
    return {
      recorded: false,
      alreadyRecorded: true,
      transaction: normalizeRiderDeliveryFeeTransaction(existingSnap.id, existingSnap.data()),
    };
  }

  await assertOfficialLaunchModeClient('Delivery fee commission settlement');

  const effectiveRate = await getEffectiveRiderCommissionSettingFromFirestore(input.riderDocId);
  const calc = await computeAuthoritativeCommission({
    deliveryFee: roundCurrency(Number(order.deliveryFee || 0)),
    commissionMethod: effectiveRate.commissionMethod,
    riderCommissionPercent: effectiveRate.riderCommissionPercent,
    fixedRiderCommission: effectiveRate.fixedRiderCommission,
    rateSource: effectiveRate.rateSource,
  });

  const nowMs = input.collectedAtMs || order.codCollectedAtMs || Date.now();
  const deliveredAtMs =
    typeof order.deliveredAt === 'number' && order.deliveredAt > 0 ? order.deliveredAt : nowMs;
  const totalOrderAmount = roundCurrency(Number(order.totalAmount || 0));
  const totalAmountCollected = roundCurrency(
    Number.isFinite(input.collectedAmount) ? Number(input.collectedAmount) : totalOrderAmount
  );

  const payload = {
    transactionId: order.id,
    orderId: order.id,
    orderNumber: String(order.orderNumber || order.id).slice(0, 40),
    riderDocId: input.riderDocId,
    riderId: String(input.riderId || input.riderDocId).slice(0, 40),
    riderAuthUid: String(input.riderAuthUid || '').slice(0, 128),
    riderName: String(input.riderName || order.riderName || 'Rider').slice(0, 100),
    customerName: String(order.deliveryAddress?.fullName || 'Customer').slice(0, 100),
    barangay: String(order.deliveryAddress?.barangay || '').slice(0, 80),
    storeName: String(
      order.storeId === 'buhkari_house'
        ? 'Bailen Food Hub'
        : order.storeName || 'Bailen Food Hub'
    ).slice(0, 100),
    deliveryFee: calc.deliveryFee,
    totalOrderAmount,
    totalAmountCollected,
    commissionMethod: calc.commissionMethod,
    rateSource: calc.rateSource,
    riderCommissionPercent: calc.riderCommissionPercent,
    platformCommissionPercent: calc.platformCommissionPercent,
    fixedRiderCommission: calc.fixedRiderCommission,
    riderEarnings: calc.riderEarnings,
    platformCommission: calc.platformCommission,
    netDeliveryFeeAfterCommission: calc.netDeliveryFeeAfterCommission,
    calculationDetails: calc.calculationDetails.slice(0, 320),
    collectionStatus: 'collected' as const,
    orderStatus: 'delivered' as const,
    deliveredAtMs,
    collectedAtMs: nowMs,
    collectedAt: serverTimestamp(),
    calculatedBy: calc.calculatedBy,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  await setDoc(txRef, payload);

  return {
    recorded: true,
    alreadyRecorded: false,
    transaction: normalizeRiderDeliveryFeeTransaction(order.id, {
      ...payload,
      collectedAt: new Date(nowMs).toISOString(),
      createdAt: new Date(nowMs).toISOString(),
      updatedAt: new Date(nowMs).toISOString(),
    }),
  };
}

export function subscribeToAllDeliveryFeeTransactions(
  onUpdate: (transactions: RiderDeliveryFeeTransaction[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, DELIVERY_FEE_TRANSACTIONS_COLLECTION), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeRiderDeliveryFeeTransaction(d.id, d.data()))
        .sort((a, b) => (b.collectedAtMs || 0) - (a.collectedAtMs || 0));
      onUpdate(list);
    },
    (err) => {
      console.error('All delivery fee transactions listener error:', err);
      onError?.(err);
    }
  );
}

export function subscribeToRiderDeliveryFeeTransactions(
  riderDocId: string,
  onUpdate: (transactions: RiderDeliveryFeeTransaction[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!riderDocId) {
    onUpdate([]);
    return () => {};
  }
  const q = query(
    collection(db, DELIVERY_FEE_TRANSACTIONS_COLLECTION),
    where('riderDocId', '==', riderDocId),
    limit(250)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeRiderDeliveryFeeTransaction(d.id, d.data()))
        .sort((a, b) => (b.collectedAtMs || 0) - (a.collectedAtMs || 0));
      onUpdate(list);
    },
    (err) => {
      console.error('Rider delivery fee transactions listener error:', err);
      onError?.(err);
    }
  );
}

/**
 * Admin-only safe idempotent backfill for any previously delivered & COD-collected orders
 * that pre-date the automatic delivery fee commission ledger. Never overwrites existing records.
 */
export async function backfillMissingDeliveryFeeTransactions(params: {
  orders: Order[];
  codCollections: RiderCodCollection[];
  riders: Rider[];
  existingTransactions: RiderDeliveryFeeTransaction[];
}): Promise<{ createdCount: number; skippedCount: number }> {
  const existingOrderIds = new Set(params.existingTransactions.map((tx) => tx.orderId));
  const codByOrderId = new Map(params.codCollections.map((c) => [c.orderId, c]));
  const riderByDocId = new Map(params.riders.map((r) => [r.id, r]));

  let createdCount = 0;
  let skippedCount = 0;

  for (const order of params.orders) {
    if (order.status !== 'delivered' || order.paymentStatus !== 'collected') continue;
    if (existingOrderIds.has(order.id)) {
      skippedCount += 1;
      continue;
    }

    const cod = codByOrderId.get(order.id);
    const riderDocId = cod?.riderDocId || order.riderId || '';
    if (!riderDocId) continue;

    const rider = riderByDocId.get(riderDocId);
    const res = await recordRiderDeliveryFeeTransaction({
      order,
      riderDocId,
      riderId: cod?.riderId || rider?.riderId || riderDocId,
      riderAuthUid: cod?.riderAuthUid || rider?.uid || '',
      riderName: cod?.riderName || rider?.fullName || order.riderName || 'Rider',
      collectedAmount: cod?.collectedAmount ?? order.totalAmount,
      collectedAtMs:
        cod?.collectedAtMs ||
        order.codCollectedAtMs ||
        (typeof order.deliveredAt === 'number' ? order.deliveredAt : Date.now()),
      confirmedCollected: true,
    });

    if (res.recorded) {
      createdCount += 1;
      existingOrderIds.add(order.id);
    } else {
      skippedCount += 1;
    }
  }

  return { createdCount, skippedCount };
}

export {
  DEFAULT_FIXED_RIDER_COMMISSION,
  DEFAULT_PLATFORM_COMMISSION_PERCENT,
  DEFAULT_RIDER_COMMISSION_METHOD,
  DEFAULT_RIDER_COMMISSION_PERCENT,
};
