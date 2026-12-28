import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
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
  writeBatch,
} from 'firebase/firestore';
import { auth, db, firebaseConfig, handleFirestoreError, OperationType } from './firebase';
import { assertOfficialLaunchModeClient, isOfficialLaunchModeClient } from './launchMode';
import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from './bailen';
import { assertPointInsideBailen } from './deliveryCoverage';
import {
  getOrderStageTimestamp,
  getTimestampMs,
  ORDER_STATUS_META,
  sanitizeStr,
} from './catalog';
import { normalizeOrderLineItem } from './customization';
import { isPackagingChecklistComplete, PACKAGING_CHECKLIST_ITEMS } from './sellerLegal';
import {
  FIELD_LIMITS,
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  type Order,
  type OrderStatus,
  type Rider,
  type RiderDeliveryStage,
  type SellerPackagingChecklistPayload,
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
        .map((e) => {
          const entry: StatusHistoryEntry = {
            status: normalizeOrderStatus(e.status),
            note: sanitizeStr(e.note || `Order ${e.status}`, FIELD_LIMITS.historyNote) || 'Order updated',
            timestampMs:
              typeof e.timestampMs === 'number' && Number.isFinite(e.timestampMs) && e.timestampMs > 0
                ? Math.floor(e.timestampMs)
                : createdMs || Date.now(),
            actorRole:
              e.actorRole === 'admin' ||
              e.actorRole === 'rider' ||
              e.actorRole === 'customer' ||
              e.actorRole === 'seller'
                ? e.actorRole
                : ('admin' as const),
          };
          if (typeof e.previousStatus === 'string' && e.previousStatus) {
            entry.previousStatus = normalizeOrderStatus(e.previousStatus);
          }
          if (typeof e.newStatus === 'string' && e.newStatus.trim()) {
            entry.newStatus = sanitizeStr(e.newStatus, 40);
          }
          if (typeof e.actorUid === 'string' && e.actorUid.trim()) {
            entry.actorUid = sanitizeStr(e.actorUid, FIELD_LIMITS.id);
          }
          if (typeof e.actorName === 'string' && e.actorName.trim()) {
            entry.actorName = sanitizeStr(e.actorName, FIELD_LIMITS.displayName);
          }
          return entry;
        })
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
    arrivedAtStoreAt: toOptionalIntMs(getTimestampMs(order.arrivedAtStoreAt)),
    pickedUpAt: toOptionalIntMs(getTimestampMs(order.pickedUpAt) || getOrderStageTimestamp(order, 'out_for_delivery')),
    onTheWayAt: toOptionalIntMs(getTimestampMs(order.onTheWayAt)),
    arrivedAtCustomerAt: toOptionalIntMs(getTimestampMs(order.arrivedAtCustomerAt)),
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
    storeId: String(raw.storeId || FLAGSHIP_STORE_ID),
    storeName:
      String(raw.storeId || FLAGSHIP_STORE_ID) === FLAGSHIP_STORE_ID &&
      (!raw.storeName || /^buhkari/i.test(String(raw.storeName).trim()))
        ? FLAGSHIP_STORE_NAME
        : String(raw.storeName || FLAGSHIP_STORE_NAME),
    storeOwnerUid: String(raw.storeOwnerUid || ''),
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
    deliveryDistanceKm:
      typeof raw.deliveryDistanceKm === 'number' && Number.isFinite(raw.deliveryDistanceKm)
        ? raw.deliveryDistanceKm
        : undefined,
    deliveryDistanceMeters:
      typeof raw.deliveryDistanceMeters === 'number' && Number.isFinite(raw.deliveryDistanceMeters)
        ? raw.deliveryDistanceMeters
        : undefined,
    deliveryDurationMinutes:
      typeof raw.deliveryDurationMinutes === 'number' && Number.isFinite(raw.deliveryDurationMinutes)
        ? raw.deliveryDurationMinutes
        : undefined,
    deliveryRouteSource:
      typeof raw.deliveryRouteSource === 'string'
        ? (raw.deliveryRouteSource as Order['deliveryRouteSource'])
        : undefined,
    deliveryFeeSource:
      raw.deliveryFeeSource === 'distance_based' ||
      raw.deliveryFeeSource === 'distance_bracket' ||
      raw.deliveryFeeSource === 'distance_formula' ||
      raw.deliveryFeeSource === 'barangay_flat'
        ? raw.deliveryFeeSource
        : undefined,
    storeLatitude:
      typeof raw.storeLatitude === 'number' && Number.isFinite(raw.storeLatitude)
        ? raw.storeLatitude
        : undefined,
    storeLongitude:
      typeof raw.storeLongitude === 'number' && Number.isFinite(raw.storeLongitude)
        ? raw.storeLongitude
        : undefined,
    deliveryFeeBreakdown:
      typeof raw.deliveryFeeBreakdown === 'string' ? raw.deliveryFeeBreakdown : undefined,
    totalAmount: Number(raw.totalAmount || 0),
    checkoutGroupId: typeof raw.checkoutGroupId === 'string' ? raw.checkoutGroupId : undefined,
    originalDeliveryFee:
      typeof raw.originalDeliveryFee === 'number' ? raw.originalDeliveryFee : undefined,
    promoCode: typeof raw.promoCode === 'string' ? raw.promoCode : undefined,
    promoTitle: typeof raw.promoTitle === 'string' ? raw.promoTitle : undefined,
    promoDiscount: typeof raw.promoDiscount === 'number' ? raw.promoDiscount : undefined,
    shippingPromoCode:
      typeof raw.shippingPromoCode === 'string' ? raw.shippingPromoCode : undefined,
    shippingDiscount:
      typeof raw.shippingDiscount === 'number' ? raw.shippingDiscount : undefined,
    promoFundingSource:
      raw.promoFundingSource === 'seller' || raw.promoFundingSource === 'platform'
        ? raw.promoFundingSource
        : undefined,
    promoOwnerRole:
      raw.promoOwnerRole === 'seller' || raw.promoOwnerRole === 'admin'
        ? raw.promoOwnerRole
        : undefined,
    promoScope:
      raw.promoScope === 'platform' || raw.promoScope === 'store' || raw.promoScope === 'dish'
        ? raw.promoScope
        : undefined,
    sellerFundedDiscountAmount:
      typeof raw.sellerFundedDiscountAmount === 'number'
        ? raw.sellerFundedDiscountAmount
        : undefined,
    platformFundedDiscountAmount:
      typeof raw.platformFundedDiscountAmount === 'number'
        ? raw.platformFundedDiscountAmount
        : undefined,
    sellerFundedShippingAmount:
      typeof raw.sellerFundedShippingAmount === 'number'
        ? raw.sellerFundedShippingAmount
        : undefined,
    shippingPromoStatus:
      raw.shippingPromoStatus === 'none' ||
      raw.shippingPromoStatus === 'pending_acceptance' ||
      raw.shippingPromoStatus === 'reserved' ||
      raw.shippingPromoStatus === 'settled' ||
      raw.shippingPromoStatus === 'reversed'
        ? raw.shippingPromoStatus
        : undefined,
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
    riderDeliveryStage:
      raw.riderDeliveryStage === 'assigned' ||
      raw.riderDeliveryStage === 'arrived_at_store' ||
      raw.riderDeliveryStage === 'picked_up' ||
      raw.riderDeliveryStage === 'on_the_way' ||
      raw.riderDeliveryStage === 'arrived_at_customer' ||
      raw.riderDeliveryStage === 'delivered'
        ? (raw.riderDeliveryStage as RiderDeliveryStage)
        : '',
    dispatchStatus:
      typeof raw.dispatchStatus === 'string'
        ? (raw.dispatchStatus as Order['dispatchStatus'])
        : '',
    assignedAtMs: typeof raw.assignedAtMs === 'number' ? raw.assignedAtMs : 0,
    releaseRequested: Boolean(raw.releaseRequested),
    releaseRequestReason: String(raw.releaseRequestReason || ''),
    releaseRequestedAtMs: typeof raw.releaseRequestedAtMs === 'number' ? raw.releaseRequestedAtMs : 0,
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
    arrivedAtStoreAt: (raw.arrivedAtStoreAt as Order['arrivedAtStoreAt']) ?? null,
    pickedUpAt: (raw.pickedUpAt as Order['pickedUpAt']) ?? null,
    onTheWayAt: (raw.onTheWayAt as Order['onTheWayAt']) ?? null,
    arrivedAtCustomerAt: (raw.arrivedAtCustomerAt as Order['arrivedAtCustomerAt']) ?? null,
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

  const rawPinLat =
    typeof order.deliveryAddress.latitude === 'number' &&
    Number.isFinite(order.deliveryAddress.latitude)
      ? Number(order.deliveryAddress.latitude.toFixed(6))
      : typeof order.latitude === 'number' && Number.isFinite(order.latitude)
        ? Number(order.latitude.toFixed(6))
        : null;
  const rawPinLng =
    typeof order.deliveryAddress.longitude === 'number' &&
    Number.isFinite(order.deliveryAddress.longitude)
      ? Number(order.deliveryAddress.longitude.toFixed(6))
      : typeof order.longitude === 'number' && Number.isFinite(order.longitude)
        ? Number(order.longitude.toFixed(6))
        : null;
  const pinLat = rawPinLat !== null && rawPinLat >= -90 && rawPinLat <= 90 ? rawPinLat : null;
  const pinLng = rawPinLng !== null && rawPinLng >= -180 && rawPinLng <= 180 ? rawPinLng : null;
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

  const safeOrderNumber =
    sanitizeStr(order.orderNumber || '', 40).length >= 4
      ? sanitizeStr(order.orderNumber, 40)
      : `BH-${order.id.replace(/[^a-zA-Z0-9]/g, '').slice(-8).toUpperCase().padEnd(4, 'X')}`;
  const safeStoreId =
    sanitizeStr(order.storeId || FLAGSHIP_STORE_ID, FIELD_LIMITS.id) || FLAGSHIP_STORE_ID;
  const rawStoreName = sanitizeStr(order.storeName || FLAGSHIP_STORE_NAME, FIELD_LIMITS.displayName);
  const safeStoreName = rawStoreName.length >= 2 ? rawStoreName : FLAGSHIP_STORE_NAME;
  const safeStoreOwnerUid =
    safeStoreId === FLAGSHIP_STORE_ID
      ? ''
      : sanitizeStr(order.storeOwnerUid || '', FIELD_LIMITS.id);

  const normalizedItems = order.items.map((it) => {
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
      name: sanitizeStr(it.name, FIELD_LIMITS.menuName) || 'Dish',
      productName: sanitizeStr(it.name, FIELD_LIMITS.menuName) || 'Dish',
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
  });

  const safeSubtotal = Number(
    (Number.isFinite(Number(order.subtotal)) && Number(order.subtotal) > 0
      ? Number(order.subtotal)
      : normalizedItems.reduce((sum, item) => sum + item.lineTotal, 0)
    ).toFixed(2)
  );
  const safeDeliveryFee = Number(
    Math.max(0, Number.isFinite(Number(order.deliveryFee)) ? Number(order.deliveryFee) : 0).toFixed(2)
  );
  const safePromoDiscount = Number(
    Math.min(
      safeSubtotal,
      Math.max(0, Number.isFinite(Number(order.promoDiscount)) ? Number(order.promoDiscount) : 0)
    ).toFixed(2)
  );
  const safeShippingDiscount = Number(
    Math.min(
      safeDeliveryFee,
      Math.max(
        0,
        Number.isFinite(Number(order.shippingDiscount)) ? Number(order.shippingDiscount) : 0
      )
    ).toFixed(2)
  );
  const safeTotalAmount = Number(
    Math.max(0, safeSubtotal - safePromoDiscount + safeDeliveryFee - safeShippingDiscount).toFixed(2)
  );
  const hasPromoFields =
    safePromoDiscount > 0 ||
    safeShippingDiscount > 0 ||
    Boolean(order.promoCode) ||
    Boolean(order.shippingPromoCode) ||
    Boolean(order.checkoutGroupId);
  const promoFields: Record<string, unknown> = hasPromoFields
    ? {
        ...(order.checkoutGroupId
          ? { checkoutGroupId: sanitizeStr(order.checkoutGroupId, FIELD_LIMITS.id) }
          : {}),
        originalDeliveryFee: safeDeliveryFee,
        promoCode: sanitizeStr(order.promoCode || '', 32).toUpperCase(),
        promoTitle: sanitizeStr(order.promoTitle || '', 80),
        promoDiscount: safePromoDiscount,
        shippingPromoCode: sanitizeStr(order.shippingPromoCode || '', 32).toUpperCase(),
        shippingDiscount: safeShippingDiscount,
        ...(order.promoFundingSource ? { promoFundingSource: order.promoFundingSource } : {}),
        ...(order.promoOwnerRole ? { promoOwnerRole: order.promoOwnerRole } : {}),
        ...(order.promoScope ? { promoScope: order.promoScope } : {}),
        sellerFundedDiscountAmount: Number(
          Math.max(0, Number(order.sellerFundedDiscountAmount || 0)).toFixed(2)
        ),
        platformFundedDiscountAmount: Number(
          Math.max(0, Number(order.platformFundedDiscountAmount || 0)).toFixed(2)
        ),
        sellerFundedShippingAmount: Number(
          Math.max(0, Number(order.sellerFundedShippingAmount || 0)).toFixed(2)
        ),
        shippingPromoStatus: order.shippingPromoStatus || 'none',
      }
    : {};

  const distanceFields: Record<string, unknown> = {};
  if (
    typeof order.deliveryDistanceKm === 'number' &&
    Number.isFinite(order.deliveryDistanceKm) &&
    order.deliveryDistanceKm >= 0
  ) {
    distanceFields.deliveryDistanceKm = Number(order.deliveryDistanceKm.toFixed(2));
  }
  if (
    typeof order.deliveryDistanceMeters === 'number' &&
    Number.isFinite(order.deliveryDistanceMeters) &&
    order.deliveryDistanceMeters >= 0
  ) {
    distanceFields.deliveryDistanceMeters = Math.round(order.deliveryDistanceMeters);
  }
  if (
    typeof order.deliveryDurationMinutes === 'number' &&
    Number.isFinite(order.deliveryDurationMinutes) &&
    order.deliveryDurationMinutes >= 0
  ) {
    distanceFields.deliveryDurationMinutes = Math.round(order.deliveryDurationMinutes);
  }
  if (typeof order.deliveryRouteSource === 'string' && order.deliveryRouteSource.trim()) {
    distanceFields.deliveryRouteSource = sanitizeStr(order.deliveryRouteSource, 40);
  }
  if (
    order.deliveryFeeSource === 'distance_based' ||
    order.deliveryFeeSource === 'distance_bracket' ||
    order.deliveryFeeSource === 'distance_formula' ||
    (mode === 'admin_backfill' && order.deliveryFeeSource === 'barangay_flat')
  ) {
    distanceFields.deliveryFeeSource = order.deliveryFeeSource;
  }
  if (
    typeof order.storeLatitude === 'number' &&
    Number.isFinite(order.storeLatitude) &&
    typeof order.storeLongitude === 'number' &&
    Number.isFinite(order.storeLongitude)
  ) {
    distanceFields.storeLatitude = Number(order.storeLatitude.toFixed(6));
    distanceFields.storeLongitude = Number(order.storeLongitude.toFixed(6));
  }
  if (typeof order.deliveryFeeBreakdown === 'string' && order.deliveryFeeBreakdown.trim()) {
    distanceFields.deliveryFeeBreakdown = sanitizeStr(order.deliveryFeeBreakdown, 200);
  }

  return {
    id: order.id,
    orderId: order.id,
    orderNumber: safeOrderNumber,
    idempotencyKey: order.id,
    storeId: safeStoreId,
    storeName: safeStoreName,
    storeOwnerUid: safeStoreOwnerUid,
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
    items: normalizedItems,
    subtotal: safeSubtotal,
    deliveryFee: safeDeliveryFee,
    totalAmount: safeTotalAmount,
    ...distanceFields,
    ...promoFields,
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

type FirestoreRestVal =
  | { stringValue: string }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { nullValue: null }
  | { arrayValue: { values?: FirestoreRestVal[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestVal> } };

function toRestValue(val: unknown): FirestoreRestVal {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val)) return { integerValue: String(val) };
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toRestValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreRestVal> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toRestValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

async function writeOrderViaFirestoreRestCommit(
  orderId: string,
  payload: Record<string, unknown>,
  idToken: string
): Promise<{ ok: boolean; status: number; errorText: string }> {
  const projectId = firebaseConfig.projectId;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const docName = `projects/${projectId}/databases/${databaseId}/documents/orders/${orderId}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit?key=${encodeURIComponent(
    firebaseConfig.apiKey
  )}`;

  const fields: Record<string, FirestoreRestVal> = {};
  for (const [key, val] of Object.entries(payload)) {
    if (key === 'createdAt' || key === 'updatedAt' || val === undefined) continue;
    fields[key] = toRestValue(val);
  }

  const res = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: docName,
            fields,
          },
          currentDocument: { exists: false },
          updateTransforms: [
            { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
            { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
          ],
        },
      ],
    }),
  });

  if (res.ok) {
    return { ok: true, status: res.status, errorText: '' };
  }
  const errorText = await res.text().catch(() => '');
  const lower = errorText.toLowerCase();
  if (
    res.status === 409 ||
    lower.includes('already_exists') ||
    lower.includes('already exists') ||
    (res.status === 400 && lower.includes('failed_precondition'))
  ) {
    return { ok: true, status: res.status, errorText: '' };
  }
  return { ok: false, status: res.status, errorText };
}

