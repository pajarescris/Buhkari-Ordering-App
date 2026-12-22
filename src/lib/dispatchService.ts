import {
  collection,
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
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, db, handleFirestoreError, OperationType } from './firebase';
import { apiRequest } from './api';
import { assertOfficialLaunchModeClient } from './launchMode';
import { normalizeBailenBarangay } from './bailen';
import { getTimestampMs, sanitizeStr } from './catalog';
import { ensureOrderNotification, triggerOrderStatusPush } from './messaging';
import {
  calculateRiderDeliveryFeeCommission,
  resolveEffectiveCommissionSetting,
} from './riderCommissionMath';
import {
  DEFAULT_FIXED_RIDER_COMMISSION,
  DEFAULT_RIDER_COMMISSION_METHOD,
  DEFAULT_RIDER_COMMISSION_PERCENT,
} from './riderCommissionMath';
import {
  FIELD_LIMITS,
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  type DeliveryDispatch,
  type DeliveryDispatchStatus,
  type DispatchEvent,
  type DispatchSettings,
  type MarketplaceStore,
  type Order,
  type Rider,
  type RiderCommissionSetting,
  type StatusHistoryEntry,
  type TimestampLike,
} from '../types';

export const DEFAULT_DISPATCH_SETTINGS: DispatchSettings = {
  settingId: 'default',
  unassignedAlertThresholdMinutes: 5,
  repeatAlertIntervalMinutes: 5,
  enableOverdueAdminAlerts: true,
  autoPublishOnReady: true,
  updatedByAdminUid: '',
  updatedAt: null,
  updatedAtMs: 0,
};

/**
 * Strictly forbidden PII fields that must NEVER appear inside `/deliveryDispatches`
 * or pre-acceptance Rider UI / push notifications.
 */
export const PII_FORBIDDEN_DISPATCH_KEYS = [
  'customerPhone',
  'mobileNumber',
  'streetAddress',
  'houseNumber',
  'landmark',
  'latitude',
  'longitude',
  'mapAddress',
  'ownerPhone',
  'sellerPhone',
  'customerEmail',
  'customerName',
] as const;

export function sanitizeDispatchDocId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned || `disp_${Date.now()}`;
}

export function isRiderEligibleForOpenDispatch(
  rider: Rider | null | undefined,
  excludingOrderId?: string
): { eligible: boolean; reason?: string } {
  if (!rider) {
    return { eligible: false, reason: 'Please sign in with an approved Rider account.' };
  }
  if (!rider.isActive || rider.accountStatus === 'inactive') {
    return {
      eligible: false,
      reason: 'Your rider account is inactive or pending admin activation.',
    };
  }
  if (!rider.isAvailable || rider.availability === 'offline') {
    return {
      eligible: false,
      reason: 'You are currently Offline. Switch your status to Online to accept delivery requests.',
    };
  }
  const activeId = String(rider.activeDispatchId || '').trim();
  if (activeId && activeId !== excludingOrderId) {
    return {
      eligible: false,
      reason: 'Complete your current active delivery before accepting a new delivery request.',
    };
  }
  return { eligible: true };
}

export function computeEstimatedRiderSplit(
  deliveryFee: number,
  riderDocId?: string,
  commissionSettingsById?: Record<string, RiderCommissionSetting>
): { riderEarningsEstimate: number; platformCommissionEstimate: number } {
  const fee = Math.max(0, Number(deliveryFee || 0));
  if (commissionSettingsById) {
    const effective = resolveEffectiveCommissionSetting(
      riderDocId || 'default',
      commissionSettingsById
    );
    const calc = calculateRiderDeliveryFeeCommission({
      deliveryFee: fee,
      commissionMethod: effective.commissionMethod,
      riderCommissionPercent: effective.riderCommissionPercent,
      fixedRiderCommission: effective.fixedRiderCommission,
      rateSource: effective.rateSource,
      calculatedBy: 'verified_rules',
    });
    return {
      riderEarningsEstimate: calc.riderEarnings,
      platformCommissionEstimate: calc.platformCommission,
    };
  }
  const calc = calculateRiderDeliveryFeeCommission({
    deliveryFee: fee,
    commissionMethod: DEFAULT_RIDER_COMMISSION_METHOD,
    riderCommissionPercent: DEFAULT_RIDER_COMMISSION_PERCENT,
    fixedRiderCommission: DEFAULT_FIXED_RIDER_COMMISSION,
    rateSource: 'default',
    calculatedBy: 'verified_rules',
  });
  return {
    riderEarningsEstimate: calc.riderEarnings,
    platformCommissionEstimate: calc.platformCommission,
  };
}

export function buildDispatchItemSummary(order: Pick<Order, 'items'>): {
  itemCount: number;
  itemSummaryPreview: string;
} {
  const items = Array.isArray(order.items) ? order.items : [];
  const itemCount = items.reduce(
    (sum, item) => sum + Math.max(1, Math.floor(Number(item?.quantity || 1))),
    0
  );
  const parts = items
    .slice(0, 3)
    .map((item) => {
      const qty = Math.max(1, Math.floor(Number(item?.quantity || 1)));
      const name = sanitizeStr(String(item?.name || 'Item'), 48);
      return `${qty}x ${name}`;
    })
    .filter(Boolean);
  const remaining = Math.max(0, items.length - 3);
  const rawSummary =
    remaining > 0 ? `${parts.join(', ')} +${remaining} more` : parts.join(', ');
  return {
    itemCount: Math.max(1, itemCount || 1),
    itemSummaryPreview: sanitizeStr(rawSummary || '1 item', 180),
  };
}

