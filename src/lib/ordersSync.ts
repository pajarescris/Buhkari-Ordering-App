import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from './bailen';
import {
  getOrderStageTimestamp,
  getTimestampMs,
  ORDER_STATUS_META,
  sanitizeStr,
} from './catalog';
import { normalizeOrderLineItem } from './customization';
import {
  FIELD_LIMITS,
  type Order,
  type OrderStatus,
  type Rider,
  type StatusHistoryEntry,
} from '../types';

export const ACTIVE_DELIVERY_STATUSES: readonly OrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'ready_for_delivery',
  'rider_assigned',
  'out_for_delivery',
] as const;

export function isActiveQueueStatus(status: OrderStatus): boolean {
  return ACTIVE_DELIVERY_STATUSES.includes(status);
}

/**
 * Returns a reliable chronological timestamp for sorting orders.
 * Newly created Firestore orders with pending `serverTimestamp()` have `createdAt == null`,
 * so we fall back to the initial history entry or `Date.now()` so they appear at the TOP.
 */
function getOrderSortMs(order: Order): number {
  const created = getTimestampMs(order.createdAt);
  if (created > 0) return created;
  const firstHist = Array.isArray(order.statusHistory) ? order.statusHistory[0]?.timestampMs : 0;
  if (typeof firstHist === 'number' && Number.isFinite(firstHist) && firstHist > 0) {
    return firstHist;
  }
  return Date.now();
}

/**
 * Safely normalizes any historical, uppercase, or human-readable order status
 * (e.g., "ORDER_PLACED", "Order Placed", "pending", "Pending", "CONFIRMED", etc.)
 * into our canonical OrderStatus value so no order is ever hidden by a status mismatch.
 */
export function normalizeOrderStatus(value: unknown): OrderStatus {
  if (typeof value !== 'string') return 'placed';
  const cleaned = value.trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (
    cleaned === 'placed' ||
    cleaned === 'order_placed' ||
    cleaned === 'pending' ||
    cleaned === 'new'
  ) {
    return 'placed';
  }
  if (cleaned === 'confirmed') return 'confirmed';
  if (cleaned === 'preparing' || cleaned === 'in_kitchen') return 'preparing';
  if (
    cleaned === 'ready_for_delivery' ||
    cleaned === 'ready' ||
    cleaned === 'ready_for_pickup'
  ) {
    return 'ready_for_delivery';
  }
  if (cleaned === 'rider_assigned' || cleaned === 'assigned') return 'rider_assigned';
  if (
    cleaned === 'out_for_delivery' ||
    cleaned === 'picked_up' ||
    cleaned === 'in_transit' ||
    cleaned === 'delivering'
  ) {
    return 'out_for_delivery';
  }
  if (cleaned === 'delivered' || cleaned === 'completed') return 'delivered';
  if (cleaned === 'cancelled' || cleaned === 'canceled') return 'cancelled';
  return 'placed';
}

function sanitizeHistory(entries: StatusHistoryEntry[] | undefined, fallbackStatus: OrderStatus, createdMs: number): StatusHistoryEntry[] {
  const safe = Array.isArray(entries)
    ? entries
        .filter((e) => e && typeof e.status === 'string')
        .map((e) => ({
          status: normalizeOrderStatus(e.status),
          note: sanitizeStr(e.note || `Order ${e.status}`, FIELD_LIMITS.historyNote) || 'Order updated',
          timestampMs:
            typeof e.timestampMs === 'number' && Number.isFinite(e.timestampMs) && e.timestampMs > 0
              ? Math.floor(e.timestampMs)
              : createdMs || Date.now(),
          actorRole:
            e.actorRole === 'admin' || e.actorRole === 'rider' || e.actorRole === 'customer'
              ? e.actorRole
              : ('admin' as const),
        }))
    : [];

  if (safe.length === 0) {
    return [
      {
        status: fallbackStatus,
        note: 'Order placed by customer (Cash on Delivery)',
        timestampMs: createdMs || Date.now(),
        actorRole: 'customer',
      },
    ];
  }

  // Keep within Firestore rules cap (max 30 entries) while preserving earliest + latest
  if (safe.length > 30) {
    return [safe[0], ...safe.slice(safe.length - 29)];
  }
  return safe;
}

function toOptionalIntMs(ms: number): number | null {
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return Math.floor(ms);
}

function deriveStageTimestamps(order: Partial<Order>) {
  return {
    confirmedAt: toOptionalIntMs(getOrderStageTimestamp(order, 'confirmed')),
    preparingAt: toOptionalIntMs(getOrderStageTimestamp(order, 'preparing')),
    readyForDeliveryAt: toOptionalIntMs(getOrderStageTimestamp(order, 'ready_for_delivery')),
    pickedUpAt: toOptionalIntMs(getOrderStageTimestamp(order, 'out_for_delivery')),
    deliveredAt: toOptionalIntMs(getOrderStageTimestamp(order, 'delivered')),
    cancelledAt: toOptionalIntMs(getOrderStageTimestamp(order, 'cancelled')),
  };
}

/**
 * Normalizes a Firestore `/orders/{orderId}` document into our canonical Order shape.
 */