async function readDocFresh(pathSegments: [string, string]) {
  const ref = doc(db, pathSegments[0], pathSegments[1]);
  try {
    return await getDocFromServer(ref);
  } catch {
    return await getDoc(ref);
  }
}

const ALLOWED_CUSTOMER_ORDER_CREATE_KEYS = new Set([
  'id', 'orderId', 'orderNumber', 'idempotencyKey', 'checkoutGroupId',
  'storeId', 'storeName', 'storeOwnerUid',
  'customerId', 'customerName',
  'customerPhone', 'customerEmail', 'deliveryAddress', 'barangay',
  'latitude', 'longitude', 'mapAddress', 'locationConfirmed', 'locationUpdatedAt',
  'deliveryAreaId', 'estimatedDeliveryTime', 'items', 'subtotal', 'deliveryFee', 'originalDeliveryFee', 'totalAmount',
  'deliveryDistanceKm', 'deliveryDistanceMeters', 'deliveryDurationMinutes', 'deliveryRouteSource',
  'deliveryFeeSource', 'storeLatitude', 'storeLongitude', 'deliveryFeeBreakdown',
  'promoCode', 'promoTitle', 'promoDiscount', 'shippingPromoCode', 'shippingDiscount',
  'promoFundingSource', 'promoOwnerRole', 'promoScope',
  'sellerFundedDiscountAmount', 'platformFundedDiscountAmount',
  'sellerFundedShippingAmount', 'shippingPromoStatus',
  'fulfillmentType', 'paymentMethod', 'paymentStatus', 'status', 'orderStatus',
  'riderId', 'assignedRiderId', 'riderName', 'riderPhone',
  'riderAcknowledged', 'statusHistory', 'cancelReason',
  'codCollectedAtMs', 'codCollectedBy', 'createdAt', 'updatedAt',
]);