export function buildPiiFreeDispatchPayload(params: {
  order: Order;
  storeCategory?: string;
  pickupBarangay?: string;
  status?: DeliveryDispatchStatus;
  publishVersion?: number;
  reopenCount?: number;
  readyAtMs?: number;
}): Omit<DeliveryDispatch, 'createdAt' | 'updatedAt'> {
  const { order } = params;
  const dispatchId = sanitizeDispatchDocId(order.id);
  const storeId = sanitizeStr(order.storeId || FLAGSHIP_STORE_ID, 128) || FLAGSHIP_STORE_ID;
  const storeName =
    storeId === FLAGSHIP_STORE_ID
      ? FLAGSHIP_STORE_NAME
      : sanitizeStr(order.storeName || 'Partner Store', 100) || 'Partner Store';
  const deliveryBarangay =
    normalizeBailenBarangay(order.barangay || order.deliveryAddress?.barangay || '') ||
    sanitizeStr(order.barangay || order.deliveryAddress?.barangay || 'Bailen, Cavite', 80);

  const pickupBrgy =
    normalizeBailenBarangay(params.pickupBarangay || '') ||
    (storeId === FLAGSHIP_STORE_ID ? 'Poblacion I' : 'Bailen, Cavite');
  const pickupArea = pickupBrgy.toLowerCase().includes('bailen')
    ? pickupBrgy
    : `Brgy. ${pickupBrgy}, Bailen`;

  const fee = Number(Math.max(0, Number(order.deliveryFee || 0)).toFixed(2));
  const { riderEarningsEstimate, platformCommissionEstimate } =
    computeEstimatedRiderSplit(fee);
  const { itemCount, itemSummaryPreview } = buildDispatchItemSummary(order);
  const readyAtMs =
    params.readyAtMs ||
    getTimestampMs(order.readyForDeliveryAt) ||
    Date.now();

  const payload: Omit<DeliveryDispatch, 'createdAt' | 'updatedAt'> = {
    dispatchId,
    orderId: dispatchId,
    orderNumber: sanitizeStr(order.orderNumber || dispatchId.slice(0, 10), 40),
    storeId,
    storeName,
    storeCategory: sanitizeStr(params.storeCategory || (storeId === FLAGSHIP_STORE_ID ? 'Food & Biryani' : 'Marketplace Store'), 60),
    storeOwnerUid: sanitizeStr(order.storeOwnerUid || '', 128),
    pickupArea: sanitizeStr(pickupArea, 100),
    deliveryBarangay: sanitizeStr(deliveryBarangay, 80),
    deliveryDistanceKm:
      typeof order.deliveryDistanceKm === 'number' && Number.isFinite(order.deliveryDistanceKm)
        ? Number(order.deliveryDistanceKm.toFixed(2))
        : null,
    estimatedDurationMinutes:
      typeof order.deliveryDurationMinutes === 'number' && Number.isFinite(order.deliveryDurationMinutes)
        ? Math.round(order.deliveryDurationMinutes)
        : null,
    deliveryFee: fee,
    riderEarningsEstimate,
    platformCommissionEstimate,
    orderTotalAmount: Number(Math.max(0, Number(order.totalAmount || 0)).toFixed(2)),
    paymentMethod: 'COD',
    itemCount,
    itemSummaryPreview,
    preparationStatus: 'ready_for_pickup',
    status: params.status || 'available',
    assignedRiderDocId: '',
    assignedRiderId: '',
    assignedRiderName: '',
    assignedRiderAuthUid: '',
    acceptedAtMs: 0,
    reopenCount: Math.max(0, Math.floor(params.reopenCount || 0)),
    releaseRequestReason: '',
    releaseRequestedByRiderDocId: '',
    releaseRequestedAtMs: 0,
    overdueAlertCount: 0,
    lastOverdueAlertAtMs: 0,
    lastPushSentVersion: 0,
    publishVersion: Math.max(1, Math.floor(params.publishVersion || 1)),
    readyAtMs,
  };

  // Defensive runtime assertion: ensure zero PII keys ever enter the payload
  for (const forbidden of PII_FORBIDDEN_DISPATCH_KEYS) {
    if (forbidden in (payload as Record<string, unknown>)) {
      delete (payload as Record<string, unknown>)[forbidden];
    }
  }
  return payload;
}