export function normalizeFirestoreOrder(docId: string, raw: Record<string, unknown>): Order {
  const statusCandidate = raw.orderStatus ?? raw.status;
  const status: OrderStatus = normalizeOrderStatus(statusCandidate);
  const riderId = String(raw.assignedRiderId ?? raw.riderId ?? '');
  const deliveryAddress = (raw.deliveryAddress || {}) as Order['deliveryAddress'];
  const barangay =
    normalizeBailenBarangay(String(raw.barangay || deliveryAddress.barangay || '')) ||
    String(raw.barangay || deliveryAddress.barangay || '');
  const customerPhone = String(raw.customerPhone || deliveryAddress.mobileNumber || '');
  const rawLat =
    typeof deliveryAddress.latitude === 'number' && Number.isFinite(deliveryAddress.latitude)
      ? deliveryAddress.latitude
      : typeof raw.latitude === 'number' && Number.isFinite(raw.latitude)
        ? raw.latitude
        : null;
  const rawLng =
    typeof deliveryAddress.longitude === 'number' && Number.isFinite(deliveryAddress.longitude)
      ? deliveryAddress.longitude
      : typeof raw.longitude === 'number' && Number.isFinite(raw.longitude)
        ? raw.longitude
        : null;
  const rawMapAddress = String(deliveryAddress.mapAddress ?? raw.mapAddress ?? '');
  const rawLocationConfirmed = Boolean(
    (deliveryAddress.locationConfirmed ?? raw.locationConfirmed) &&
      rawLat !== null &&
      rawLng !== null
  );
  const rawLocationUpdatedAt =
    (deliveryAddress.locationUpdatedAt as Order['locationUpdatedAt']) ??
    (raw.locationUpdatedAt as Order['locationUpdatedAt']) ??
    null;

  const normalized: Order = {
    id: String(raw.orderId || raw.id || docId),
    orderId: String(raw.orderId || raw.id || docId),
    orderNumber: String(raw.orderNumber || ''),
    idempotencyKey: String(raw.idempotencyKey || docId),
    customerId: String(raw.customerId || ''),
    customerName: String(raw.customerName || deliveryAddress.fullName || 'Customer'),
    customerPhone,
    customerEmail: String(raw.customerEmail || ''),
    deliveryAddress: {
      fullName: String(deliveryAddress.fullName || ''),
      mobileNumber: String(deliveryAddress.mobileNumber || ''),
      province: String(deliveryAddress.province || BAILEN_PROVINCE),
      city: String(deliveryAddress.city || BAILEN_MUNICIPALITY),
      barangay,
      streetAddress: String(deliveryAddress.streetAddress || ''),
      houseNumber: String(deliveryAddress.houseNumber || ''),
      landmark: String(deliveryAddress.landmark || ''),
      instructions: String(deliveryAddress.instructions || ''),
      latitude: rawLat,
      longitude: rawLng,
      mapAddress: rawMapAddress,
      locationConfirmed: rawLocationConfirmed,
      locationUpdatedAt: rawLocationUpdatedAt,
    },
    barangay,
    latitude: rawLat,
    longitude: rawLng,
    mapAddress: rawMapAddress,
    locationConfirmed: rawLocationConfirmed,
    locationUpdatedAt: rawLocationUpdatedAt,
    deliveryAreaId: String(
      resolveBailenBarangayId(barangay) || raw.deliveryAreaId || ''
    ),
    estimatedDeliveryTime: String(raw.estimatedDeliveryTime || '30-45 mins'),
    items: Array.isArray(raw.items)
      ? raw.items
          .map((item) => normalizeOrderLineItem(item))
          .filter((item): item is NonNullable<typeof item> => Boolean(item))
      : [],
    subtotal: Number(raw.subtotal || 0),
    deliveryFee: Number(raw.deliveryFee || 0),
    totalAmount: Number(raw.totalAmount || 0),
    fulfillmentType: 'delivery',
    paymentMethod: 'COD',
    paymentStatus: raw.paymentStatus === 'collected' ? 'collected' : 'pending_collection',
    status,
    orderStatus: status,
    riderId,
    assignedRiderId: riderId,
    riderName: String(raw.riderName || ''),
    riderPhone: String(raw.riderPhone || ''),
    riderAcknowledged: Boolean(raw.riderAcknowledged),
    statusHistory: Array.isArray(raw.statusHistory)
      ? (raw.statusHistory as StatusHistoryEntry[])
      : [],
    cancelReason: String(raw.cancelReason || ''),
    codCollectedAtMs: Number(raw.codCollectedAtMs || 0),
    codCollectedBy: String(raw.codCollectedBy || ''),
    codCollectedAmount:
      typeof raw.codCollectedAmount === 'number' ? raw.codCollectedAmount : undefined,
    codCollectionStatus:
      raw.codCollectionStatus === 'collected' || raw.paymentStatus === 'collected'
        ? 'collected'
        : 'pending',
    codReconciliationStatus:
      raw.codReconciliationStatus === 'verified' ||
      raw.codReconciliationStatus === 'discrepancy' ||
      raw.codReconciliationStatus === 'pending_verification'
        ? raw.codReconciliationStatus
        : undefined,
    codReconciliationNote:
      typeof raw.codReconciliationNote === 'string' ? raw.codReconciliationNote : undefined,
    deliveryIssueReason:
      typeof raw.deliveryIssueReason === 'string'
        ? (raw.deliveryIssueReason as Order['deliveryIssueReason'])
        : undefined,
    deliveryIssueNote:
      typeof raw.deliveryIssueNote === 'string' ? raw.deliveryIssueNote : undefined,
    deliveryIssueReportedAtMs:
      typeof raw.deliveryIssueReportedAtMs === 'number' ? raw.deliveryIssueReportedAtMs : undefined,
    deliveryIssueReportedBy:
      typeof raw.deliveryIssueReportedBy === 'string' ? raw.deliveryIssueReportedBy : undefined,
    deliveryIssueResolved:
      typeof raw.deliveryIssueResolved === 'boolean' ? raw.deliveryIssueResolved : undefined,
    createdAt: (raw.createdAt as Order['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as Order['updatedAt']) ?? null,
    confirmedAt: (raw.confirmedAt as Order['confirmedAt']) ?? null,
    preparingAt: (raw.preparingAt as Order['preparingAt']) ?? null,
    readyForDeliveryAt: (raw.readyForDeliveryAt as Order['readyForDeliveryAt']) ?? null,
    pickedUpAt: (raw.pickedUpAt as Order['pickedUpAt']) ?? null,
    deliveredAt: (raw.deliveredAt as Order['deliveredAt']) ?? null,
    cancelledAt: (raw.cancelledAt as Order['cancelledAt']) ?? null,
  };

  return normalized;
}

function buildCanonicalOrderDoc(order: Order, mode: 'customer_create' | 'admin_backfill') {
  const canonicalBarangay =
    normalizeBailenBarangay(order.barangay || order.deliveryAddress.barangay) ||
    order.deliveryAddress.barangay;
  const canonicalAreaId =
    resolveBailenBarangayId(canonicalBarangay) || order.deliveryAreaId;
  const createdMs = getTimestampMs(order.createdAt) || Date.now();
  const safeStatus: OrderStatus = mode === 'customer_create' ? 'placed' : order.status;
  const riderId = mode === 'customer_create' ? '' : order.assignedRiderId || order.riderId || '';
  const history =
    mode === 'customer_create'
      ? [
          {
            status: 'placed' as const,
            note: 'Order placed by customer (Cash on Delivery)',
            timestampMs: createdMs,
            actorRole: 'customer' as const,
          },
        ]
      : sanitizeHistory(order.statusHistory, safeStatus, createdMs);

  const stageTimes =
    mode === 'customer_create'
      ? {}
      : deriveStageTimestamps({ ...order, statusHistory: history });

  const safeCustomerId =
    mode === 'customer_create'
      ? auth.currentUser?.uid || order.customerId
      : order.customerId;
  const safeEmail = sanitizeStr(
    mode === 'customer_create'
      ? auth.currentUser?.email || order.customerEmail || ''
      : order.customerEmail || '',
    FIELD_LIMITS.email
  ).toLowerCase();
  const safePhone = sanitizeStr(
    order.customerPhone || order.deliveryAddress.mobileNumber || '',
    FIELD_LIMITS.mobileNumber
  );

  const pinLat =
    typeof order.deliveryAddress.latitude === 'number' &&
    Number.isFinite(order.deliveryAddress.latitude)
      ? Number(order.deliveryAddress.latitude.toFixed(6))
      : typeof order.latitude === 'number' && Number.isFinite(order.latitude)
        ? Number(order.latitude.toFixed(6))
        : null;
  const pinLng =
    typeof order.deliveryAddress.longitude === 'number' &&
    Number.isFinite(order.deliveryAddress.longitude)
      ? Number(order.deliveryAddress.longitude.toFixed(6))
      : typeof order.longitude === 'number' && Number.isFinite(order.longitude)
        ? Number(order.longitude.toFixed(6))
        : null;
  const hasPin = pinLat !== null && pinLng !== null;
  const pinMapAddress = hasPin
    ? sanitizeStr(
        order.deliveryAddress.mapAddress || order.mapAddress || '',
        FIELD_LIMITS.mapAddress
      )
    : '';
  const pinConfirmed = Boolean(
    hasPin && (order.deliveryAddress.locationConfirmed ?? order.locationConfirmed ?? true)
  );
  const pinUpdatedAtIso = hasPin
    ? typeof order.deliveryAddress.locationUpdatedAt === 'string' &&
      order.deliveryAddress.locationUpdatedAt.trim()
      ? order.deliveryAddress.locationUpdatedAt.trim().slice(0, 64)
      : new Date(createdMs).toISOString()
    : '';

  const addressSnapshot: Record<string, unknown> = {
    fullName: sanitizeStr(order.deliveryAddress.fullName, FIELD_LIMITS.displayName),
    mobileNumber: safePhone,
    province: BAILEN_PROVINCE,
    city: BAILEN_MUNICIPALITY,
    barangay: canonicalBarangay,
    streetAddress:
      sanitizeStr(order.deliveryAddress.streetAddress, FIELD_LIMITS.streetAddress) ||
      'Bailen, Cavite',
    houseNumber: sanitizeStr(order.deliveryAddress.houseNumber || '', FIELD_LIMITS.houseNumber),
    landmark:
      sanitizeStr(order.deliveryAddress.landmark || '', FIELD_LIMITS.landmark) ||
      'Bailen, Cavite',
    instructions: sanitizeStr(order.deliveryAddress.instructions || '', FIELD_LIMITS.instructions),
  };

  const pinFields: Record<string, unknown> = {};
  if (hasPin) {
    addressSnapshot.latitude = pinLat;
    addressSnapshot.longitude = pinLng;
    addressSnapshot.mapAddress = pinMapAddress;
    addressSnapshot.locationConfirmed = pinConfirmed;
    addressSnapshot.locationUpdatedAt = pinUpdatedAtIso;

    pinFields.latitude = pinLat;
    pinFields.longitude = pinLng;
    pinFields.mapAddress = pinMapAddress;
    pinFields.locationConfirmed = pinConfirmed;
    pinFields.locationUpdatedAt = pinUpdatedAtIso;
  }

  return {
    id: order.id,
    orderId: order.id,
    orderNumber: order.orderNumber,
    idempotencyKey: order.id,
    customerId: safeCustomerId,
    customerName:
      sanitizeStr(
        order.customerName || order.deliveryAddress.fullName || 'Customer',
        FIELD_LIMITS.displayName
      ) || 'Customer',
    customerPhone: safePhone,
    customerEmail: safeEmail,
    deliveryAddress: addressSnapshot,
    barangay: canonicalBarangay,
    ...pinFields,
    deliveryAreaId: canonicalAreaId,
    estimatedDeliveryTime: sanitizeStr(
      order.estimatedDeliveryTime || '30-45 mins',
      FIELD_LIMITS.estimatedTime
    ),
    items: order.items.map((it) => {
      const normalized = normalizeOrderLineItem(it);
      const unitPrice = normalized ? normalized.unitPrice : Number(it.unitPrice);
      const quantity = normalized ? normalized.quantity : Math.max(1, Math.floor(Number(it.quantity)));
      const lineTotal = Number((unitPrice * quantity).toFixed(2));
      const basePrice = normalized ? normalized.basePrice : unitPrice;
      const selectedOptions = normalized?.selectedOptions ?? [];
      const addOns = normalized?.addOns ?? [];
      const addOnPrices = normalized?.addOnPrices ?? {};
      const addOnTotal = normalized?.addOnTotal ?? 0;
      const specialInstructions = normalized?.specialInstructions;

      return {
        menuItemId: it.menuItemId,
        productId: it.menuItemId,
        name: sanitizeStr(it.name, FIELD_LIMITS.menuName),
        productName: sanitizeStr(it.name, FIELD_LIMITS.menuName),
        basePrice,
        unitPrice,
        customizedUnitPrice: unitPrice,
        addOnTotal,
        selectedOptions,
        addOns,
        addOnPrices,
        ...(specialInstructions ? { specialInstructions } : {}),
        quantity,
        lineTotal,
      };
    }),
    subtotal: Number(order.subtotal),
    deliveryFee: Number(order.deliveryFee),
    totalAmount: Number((Number(order.subtotal) + Number(order.deliveryFee)).toFixed(2)),
    fulfillmentType: 'delivery' as const,
    paymentMethod: 'COD' as const,
    paymentStatus: mode === 'customer_create' ? ('pending_collection' as const) : order.paymentStatus,
    status: safeStatus,
    orderStatus: safeStatus,
    riderId,
    assignedRiderId: riderId,
    riderName: mode === 'customer_create' ? '' : sanitizeStr(order.riderName || '', FIELD_LIMITS.displayName),
    riderPhone: mode === 'customer_create' ? '' : sanitizeStr(order.riderPhone || '', FIELD_LIMITS.mobileNumber),
    riderAcknowledged: mode === 'customer_create' ? false : Boolean(order.riderAcknowledged),
    statusHistory: history,
    cancelReason: mode === 'customer_create' ? '' : sanitizeStr(order.cancelReason || '', FIELD_LIMITS.cancelReason),
    codCollectedAtMs: mode === 'customer_create' ? 0 : Math.max(0, Math.floor(Number(order.codCollectedAtMs || 0))),
    codCollectedBy: mode === 'customer_create' ? '' : sanitizeStr(order.codCollectedBy || '', FIELD_LIMITS.id),
    createdAt: mode === 'customer_create' ? serverTimestamp() : Timestamp.fromMillis(createdMs),
    updatedAt: serverTimestamp(),
    ...stageTimes,
  };
}

/**
 * Customer checkout writes the newly validated order into the shared Firestore `/orders/{orderId}`
 * collection so Admin, Rider, and Customer dashboards all immediately share one source of truth.
 */
export async function syncNewCustomerOrderToFirestore(order: Order): Promise<void> {
  const ref = doc(db, 'orders', order.id);
  const payload = buildCanonicalOrderDoc(order, 'customer_create');
  let lastError: unknown;
  let refreshedAuthOnce = false;

  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      // Write directly without pre-calling getDoc (avoids permission-denied on non-existent doc for customers)
      await setDoc(ref, payload);
      return;
    } catch (error) {
      lastError = error;
      const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
      if (msg.includes('permission') || msg.includes('insufficient')) {
        // Check if this order was already created idempotently (customers can get their own doc,
        // whereas setDoc on an already-existing order evaluates `allow update` which is admin/rider only).
        if (auth.currentUser) {
          try {
            const existingSnap = await getDoc(ref);
            if (existingSnap.exists()) {
              const existingData = existingSnap.data() as Record<string, unknown>;
              if (String(existingData.customerId || '') === auth.currentUser.uid) {
                return;
              }
            }
          } catch {
            // Doc does not exist yet or unreadable — continue to token refresh retry
          }
        }
        // Right after sign-in/sign-up, Firestore SDK may briefly hold a stale/unauthenticated token.
        // Force-refresh the ID token once and retry before treating permission-denied as deterministic.
        if (!refreshedAuthOnce && auth.currentUser) {
          refreshedAuthOnce = true;
          try {
            await auth.currentUser.getIdToken(true);
            await new Promise((resolve) => setTimeout(resolve, 350));
            continue;
          } catch {
            // Fall through and fail cleanly
          }
        }
        break;
      }
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }

  console.error('Firestore order creation sync failed:', lastError);
  handleFirestoreError(lastError, OperationType.CREATE, `orders/${order.id}`);
}

/**
 * Self-healing customer reconciliation: if a newly placed order exists in the customer's
 * SQL response (`status === 'placed'`) but is missing from the shared Firestore `/orders`
 * collection (e.g. due to a brief offline blip right after checkout), automatically publish
 * it to Firestore so the Admin Live Delivery Queue receives it immediately.
 */
export async function reconcileCustomerPlacedOrdersToFirestore(
  sqlOrders: Order[],
  firestoreOrders: Order[]
): Promise<{ syncedIds: string[]; failedIds: string[]; lastError?: unknown }> {
  const fsIds = new Set(firestoreOrders.map((o) => o.id));
  const syncedIds: string[] = [];
  const failedIds: string[] = [];
  let lastError: unknown;

  const missing = sqlOrders.filter(
    (ord) => ord?.id && !fsIds.has(ord.id) && normalizeOrderStatus(ord.orderStatus ?? ord.status) === 'placed'
  );
  if (missing.length === 0) {
    return { syncedIds, failedIds };
  }

  if (auth.currentUser) {
    try {
      await auth.currentUser.getIdToken(true);
    } catch {
      // Proceed with existing token
    }
  }

  for (const ord of missing) {
    try {
      await syncNewCustomerOrderToFirestore(ord);
      syncedIds.push(ord.id);
    } catch (err) {
      failedIds.push(ord.id);
      lastError = err;
      console.error(`Customer order Firestore reconcile failed (${ord.id}):`, err);
    }
  }
  return { syncedIds, failedIds, lastError };
}

/**
 * Admin one-time non-destructive backfill: safely mirrors existing Cloud SQL orders into
 * shared Firestore `/orders/{orderId}` ONLY if the document does not already exist.
 * Never overwrites existing Firestore records or alters real historical statuses.
 */
export async function backfillOrdersToFirestoreIfMissing(sqlOrders: Order[]): Promise<number> {
  let backfilled = 0;
  for (const order of sqlOrders) {
    if (!order?.id) continue;
    try {
      const ref = doc(db, 'orders', order.id);
      const snap = await getDoc(ref);
      if (snap.exists()) continue;
      await setDoc(ref, buildCanonicalOrderDoc(order, 'admin_backfill'));
      backfilled += 1;
    } catch (err) {
      console.warn(`Order backfill note (${order.id}):`, err);
    }
  }
  return backfilled;
}

export interface OrderUpdateResult {
  updatedOrder: Order;
  previousStatus: OrderStatus;
  statusChanged: boolean;
}

/**
 * Customer atomically cancels their own pending order in shared Firestore `/orders/{orderId}`.
 * Uses a Firestore transaction so if the admin confirmed the order moments earlier,
 * cancellation is rejected cleanly and never overwrites a confirmed order.
 */
export async function customerCancelPendingOrderInFirestore(params: {
  order: Order;
  customerUid: string;
  cancelReason?: string;
}): Promise<Order> {
  const { order, customerUid } = params;
  const cleanReason = sanitizeStr(
    params.cancelReason?.trim() || 'Cancelled by customer before confirmation',
    FIELD_LIMITS.cancelReason
  );
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();

  try {
    return await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) {
        throw new Error('Order could not be found. Please refresh your orders.');
      }

      const current = normalizeFirestoreOrder(snap.id, snap.data() as Record<string, unknown>);
      if (current.customerId !== customerUid) {
        throw new Error('You do not have permission to cancel this order.');
      }
      if (current.status !== 'placed') {
        throw new Error(
          current.status === 'cancelled'
            ? 'This order has already been cancelled.'
            : 'This order has already been confirmed by BUHKARI HOUSE and can no longer be cancelled.'
        );
      }

      const nextHistory: StatusHistoryEntry[] = [
        ...current.statusHistory,
        {
          status: 'cancelled' as const,
          timestampMs: nowMs,
          note: sanitizeStr(`Cancelled by customer: ${cleanReason}`, FIELD_LIMITS.historyNote),
          actorUid: customerUid,
          actorRole: 'customer' as const,
        },
      ].slice(-40);

      tx.update(ref, {
        status: 'cancelled',
        orderStatus: 'cancelled',
        cancelReason: cleanReason,
        cancelledAt: serverTimestamp(),
        statusHistory: nextHistory,
        updatedAt: serverTimestamp(),
      });

      return {
        ...current,
        status: 'cancelled',
        orderStatus: 'cancelled',
        cancelReason: cleanReason,
        cancelledAt: nowMs,
        statusHistory: nextHistory,
        updatedAt: nowMs,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('already been confirmed') ||
        error.message.includes('already been cancelled') ||
        error.message.includes('could not be found') ||
        error.message.includes('do not have permission'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
}

/**
 * Admin updates an order directly in the shared Firestore `/orders/{orderId}` database.
 * Guarantees stage timestamps, canonical `orderStatus`/`status`, and `assignedRiderId`/`riderId`
 * are saved and confirmed by Firebase before returning.
 */
export async function adminUpdateOrderInFirestore(params: {
  order: Order;
  adminUid: string;
  action: 'status' | 'assign_rider' | 'cancel' | 'collect_cod';
  nextStatus?: OrderStatus;
  note?: string;
  rider?: Rider;
  cancelReason?: string;
}): Promise<OrderUpdateResult> {
  const { order, adminUid, action } = params;
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();
  let opType: OperationType = OperationType.UPDATE;

  try {
    const existingSnap = await getDoc(ref);
    const current: Order = existingSnap.exists()
      ? normalizeFirestoreOrder(existingSnap.id, existingSnap.data() as Record<string, unknown>)
      : order;

    const previousStatus = current.status;
    let nextStatus: OrderStatus = previousStatus;
    let nextRiderId = current.assignedRiderId || current.riderId || '';
    let nextRiderName = current.riderName || '';
    let nextRiderPhone = current.riderPhone || '';
    let nextRiderAcknowledged = Boolean(current.riderAcknowledged);
    let nextCancelReason = current.cancelReason || '';
    let nextPaymentStatus = current.paymentStatus;
    let nextCodCollectedAtMs = current.codCollectedAtMs || 0;
    let nextCodCollectedBy = current.codCollectedBy || '';
    let historyNote = '';

    const stageTimes = deriveStageTimestamps(current);

    if (action === 'status') {
      if (!params.nextStatus) {
        throw new Error('Target order status is required.');
      }
      if (previousStatus === 'cancelled') {
        throw new Error('Cancelled orders cannot be moved to another status.');
      }
      nextStatus = params.nextStatus;
      historyNote = sanitizeStr(
        params.note || `Order marked ${ORDER_STATUS_META[nextStatus].label}`,
        FIELD_LIMITS.historyNote
      );

      if (nextStatus === 'confirmed' && !stageTimes.confirmedAt) stageTimes.confirmedAt = nowMs;
      if (nextStatus === 'preparing' && !stageTimes.preparingAt) stageTimes.preparingAt = nowMs;
      if (nextStatus === 'ready_for_delivery' && !stageTimes.readyForDeliveryAt) {
        stageTimes.readyForDeliveryAt = nowMs;
      }
      if (nextStatus === 'out_for_delivery' && !stageTimes.pickedUpAt) {
        stageTimes.pickedUpAt = nowMs;
      }
      if (nextStatus === 'delivered' && !stageTimes.deliveredAt) {
        stageTimes.deliveredAt = nowMs;
      }
    } else if (action === 'assign_rider') {
      if (previousStatus === 'delivered' || previousStatus === 'cancelled') {
        throw new Error('Cannot assign a rider to a delivered or cancelled order.');
      }
      if (!params.rider || !params.rider.isActive) {
        throw new Error('Please select an active rider.');
      }
      const isReassign = Boolean(nextRiderId && nextRiderId !== params.rider.id);
      nextRiderId = params.rider.id;
      nextRiderName = sanitizeStr(params.rider.fullName, FIELD_LIMITS.displayName);
      nextRiderPhone = sanitizeStr(params.rider.phone, FIELD_LIMITS.mobileNumber);
      nextRiderAcknowledged = false;
      // Keep out_for_delivery if already in transit; otherwise standardize to ready_for_delivery
      // (so assigned rider sees it immediately and customer sees Ready for Delivery + assigned rider)
      if (previousStatus === 'out_for_delivery') {
        nextStatus = 'out_for_delivery';
      } else if (previousStatus === 'ready_for_delivery') {
        nextStatus = 'ready_for_delivery';
      } else {
        nextStatus = 'ready_for_delivery';
      }
      if (!stageTimes.readyForDeliveryAt) {
        stageTimes.readyForDeliveryAt = nowMs;
      }
      historyNote = sanitizeStr(
        isReassign
          ? `Order reassigned to rider ${nextRiderName}`
          : `Rider ${nextRiderName} assigned for delivery`,
        FIELD_LIMITS.historyNote
      );
    } else if (action === 'cancel') {
      if (previousStatus === 'delivered') {
        throw new Error('Delivered orders cannot be cancelled.');
      }
      nextStatus = 'cancelled';
      nextCancelReason = sanitizeStr(
        params.cancelReason || 'Cancelled by restaurant admin',
        FIELD_LIMITS.cancelReason
      );
      stageTimes.cancelledAt = nowMs;
      historyNote = sanitizeStr(`Order cancelled: ${nextCancelReason}`, FIELD_LIMITS.historyNote);
    } else if (action === 'collect_cod') {
      if (previousStatus !== 'delivered') {
        throw new Error('Order must be delivered before confirming COD collection.');
      }
      nextPaymentStatus = 'collected';
      nextCodCollectedAtMs = nowMs;
      nextCodCollectedBy = adminUid;
      historyNote = sanitizeStr(
        `COD payment (₱${current.totalAmount.toFixed(2)}) verified and recorded by Admin`,
        FIELD_LIMITS.historyNote
      );
    }

    const createdMs = getTimestampMs(current.createdAt) || nowMs;
    const nextHistory = sanitizeHistory(
      [
        ...(current.statusHistory || []),
        {
          status: nextStatus,
          note: historyNote,
          timestampMs: nowMs,
          actorRole: 'admin',
        },
      ],
      nextStatus,
      createdMs
    );

    const updatedOrder: Order = {
      ...current,
      orderId: current.id,
      customerName: current.customerName || current.deliveryAddress.fullName,
      barangay:
        normalizeBailenBarangay(current.barangay || current.deliveryAddress.barangay) ||
        current.deliveryAddress.barangay,
      status: nextStatus,
      orderStatus: nextStatus,
      riderId: nextRiderId,
      assignedRiderId: nextRiderId,
      riderName: nextRiderName,
      riderPhone: nextRiderPhone,
      riderAcknowledged: nextRiderAcknowledged,
      cancelReason: nextCancelReason,
      paymentStatus: nextPaymentStatus,
      codCollectedAtMs: nextCodCollectedAtMs,
      codCollectedBy: nextCodCollectedBy,
      statusHistory: nextHistory,
      updatedAt: nowMs,
      ...stageTimes,
    };

    if (!existingSnap.exists()) {
      opType = OperationType.CREATE;
      await setDoc(ref, buildCanonicalOrderDoc(updatedOrder, 'admin_backfill'));
    } else {
      opType = OperationType.UPDATE;
      await updateDoc(ref, {
        orderId: current.id,
        customerName: sanitizeStr(
          updatedOrder.customerName || current.deliveryAddress.fullName || 'Customer',
          FIELD_LIMITS.displayName
        ),
        customerPhone: sanitizeStr(
          updatedOrder.customerPhone || current.deliveryAddress.mobileNumber || '',
          FIELD_LIMITS.mobileNumber
        ),
        barangay: updatedOrder.barangay,
        status: nextStatus,
        orderStatus: nextStatus,
        riderId: nextRiderId,
        assignedRiderId: nextRiderId,
        riderName: nextRiderName,
        riderPhone: nextRiderPhone,
        riderAcknowledged: nextRiderAcknowledged,
        cancelReason: nextCancelReason,
        paymentStatus: nextPaymentStatus,
        codCollectedAtMs: nextCodCollectedAtMs,
        codCollectedBy: nextCodCollectedBy,
        statusHistory: nextHistory,
        confirmedAt: stageTimes.confirmedAt,
        preparingAt: stageTimes.preparingAt,
        readyForDeliveryAt: stageTimes.readyForDeliveryAt,
        pickedUpAt: stageTimes.pickedUpAt,
        deliveredAt: stageTimes.deliveredAt,
        cancelledAt: stageTimes.cancelledAt,
        updatedAt: serverTimestamp(),
      });
    }

    return {
      updatedOrder,
      previousStatus,
      statusChanged: previousStatus !== nextStatus,
    };
  } catch (error) {
    handleFirestoreError(error, opType, `orders/${order.id}`);
  }
}

export async function adminResolveDeliveryIssueInFirestore(order: Order): Promise<void> {
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();
  const createdMs = getTimestampMs(order.createdAt) || nowMs;
  const nextHistory = sanitizeHistory(
    [
      ...(order.statusHistory || []),
      {
        status: order.status,
        note: 'Delivery issue reviewed and marked resolved by BUHKARI HOUSE admin',
        timestampMs: nowMs,
        actorRole: 'admin',
      },
    ],
    order.status,
    createdMs
  );
  try {
    await updateDoc(ref, {
      deliveryIssueResolved: true,
      statusHistory: nextHistory,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
}

/**
 * Assigned active rider updates delivery status directly in shared Firestore `/orders/{orderId}`.
 */
export async function riderUpdateOrderInFirestore(params: {
  order: Order;
  rider: Rider;
  riderUid: string;
  action: 'acknowledge' | 'pickup' | 'deliver' | 'collect_cod' | 'report_issue';
  collectedAmount?: number;
  issueReason?: 'customer_unavailable' | 'incorrect_address' | 'reschedule_requested' | 'other';
  issueNote?: string;
}): Promise<OrderUpdateResult> {
  const { order, rider, riderUid, action } = params;
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      throw new Error('Order record was not found in the shared delivery database.');
    }

    const current = normalizeFirestoreOrder(
      existingSnap.id,
      existingSnap.data() as Record<string, unknown>
    );
    const previousStatus = current.status;
    const createdMs = getTimestampMs(current.createdAt) || nowMs;

    if (action === 'acknowledge') {
      if (previousStatus !== 'ready_for_delivery' && previousStatus !== 'rider_assigned') {
        throw new Error('Order is not awaiting assignment acknowledgment.');
      }
      const nextHistory = sanitizeHistory(
        [
          ...(current.statusHistory || []),
          {
            status: previousStatus,
            note: sanitizeStr(
              `Rider ${rider.fullName} acknowledged delivery assignment`,
              FIELD_LIMITS.historyNote
            ),
            timestampMs: nowMs,
            actorRole: 'rider',
          },
        ],
        previousStatus,
        createdMs
      );
      await updateDoc(ref, {
        riderAcknowledged: true,
        statusHistory: nextHistory,
        updatedAt: serverTimestamp(),
      });
      return {
        updatedOrder: {
          ...current,
          riderAcknowledged: true,
          statusHistory: nextHistory,
          updatedAt: nowMs,
        },
        previousStatus,
        statusChanged: false,
      };
    }

    if (action === 'pickup') {
      if (previousStatus !== 'ready_for_delivery' && previousStatus !== 'rider_assigned') {
        throw new Error('Order must be Ready for Delivery before marking picked up.');
      }
      const nextHistory = sanitizeHistory(
        [
          ...(current.statusHistory || []),
          {
            status: 'out_for_delivery',
            note: sanitizeStr(
              `Rider ${rider.fullName} picked up food — Out for Delivery`,
              FIELD_LIMITS.historyNote
            ),
            timestampMs: nowMs,
            actorRole: 'rider',
          },
        ],
        'out_for_delivery',
        createdMs
      );
      await updateDoc(ref, {
        status: 'out_for_delivery',
        orderStatus: 'out_for_delivery',
        riderAcknowledged: true,
        pickedUpAt: nowMs,
        statusHistory: nextHistory,
        updatedAt: serverTimestamp(),
      });
      return {
        updatedOrder: {
          ...current,
          status: 'out_for_delivery',
          orderStatus: 'out_for_delivery',
          riderAcknowledged: true,
          pickedUpAt: nowMs,
          statusHistory: nextHistory,
          updatedAt: nowMs,
        },
        previousStatus,
        statusChanged: true,
      };
    }

    if (action === 'deliver') {
      if (previousStatus !== 'out_for_delivery') {
        throw new Error('Order must be Out for Delivery before marking delivered.');
      }
      const nextHistory = sanitizeHistory(
        [
          ...(current.statusHistory || []),
          {
            status: 'delivered',
            note: sanitizeStr(
              `Order delivered to customer by ${rider.fullName}`,
              FIELD_LIMITS.historyNote
            ),
            timestampMs: nowMs,
            actorRole: 'rider',
          },
        ],
        'delivered',
        createdMs
      );
      await updateDoc(ref, {
        status: 'delivered',
        orderStatus: 'delivered',
        deliveredAt: nowMs,
        statusHistory: nextHistory,
        updatedAt: serverTimestamp(),
      });
      return {
        updatedOrder: {
          ...current,
          status: 'delivered',
          orderStatus: 'delivered',
          deliveredAt: nowMs,
          statusHistory: nextHistory,
          updatedAt: nowMs,
        },
        previousStatus,
        statusChanged: true,
      };
    }

    if (action === 'report_issue') {
      if (
        previousStatus !== 'ready_for_delivery' &&
        previousStatus !== 'rider_assigned' &&
        previousStatus !== 'out_for_delivery'
      ) {
        throw new Error('Delivery issues can only be reported on active delivery orders.');
      }
      const reason = params.issueReason || 'other';
      const reasonLabels: Record<string, string> = {
        customer_unavailable: 'Customer unavailable',
        incorrect_address: 'Incorrect address',
        reschedule_requested: 'Customer requested rescheduling',
        other: 'Delivery issue reported',
      };
      const cleanNote = sanitizeStr(params.issueNote || '', 240);
      const nextHistory = sanitizeHistory(
        [
          ...(current.statusHistory || []),
          {
            status: previousStatus,
            note: sanitizeStr(
              `Delivery Issue (${reasonLabels[reason] || reason})${cleanNote ? `: ${cleanNote}` : ''} — reported by ${rider.fullName}`,
              FIELD_LIMITS.historyNote
            ),
            timestampMs: nowMs,
            actorRole: 'rider',
          },
        ],
        previousStatus,
        createdMs
      );
      await updateDoc(ref, {
        deliveryIssueReason: reason,
        deliveryIssueNote: cleanNote,
        deliveryIssueReportedAtMs: nowMs,
        deliveryIssueReportedBy: riderUid,
        deliveryIssueResolved: false,
        statusHistory: nextHistory,
        updatedAt: serverTimestamp(),
      });
      return {
        updatedOrder: {
          ...current,
          deliveryIssueReason: reason,
          deliveryIssueNote: cleanNote,
          deliveryIssueReportedAtMs: nowMs,
          deliveryIssueReportedBy: riderUid,
          deliveryIssueResolved: false,
          statusHistory: nextHistory,
          updatedAt: nowMs,
        },
        previousStatus,
        statusChanged: false,
      };
    }

    // collect_cod (separate confirmation step after delivered)
    if (previousStatus !== 'delivered' || current.paymentStatus !== 'pending_collection') {
      throw new Error('Order must be delivered with pending COD before confirming cash collection.');
    }
    const confirmedAmount =
      typeof params.collectedAmount === 'number' && params.collectedAmount >= 0
        ? Number(params.collectedAmount.toFixed(2))
        : Number(current.totalAmount);
    const nextHistory = sanitizeHistory(
      [
        ...(current.statusHistory || []),
        {
          status: 'delivered',
          note: sanitizeStr(
            `COD payment (₱${confirmedAmount.toFixed(2)}) collected by ${rider.fullName}`,
            FIELD_LIMITS.historyNote
          ),
          timestampMs: nowMs,
          actorRole: 'rider',
        },
      ],
      'delivered',
      createdMs
    );
    await updateDoc(ref, {
      paymentStatus: 'collected',
      codCollectedAtMs: nowMs,
      codCollectedBy: riderUid,
      codCollectedAmount: confirmedAmount,
      codCollectionStatus: 'collected',
      codReconciliationStatus: 'pending_verification',
      statusHistory: nextHistory,
      updatedAt: serverTimestamp(),
    });
    return {
      updatedOrder: {
        ...current,
        paymentStatus: 'collected',
        codCollectedAtMs: nowMs,
        codCollectedBy: riderUid,
        codCollectedAmount: confirmedAmount,
        codCollectionStatus: 'collected',
        codReconciliationStatus: 'pending_verification',
        statusHistory: nextHistory,
        updatedAt: nowMs,
      },
      previousStatus,
      statusChanged: false,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
}

/**
 * Real-time subscription for Customer's own orders (`where('customerId', '==', customerId)`).
 */
export function subscribeToCustomerOrders(
  customerId: string,
  onOrders: (orders: Order[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'orders'),
    where('customerId', '==', customerId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreOrder(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getOrderSortMs(b) - getOrderSortMs(a));
      onOrders(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Customer orders listener note:', err);
    }
  );
}

/**
 * Real-time subscription for Admin Dashboard (all orders across the shared Firestore database).
 */
export function subscribeToAllAdminOrders(
  onOrders: (orders: Order[]) => void,
  onError?: (err: unknown) => void
): () => void {
  let activeUnsub: (() => void) | null = null;
  let disposed = false;

  const handleSnap = (snap: { docs: Array<{ id: string; data: () => Record<string, unknown> }> }) => {
    const deduped = new Map<string, Order>();
    for (const d of snap.docs) {
      const normalized = normalizeFirestoreOrder(d.id, d.data());
      deduped.set(normalized.id, normalized);
    }
    const list = Array.from(deduped.values()).sort(
      (a, b) => getOrderSortMs(b) - getOrderSortMs(a)
    );
    onOrders(list);
  };

  const orderedQuery = query(collection(db, 'orders'), orderBy('createdAt', 'desc'), limit(250));
  activeUnsub = onSnapshot(
    orderedQuery,
    (snap) => handleSnap(snap),
    (err) => {
      if (disposed) return;
      console.warn('Admin ordered Live Delivery Queue listener fell back to unordered query:', err);
      const fallbackQuery = query(collection(db, 'orders'), limit(250));
      activeUnsub = onSnapshot(
        fallbackQuery,
        (snap) => handleSnap(snap),
        (fallbackErr) => {
          if (disposed) return;
          if (onError) onError(fallbackErr);
          else console.error('Admin Live Delivery Queue listener error:', fallbackErr);
        }
      );
    }
  );

  return () => {
    disposed = true;
    if (activeUnsub) activeUnsub();
  };
}

/**
 * Real-time subscription for Rider Dashboard (orders assigned to this rider's canonical riderId).
 */
export function subscribeToRiderOrders(
  riderId: string,
  onOrders: (orders: Order[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'orders'),
    where('riderId', '==', riderId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreOrder(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getOrderSortMs(b) - getOrderSortMs(a));
      onOrders(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Rider orders listener note:', err);
    }
  );
}

/**
 * Merges shared Firestore orders with fallback Cloud SQL orders by `orderId`.
 * Shared Firestore is the authoritative real-time source so stale REST data
 * from another environment can NEVER overwrite a newer status back to "Order Placed".
 */
export function mergeOrdersWithFirestorePriority(
  firestoreOrders: Order[],
  sqlOrders: Order[]
): Order[] {
  const merged = new Map<string, Order>();

  for (const sqlOrd of sqlOrders) {
    if (!sqlOrd?.id) continue;
    merged.set(sqlOrd.id, sqlOrd);
  }

  for (const fsOrd of firestoreOrders) {
    if (!fsOrd?.id) continue;
    const existing = merged.get(fsOrd.id);
    if (!existing) {
      merged.set(fsOrd.id, fsOrd);
      continue;
    }

    const fsUpdated = getTimestampMs(fsOrd.updatedAt) || getOrderSortMs(fsOrd);
    const sqlUpdated = getTimestampMs(existing.updatedAt);
    const fsStep = ORDER_STATUS_META[fsOrd.status]?.stepIndex ?? 0;
    const sqlStep = ORDER_STATUS_META[existing.status]?.stepIndex ?? 0;

    // Firestore is primary; prefer Firestore whenever it is at least as fresh or further along
    if (
      fsOrd.status === 'cancelled' ||
      fsUpdated >= sqlUpdated ||
      fsStep >= sqlStep
    ) {
      merged.set(fsOrd.id, fsOrd);
    }
  }

  return Array.from(merged.values()).sort(
    (a, b) => getOrderSortMs(b) - getOrderSortMs(a)
  );
}