async function diagnoseCustomerOrderRuleParity(
  payload: Record<string, unknown>,
  orderId: string
): Promise<string[]> {
  const issues: string[] = [];
  const currentUser = auth.currentUser;
  if (!currentUser) {
    issues.push('No signed-in Firebase user session.');
    return issues;
  }

  try {
    const tokenResult = await currentUser.getIdTokenResult(false);
    const emailClaim = typeof tokenResult.claims.email === 'string' ? tokenResult.claims.email : '';
    const phoneClaim =
      typeof tokenResult.claims.phone_number === 'string' ? tokenResult.claims.phone_number : '';
    if (emailClaim.length < 3 && phoneClaim.length < 10) {
      issues.push(
        'Your account token is missing a verified email or phone claim. Please sign out and sign back in.'
      );
    }
  } catch {
    issues.push('Could not verify your authentication token. Please sign out and sign back in.');
  }

  const extraKeys = Object.keys(payload).filter((k) => !ALLOWED_CUSTOMER_ORDER_CREATE_KEYS.has(k));
  if (extraKeys.length > 0) {
    issues.push(`Unexpected order fields (${extraKeys.join(', ')}).`);
  }

  const idRegex = /^[a-zA-Z0-9_-]{1,128}$/;
  if (!idRegex.test(orderId) || payload.id !== orderId) {
    issues.push(`Invalid order identifier (${orderId}).`);
  }
  const orderNum = typeof payload.orderNumber === 'string' ? payload.orderNumber : '';
  if (orderNum.length < 4 || orderNum.length > 40) {
    issues.push('Invalid order number length.');
  }
  if (payload.customerId !== currentUser.uid) {
    issues.push('Account session changed during checkout. Please tap Confirm COD Order again.');
  }
  if (
    payload.fulfillmentType !== 'delivery' ||
    payload.paymentMethod !== 'COD' ||
    payload.paymentStatus !== 'pending_collection' ||
    payload.status !== 'placed' ||
    payload.riderId !== '' ||
    payload.riderAcknowledged !== false ||
    payload.codCollectedAtMs !== 0 ||
    payload.codCollectedBy !== ''
  ) {
    issues.push('Invalid initial order status or fulfillment fields.');
  }

  const storeId = String(payload.storeId || '');
  const storeOwnerUid = String(payload.storeOwnerUid || '');
  const storeName = String(payload.storeName || '');
  if (storeId && storeId !== FLAGSHIP_STORE_ID) {
    if (!idRegex.test(storeId) || !idRegex.test(storeOwnerUid) || storeName.length < 2 || storeName.length > 100) {
      issues.push('Partner store details are incomplete. Please refresh the menu and try again.');
    }
  }

  const addr = (payload.deliveryAddress || null) as Record<string, unknown> | null;
  if (
    !addr ||
    addr.province !== BAILEN_PROVINCE ||
    (addr.city !== BAILEN_MUNICIPALITY && addr.city !== 'General Emilio Aguinaldo') ||
    !normalizeBailenBarangay(addr.barangay)
  ) {
    issues.push('Delivery address must be within General Emilio Aguinaldo (Bailen), Cavite.');
  }
  const areaId = String(payload.deliveryAreaId || '');
  if (!idRegex.test(areaId)) {
    issues.push('Selected Bailen delivery barangay is invalid. Please re-select your delivery address.');
  }

  const subtotal = Number(payload.subtotal);
  const deliveryFee = Number(payload.deliveryFee);
  const promoDiscount = Number(payload.promoDiscount ?? 0);
  const shippingDiscount = Number(payload.shippingDiscount ?? 0);
  const totalAmount = Number(payload.totalAmount);
  const expectedTotal = subtotal - promoDiscount + deliveryFee - shippingDiscount;
  if (
    !Number.isFinite(subtotal) ||
    subtotal <= 0 ||
    subtotal > 500000 ||
    !Number.isFinite(deliveryFee) ||
    deliveryFee < 0 ||
    deliveryFee > 10000 ||
    !Number.isFinite(promoDiscount) ||
    promoDiscount < 0 ||
    promoDiscount > subtotal ||
    !Number.isFinite(shippingDiscount) ||
    shippingDiscount < 0 ||
    shippingDiscount > deliveryFee ||
    !Number.isFinite(totalAmount) ||
    totalAmount < 0 ||
    Math.abs(totalAmount - expectedTotal) > 1
  ) {
    issues.push('Order total calculation mismatch. Please review your bag and try again.');
  }

  const promoCode = typeof payload.promoCode === 'string' ? payload.promoCode : '';
  const shippingPromoCode = typeof payload.shippingPromoCode === 'string' ? payload.shippingPromoCode : '';
  if (promoDiscount > 0 && promoCode.length < 3) {
    issues.push('Applied promo code is missing or invalid.');
  }
  if (promoDiscount === 0 && shippingDiscount > 0 && shippingPromoCode.length < 3) {
    issues.push('Applied free-shipping promo code is missing or invalid.');
  }
  const sellerDisc = Number(payload.sellerFundedDiscountAmount ?? 0);
  const platformDisc = Number(payload.platformFundedDiscountAmount ?? 0);
  const sellerShip = Number(payload.sellerFundedShippingAmount ?? 0);
  if (
    !Number.isFinite(sellerDisc) || sellerDisc < 0 || sellerDisc > 500000 ||
    !Number.isFinite(platformDisc) || platformDisc < 0 || platformDisc > 500000 ||
    !Number.isFinite(sellerShip) || sellerShip < 0 || sellerShip > 10000
  ) {
    issues.push('Promo funding breakdown is invalid.');
  }
  if (
    'shippingPromoStatus' in payload &&
    payload.shippingPromoStatus !== 'none' &&
    payload.shippingPromoStatus !== 'pending_acceptance'
  ) {
    issues.push('Invalid shipping promo status.');
  }
  if (
    'promoFundingSource' in payload &&
    payload.promoFundingSource !== 'platform' &&
    payload.promoFundingSource !== 'seller'
  ) {
    issues.push('Invalid promo funding source.');
  }
  if (
    'promoOwnerRole' in payload &&
    payload.promoOwnerRole !== 'admin' &&
    payload.promoOwnerRole !== 'seller'
  ) {
    issues.push('Invalid promo owner role.');
  }
  if (
    'promoScope' in payload &&
    payload.promoScope !== 'platform' &&
    payload.promoScope !== 'store' &&
    payload.promoScope !== 'dish'
  ) {
    issues.push('Invalid promo scope.');
  }

  const lat = Number(payload.latitude);
  const lng = Number(payload.longitude);
  if (
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    lat < 14.1314 ||
    lat > 14.238 ||
    lng < 120.7717 ||
    lng > 120.8392
  ) {
    issues.push(
      'Sorry! Bailen Food Hub currently delivers only within the 14 barangays of General Emilio Aguinaldo, Cavite.'
    );
  }

  const distanceKm = Number(payload.deliveryDistanceKm);
  const feeSource = String(payload.deliveryFeeSource || '');
  if (!Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > 50) {
    issues.push('Delivery road distance is invalid. Please re-pin your delivery location and try again.');
  }
  if ('deliveryDistanceMeters' in payload) {
    const m = Number(payload.deliveryDistanceMeters);
    if (!Number.isFinite(m) || m < 0 || m > 100000) {
      issues.push('Delivery road distance (meters) is out of range.');
    }
  }
  if ('deliveryDurationMinutes' in payload) {
    const mins = Number(payload.deliveryDurationMinutes);
    if (!Number.isFinite(mins) || mins < 0 || mins > 600) {
      issues.push('Delivery duration estimate is out of range.');
    }
  }
  if (
    'deliveryRouteSource' in payload &&
    (typeof payload.deliveryRouteSource !== 'string' || payload.deliveryRouteSource.length > 40)
  ) {
    issues.push('Delivery route source metadata is invalid.');
  }
  if (!['distance_based', 'distance_bracket', 'distance_formula'].includes(feeSource)) {
    issues.push('Delivery fee calculation source is invalid. Please refresh checkout and try again.');
  }
  if (
    'deliveryFeeBreakdown' in payload &&
    (typeof payload.deliveryFeeBreakdown !== 'string' || payload.deliveryFeeBreakdown.length > 200)
  ) {
    issues.push('Delivery fee breakdown metadata is invalid.');
  }

  const items = Array.isArray(payload.items) ? (payload.items as Record<string, unknown>[]) : [];
  let firstItemId = '';
  if (items.length < 1 || items.length > 20) {
    issues.push('Order must contain between 1 and 20 items.');
  } else {
    const first = items[0];
    firstItemId = typeof first?.menuItemId === 'string' ? first.menuItemId : '';
    const firstName = typeof first?.name === 'string' ? first.name : '';
    const firstUnit = Number(first?.unitPrice);
    const firstQty = Number(first?.quantity);
    const firstLine = Number(first?.lineTotal);
    if (
      !first ||
      firstItemId.length < 1 ||
      firstItemId.length > 128 ||
      firstName.length < 1 ||
      firstName.length > 120 ||
      !Number.isFinite(firstUnit) ||
      firstUnit <= 0 ||
      firstUnit > 150000 ||
      !Number.isFinite(firstQty) ||
      firstQty < 1 ||
      firstQty > 50 ||
      !Number.isFinite(firstLine) ||
      Math.abs(firstLine - firstUnit * firstQty) > 1
    ) {
      issues.push('First cart item has invalid pricing or quantity. Please refresh your bag.');
    }
  }

  // Live Firestore document checks (only invoked after a failed order create)
  try {
    const launchSnap = await readDocFresh(['platformSettings', 'launch']);
    if (!launchSnap.exists() || launchSnap.data()?.mode !== 'official_launch') {
      issues.push('Ordering is currently paused (platform is not in Official Launch mode).');
    }
  } catch {
    // ignore read failure in diagnostic helper
  }
  if (storeId && storeId !== FLAGSHIP_STORE_ID) {
    try {
      const storeSnap = await readDocFresh(['stores', storeId]);
      if (!storeSnap.exists()) {
        issues.push('Referenced partner store document no longer exists.');
      } else {
        const s = storeSnap.data() as Record<string, unknown>;
        if (s.ownerUid !== storeOwnerUid) issues.push('Store owner UID mismatch.');
        if (s.approvalStatus !== 'APPROVED') issues.push('Partner store is not approved.');
        if (s.isActive !== true) issues.push('Partner store is inactive.');
        if (s.isOpen !== true || s.temporaryClosure === true) issues.push('Partner store is currently closed.');
      }
    } catch {
      // ignore
    }
    if (firstItemId) {
      try {
        const prodSnap = await readDocFresh(['products', firstItemId]);
        if (!prodSnap.exists()) {
          issues.push('First ordered product document no longer exists.');
        } else {
          const p = prodSnap.data() as Record<string, unknown>;
          if (p.storeId !== storeId) issues.push('First product belongs to a different store.');
          if (p.isAvailable !== true) issues.push('First product is marked unavailable.');
          if ('isPublished' in p && p.isPublished !== true) issues.push('First product is unpublished.');
        }
      } catch {
        // ignore
      }
    }
  }
  if (areaId && idRegex.test(areaId)) {
    try {
      const areaSnap = await readDocFresh(['deliveryAreas', areaId]);
      if (areaSnap.exists() && areaSnap.data()?.isActive !== true) {
        issues.push('Selected delivery barangay is currently inactive.');
      }
    } catch {
      // ignore
    }
  }
  const activePromoId = promoDiscount > 0 ? promoCode : shippingDiscount > 0 ? shippingPromoCode : '';
  if (activePromoId && activePromoId.length >= 3) {
    try {
      const promoSnap = await readDocFresh(['promoCodes', activePromoId]);
      if (!promoSnap.exists()) {
        issues.push(`Promo code ${activePromoId} was not found in Firestore.`);
      }
    } catch {
      // ignore
    }
  }

  return issues;
}