export function normalizeDeliveryDispatch(
  docId: string,
  raw: Record<string, unknown>
): DeliveryDispatch {
  const statusCandidate = String(raw.status || 'available');
  const validStatuses: DeliveryDispatchStatus[] = [
    'available',
    'accepted',
    'release_requested',
    'reopened',
    'completed',
    'cancelled',
  ];
  const status: DeliveryDispatchStatus = validStatuses.includes(
    statusCandidate as DeliveryDispatchStatus
  )
    ? (statusCandidate as DeliveryDispatchStatus)
    : 'available';

  return {
    dispatchId: String(raw.dispatchId || docId),
    orderId: String(raw.orderId || docId),
    orderNumber: String(raw.orderNumber || docId),
    storeId: String(raw.storeId || FLAGSHIP_STORE_ID),
    storeName: String(raw.storeName || FLAGSHIP_STORE_NAME),
    storeCategory: String(raw.storeCategory || 'Food & Marketplace'),
    storeOwnerUid: String(raw.storeOwnerUid || ''),
    pickupArea: String(raw.pickupArea || 'Bailen, Cavite'),
    deliveryBarangay: String(raw.deliveryBarangay || 'Bailen, Cavite'),
    deliveryDistanceKm:
      typeof raw.deliveryDistanceKm === 'number' && Number.isFinite(raw.deliveryDistanceKm)
        ? raw.deliveryDistanceKm
        : null,
    estimatedDurationMinutes:
      typeof raw.estimatedDurationMinutes === 'number' && Number.isFinite(raw.estimatedDurationMinutes)
        ? raw.estimatedDurationMinutes
        : null,
    deliveryFee: Number(raw.deliveryFee || 0),
    riderEarningsEstimate: Number(raw.riderEarningsEstimate || 0),
    platformCommissionEstimate: Number(raw.platformCommissionEstimate || 0),
    orderTotalAmount: Number(raw.orderTotalAmount || 0),
    paymentMethod: 'COD',
    itemCount: Math.max(1, Number(raw.itemCount || 1)),
    itemSummaryPreview: String(raw.itemSummaryPreview || ''),
    preparationStatus: 'ready_for_pickup',
    status,
    assignedRiderDocId: String(raw.assignedRiderDocId || ''),
    assignedRiderId: String(raw.assignedRiderId || ''),
    assignedRiderName: String(raw.assignedRiderName || ''),
    assignedRiderAuthUid: String(raw.assignedRiderAuthUid || ''),
    acceptedAtMs: Number(raw.acceptedAtMs || 0),
    reopenCount: Number(raw.reopenCount || 0),
    releaseRequestReason: String(raw.releaseRequestReason || ''),
    releaseRequestedByRiderDocId: String(raw.releaseRequestedByRiderDocId || ''),
    releaseRequestedAtMs: Number(raw.releaseRequestedAtMs || 0),
    overdueAlertCount: Number(raw.overdueAlertCount || 0),
    lastOverdueAlertAtMs: Number(raw.lastOverdueAlertAtMs || 0),
    lastPushSentVersion: Number(raw.lastPushSentVersion || 0),
    publishVersion: Number(raw.publishVersion || 1),
    readyAtMs: Number(raw.readyAtMs || getTimestampMs(raw.createdAt as TimestampLike) || Date.now()),
    createdAt: (raw.createdAt as DeliveryDispatch['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as DeliveryDispatch['updatedAt']) ?? null,
  };
}

export async function resolveStoreDispatchMeta(
  order: Pick<Order, 'storeId' | 'storeName'>
): Promise<{ storeCategory: string; pickupBarangay: string }> {
  const storeId = String(order.storeId || FLAGSHIP_STORE_ID).trim();
  if (!storeId || storeId === FLAGSHIP_STORE_ID) {
    return { storeCategory: 'Arabic & Biryani', pickupBarangay: 'Poblacion I' };
  }
  try {
    const snap = await getDoc(doc(db, 'stores', storeId));
    if (snap.exists()) {
      const store = snap.data() as Partial<MarketplaceStore>;
      return {
        storeCategory: sanitizeStr(store.category || 'Marketplace Store', 60),
        pickupBarangay: sanitizeStr(store.barangay || 'Bailen, Cavite', 60),
      };
    }
  } catch {
    // Non-fatal fallback
  }
  return { storeCategory: 'Marketplace Store', pickupBarangay: 'Bailen, Cavite' };
}

/**
 * Idempotently publishes a PII-free delivery dispatch document when a confirmed order
 * transitions to READY TO PICKUP (`ready_for_delivery`) with no assigned rider.
 * Supports Food, Grocery, Meat, and Fish marketplace stores seamlessly.
 */
export async function publishDispatchForReadyOrder(params: {
  order: Order;
  actorRole: 'seller' | 'admin';
  actorId: string;
  actorName: string;
  storeMeta?: { storeCategory?: string; pickupBarangay?: string };
}): Promise<{ created: boolean; dispatch: DeliveryDispatch | null }> {
  const { order } = params;
  if (order.status !== 'ready_for_delivery' || (order.riderId || order.assignedRiderId)) {
    return { created: false, dispatch: null };
  }

  const dispatchRef = doc(db, 'deliveryDispatches', order.id);
  try {
    const existingSnap = await getDoc(dispatchRef).catch(() => null);
    if (existingSnap?.exists()) {
      const existing = normalizeDeliveryDispatch(
        existingSnap.id,
        existingSnap.data() as Record<string, unknown>
      );
      return { created: false, dispatch: existing };
    }

    const meta = params.storeMeta?.storeCategory
      ? {
          storeCategory: params.storeMeta.storeCategory,
          pickupBarangay: params.storeMeta.pickupBarangay || 'Bailen, Cavite',
        }
      : await resolveStoreDispatchMeta(order);

    const payload = buildPiiFreeDispatchPayload({
      order,
      storeCategory: meta.storeCategory,
      pickupBarangay: meta.pickupBarangay,
      status: 'available',
      publishVersion: 1,
      reopenCount: 0,
    });

    await setDoc(dispatchRef, {
      ...payload,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const eventId = sanitizeDispatchDocId(`evt_pub_${order.id}_v1`);
    await setDoc(doc(db, 'dispatchEvents', eventId), {
      eventId,
      dispatchId: order.id,
      orderId: order.id,
      orderNumber: payload.orderNumber,
      eventType: 'published',
      actorRole: params.actorRole,
      actorId: sanitizeStr(params.actorId, 128),
      actorName: sanitizeStr(params.actorName, 100),
      riderDocId: '',
      riderName: '',
      previousRiderDocId: '',
      note: sanitizeStr(
        `Order #${payload.orderNumber} (${payload.storeName}) marked Ready to Pickup and published to Open Rider Dispatch`,
        240
      ),
      createdAt: serverTimestamp(),
      createdAtMs: Date.now(),
    }).catch(() => {});

    return {
      created: true,
      dispatch: { ...payload, createdAt: Date.now(), updatedAt: Date.now() },
    };
  } catch (err) {
    console.warn('Dispatch publish sync note:', err);
    return { created: false, dispatch: null };
  }
}

/**
 * Real-time listener for Riders viewing open delivery requests (`available` | `reopened`).
 */
export function subscribeToAvailableDispatches(
  onDispatches: (dispatches: DeliveryDispatch[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'deliveryDispatches'),
    where('status', 'in', ['available', 'reopened']),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeDeliveryDispatch(d.id, d.data() as Record<string, unknown>))
        .filter(
          (d) =>
            (d.status === 'available' || d.status === 'reopened') &&
            !d.assignedRiderDocId
        )
        .sort((a, b) => (a.readyAtMs || 0) - (b.readyAtMs || 0));
      onDispatches(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

/**
 * Real-time listener for Sellers viewing dispatch status of their own store orders.
 */
export function subscribeToStoreDispatches(
  storeOwnerUid: string,
  onDispatches: (dispatches: DeliveryDispatch[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'deliveryDispatches'),
    where('storeOwnerUid', '==', storeOwnerUid),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeDeliveryDispatch(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.readyAtMs || 0) - (a.readyAtMs || 0));
      onDispatches(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

/**
 * Real-time Admin Dispatch Monitor listener (all dispatches).
 */
export function subscribeToAllDispatchesAdmin(
  onDispatches: (dispatches: DeliveryDispatch[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'deliveryDispatches'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeDeliveryDispatch(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.readyAtMs || 0) - (a.readyAtMs || 0));
      onDispatches(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToDispatchEventsAdmin(
  onEvents: (events: DispatchEvent[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'dispatchEvents'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as DispatchEvent)
        .sort((a, b) => (b.createdAtMs || getTimestampMs(b.createdAt)) - (a.createdAtMs || getTimestampMs(a.createdAt)));
      onEvents(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToDispatchSettings(
  onSettings: (settings: DispatchSettings) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const ref = doc(db, 'dispatchSettings', 'default');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onSettings(DEFAULT_DISPATCH_SETTINGS);
        return;
      }
      const data = snap.data() as Partial<DispatchSettings>;
      onSettings({
        settingId: 'default',
        unassignedAlertThresholdMinutes: Math.max(
          1,
          Number(data.unassignedAlertThresholdMinutes || DEFAULT_DISPATCH_SETTINGS.unassignedAlertThresholdMinutes)
        ),
        repeatAlertIntervalMinutes: Math.max(
          1,
          Number(data.repeatAlertIntervalMinutes || DEFAULT_DISPATCH_SETTINGS.repeatAlertIntervalMinutes)
        ),
        enableOverdueAdminAlerts: data.enableOverdueAdminAlerts !== false,
        autoPublishOnReady: data.autoPublishOnReady !== false,
        updatedByAdminUid: String(data.updatedByAdminUid || ''),
        updatedAt: data.updatedAt ?? null,
        updatedAtMs: Number(data.updatedAtMs || 0),
      });
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function adminUpdateDispatchSettings(params: {
  unassignedAlertThresholdMinutes: number;
  repeatAlertIntervalMinutes: number;
  enableOverdueAdminAlerts: boolean;
  autoPublishOnReady: boolean;
  adminUid: string;
}): Promise<void> {
  const threshold = Math.max(1, Math.min(180, Math.round(params.unassignedAlertThresholdMinutes)));
  const repeat = Math.max(1, Math.min(180, Math.round(params.repeatAlertIntervalMinutes)));
  try {
    await setDoc(doc(db, 'dispatchSettings', 'default'), {
      settingId: 'default',
      unassignedAlertThresholdMinutes: threshold,
      repeatAlertIntervalMinutes: repeat,
      enableOverdueAdminAlerts: Boolean(params.enableOverdueAdminAlerts),
      autoPublishOnReady: Boolean(params.autoPublishOnReady),
      updatedByAdminUid: sanitizeStr(params.adminUid, 128),
      updatedAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'dispatchSettings/default');
  }
}

export interface AcceptDispatchResult {
  outcome: 'accepted' | 'already_yours';
  orderId: string;
  orderNumber: string;
}

const RACE_LOST_MESSAGE = 'Sorry, this delivery has already been accepted by another rider.';

function sanitizeHistoryForDispatch(
  entries: StatusHistoryEntry[] | undefined,
  fallbackStatus: Order['status'],
  createdMs: number
): StatusHistoryEntry[] {
  const list = Array.isArray(entries) ? [...entries] : [];
  if (list.length > 35) {
    return [list[0], ...list.slice(list.length - 34)];
  }
  if (list.length === 0) {
    return [
      {
        status: fallbackStatus,
        note: 'Order updated',
        timestampMs: createdMs || Date.now(),
        actorRole: 'rider',
      },
    ];
  }
  return list;
}

async function notifyCustomerAndSellerAfterRiderAccept(params: {
  order: Pick<Order, 'id' | 'orderNumber' | 'customerId' | 'storeId' | 'storeName' | 'storeOwnerUid'>;
  riderName: string;
}): Promise<void> {
  const { order, riderName } = params;

  // 1. Customer in-app notification ("Rider Assigned to Your Order")
  await ensureOrderNotification(
    {
      id: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      status: 'rider_assigned',
      riderName,
      cancelReason: '',
    },
    'rider_assigned'
  ).catch(() => {});

  // 2. Customer push fallback via server API when available
  void triggerOrderStatusPush(
    {
      id: order.id,
      orderNumber: order.orderNumber,
      customerId: order.customerId,
      status: 'rider_assigned',
    },
    'rider_assigned'
  ).catch(() => {});

  // 3. Seller notification (for marketplace stores with a storeOwnerUid)
  if (order.storeOwnerUid && order.storeId && order.storeId !== FLAGSHIP_STORE_ID) {
    const sellerNotifId = sanitizeDispatchDocId(`seller_rider_acc_${order.id}`);
    await setDoc(doc(db, 'notifications', sellerNotifId), {
      notificationId: sellerNotifId,
      recipientUid: order.storeOwnerUid,
      storeId: order.storeId,
      storeName: sanitizeStr(order.storeName || 'Your Store', 100),
      type: 'order_status',
      title: 'Rider Accepted Delivery Request',
      message: `Rider ${riderName} accepted Order #${order.orderNumber} and is heading to your store for pickup.`,
      relatedOrderId: order.id,
      orderNumber: sanitizeStr(order.orderNumber, 40),
      actionTarget: 'orders',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }

  // 4. Mirror assignment to Cloud SQL if running web server
  void apiRequest(`/api/rider/orders/${encodeURIComponent(order.id)}/status`, {
    method: 'PATCH',
    requireAuth: true,
    body: { status: 'rider_assigned', note: `Accepted via Open Dispatch by ${riderName}` },
  }).catch(() => {});
}

/**
 * First-come, first-served atomic delivery acceptance.
 * Tries authoritative Cloud Function `acceptDeliveryDispatch` first, and transparently
 * falls back to an atomic Firestore `runTransaction` enforced by `firestore.rules`
 * when Cloud Functions are not yet deployed or reachable.
 */
export async function acceptDeliveryDispatchAtomic(params: {
  orderId: string;
  rider: Rider;
  riderAuthUid: string;
}): Promise<AcceptDispatchResult> {
  await assertOfficialLaunchModeClient('Accepting delivery requests');
  const { orderId, rider, riderAuthUid } = params;

  const eligibility = isRiderEligibleForOpenDispatch(rider, orderId);
  if (!eligibility.eligible) {
    throw new Error(eligibility.reason || 'You are not eligible to accept deliveries right now.');
  }

  // 1. Prefer authoritative server callable Cloud Function when deployed
  let shouldFallbackToClientTx = false;
  try {
    const functions = getFunctions(app, 'us-central1');
    const callable = httpsCallable<
      { orderId: string; riderDocId: string },
      { outcome?: 'accepted' | 'already_yours'; orderId?: string; orderNumber?: string }
    >(functions, 'acceptDeliveryDispatch');
    const response = await callable({ orderId, riderDocId: rider.id });
    if (response.data?.outcome) {
      return {
        outcome: response.data.outcome,
        orderId: response.data.orderId || orderId,
        orderNumber: response.data.orderNumber || orderId,
      };
    }
  } catch (fnErr) {
    const code =
      typeof fnErr === 'object' && fnErr !== null && 'code' in fnErr
        ? String((fnErr as { code?: unknown }).code || '').toLowerCase()
        : '';
    const msg = fnErr instanceof Error ? fnErr.message : String(fnErr);

    if (
      msg.includes('already been accepted by another rider') ||
      code === 'functions/failed-precondition' ||
      code === 'functions/already-exists'
    ) {
      throw new Error(
        msg.includes('already') ? msg : RACE_LOST_MESSAGE
      );
    }
    if (code === 'functions/permission-denied') {
      throw new Error(msg || 'Your rider account is not authorized for delivery dispatch.');
    }
    // Un-deployed or network/CORS fallback -> run atomic Firestore transaction directly
    shouldFallbackToClientTx = true;
  }

  if (!shouldFallbackToClientTx) {
    throw new Error(RACE_LOST_MESSAGE);
  }

  // 2. Atomic Firestore runTransaction (enforced by firestore.rules getAfter + single-winner lock)
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'deliveryDispatches', orderId);
  const riderRef = doc(db, 'riders', rider.id);
  const nowMs = Date.now();

  const txResult = await runTransaction(db, async (tx) => {
    const [riderSnap, dispatchSnap, orderSnap] = await Promise.all([
      tx.get(riderRef),
      tx.get(dispatchRef),
      tx.get(orderRef),
    ]);

    if (!riderSnap.exists()) {
      throw new Error('Your rider profile was not found. Please contact admin.');
    }
    const riderData = riderSnap.data() as Record<string, unknown>;
    const riderActive = riderData.isActive === true && riderData.accountStatus !== 'inactive';
    const riderOnline = riderData.isAvailable === true && riderData.availability !== 'offline';
    const existingActiveDispatchId = String(riderData.activeDispatchId || '').trim();

    if (!riderActive) {
      throw new Error('Your rider account is currently inactive.');
    }
    if (!riderOnline) {
      throw new Error('Please switch your status to Online before accepting deliveries.');
    }

    if (!orderSnap.exists()) {
      throw new Error('This order is no longer available.');
    }
    const orderData = orderSnap.data() as Record<string, unknown>;
    const orderStatus = String(orderData.status || orderData.orderStatus || '').toLowerCase();
    const currentAssignedRiderId = String(orderData.riderId || orderData.assignedRiderId || '').trim();
    const orderNumber = String(orderData.orderNumber || orderId);

    // Double-tap / retry idempotency: already won by this exact rider
    if (
      orderStatus === 'rider_assigned' &&
      currentAssignedRiderId === rider.id &&
      (!dispatchSnap.exists() ||
        String((dispatchSnap.data() as Record<string, unknown>).assignedRiderDocId || '') === rider.id)
    ) {
      return {
        outcome: 'already_yours' as const,
        orderId,
        orderNumber,
        orderMeta: {
          id: orderId,
          orderNumber,
          customerId: String(orderData.customerId || ''),
          storeId: String(orderData.storeId || ''),
          storeName: String(orderData.storeName || ''),
          storeOwnerUid: String(orderData.storeOwnerUid || ''),
        },
      };
    }

    if (existingActiveDispatchId && existingActiveDispatchId !== orderId) {
      throw new Error('Complete your current active delivery before accepting a new request.');
    }

    if (!dispatchSnap.exists()) {
      throw new Error('Dispatch request is not ready yet. Please refresh and try again.');
    }

    const dispatchData = dispatchSnap.data() as Record<string, unknown>;
    const dispatchStatus = String(dispatchData.status || '');
    const dispatchAssignedDoc = String(dispatchData.assignedRiderDocId || '').trim();

    if (
      (dispatchStatus !== 'available' && dispatchStatus !== 'reopened') ||
      dispatchAssignedDoc !== '' ||
      orderStatus !== 'ready_for_delivery' ||
      currentAssignedRiderId !== ''
    ) {
      throw new Error(RACE_LOST_MESSAGE);
    }

    const riderName = sanitizeStr(String(riderData.fullName || rider.fullName || 'Rider'), FIELD_LIMITS.displayName);
    const riderPhone = sanitizeStr(String(riderData.phone || riderData.mobileNumber || rider.phone || ''), FIELD_LIMITS.mobileNumber);
    const createdMs = getTimestampMs(orderData.createdAt as TimestampLike) || nowMs;
    const prevHistory = Array.isArray(orderData.statusHistory)
      ? (orderData.statusHistory as StatusHistoryEntry[])
      : [];

    const nextHistory = sanitizeHistoryForDispatch(
      [
        ...prevHistory,
        {
          status: 'rider_assigned',
          previousStatus: 'ready_for_delivery',
          newStatus: 'rider_assigned',
          actorUid: sanitizeStr(riderAuthUid, 128),
          actorName: riderName,
          note: sanitizeStr(`Accepted via Open Dispatch by Rider ${riderName}`, FIELD_LIMITS.historyNote),
          timestampMs: nowMs,
          actorRole: 'rider',
        },
      ],
      'rider_assigned',
      createdMs
    );

    tx.update(orderRef, {
      status: 'rider_assigned',
      orderStatus: 'rider_assigned',
      riderId: rider.id,
      assignedRiderId: rider.id,
      riderName,
      riderPhone,
      riderAcknowledged: true,
      riderDeliveryStage: 'assigned',
      dispatchStatus: 'accepted',
      assignedAtMs: nowMs,
      releaseRequested: false,
      releaseRequestReason: '',
      releaseRequestedAtMs: 0,
      statusHistory: nextHistory,
      updatedAt: serverTimestamp(),
    });

    tx.update(dispatchRef, {
      status: 'accepted',
      assignedRiderDocId: rider.id,
      assignedRiderId: String(riderData.riderId || rider.riderId || rider.id),
      assignedRiderName: riderName,
      assignedRiderAuthUid: riderAuthUid,
      acceptedAtMs: nowMs,
      releaseRequestReason: '',
      releaseRequestedByRiderDocId: '',
      releaseRequestedAtMs: 0,
      updatedAt: serverTimestamp(),
    });

    tx.update(riderRef, {
      activeDispatchId: orderId,
      updatedAt: serverTimestamp(),
    });

    const eventId = sanitizeDispatchDocId(`evt_acc_${orderId}_${nowMs.toString(36)}`);
    tx.set(doc(db, 'dispatchEvents', eventId), {
      eventId,
      dispatchId: orderId,
      orderId,
      orderNumber: sanitizeStr(orderNumber, 40),
      eventType: 'accepted',
      actorRole: 'rider',
      actorId: sanitizeStr(riderAuthUid, 128),
      actorName: riderName,
      riderDocId: rider.id,
      riderName,
      previousRiderDocId: '',
      note: sanitizeStr(`First-come accepted by ${riderName} (${rider.riderId || rider.id})`, 240),
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });

    return {
      outcome: 'accepted' as const,
      orderId,
      orderNumber,
      riderName,
      orderMeta: {
        id: orderId,
        orderNumber,
        customerId: String(orderData.customerId || ''),
        storeId: String(orderData.storeId || ''),
        storeName: String(orderData.storeName || ''),
        storeOwnerUid: String(orderData.storeOwnerUid || ''),
      },
    };
  });

  if (txResult.outcome === 'accepted') {
    await notifyCustomerAndSellerAfterRiderAccept({
      order: txResult.orderMeta,
      riderName: txResult.riderName || rider.fullName,
    });
  }

  return {
    outcome: txResult.outcome,
    orderId: txResult.orderId,
    orderNumber: txResult.orderNumber,
  };
}

/**
 * Controlled Release Workflow:
 * Assigned rider cannot silently abandon an accepted delivery — submits a mandatory
 * release reason which flags `release_requested` for Admin review.
 */
export async function requestDeliveryReleaseAtomic(params: {
  order: Order;
  rider: Rider;
  riderAuthUid: string;
  reason: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Requesting delivery release');
  const cleanReason = sanitizeStr(params.reason, 220);
  if (cleanReason.length < 5) {
    throw new Error('Please provide a clear reason (at least 5 characters) for requesting dispatch release.');
  }

  const { order, rider, riderAuthUid } = params;
  const orderRef = doc(db, 'orders', order.id);
  const dispatchRef = doc(db, 'deliveryDispatches', order.id);
  const nowMs = Date.now();
  const riderName = sanitizeStr(rider.fullName || 'Rider', FIELD_LIMITS.displayName);

  await runTransaction(db, async (tx) => {
    const [orderSnap, dispatchSnap] = await Promise.all([
      tx.get(orderRef),
      tx.get(dispatchRef),
    ]);

    if (!orderSnap.exists() || !dispatchSnap.exists()) {
      throw new Error('Dispatch record not found.');
    }
    const orderData = orderSnap.data() as Record<string, unknown>;
    const dispatchData = dispatchSnap.data() as Record<string, unknown>;

    const orderStatus = String(orderData.status || orderData.orderStatus || '').toLowerCase();
    const assignedRiderId = String(orderData.riderId || orderData.assignedRiderId || '');
    if (assignedRiderId !== rider.id) {
      throw new Error('Only the currently assigned rider can request release for this order.');
    }
    if (orderStatus !== 'rider_assigned' && orderStatus !== 'ready_for_delivery') {
      throw new Error('Release can only be requested before the order is picked up from the store.');
    }
    if (String(dispatchData.status || '') !== 'accepted') {
      throw new Error('A release request has already been submitted or resolved for this dispatch.');
    }

    const createdMs = getTimestampMs(orderData.createdAt as TimestampLike) || nowMs;
    const prevHistory = Array.isArray(orderData.statusHistory)
      ? (orderData.statusHistory as StatusHistoryEntry[])
      : [];
    const nextHistory = sanitizeHistoryForDispatch(
      [
        ...prevHistory,
        {
          status: orderStatus as Order['status'],
          previousStatus: orderStatus as Order['status'],
          newStatus: 'release_requested',
          actorUid: sanitizeStr(riderAuthUid, 128),
          actorName: riderName,
          note: sanitizeStr(`Rider ${riderName} requested release: ${cleanReason}`, FIELD_LIMITS.historyNote),
          timestampMs: nowMs,
          actorRole: 'rider',
        },
      ],
      orderStatus as Order['status'],
      createdMs
    );

    tx.update(orderRef, {
      releaseRequested: true,
      releaseRequestReason: cleanReason,
      releaseRequestedAtMs: nowMs,
      dispatchStatus: 'release_requested',
      statusHistory: nextHistory,
      updatedAt: serverTimestamp(),
    });

    tx.update(dispatchRef, {
      status: 'release_requested',
      releaseRequestReason: cleanReason,
      releaseRequestedByRiderDocId: rider.id,
      releaseRequestedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });

    const eventId = sanitizeDispatchDocId(`evt_relreq_${order.id}_${nowMs.toString(36)}`);
    tx.set(doc(db, 'dispatchEvents', eventId), {
      eventId,
      dispatchId: order.id,
      orderId: order.id,
      orderNumber: sanitizeStr(order.orderNumber, 40),
      eventType: 'release_requested',
      actorRole: 'rider',
      actorId: sanitizeStr(riderAuthUid, 128),
      actorName: riderName,
      riderDocId: rider.id,
      riderName,
      previousRiderDocId: rider.id,
      note: sanitizeStr(`Release requested: ${cleanReason}`, 240),
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });

    const adminNotifId = sanitizeDispatchDocId(`adm_relreq_${order.id}_${nowMs.toString(36)}`);
    tx.set(doc(db, 'admin_notifications', adminNotifId), {
      notificationId: adminNotifId,
      dedupeKey: adminNotifId,
      category: 'rider_release_request',
      title: 'RIDER RELEASE REQUEST',
      message: sanitizeStr(
        `Rider ${riderName} requested release for Order #${order.orderNumber} (${order.storeName || 'Store'}). Reason: ${cleanReason}`,
        600
      ),
      customerName: sanitizeStr(order.customerName || 'Customer', 100),
      customerId: sanitizeStr(order.customerId || '', 128),
      orderId: order.id,
      orderNumber: sanitizeStr(order.orderNumber, 80),
      riderName,
      previousStatus: orderStatus,
      newStatus: 'release_requested',
      totalAmount: Number(order.totalAmount || 0),
      storeId: sanitizeStr(order.storeId || '', 128),
      storeName: sanitizeStr(order.storeName || '', 100),
      recordStatus: 'release_requested',
      eventTimestampMs: nowMs,
      actionTarget: 'dispatch',
      isRead: false,
      source: 'client_sync',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  });
}

/**
 * Admin approves rider release (or manually reopens a stuck/accepted dispatch)
 * so the order returns to `ready_for_delivery` in the Open Dispatch queue
 * and frees the previous rider's `activeDispatchId`.
 */
export async function adminApproveReleaseAndReopen(params: {
  orderId: string;
  adminUid: string;
  adminName?: string;
  note?: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Reopening rider dispatch');
  const { orderId, adminUid } = params;
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'deliveryDispatches', orderId);
  const nowMs = Date.now();
  const cleanNote = sanitizeStr(params.note || 'Approved by Admin and reopened to rider queue', 200);

  let releasedRider: {
    id: string;
    riderId: string;
    authUid: string;
    name: string;
    orderNumber: string;
  } | null = null;

  await runTransaction(db, async (tx) => {
    const [orderSnap, dispatchSnap] = await Promise.all([
      tx.get(orderRef),
      tx.get(dispatchRef),
    ]);
    if (!orderSnap.exists()) {
      throw new Error('Order record not found.');
    }
    const orderData = orderSnap.data() as Record<string, unknown>;
    const orderStatus = String(orderData.status || orderData.orderStatus || '').toLowerCase();
    if (orderStatus === 'delivered' || orderStatus === 'cancelled') {
      throw new Error('Cannot reopen a delivered or cancelled order.');
    }

    const prevRiderDocId = String(orderData.riderId || orderData.assignedRiderId || '').trim();
    const prevRiderRef = prevRiderDocId ? doc(db, 'riders', prevRiderDocId) : null;
    const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;

    const dispatchData = dispatchSnap.exists()
      ? (dispatchSnap.data() as Record<string, unknown>)
      : null;

    const orderNumber = String(orderData.orderNumber || orderId);
    const createdMs = getTimestampMs(orderData.createdAt as TimestampLike) || nowMs;
    const prevHistory = Array.isArray(orderData.statusHistory)
      ? (orderData.statusHistory as StatusHistoryEntry[])
      : [];
    const nextHistory = sanitizeHistoryForDispatch(
      [
        ...prevHistory,
        {
          status: 'ready_for_delivery',
          previousStatus: orderStatus as Order['status'],
          newStatus: 'reopened',
          actorUid: sanitizeStr(adminUid, 128),
          actorName: sanitizeStr(params.adminName || 'Admin', 100),
          note: sanitizeStr(`Dispatch reopened by Admin: ${cleanNote}`, FIELD_LIMITS.historyNote),
          timestampMs: nowMs,
          actorRole: 'admin',
        },
      ],
      'ready_for_delivery',
      createdMs
    );

    tx.update(orderRef, {
      status: 'ready_for_delivery',
      orderStatus: 'ready_for_delivery',
      riderId: '',
      assignedRiderId: '',
      riderName: '',
      riderPhone: '',
      riderAcknowledged: false,
      riderDeliveryStage: '',
      dispatchStatus: 'reopened',
      assignedAtMs: 0,
      releaseRequested: false,
      releaseRequestReason: '',
      releaseRequestedAtMs: 0,
      statusHistory: nextHistory,
      updatedAt: serverTimestamp(),
    });

    if (dispatchSnap.exists() && dispatchData) {
      const nextReopenCount = Number(dispatchData.reopenCount || 0) + 1;
      const nextPublishVersion = Number(dispatchData.publishVersion || 1) + 1;
      tx.update(dispatchRef, {
        status: 'reopened',
        assignedRiderDocId: '',
        assignedRiderId: '',
        assignedRiderName: '',
        assignedRiderAuthUid: '',
        acceptedAtMs: 0,
        reopenCount: nextReopenCount,
        publishVersion: nextPublishVersion,
        releaseRequestReason: '',
        releaseRequestedByRiderDocId: '',
        releaseRequestedAtMs: 0,
        updatedAt: serverTimestamp(),
      });
    }

    if (prevRiderRef && prevRiderSnap?.exists()) {
      const rData = prevRiderSnap.data() as Record<string, unknown>;
      if (String(rData.activeDispatchId || '') === orderId) {
        tx.update(prevRiderRef, {
          activeDispatchId: '',
          updatedAt: serverTimestamp(),
        });
      }
      releasedRider = {
        id: prevRiderDocId,
        riderId: String(rData.riderId || prevRiderDocId),
        authUid: String(rData.authUid || rData.uid || ''),
        name: String(rData.fullName || orderData.riderName || 'Rider'),
        orderNumber,
      };
    }

    const eventId = sanitizeDispatchDocId(`evt_reopen_${orderId}_${nowMs.toString(36)}`);
    tx.set(doc(db, 'dispatchEvents', eventId), {
      eventId,
      dispatchId: orderId,
      orderId,
      orderNumber: sanitizeStr(orderNumber, 40),
      eventType: 'reopened',
      actorRole: 'admin',
      actorId: sanitizeStr(adminUid, 128),
      actorName: sanitizeStr(params.adminName || 'Admin', 100),
      riderDocId: '',
      riderName: '',
      previousRiderDocId: prevRiderDocId,
      note: cleanNote,
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });
  });

  // Notify released rider inside their Rider Portal inbox
  if (releasedRider) {
    const info = releasedRider as {
      id: string;
      riderId: string;
      authUid: string;
      orderNumber: string;
    };
    const notifId = sanitizeDispatchDocId(`rider_rel_${orderId}_${nowMs.toString(36)}`);
    await setDoc(doc(db, 'rider_notifications', notifId), {
      notificationId: notifId,
      riderDocId: info.id,
      riderId: info.riderId,
      riderAuthUid: info.authUid,
      type: 'dispatch_released',
      title: 'Dispatch Released by Admin',
      message: `Order #${info.orderNumber} has been reopened to the delivery queue. You are now free to accept new deliveries.`,
      relatedOrderId: orderId,
      orderNumber: info.orderNumber,
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}

/**
 * Admin reassigns a dispatch to a specific active online rider, atomically clearing
 * any previous rider's `activeDispatchId` and locking the new rider's `activeDispatchId`.
 */
export async function adminReassignDispatchRider(params: {
  orderId: string;
  targetRider: Rider;
  adminUid: string;
  adminName?: string;
  note?: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Reassigning rider dispatch');
  const { orderId, targetRider, adminUid } = params;
  if (!targetRider.isActive) {
    throw new Error('Target rider must be active.');
  }
  const orderRef = doc(db, 'orders', orderId);
  const dispatchRef = doc(db, 'deliveryDispatches', orderId);
  const targetRiderRef = doc(db, 'riders', targetRider.id);
  const nowMs = Date.now();
  const targetName = sanitizeStr(targetRider.fullName || 'Rider', FIELD_LIMITS.displayName);
  const targetPhone = sanitizeStr(targetRider.phone || targetRider.mobileNumber || '', FIELD_LIMITS.mobileNumber);

  let previousRiderInfo: {
    id: string;
    riderId: string;
    authUid: string;
    orderNumber: string;
  } | null = null;
  let assignedOrderNumber = orderId;

  await runTransaction(db, async (tx) => {
    const [orderSnap, dispatchSnap, targetRiderSnap] = await Promise.all([
      tx.get(orderRef),
      tx.get(dispatchRef),
      tx.get(targetRiderRef),
    ]);
    if (!orderSnap.exists()) throw new Error('Order record not found.');
    if (!targetRiderSnap.exists()) throw new Error('Selected rider document not found.');

    const orderData = orderSnap.data() as Record<string, unknown>;
    const orderStatus = String(orderData.status || orderData.orderStatus || '').toLowerCase();
    if (orderStatus === 'delivered' || orderStatus === 'cancelled') {
      throw new Error('Cannot reassign a delivered or cancelled order.');
    }
    const targetData = targetRiderSnap.data() as Record<string, unknown>;
    const targetBusyId = String(targetData.activeDispatchId || '').trim();
    if (targetBusyId && targetBusyId !== orderId) {
      throw new Error(`${targetName} already has an active delivery in progress.`);
    }

    const prevRiderDocId = String(orderData.riderId || orderData.assignedRiderId || '').trim();
    const prevRiderRef =
      prevRiderDocId && prevRiderDocId !== targetRider.id
        ? doc(db, 'riders', prevRiderDocId)
        : null;
    const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;

    assignedOrderNumber = String(orderData.orderNumber || orderId);
    const createdMs = getTimestampMs(orderData.createdAt as TimestampLike) || nowMs;
    const prevHistory = Array.isArray(orderData.statusHistory)
      ? (orderData.statusHistory as StatusHistoryEntry[])
      : [];
    const nextStatus = orderStatus === 'out_for_delivery' ? 'out_for_delivery' : 'rider_assigned';
    const nextStage =
      orderStatus === 'out_for_delivery'
        ? String(orderData.riderDeliveryStage || 'on_the_way')
        : 'assigned';

    const nextHistory = sanitizeHistoryForDispatch(
      [
        ...prevHistory,
        {
          status: nextStatus,
          previousStatus: orderStatus as Order['status'],
          newStatus: nextStatus,
          actorUid: sanitizeStr(adminUid, 128),
          actorName: sanitizeStr(params.adminName || 'Admin', 100),
          note: sanitizeStr(
            params.note || `Admin assigned Order #${assignedOrderNumber} to Rider ${targetName}`,
            FIELD_LIMITS.historyNote
          ),
          timestampMs: nowMs,
          actorRole: 'admin',
        },
      ],
      nextStatus,
      createdMs
    );

    tx.update(orderRef, {
      status: nextStatus,
      orderStatus: nextStatus,
      riderId: targetRider.id,
      assignedRiderId: targetRider.id,
      riderName: targetName,
      riderPhone: targetPhone,
      riderAcknowledged: true,
      riderDeliveryStage: nextStage,
      dispatchStatus: 'accepted',
      assignedAtMs: nowMs,
      releaseRequested: false,
      releaseRequestReason: '',
      releaseRequestedAtMs: 0,
      statusHistory: nextHistory,
      updatedAt: serverTimestamp(),
    });

    if (dispatchSnap.exists()) {
      tx.update(dispatchRef, {
        status: 'accepted',
        assignedRiderDocId: targetRider.id,
        assignedRiderId: String(targetRider.riderId || targetRider.id),
        assignedRiderName: targetName,
        assignedRiderAuthUid: String(targetRider.authUid || targetRider.uid || ''),
        acceptedAtMs: nowMs,
        releaseRequestReason: '',
        releaseRequestedByRiderDocId: '',
        releaseRequestedAtMs: 0,
        updatedAt: serverTimestamp(),
      });
    }

    tx.update(targetRiderRef, {
      activeDispatchId: orderId,
      updatedAt: serverTimestamp(),
    });

    if (prevRiderRef && prevRiderSnap?.exists()) {
      const prevData = prevRiderSnap.data() as Record<string, unknown>;
      if (String(prevData.activeDispatchId || '') === orderId) {
        tx.update(prevRiderRef, {
          activeDispatchId: '',
          updatedAt: serverTimestamp(),
        });
      }
      previousRiderInfo = {
        id: prevRiderDocId,
        riderId: String(prevData.riderId || prevRiderDocId),
        authUid: String(prevData.authUid || prevData.uid || ''),
        orderNumber: assignedOrderNumber,
      };
    }

    const eventId = sanitizeDispatchDocId(`evt_reassign_${orderId}_${nowMs.toString(36)}`);
    tx.set(doc(db, 'dispatchEvents', eventId), {
      eventId,
      dispatchId: orderId,
      orderId,
      orderNumber: sanitizeStr(assignedOrderNumber, 40),
      eventType: 'admin_reassigned',
      actorRole: 'admin',
      actorId: sanitizeStr(adminUid, 128),
      actorName: sanitizeStr(params.adminName || 'Admin', 100),
      riderDocId: targetRider.id,
      riderName: targetName,
      previousRiderDocId: prevRiderDocId,
      note: sanitizeStr(
        params.note || `Assigned to ${targetName} (${targetRider.riderId || targetRider.id})`,
        240
      ),
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });
  });

  // Notify new rider + previous rider if applicable
  const assignNotifId = sanitizeDispatchDocId(`rider_asg_${orderId}_${targetRider.id}_${nowMs.toString(36)}`);
  await setDoc(doc(db, 'rider_notifications', assignNotifId), {
    notificationId: assignNotifId,
    riderDocId: targetRider.id,
    riderId: targetRider.riderId || targetRider.id,
    riderAuthUid: targetRider.authUid || targetRider.uid || '',
    type: previousRiderInfo ? 'reassignment' : 'assignment',
    title: 'Delivery Assigned by Admin',
    message: `You have been assigned Order #${assignedOrderNumber}. Please review Active Deliveries and proceed to pickup.`,
    relatedOrderId: orderId,
    orderNumber: assignedOrderNumber,
    isRead: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  }).catch(() => {});

  if (previousRiderInfo) {
    const prev = previousRiderInfo as {
      id: string;
      riderId: string;
      authUid: string;
      orderNumber: string;
    };
    const prevNotifId = sanitizeDispatchDocId(`rider_unassign_${orderId}_${nowMs.toString(36)}`);
    await setDoc(doc(db, 'rider_notifications', prevNotifId), {
      notificationId: prevNotifId,
      riderDocId: prev.id,
      riderId: prev.riderId,
      riderAuthUid: prev.authUid,
      type: 'dispatch_released',
      title: 'Delivery Reassigned by Admin',
      message: `Order #${prev.orderNumber} was reassigned by Admin. You are free to accept other deliveries.`,
      relatedOrderId: orderId,
      orderNumber: prev.orderNumber,
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }
}