/**
 * Customer checkout writes the newly validated order into the shared Firestore `/orders/{orderId}`
 * collection so Admin, Rider, and Customer dashboards all immediately share one source of truth.
 */
export async function syncNewCustomerOrderToFirestore(order: Order): Promise<void> {
  if (!auth.currentUser) {
    throw new Error('Please sign in to your customer account before placing your order.');
  }
  await assertOfficialLaunchModeClient('Placing food delivery orders');

  let orderToWrite: Order = order;
  const targetStoreId = sanitizeStr(order.storeId || FLAGSHIP_STORE_ID, FIELD_LIMITS.id) || FLAGSHIP_STORE_ID;
  const canonicalBarangay =
    normalizeBailenBarangay(order.barangay || order.deliveryAddress.barangay) ||
    order.deliveryAddress.barangay;
  const canonicalAreaId = resolveBailenBarangayId(canonicalBarangay) || order.deliveryAreaId;

  // Live pre-flight verification & self-healing against Firestore so stale cart/store/area
  // snapshots never fail silently with a raw Firestore permission error.
  if (targetStoreId !== FLAGSHIP_STORE_ID) {
    try {
      const storeSnap = await readDocFresh(['stores', targetStoreId]);
      if (!storeSnap.exists()) {
        throw new Error(
          `${order.storeName || 'This partner store'} is currently unavailable and cannot accept orders right now.`
        );
      }
      const storeData = storeSnap.data() as Record<string, unknown>;
      const liveStoreName = sanitizeStr(String(storeData.name || order.storeName || ''), 100);
      const liveOwnerUid = sanitizeStr(String(storeData.ownerUid || ''), FIELD_LIMITS.id);
      if (
        String(storeData.approvalStatus || '') !== 'APPROVED' ||
        storeData.isActive !== true ||
        storeData.isOpen !== true ||
        storeData.temporaryClosure === true
      ) {
        throw new Error(
          `${liveStoreName || 'This partner store'} is currently closed or temporarily paused and cannot accept new orders right now.`
        );
      }
      if (!liveOwnerUid) {
        throw new Error(
          `${liveStoreName || 'This partner store'} cannot accept orders right now. Please try again shortly.`
        );
      }
      orderToWrite = {
        ...orderToWrite,
        storeId: targetStoreId,
        storeName: liveStoreName.length >= 2 ? liveStoreName : orderToWrite.storeName,
        storeOwnerUid: liveOwnerUid,
      };
    } catch (preErr) {
      const msg = preErr instanceof Error ? preErr.message : String(preErr);
      if (!msg.toLowerCase().includes('permission') && !msg.toLowerCase().includes('unavailable')) {
        throw preErr;
      }
      if (msg.includes('currently closed') || msg.includes('currently unavailable') || msg.includes('cannot accept')) {
        throw preErr;
      }
    }

    const firstItem = orderToWrite.items[0];
    if (firstItem?.menuItemId) {
      try {
        const prodSnap = await readDocFresh(['products', firstItem.menuItemId]);
        if (!prodSnap.exists()) {
          throw new Error(
            `"${firstItem.name}" is no longer available on the menu. Please remove it from your bag.`
          );
        }
        const prodData = prodSnap.data() as Record<string, unknown>;
        if (String(prodData.storeId || '') !== targetStoreId) {
          throw new Error(
            `"${firstItem.name}" belongs to a different store. Please refresh your bag and try again.`
          );
        }
        if (prodData.isAvailable !== true) {
          throw new Error(
            `"${firstItem.name}" was just marked SOLD OUT. Please remove it from your bag to continue.`
          );
        }
        const livePrice = Number(prodData.price);
        const customizationEnabled = prodData.customizationEnabled === true;
        const unitPrice = Number(firstItem.unitPrice);
        if (
          Number.isFinite(livePrice) &&
          livePrice > 0 &&
          (unitPrice < livePrice - 1 ||
            (!customizationEnabled && unitPrice > livePrice + 1) ||
            (customizationEnabled && unitPrice > livePrice + 50000))
        ) {
          throw new Error(
            `The price of "${firstItem.name}" was just updated to ₱${livePrice.toFixed(2)}. Please refresh your bag and try again.`
          );
        }
      } catch (prodErr) {
        const msg = prodErr instanceof Error ? prodErr.message : String(prodErr);
        if (
          msg.includes('no longer available') ||
          msg.includes('different store') ||
          msg.includes('SOLD OUT') ||
          msg.includes('was just updated')
        ) {
          throw prodErr;
        }
      }
    }
  }

  // Enforce strict General Emilio Aguinaldo (Bailen), Cavite polygon boundary on delivery GPS pin
  const orderLat = orderToWrite.deliveryAddress?.latitude ?? orderToWrite.latitude;
  const orderLng = orderToWrite.deliveryAddress?.longitude ?? orderToWrite.longitude;
  if (typeof orderLat !== 'number' || typeof orderLng !== 'number') {
    throw new Error(
      'Please pin and confirm your delivery location inside General Emilio Aguinaldo (Bailen), Cavite.'
    );
  }
  assertPointInsideBailen(orderLat, orderLng, 'delivery');

  const isDistancePriced =
    orderToWrite.deliveryFeeSource === 'distance_based' ||
    orderToWrite.deliveryFeeSource === 'distance_bracket' ||
    orderToWrite.deliveryFeeSource === 'distance_formula';
  const hasDistanceKm =
    typeof orderToWrite.deliveryDistanceKm === 'number' &&
    Number.isFinite(orderToWrite.deliveryDistanceKm) &&
    orderToWrite.deliveryDistanceKm >= 0;
  if (!isDistancePriced || !hasDistanceKm) {
    throw new Error(
      'Delivery fee must be calculated from actual road distance before placing your order. Please refresh checkout.'
    );
  }

  // Verify the selected official Bailen barangay is currently active (coverage toggle ONLY)
  if (canonicalAreaId) {
    try {
      const areaSnap = await readDocFresh(['deliveryAreas', canonicalAreaId]);
      if (areaSnap.exists()) {
        const areaData = areaSnap.data() as Record<string, unknown>;
        if (areaData.isActive !== true) {
          throw new Error(
            `Brgy. ${canonicalBarangay} is currently not available for delivery. Please select another available barangay.`
          );
        }
      }
    } catch (areaErr) {
      const msg = areaErr instanceof Error ? areaErr.message : String(areaErr);
      if (msg.includes('not available for delivery')) {
        throw areaErr;
      }
    }
  }

  const ref = doc(db, 'orders', orderToWrite.id);
  const payload = buildCanonicalOrderDoc(orderToWrite, 'customer_create');
  let lastError: unknown;
  let refreshedAuthOnce = false;
  let freshIdToken = '';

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
        // Right after sign-in/sign-up or switching accounts on the same phone, Firestore Web SDK's
        // WebChannel may briefly hold a stale auth context. Force-refresh the ID token and retry.
        if (!refreshedAuthOnce && auth.currentUser) {
          refreshedAuthOnce = true;
          try {
            freshIdToken = await auth.currentUser.getIdToken(true);
            await new Promise((resolve) => setTimeout(resolve, 350));
            continue;
          } catch {
            // Fall through to REST fallback / error handling
          }
        }
        break;
      }
      if (attempt < 2) {
        await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
      }
    }
  }

  // Fallback: if the Firestore Web SDK channel rejected with permission-denied (e.g. stale
  // WebChannel auth after switching accounts on the same device), attempt one direct Firestore
  // REST `:commit` using a freshly minted Firebase ID token (100% enforced by firestore.rules).
  if (auth.currentUser) {
    try {
      const tokenToUse = freshIdToken || (await auth.currentUser.getIdToken(true));
      const restResult = await writeOrderViaFirestoreRestCommit(
        orderToWrite.id,
        payload as unknown as Record<string, unknown>,
        tokenToUse
      );
      if (restResult.ok) {
        return;
      }
      console.error('Firestore REST order commit fallback failed:', {
        status: restResult.status,
        errorText: restResult.errorText.slice(0, 400),
      });
    } catch (restErr) {
      console.error('Firestore REST order commit fallback exception:', restErr);
    }
  }

  const parityIssues = await diagnoseCustomerOrderRuleParity(
    payload as unknown as Record<string, unknown>,
    orderToWrite.id
  );

  const rawPayload = payload as unknown as Record<string, unknown>;
  const rawAddr = (rawPayload.deliveryAddress || {}) as Record<string, unknown>;
  const firstItem = payload.items[0];
  let authClaimSummary: Record<string, unknown> = {};
  if (auth.currentUser) {
    try {
      const tr = await auth.currentUser.getIdTokenResult(false);
      const emailClaim = typeof tr.claims.email === 'string' ? tr.claims.email : '';
      const phoneClaim = typeof tr.claims.phone_number === 'string' ? tr.claims.phone_number : '';
      authClaimSummary = {
        uidMatchesCustomerId: auth.currentUser.uid === payload.customerId,
        hasEmailClaim: emailClaim.length >= 3,
        emailClaimLen: emailClaim.length,
        emailVerifiedClaim: tr.claims.email_verified === true,
        hasPhoneClaim: phoneClaim.length >= 10,
      };
    } catch (tokErr) {
      authClaimSummary = { tokenError: tokErr instanceof Error ? tokErr.message : String(tokErr) };
    }
  }
  const activePromoId =
    Number(rawPayload.promoDiscount || 0) > 0
      ? String(rawPayload.promoCode || '')
      : Number(rawPayload.shippingDiscount || 0) > 0
        ? String(rawPayload.shippingPromoCode || '')
        : '';
  const liveDocChecks: Record<string, string> = {};
  const checkLive = async (key: string, segs: [string, string]) => {
    try {
      const snap = await readDocFresh(segs);
      liveDocChecks[key] = snap.exists() ? 'exists' : 'missing';
    } catch (err) {
      liveDocChecks[key] = `err:${err instanceof Error ? err.message.slice(0, 60) : String(err).slice(0, 60)}`;
    }
  };
  await Promise.all([
    checkLive('launch', ['platformSettings', 'launch']),
    payload.storeId && payload.storeId !== FLAGSHIP_STORE_ID
      ? checkLive('store', ['stores', payload.storeId])
      : Promise.resolve(),
    payload.storeId && payload.storeId !== FLAGSHIP_STORE_ID && firstItem?.menuItemId
      ? checkLive('product', ['products', firstItem.menuItemId])
      : Promise.resolve(),
    payload.deliveryAreaId
      ? checkLive('area', ['deliveryAreas', payload.deliveryAreaId])
      : Promise.resolve(),
    activePromoId.length >= 3
      ? checkLive('promo', ['promoCodes', activePromoId])
      : Promise.resolve(),
  ]);
  const sdkCode =
    typeof lastError === 'object' && lastError !== null && 'code' in lastError
      ? String((lastError as { code?: unknown }).code || '')
      : '';
  console.error('Firestore order creation sync failed:', lastError, {
    code: sdkCode,
    orderId: payload.id,
    db: firebaseConfig.firestoreDatabaseId || '(default)',
    authClaims: authClaimSummary,
    liveDocs: liveDocChecks,
    parityIssues,
    extraKeys: Object.keys(rawPayload).filter((k) => !ALLOWED_CUSTOMER_ORDER_CREATE_KEYS.has(k)),
    keyCount: Object.keys(rawPayload).length,
    totals: {
      sub: payload.subtotal,
      fee: payload.deliveryFee,
      pd: rawPayload.promoDiscount ?? 0,
      sd: rawPayload.shippingDiscount ?? 0,
      tot: payload.totalAmount,
    },
    promo: {
      pc: rawPayload.promoCode ?? '',
      spc: rawPayload.shippingPromoCode ?? '',
      sps: rawPayload.shippingPromoStatus ?? '',
      src: rawPayload.promoFundingSource ?? '',
      role: rawPayload.promoOwnerRole ?? '',
      scope: rawPayload.promoScope ?? '',
    },
    loc: {
      brgy: rawAddr.barangay,
      area: payload.deliveryAreaId,
      km: rawPayload.deliveryDistanceKm,
      fSrc: rawPayload.deliveryFeeSource,
    },
    item0: {
      id: firstItem?.menuItemId,
      u: firstItem?.unitPrice,
      q: firstItem?.quantity,
      lt: firstItem?.lineTotal,
    },
  });

  if (parityIssues.length > 0) {
    throw new Error(parityIssues[0]);
  }
  handleFirestoreError(lastError, OperationType.CREATE, `orders/${orderToWrite.id}`);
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

  // In Pre-Launch Mode, customer orders cannot be written to Firestore by design; skip
  // background SQL reconciliation cleanly without throwing or logging console errors.
  const isOfficialLaunch = await isOfficialLaunchModeClient();
  if (!isOfficialLaunch) {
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
  await assertOfficialLaunchModeClient('Cancelling orders');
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
            : 'This order has already been confirmed by Bailen Food Hub and can no longer be cancelled.'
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
  await assertOfficialLaunchModeClient('Managing delivery orders');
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
        ...(action === 'assign_rider' ? { riderDeliveryStage: 'assigned' } : {}),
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
        ...(action === 'cancel' && Number(current.sellerFundedShippingAmount || 0) > 0
          ? { shippingPromoStatus: 'reversed' }
          : {}),
        updatedAt: serverTimestamp(),
      });
    }

    if (action === 'cancel' && Number(current.sellerFundedShippingAmount || 0) > 0) {
      try {
        const { reverseSellerShippingPromoAtomic } = await import('./promoService');
        await reverseSellerShippingPromoAtomic({
          order: current,
          actorUid: adminUid,
          reason: nextCancelReason || 'Cancelled by admin',
        });
      } catch (revErr) {
        console.warn('Promo shipping reversal on admin cancel note:', revErr);
      }
    }

    // Sync Open Rider Dispatch state and rider activeDispatchId lock
    try {
      const dispatchRef = doc(db, 'deliveryDispatches', current.id);
      const dispatchSnap = await getDoc(dispatchRef).catch(() => null);

      if (action === 'status' && nextStatus === 'ready_for_delivery' && !nextRiderId) {
        const { publishDispatchForReadyOrder } = await import('./dispatchService');
        await publishDispatchForReadyOrder({
          order: updatedOrder,
          actorRole: 'admin',
          actorId: adminUid,
          actorName: 'Admin',
        });
      } else if (action === 'assign_rider' && params.rider) {
        const oldRiderId = current.assignedRiderId || current.riderId || '';
        if (oldRiderId && oldRiderId !== params.rider.id) {
          const oldRef = doc(db, 'riders', oldRiderId);
          const oldSnap = await getDoc(oldRef).catch(() => null);
          if (oldSnap?.exists() && String(oldSnap.data()?.activeDispatchId || '') === current.id) {
            await updateDoc(oldRef, { activeDispatchId: '', updatedAt: serverTimestamp() }).catch(() => {});
          }
        }
        await updateDoc(doc(db, 'riders', params.rider.id), {
          activeDispatchId: current.id,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        if (dispatchSnap?.exists()) {
          await updateDoc(dispatchRef, {
            status: 'accepted',
            assignedRiderDocId: params.rider.id,
            assignedRiderId: params.rider.riderId || params.rider.id,
            assignedRiderName: nextRiderName,
            assignedRiderAuthUid: params.rider.authUid || params.rider.uid || '',
            acceptedAtMs: nowMs,
            releaseRequestReason: '',
            releaseRequestedByRiderDocId: '',
            releaseRequestedAtMs: 0,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
      } else if (action === 'cancel' || (action === 'status' && nextStatus === 'delivered')) {
        const targetDispatchStatus = action === 'cancel' ? 'cancelled' : 'completed';
        if (dispatchSnap?.exists()) {
          await updateDoc(dispatchRef, {
            status: targetDispatchStatus,
            updatedAt: serverTimestamp(),
          }).catch(() => {});
        }
        if (nextRiderId) {
          const rRef = doc(db, 'riders', nextRiderId);
          const rSnap = await getDoc(rRef).catch(() => null);
          if (rSnap?.exists() && String(rSnap.data()?.activeDispatchId || '') === current.id) {
            await updateDoc(rRef, { activeDispatchId: '', updatedAt: serverTimestamp() }).catch(() => {});
          }
        }
      }
    } catch (dispErr) {
      console.warn('Admin dispatch mirror sync note:', dispErr);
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
  await assertOfficialLaunchModeClient('Resolving delivery issues');
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();
  const createdMs = getTimestampMs(order.createdAt) || nowMs;
  const nextHistory = sanitizeHistory(
    [
      ...(order.statusHistory || []),
      {
        status: order.status,
        note: 'Delivery issue reviewed and marked resolved by Bailen Food Hub admin',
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
  action:
    | 'acknowledge'
    | 'arrive_store'
    | 'pickup'
    | 'start_delivery'
    | 'arrive_customer'
    | 'deliver'
    | 'collect_cod'
    | 'report_issue';
  collectedAmount?: number;
  issueReason?: 'customer_unavailable' | 'incorrect_address' | 'reschedule_requested' | 'other';
  issueNote?: string;
}): Promise<OrderUpdateResult> {
  await assertOfficialLaunchModeClient('Rider delivery and COD actions');
  const { order, rider, riderUid, action } = params;
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();

  try {
    return await runTransaction(db, async (tx) => {
      const dispatchRef = doc(db, 'deliveryDispatches', order.id);
      const riderProfileRef = doc(db, 'riders', rider.id);
      const existingSnap = await tx.get(ref);
      const dispatchSnapForDeliver = action === 'deliver' ? await tx.get(dispatchRef) : null;
      const riderSnapForDeliver = action === 'deliver' ? await tx.get(riderProfileRef) : null;
      if (!existingSnap.exists()) {
        throw new Error('Order record was not found in the shared delivery database.');
      }

      const current = normalizeFirestoreOrder(
        existingSnap.id,
        existingSnap.data() as Record<string, unknown>
      );
      const assignedRiderId = current.riderId || current.assignedRiderId || '';
      if (!assignedRiderId || assignedRiderId !== rider.id) {
        throw new Error('This order is not assigned to your active rider account.');
      }

      const previousStatus = current.status;
      const currentStage = current.riderDeliveryStage || '';
      const createdMs = getTimestampMs(current.createdAt) || nowMs;
      const actorName = sanitizeStr(rider.fullName || 'Rider', FIELD_LIMITS.displayName);
      const safeActorUid = sanitizeStr(riderUid || rider.uid || '', FIELD_LIMITS.id);
      const isPrePickupStatus =
        previousStatus === 'confirmed' ||
        previousStatus === 'preparing' ||
        previousStatus === 'ready_for_delivery' ||
        previousStatus === 'rider_assigned';

      if (action === 'acknowledge') {
        if (!isPrePickupStatus) {
          throw new Error('Order is not awaiting assignment acknowledgment.');
        }
        const nextStage: RiderDeliveryStage =
          currentStage === 'arrived_at_store' ? 'arrived_at_store' : 'assigned';
        const nextHistory = sanitizeHistory(
          [
            ...(current.statusHistory || []),
            {
              status: previousStatus,
              previousStatus,
              newStatus: nextStage,
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Rider ${actorName} acknowledged delivery assignment`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          previousStatus,
          createdMs
        );
        tx.update(ref, {
          riderAcknowledged: true,
          riderDeliveryStage: nextStage,
          statusHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
        return {
          updatedOrder: {
            ...current,
            riderAcknowledged: true,
            riderDeliveryStage: nextStage,
            statusHistory: nextHistory,
            updatedAt: nowMs,
          },
          previousStatus,
          statusChanged: false,
        };
      }

      if (action === 'arrive_store') {
        if (!isPrePickupStatus) {
          throw new Error('Order must be Ready for Pickup before confirming arrival at store.');
        }
        if (currentStage === 'arrived_at_store') {
          throw new Error('Arrival at store has already been confirmed for this order.');
        }
        const nextHistory = sanitizeHistory(
          [
            ...(current.statusHistory || []),
            {
              status: previousStatus,
              previousStatus,
              newStatus: 'arrived_at_store',
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Rider ${actorName} arrived at ${current.storeName || 'store'} for pickup`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          previousStatus,
          createdMs
        );
        tx.update(ref, {
          riderAcknowledged: true,
          riderDeliveryStage: 'arrived_at_store',
          arrivedAtStoreAt: serverTimestamp(),
          statusHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
        return {
          updatedOrder: {
            ...current,
            riderAcknowledged: true,
            riderDeliveryStage: 'arrived_at_store',
            arrivedAtStoreAt: nowMs,
            statusHistory: nextHistory,
            updatedAt: nowMs,
          },
          previousStatus,
          statusChanged: false,
        };
      }

      if (action === 'pickup') {
        if (!isPrePickupStatus) {
          throw new Error('Order must be ready for pickup before confirming order pickup.');
        }
        if (currentStage !== 'arrived_at_store') {
          throw new Error('Please confirm "Arrived at Store" before marking the order Picked Up.');
        }
        const nextHistory = sanitizeHistory(
          [
            ...(current.statusHistory || []),
            {
              status: 'out_for_delivery',
              previousStatus,
              newStatus: 'picked_up',
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Rider ${actorName} picked up order from ${current.storeName || 'store'}`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          'out_for_delivery',
          createdMs
        );
        tx.update(ref, {
          status: 'out_for_delivery',
          orderStatus: 'out_for_delivery',
          riderAcknowledged: true,
          riderDeliveryStage: 'picked_up',
          pickedUpAt: serverTimestamp(),
          statusHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
        return {
          updatedOrder: {
            ...current,
            status: 'out_for_delivery',
            orderStatus: 'out_for_delivery',
            riderAcknowledged: true,
            riderDeliveryStage: 'picked_up',
            pickedUpAt: nowMs,
            statusHistory: nextHistory,
            updatedAt: nowMs,
          },
          previousStatus,
          statusChanged: true,
        };
      }

      if (action === 'start_delivery') {
        if (previousStatus !== 'out_for_delivery') {
          throw new Error('Order must be Picked Up before marking Out for Delivery.');
        }
        if (currentStage === 'on_the_way' || currentStage === 'arrived_at_customer') {
          throw new Error('Order is already marked On the Way to Customer.');
        }
        const nextHistory = sanitizeHistory(
          [
            ...(current.statusHistory || []),
            {
              status: 'out_for_delivery',
              previousStatus,
              newStatus: 'on_the_way',
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Rider ${actorName} is now on the way to customer`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          'out_for_delivery',
          createdMs
        );
        tx.update(ref, {
          riderDeliveryStage: 'on_the_way',
          onTheWayAt: serverTimestamp(),
          statusHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
        return {
          updatedOrder: {
            ...current,
            riderDeliveryStage: 'on_the_way',
            onTheWayAt: nowMs,
            statusHistory: nextHistory,
            updatedAt: nowMs,
          },
          previousStatus,
          statusChanged: false,
        };
      }

      if (action === 'arrive_customer') {
        if (previousStatus !== 'out_for_delivery') {
          throw new Error('Order must be Out for Delivery before confirming arrival at customer location.');
        }
        if (currentStage === 'picked_up' || currentStage === '') {
          throw new Error('Please confirm "On the Way to Customer" before confirming arrival at customer location.');
        }
        if (currentStage === 'arrived_at_customer') {
          throw new Error('Arrival at customer location is already confirmed.');
        }
        const nextHistory = sanitizeHistory(
          [
            ...(current.statusHistory || []),
            {
              status: 'out_for_delivery',
              previousStatus,
              newStatus: 'arrived_at_customer',
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Rider ${actorName} arrived at customer delivery location`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          'out_for_delivery',
          createdMs
        );
        tx.update(ref, {
          riderDeliveryStage: 'arrived_at_customer',
          arrivedAtCustomerAt: serverTimestamp(),
          statusHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
        return {
          updatedOrder: {
            ...current,
            riderDeliveryStage: 'arrived_at_customer',
            arrivedAtCustomerAt: nowMs,
            statusHistory: nextHistory,
            updatedAt: nowMs,
          },
          previousStatus,
          statusChanged: false,
        };
      }

      if (action === 'deliver') {
        if (previousStatus !== 'out_for_delivery') {
          throw new Error('Order must be Out for Delivery before marking delivered.');
        }
        if (currentStage === 'picked_up' || currentStage === '') {
          throw new Error('Please tap "On the Way to Customer" before confirming delivery.');
        }
        const nextHistory = sanitizeHistory(
          [
            ...(current.statusHistory || []),
            {
              status: 'delivered',
              previousStatus,
              newStatus: 'delivered',
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Order successfully delivered to customer by ${actorName}`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          'delivered',
          createdMs
        );
        tx.update(ref, {
          status: 'delivered',
          orderStatus: 'delivered',
          riderDeliveryStage: 'delivered',
          dispatchStatus: 'completed',
          deliveredAt: serverTimestamp(),
          statusHistory: nextHistory,
          updatedAt: serverTimestamp(),
        });
        if (
          dispatchSnapForDeliver?.exists() &&
          String((dispatchSnapForDeliver.data() as Record<string, unknown>).assignedRiderDocId || '') === rider.id
        ) {
          tx.update(dispatchRef, {
            status: 'completed',
            updatedAt: serverTimestamp(),
          });
          const compEventId = `evt_comp_${current.id}_${nowMs.toString(36)}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
          tx.set(doc(db, 'dispatchEvents', compEventId), {
            eventId: compEventId,
            dispatchId: current.id,
            orderId: current.id,
            orderNumber: sanitizeStr(current.orderNumber || current.id, 40),
            eventType: 'completed',
            actorRole: 'rider',
            actorId: safeActorUid,
            actorName,
            riderDocId: rider.id,
            riderName: actorName,
            previousRiderDocId: '',
            note: sanitizeStr(`Delivery completed by Rider ${actorName}`, 240),
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
          });
        }
        if (
          riderSnapForDeliver?.exists() &&
          String((riderSnapForDeliver.data() as Record<string, unknown>).activeDispatchId || '') === current.id
        ) {
          tx.update(riderProfileRef, {
            activeDispatchId: '',
            updatedAt: serverTimestamp(),
          });
        }
        return {
          updatedOrder: {
            ...current,
            status: 'delivered',
            orderStatus: 'delivered',
            riderDeliveryStage: 'delivered',
            dispatchStatus: 'completed',
            deliveredAt: nowMs,
            statusHistory: nextHistory,
            updatedAt: nowMs,
          },
          previousStatus,
          statusChanged: true,
        };
      }

      if (action === 'report_issue') {
        if (!isPrePickupStatus && previousStatus !== 'out_for_delivery') {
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
              previousStatus,
              newStatus: `issue_${reason}`,
              actorUid: safeActorUid,
              actorName,
              note: sanitizeStr(
                `Delivery Issue (${reasonLabels[reason] || reason})${cleanNote ? `: ${cleanNote}` : ''} — reported by ${actorName}`,
                FIELD_LIMITS.historyNote
              ),
              timestampMs: nowMs,
              actorRole: 'rider',
            },
          ],
          previousStatus,
          createdMs
        );
        tx.update(ref, {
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
            previousStatus,
            newStatus: 'cod_collected',
            actorUid: safeActorUid,
            actorName,
            note: sanitizeStr(
              `COD payment (₱${confirmedAmount.toFixed(2)}) collected by ${actorName}`,
              FIELD_LIMITS.historyNote
            ),
            timestampMs: nowMs,
            actorRole: 'rider',
          },
        ],
        'delivered',
        createdMs
      );
      tx.update(ref, {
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
    });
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
 * Real-time subscription for an approved Seller's own store orders (`where('storeOwnerUid', '==', ownerUid)`).
 * Strictly enforces store isolation in both Firestore queries and security rules.
 */
export function subscribeToSellerOrders(
  ownerUid: string,
  storeId: string,
  onOrders: (orders: Order[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const q = query(
    collection(db, 'orders'),
    where('storeOwnerUid', '==', ownerUid),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreOrder(d.id, d.data() as Record<string, unknown>))
        .filter((ord) => ord.storeId === storeId)
        .sort((a, b) => getOrderSortMs(b) - getOrderSortMs(a));
      onOrders(list);
    },
    (err) => {
      if (onError) onError(err);
      else console.warn('Seller orders listener note:', err);
    }
  );
}

/**
 * Approved store seller updates their own store order through permitted preparation states:
 * accept (placed -> confirmed), preparing (confirmed -> preparing), ready (preparing/confirmed -> ready_for_delivery),
 * or reject/cancel (placed/confirmed -> cancelled with reason).
 */
export async function sellerUpdateOrderInFirestore(params: {
  order: Order;
  sellerUid: string;
  storeName: string;
  action: 'accept' | 'preparing' | 'ready' | 'reject';
  cancelReason?: string;
  shippingPromoStatus?: Order['shippingPromoStatus'];
  storeMeta?: { storeCategory?: string; pickupBarangay?: string };
  packagingChecklist?: SellerPackagingChecklistPayload;
  storeApprovalStatus?: string;
  requiresTermsReacceptance?: boolean;
}): Promise<OrderUpdateResult> {
  await assertOfficialLaunchModeClient('Seller order management');
  const { order, storeName, action } = params;
  const ref = doc(db, 'orders', order.id);
  const nowMs = Date.now();

  try {
    const existingSnap = await getDoc(ref);
    if (!existingSnap.exists()) {
      throw new Error('Order could not be found.');
    }
    const current = normalizeFirestoreOrder(
      existingSnap.id,
      existingSnap.data() as Record<string, unknown>
    );
    const previousStatus = current.status;
    const createdMs = getTimestampMs(current.createdAt) || nowMs;

    let nextStatus: OrderStatus = previousStatus;
    let historyNote = '';
    const patch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };

    if (action === 'accept') {
      if (params.storeApprovalStatus === 'SUSPENDED') {
        throw new Error('Suspended stores are restricted from accepting new incoming orders.');
      }
      if (params.requiresTermsReacceptance) {
        throw new Error('Please accept the updated Seller Terms and Conditions before accepting new orders.');
      }
      if (previousStatus !== 'placed') {
        throw new Error('Only newly placed orders can be accepted.');
      }
      nextStatus = 'confirmed';
      historyNote = sanitizeStr(`Order accepted by ${storeName}`, FIELD_LIMITS.historyNote);
      patch.confirmedAt = nowMs;
    } else if (action === 'preparing') {
      if (previousStatus !== 'confirmed' && previousStatus !== 'placed') {
        throw new Error('Order must be placed or confirmed before moving to Preparing.');
      }
      nextStatus = 'preparing';
      historyNote = sanitizeStr(`${storeName} is preparing your food`, FIELD_LIMITS.historyNote);
      patch.preparingAt = nowMs;
    } else if (action === 'ready') {
      if (previousStatus !== 'preparing' && previousStatus !== 'confirmed') {
        throw new Error('Order must be confirmed or preparing before marking Ready for Pickup.');
      }
      if (!isPackagingChecklistComplete(params.packagingChecklist)) {
        throw new Error(
          'Please complete all 5 mandatory packaging checklist confirmations before marking Ready for Pickup.'
        );
      }
      nextStatus = 'ready_for_delivery';
      historyNote = sanitizeStr(
        `Order is packed, checklist-verified, and ready for rider pickup at ${storeName}`,
        FIELD_LIMITS.historyNote
      );
      patch.readyForDeliveryAt = nowMs;
      if (!current.riderId && !current.assignedRiderId) {
        patch.dispatchStatus = 'available';
      }
    } else {
      if (previousStatus !== 'placed' && previousStatus !== 'confirmed') {
        throw new Error('Only pending or newly confirmed orders can be rejected by the store.');
      }
      nextStatus = 'cancelled';
      const cleanReason = sanitizeStr(
        params.cancelReason?.trim() || `Rejected by ${storeName}`,
        FIELD_LIMITS.cancelReason
      );
      historyNote = sanitizeStr(`Order rejected by ${storeName}: ${cleanReason}`, FIELD_LIMITS.historyNote);
      patch.cancelReason = cleanReason;
      patch.cancelledAt = nowMs;
    }

    const nextHistory = sanitizeHistory(
      [
        ...(current.statusHistory || []),
        {
          status: nextStatus,
          note: historyNote,
          timestampMs: nowMs,
          actorRole: 'seller',
        },
      ],
      nextStatus,
      createdMs
    );

    patch.status = nextStatus;
    patch.orderStatus = nextStatus;
    patch.statusHistory = nextHistory;
    if (params.shippingPromoStatus) {
      patch.shippingPromoStatus = params.shippingPromoStatus;
    }

    if (action === 'ready' && params.packagingChecklist) {
      const batch = writeBatch(db);
      const packRef = doc(db, 'sellerPackagingConfirmations', order.id);
      batch.set(packRef, {
        confirmationId: order.id,
        orderId: order.id,
        orderNumber: sanitizeStr(current.orderNumber || order.id, 60),
        storeId: sanitizeStr(current.storeId || current.items[0]?.storeId || '', 128),
        storeName: sanitizeStr(storeName, 100),
        sellerUid: params.sellerUid,
        cleanAppropriateContainers: Boolean(params.packagingChecklist.cleanAppropriateContainers),
        lidsAndSealsSecured: Boolean(params.packagingChecklist.lidsAndSealsSecured),
        liquidsLeakResistant: Boolean(params.packagingChecklist.liquidsLeakResistant),
        securedAgainstTippingSpilling: Boolean(params.packagingChecklist.securedAgainstTippingSpilling),
        properlyPackedReadyForPickup: Boolean(params.packagingChecklist.properlyPackedReadyForPickup),
        allConfirmed: true,
        confirmedAllFive: true,
        checklistTexts: PACKAGING_CHECKLIST_ITEMS.map((i) => i.label),
        confirmedAt: serverTimestamp(),
        confirmedAtMs: nowMs,
      });
      batch.update(ref, patch);
      await batch.commit();
    } else {
      await updateDoc(ref, patch);
    }

    const updatedOrder: Order = {
      ...current,
      status: nextStatus,
      orderStatus: nextStatus,
      dispatchStatus:
        typeof patch.dispatchStatus === 'string'
          ? (patch.dispatchStatus as Order['dispatchStatus'])
          : current.dispatchStatus,
      cancelReason:
        typeof patch.cancelReason === 'string' ? patch.cancelReason : current.cancelReason,
      statusHistory: nextHistory,
      updatedAt: nowMs,
    };

    if (action === 'ready' && !current.riderId && !current.assignedRiderId) {
      try {
        const { publishDispatchForReadyOrder } = await import('./dispatchService');
        await publishDispatchForReadyOrder({
          order: updatedOrder,
          actorRole: 'seller',
          actorId: params.sellerUid,
          actorName: storeName,
          storeMeta: params.storeMeta,
        });
      } catch (dispErr) {
        console.warn('Auto-publish open dispatch on Ready note:', dispErr);
      }
    }

    return {
      updatedOrder,
      previousStatus,
      statusChanged: previousStatus !== nextStatus,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('Only ') ||
        error.message.includes('Order must be') ||
        error.message.includes('could not be found') ||
        error.message.includes('packaging checklist') ||
        error.message.includes('Suspended stores') ||
        error.message.includes('updated Seller Terms'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, `orders/${order.id}`);
  }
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
