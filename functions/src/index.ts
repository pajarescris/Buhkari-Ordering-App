import { initializeApp, getApps } from 'firebase-admin/app';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { getMessaging, type MulticastMessage } from 'firebase-admin/messaging';
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import * as logger from 'firebase-functions/logger';

// Existing BUHKARI HOUSE named Cloud Firestore database (project: dogwood-incline-dxjsq)
const FIRESTORE_DATABASE_ID = 'ai-studio-3f1c6657-3b11-47d0-884b-dd92d8e8554c';
const ADMIN_NOTIFICATION_CHANNEL_ID = 'buhkari_admin_notifications';
const CUSTOMER_NOTIFICATION_CHANNEL_ID = 'buhkari_updates';

const adminApp = getApps().length > 0 ? getApps()[0] : initializeApp();
const db = getFirestore(adminApp, FIRESTORE_DATABASE_ID);
const messaging = getMessaging(adminApp);

type AdminNotificationCategory =
  | 'new_order'
  | 'order_status'
  | 'rider_update'
  | 'customer_message';

interface DispatchAdminAlertInput {
  notificationId: string;
  dedupeKey: string;
  category: AdminNotificationCategory;
  title: string;
  message: string;
  customerName?: string;
  customerId?: string;
  orderId?: string;
  orderNumber?: string;
  riderName?: string;
  previousStatus?: string;
  newStatus?: string;
  totalAmount?: number;
  orderDate?: string;
  actionTarget: 'order' | 'conversation';
}

const ORDER_STATUS_LABELS: Record<string, string> = {
  placed: 'Order Placed',
  pending: 'Pending Confirmation',
  confirmed: 'Order Confirmed',
  preparing: 'Preparing',
  ready_for_pickup: 'Ready for Pickup',
  ready_for_delivery: 'Ready for Pickup',
  rider_assigned: 'Rider Assigned',
  picked_up: 'Order Picked Up',
  out_for_delivery: 'Out for Delivery',
  delivered: 'Delivered',
  cancelled: 'Order Cancelled',
  rejected: 'Order Rejected',
  delivery_failed: 'Delivery Failed',
};

const DELIVERY_ISSUE_LABELS: Record<string, string> = {
  customer_unavailable: 'Customer unavailable',
  incorrect_address: 'Incorrect address',
  reschedule_requested: 'Reschedule requested',
  other: 'Delivery issue reported',
};

function sanitizeDocId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned || `adm_${Date.now()}`;
}

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function formatPhpAmount(amount: unknown): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return '0.00';
  return num.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function formatStatusLabel(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return ORDER_STATUS_LABELS[key] || (key ? key.replace(/_/g, ' ') : 'Updated');
}

function getOrderCustomerName(order: Record<string, unknown>): string {
  const deliveryAddr = (order.deliveryAddress || {}) as Record<string, unknown>;
  const name =
    clampString(order.customerName, 100) ||
    clampString(deliveryAddr.fullName, 100) ||
    clampString(order.customerEmail, 100);
  return name || 'Customer';
}

function getOrderNumber(order: Record<string, unknown>, orderId: string): string {
  const num = clampString(order.orderNumber, 40);
  return num || orderId.slice(0, 12).toUpperCase();
}

function getOrderStatus(order: Record<string, unknown>): string {
  return clampString(order.status || order.orderStatus || '', 60).toLowerCase();
}

function getOrderRiderId(order: Record<string, unknown>): string {
  return clampString(order.riderId || order.assignedRiderId || '', 128);
}

function getOrderRiderName(order: Record<string, unknown>): string {
  return clampString(order.riderName, 100) || 'Assigned Rider';
}

function formatIsoTimestamp(value: unknown): string {
  if (value && typeof value === 'object' && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return new Date(value).toISOString();
  }
  if (typeof value === 'string' && value.trim()) {
    return value.trim();
  }
  return new Date().toISOString();
}

/**
 * Atomically records a deduplicated admin notification in /admin_notifications/{notificationId}
 * and broadcasts a high-priority FCM push notification to all authorized admin devices
 * registered in /admin_fcm_tokens.
 */
async function dispatchAdminNotification(input: DispatchAdminAlertInput): Promise<void> {
  const notificationId = sanitizeDocId(input.notificationId);
  const notifRef = db.collection('admin_notifications').doc(notificationId);

  const shouldSend = await db.runTransaction(async (tx) => {
    const existingSnap = await tx.get(notifRef);
    if (existingSnap.exists) {
      return false;
    }
    const now = FieldValue.serverTimestamp();
    tx.set(notifRef, {
      notificationId,
      dedupeKey: clampString(input.dedupeKey || notificationId, 160),
      category: input.category,
      title: clampString(input.title, 140),
      message: clampString(input.message, 600),
      customerName: clampString(input.customerName, 100),
      customerId: clampString(input.customerId, 128),
      orderId: clampString(input.orderId, 128),
      orderNumber: clampString(input.orderNumber, 40),
      riderName: clampString(input.riderName, 100),
      previousStatus: clampString(input.previousStatus, 60),
      newStatus: clampString(input.newStatus, 60),
      totalAmount:
        typeof input.totalAmount === 'number' && Number.isFinite(input.totalAmount) && input.totalAmount >= 0
          ? Number(input.totalAmount.toFixed(2))
          : 0,
      actionTarget: input.actionTarget,
      isRead: false,
      source: 'cloud_function',
      createdAt: now,
      updatedAt: now,
    });
    return true;
  });

  if (!shouldSend) {
    logger.info('Skipped duplicate admin notification', { notificationId });
    return;
  }

  const tokensSnap = await db
    .collection('admin_fcm_tokens')
    .where('isActive', '==', true)
    .get();

  if (tokensSnap.empty) {
    logger.info('Admin notification saved; no active admin FCM tokens registered yet', {
      notificationId,
      category: input.category,
    });
    return;
  }

  const tokenDocs: Array<{ docId: string; token: string }> = [];
  const seenTokens = new Set<string>();
  for (const docSnap of tokensSnap.docs) {
    const data = docSnap.data();
    const token = clampString(data.token, 512);
    if (!token || seenTokens.has(token)) continue;
    seenTokens.add(token);
    tokenDocs.push({ docId: docSnap.id, token });
  }

  if (tokenDocs.length === 0) return;

  const navTab = input.actionTarget === 'conversation' ? 'messages' : 'orders';
  const payloadData: Record<string, string> = {
    notificationId,
    dedupeKey: clampString(input.dedupeKey || notificationId, 160),
    category: input.category,
    notificationType: input.category === 'customer_message' ? 'message' : 'order',
    actionTarget: navTab,
    tab: navTab,
    title: clampString(input.title, 140),
    body: clampString(input.message, 600),
    customerName: clampString(input.customerName, 100),
    customerId: clampString(input.customerId, 128),
    orderId: clampString(input.orderId, 128),
    relatedOrderId: clampString(input.orderId, 128),
    orderNumber: clampString(input.orderNumber, 40),
    riderName: clampString(input.riderName, 100),
    previousStatus: clampString(input.previousStatus, 60),
    newStatus: clampString(input.newStatus, 60),
    totalAmount:
      typeof input.totalAmount === 'number' && Number.isFinite(input.totalAmount)
        ? String(input.totalAmount)
        : '0',
    orderDate: clampString(input.orderDate || new Date().toISOString(), 64),
  };

  // FCM multicast accepts up to 500 tokens per batch
  const invalidDocIds: string[] = [];
  for (let i = 0; i < tokenDocs.length; i += 500) {
    const chunk = tokenDocs.slice(i, i + 500);
    const multicast: MulticastMessage = {
      tokens: chunk.map((entry) => entry.token),
      notification: {
        title: clampString(input.title, 140),
        body: clampString(input.message, 600),
      },
      data: payloadData,
      android: {
        priority: 'high',
        notification: {
          channelId: ADMIN_NOTIFICATION_CHANNEL_ID,
          sound: 'default',
          defaultVibrateTimings: true,
          notificationPriority: 'PRIORITY_MAX',
          visibility: 'PUBLIC',
        },
      },
      webpush: {
        headers: {
          Urgency: 'high',
        },
        notification: {
          title: clampString(input.title, 140),
          body: clampString(input.message, 600),
          requireInteraction: true,
        },
      },
    };

    const response = await messaging.sendEachForMulticast(multicast);
    logger.info('Dispatched admin FCM multicast', {
      notificationId,
      category: input.category,
      successCount: response.successCount,
      failureCount: response.failureCount,
    });

    response.responses.forEach((res, idx) => {
      if (!res.success) {
        const code = res.error?.code || '';
        if (
          code === 'messaging/registration-token-not-registered' ||
          code === 'messaging/invalid-registration-token' ||
          code === 'messaging/mismatched-credential'
        ) {
          invalidDocIds.push(chunk[idx].docId);
        } else {
          logger.warn('FCM send warning for admin device', {
            docId: chunk[idx].docId,
            code,
            message: res.error?.message,
          });
        }
      }
    });
  }

  // Clean up expired or unregistered admin device tokens
  if (invalidDocIds.length > 0) {
    const batch = db.batch();
    for (const docId of invalidDocIds) {
      batch.delete(db.collection('admin_fcm_tokens').doc(docId));
    }
    await batch.commit();
    logger.info('Removed stale admin FCM tokens', { count: invalidDocIds.length });
  }
}

/**
 * Automatically allocates one permanent unique receipt number (BH-RCP-000001, ...)
 * for every newly created customer order using an atomic Firestore transaction.
 */
async function ensureOrderReceiptInCloudFunction(
  orderId: string,
  order: Record<string, unknown>
): Promise<void> {
  const receiptRef = db.collection('receipts').doc(orderId);
  const counterRef = db.collection('receipt_counters').doc('orders');

  const items = Array.isArray(order.items) ? (order.items as Array<Record<string, unknown>>) : [];
  let rawAddOnCharges = 0;
  for (const item of items) {
    const qty = Math.max(1, Number(item.quantity || 1));
    const unitPrice = Number(item.customizedUnitPrice ?? item.unitPrice ?? 0);
    const basePrice = Number(item.basePrice ?? unitPrice);
    const addOnUnit =
      typeof item.addOnTotal === 'number' && item.addOnTotal >= 0
        ? item.addOnTotal
        : Math.max(0, unitPrice - basePrice);
    rawAddOnCharges += addOnUnit * qty;
  }

  const subtotal = Number(Math.max(0, Number(order.subtotal || 0)).toFixed(2));
  const addOnCharges = Number(Math.min(subtotal, Math.max(0, rawAddOnCharges)).toFixed(2));
  const deliveryFee = Number(Math.max(0, Number(order.deliveryFee || 0)).toFixed(2));
  const totalAmount = Number(Math.max(0, Number(order.totalAmount || 0)).toFixed(2));
  const delta = Number((totalAmount - (subtotal + deliveryFee)).toFixed(2));
  const discountAmount = delta < -0.005 ? Number(Math.abs(delta).toFixed(2)) : 0;
  const otherCharges = delta > 0.005 ? Number(delta.toFixed(2)) : 0;

  const deliveryAddr = (order.deliveryAddress || {}) as Record<string, unknown>;
  const addrParts = [
    clampString(deliveryAddr.houseNumber, 60),
    clampString(deliveryAddr.streetAddress, 160),
    clampString(deliveryAddr.barangay, 80),
    clampString(deliveryAddr.city, 80),
    clampString(deliveryAddr.province, 80),
  ].filter(Boolean);
  const deliveryAddressSummary = clampString(addrParts.join(', '), 320);

  const mapAddress = clampString(order.mapAddress || deliveryAddr.mapAddress, 220);
  const lat = typeof order.latitude === 'number' ? order.latitude : null;
  const lng = typeof order.longitude === 'number' ? order.longitude : null;
  const deliveryLocationText =
    mapAddress && lat !== null && lng !== null
      ? clampString(`${mapAddress} (${lat.toFixed(5)}, ${lng.toFixed(5)})`, 320)
      : mapAddress || (lat !== null && lng !== null ? `GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '');

  await db.runTransaction(async (tx) => {
    const existing = await tx.get(receiptRef);
    if (existing.exists) return;

    const counterSnap = await tx.get(counterRef);
    const prevSeq = counterSnap.exists ? Number(counterSnap.data()?.lastSequence || 0) : 0;
    const nextSeq = Math.max(1, Math.floor(prevSeq) + 1);
    const receiptNumber = `BH-RCP-${String(nextSeq).padStart(6, '0')}`;
    const now = FieldValue.serverTimestamp();

    tx.set(
      counterRef,
      {
        counterId: 'orders',
        lastSequence: nextSeq,
        updatedAt: now,
      },
      { merge: true }
    );

    tx.set(receiptRef, {
      receiptId: orderId,
      orderId,
      receiptNumber,
      sequenceNumber: nextSeq,
      orderNumber: getOrderNumber(order, orderId),
      customerId: clampString(order.customerId, 128),
      customerName: getOrderCustomerName(order),
      customerPhone: clampString(order.customerPhone || deliveryAddr.mobileNumber, 30),
      customerEmail: clampString(order.customerEmail, 160),
      deliveryAddressSummary,
      deliveryLocationText,
      paymentMethod: 'COD',
      paymentStatus: clampString(order.paymentStatus, 30) === 'collected' ? 'collected' : 'pending_collection',
      orderStatus: getOrderStatus(order) || 'placed',
      subtotal,
      addOnCharges,
      deliveryFee,
      discountAmount,
      otherCharges,
      totalAmount,
      orderCreatedAtMs: Date.now(),
      printCount: 0,
      lastPrintedAtMs: 0,
      issuedByAdminUid: 'system_auto',
      createdAt: now,
      updatedAt: now,
    });
  });
}

/**
 * 1. NEW CUSTOMER ORDER NOTIFICATIONS + AUTOMATIC RECEIPT NUMBERING
 * Fires immediately when a customer creates a new document in /orders/{orderId}.
 */
export const onNewOrderNotifyAdmins = onDocumentCreated(
  {
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const order = event.data?.data() as Record<string, unknown> | undefined;
    if (!order) return;

    const orderId = event.params.orderId;
    try {
      await ensureOrderReceiptInCloudFunction(orderId, order);
    } catch (receiptErr) {
      logger.warn('Auto receipt issuance warning (admin UI can still issue atomically)', {
        orderId,
        error: String(receiptErr),
      });
    }

    const customerName = getOrderCustomerName(order);
    const customerId = clampString(order.customerId, 128);
    const orderNumber = getOrderNumber(order, orderId);
    const totalAmount = Number(order.totalAmount || 0);
    const orderDate = formatIsoTimestamp(order.createdAt);

    await dispatchAdminNotification({
      notificationId: `adm_new_order_${orderId}`,
      dedupeKey: `adm_new_order_${orderId}`,
      category: 'new_order',
      title: 'NEW ORDER RECEIVED!',
      message: `New order from ${customerName} – Order #${orderNumber} – ₱${formatPhpAmount(totalAmount)}.`,
      customerName,
      customerId,
      orderId,
      orderNumber,
      riderName: getOrderRiderName(order),
      previousStatus: '',
      newStatus: getOrderStatus(order) || 'placed',
      totalAmount: Number.isFinite(totalAmount) ? totalAmount : 0,
      orderDate,
      actionTarget: 'order',
    });
  }
);

/**
 * 2 & 3. ORDER STATUS CHANGE & RIDER DELIVERY UPDATE NOTIFICATIONS
 * Monitors /orders/{orderId} updates. Never triggers if no order status or rider activity changed.
 */
export const onOrderUpdatedNotifyAdmins = onDocumentUpdated(
  {
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const before = event.data?.before.data() as Record<string, unknown> | undefined;
    const after = event.data?.after.data() as Record<string, unknown> | undefined;
    if (!before || !after) return;

    const orderId = event.params.orderId;
    const customerName = getOrderCustomerName(after);
    const customerId = clampString(after.customerId, 128);
    const orderNumber = getOrderNumber(after, orderId);
    const totalAmount = Number(after.totalAmount || 0);
    const orderDate = formatIsoTimestamp(after.updatedAt);

    const prevStatus = getOrderStatus(before);
    const nextStatus = getOrderStatus(after);
    const statusChanged = Boolean(nextStatus) && prevStatus !== nextStatus;

    const prevRiderId = getOrderRiderId(before);
    const nextRiderId = getOrderRiderId(after);
    const riderName = getOrderRiderName(after);
    const riderAssignedChanged = Boolean(nextRiderId) && nextRiderId !== prevRiderId;

    const riderAcceptedNow =
      before.riderAcknowledged !== true && after.riderAcknowledged === true;

    const prevIssueReason = clampString(before.deliveryIssueReason, 60).toLowerCase();
    const nextIssueReason = clampString(after.deliveryIssueReason, 60).toLowerCase();
    const prevIssueTs = Number(before.deliveryIssueReportedAtMs || 0);
    const nextIssueTs = Number(after.deliveryIssueReportedAtMs || 0);
    const deliveryIssueReported =
      Boolean(nextIssueReason) &&
      (nextIssueReason !== prevIssueReason || nextIssueTs !== prevIssueTs);

    const prevRiderStage = clampString(before.riderDeliveryStage, 60).toLowerCase();
    const nextRiderStage = clampString(after.riderDeliveryStage, 60).toLowerCase();
    const riderStageChanged = Boolean(nextRiderStage) && nextRiderStage !== prevRiderStage;

    // Strictly do nothing if neither status nor rider delivery activity changed
    if (
      !statusChanged &&
      !riderAssignedChanged &&
      !riderAcceptedNow &&
      !deliveryIssueReported &&
      !riderStageChanged
    ) {
      return;
    }

    // Guarantee customer order-status notification document exists so closed-app customer FCM push
    // always fires even if the status update came from an offline-bundled Admin/Rider APK.
    if (statusChanged && customerId) {
      try {
        await ensureCustomerOrderNotificationInCloudFunction(orderId, after, nextStatus);
      } catch (custNotifErr) {
        logger.warn('Customer order notification sync warning', {
          orderId,
          nextStatus,
          error: String(custNotifErr),
        });
      }
    }

    // A. Rider Accepted Order
    if (riderAcceptedNow) {
      await dispatchAdminNotification({
        notificationId: `adm_rider_accepted_${orderId}_${nextRiderId || 'rider'}`,
        dedupeKey: `adm_rider_accepted_${orderId}_${nextRiderId || 'rider'}`,
        category: 'rider_update',
        title: 'RIDER ACCEPTED ORDER',
        message: `Rider ${riderName} accepted Order #${orderNumber}.`,
        customerName,
        customerId,
        orderId,
        orderNumber,
        riderName,
        previousStatus: prevStatus,
        newStatus: nextStatus,
        totalAmount,
        orderDate,
        actionTarget: 'order',
      });
    }

    // B. Rider Reported Delivery Failed / Customer Unavailable
    if (deliveryIssueReported) {
      const issueLabel = DELIVERY_ISSUE_LABELS[nextIssueReason] || nextIssueReason.replace(/_/g, ' ');
      const issueNote = clampString(after.deliveryIssueNote, 180);
      const reasonSuffix = issueNote ? `${issueLabel} (${issueNote})` : issueLabel;
      const issueKey = `adm_rider_issue_${orderId}_${nextIssueReason}_${nextIssueTs || Date.now()}`;
      await dispatchAdminNotification({
        notificationId: issueKey,
        dedupeKey: issueKey,
        category: 'rider_update',
        title: 'DELIVERY FAILED',
        message: `Delivery failed for Order #${orderNumber}. Reason: ${reasonSuffix}.`,
        customerName,
        customerId,
        orderId,
        orderNumber,
        riderName,
        previousStatus: prevStatus,
        newStatus: nextIssueReason === 'customer_unavailable' ? 'customer_unavailable' : 'delivery_failed',
        totalAmount,
        orderDate,
        actionTarget: 'order',
      });
    }

    // C. Optional granular rider stage updates (Going to Restaurant / Arrived at Restaurant / Arrived at Customer)
    if (riderStageChanged) {
      let stageTitle = '';
      let stageMessage = '';
      if (nextRiderStage === 'going_to_restaurant') {
        stageTitle = 'RIDER GOING TO RESTAURANT';
        stageMessage = `Rider ${riderName} is heading to the restaurant for Order #${orderNumber}.`;
      } else if (nextRiderStage === 'arrived_at_restaurant') {
        stageTitle = 'RIDER ARRIVED AT RESTAURANT';
        stageMessage = `Rider ${riderName} has arrived at the restaurant for Order #${orderNumber}.`;
      } else if (nextRiderStage === 'picked_up') {
        stageTitle = 'ORDER PICKED UP';
        stageMessage = `Rider ${riderName} has picked up Order #${orderNumber}.`;
      } else if (nextRiderStage === 'on_the_way') {
        stageTitle = 'RIDER ON THE WAY';
        stageMessage = `Rider ${riderName} is on the way to the customer. Order #${orderNumber}.`;
      } else if (nextRiderStage === 'arrived_at_customer') {
        stageTitle = 'RIDER ARRIVED';
        stageMessage = `Rider ${riderName} has arrived at the customer's location. Order #${orderNumber}.`;
      }

      if (stageTitle) {
        const stageKey = `adm_rider_stage_${orderId}_${nextRiderStage}`;
        await dispatchAdminNotification({
          notificationId: stageKey,
          dedupeKey: stageKey,
          category: 'rider_update',
          title: stageTitle,
          message: stageMessage,
          customerName,
          customerId,
          orderId,
          orderNumber,
          riderName,
          previousStatus: prevRiderStage || prevStatus,
          newStatus: nextRiderStage,
          totalAmount,
          orderDate,
          actionTarget: 'order',
        });
      }
    }

    // D. Rider Assigned (without a separate status change or alongside rider_assigned)
    if (riderAssignedChanged && nextStatus !== 'out_for_delivery' && nextStatus !== 'delivered') {
      const assignKey = `adm_rider_assigned_${orderId}_${nextRiderId}`;
      await dispatchAdminNotification({
        notificationId: assignKey,
        dedupeKey: assignKey,
        category: 'rider_update',
        title: 'RIDER ASSIGNED',
        message: `Rider ${riderName} was assigned to Order #${orderNumber}.`,
        customerName,
        customerId,
        orderId,
        orderNumber,
        riderName,
        previousStatus: prevStatus,
        newStatus: nextStatus || 'rider_assigned',
        totalAmount,
        orderDate,
        actionTarget: 'order',
      });
      // Avoid emitting a second redundant ORDER STATUS UPDATED notification when status changed only to rider_assigned
      if (nextStatus === 'rider_assigned') {
        return;
      }
    }

    // E. Order Status Transitions (mapped cleanly to rider delivery milestones or general status updates)
    if (statusChanged) {
      if (nextStatus === 'picked_up') {
        const key = `adm_rider_pickup_${orderId}`;
        await dispatchAdminNotification({
          notificationId: key,
          dedupeKey: key,
          category: 'rider_update',
          title: 'ORDER PICKED UP',
          message: `Rider ${riderName} has picked up Order #${orderNumber}.`,
          customerName,
          customerId,
          orderId,
          orderNumber,
          riderName,
          previousStatus: prevStatus,
          newStatus: nextStatus,
          totalAmount,
          orderDate,
          actionTarget: 'order',
        });
        return;
      }

      if (nextStatus === 'out_for_delivery') {
        const pickedUpNow = !before.pickedUpAt && Boolean(after.pickedUpAt);
        const key = `adm_status_${orderId}_out_for_delivery`;
        await dispatchAdminNotification({
          notificationId: key,
          dedupeKey: key,
          category: 'rider_update',
          title: pickedUpNow ? 'ORDER PICKED UP' : 'RIDER ON THE WAY',
          message: pickedUpNow
            ? `Rider ${riderName} has picked up Order #${orderNumber} and is on the way to the customer.`
            : `Rider ${riderName} is on the way to the customer. Order #${orderNumber}.`,
          customerName,
          customerId,
          orderId,
          orderNumber,
          riderName,
          previousStatus: prevStatus,
          newStatus: nextStatus,
          totalAmount,
          orderDate,
          actionTarget: 'order',
        });
        return;
      }

      if (nextStatus === 'delivered') {
        const key = `adm_status_${orderId}_delivered`;
        await dispatchAdminNotification({
          notificationId: key,
          dedupeKey: key,
          category: 'rider_update',
          title: 'DELIVERY COMPLETED',
          message: nextRiderId
            ? `Order #${orderNumber} has been delivered by Rider ${riderName}.`
            : `Order #${orderNumber} is now Delivered.`,
          customerName,
          customerId,
          orderId,
          orderNumber,
          riderName,
          previousStatus: prevStatus,
          newStatus: nextStatus,
          totalAmount,
          orderDate,
          actionTarget: 'order',
        });
        return;
      }

      if (nextStatus === 'delivery_failed') {
        const reason =
          clampString(after.deliveryIssueNote || after.cancelReason, 160) || 'Delivery failed';
        const key = `adm_status_${orderId}_delivery_failed`;
        await dispatchAdminNotification({
          notificationId: key,
          dedupeKey: key,
          category: 'rider_update',
          title: 'DELIVERY FAILED',
          message: `Delivery failed for Order #${orderNumber}. Reason: ${reason}.`,
          customerName,
          customerId,
          orderId,
          orderNumber,
          riderName,
          previousStatus: prevStatus,
          newStatus: nextStatus,
          totalAmount,
          orderDate,
          actionTarget: 'order',
        });
        return;
      }

      const statusLabel = formatStatusLabel(nextStatus);
      const statusKey = `adm_status_${orderId}_${nextStatus}`;
      await dispatchAdminNotification({
        notificationId: statusKey,
        dedupeKey: statusKey,
        category: 'order_status',
        title: 'ORDER STATUS UPDATED',
        message: `Order #${orderNumber} is now ${statusLabel}.`,
        customerName,
        customerId,
        orderId,
        orderNumber,
        riderName: nextRiderId ? riderName : '',
        previousStatus: prevStatus,
        newStatus: nextStatus,
        totalAmount,
        orderDate,
        actionTarget: 'order',
      });
    }
  }
);

/**
 * 4. CUSTOMER MESSAGE NOTIFICATIONS
 * Fires ONLY when a customer sends a message in /CUSTOMER_MESSAGES/{messageId}.
 * Strictly ignores admin-sent messages so admins never receive self-notifications.
 */
export const onCustomerMessageNotifyAdmins = onDocumentCreated(
  {
    document: 'CUSTOMER_MESSAGES/{messageId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const msg = event.data?.data() as Record<string, unknown> | undefined;
    if (!msg) return;

    // Never notify admins for messages sent by an admin
    if (String(msg.senderRole || '').toLowerCase() !== 'customer') {
      return;
    }

    const messageId = event.params.messageId;
    const customerId = clampString(msg.customerId || msg.conversationId, 128);
    if (!customerId) return;

    const rawText = clampString(msg.messageText, 400);
    const preview = rawText.length > 140 ? `${rawText.slice(0, 137)}...` : rawText || 'Sent a new message';
    const relatedOrderId = clampString(msg.relatedOrderId, 128);

    // Resolve customer name from existing CONVERSATIONS or users document
    let customerName = 'Customer';
    try {
      const convSnap = await db.collection('CONVERSATIONS').doc(customerId).get();
      if (convSnap.exists) {
        const convName = clampString(convSnap.data()?.customerName, 100);
        if (convName) customerName = convName;
      } else {
        const userSnap = await db.collection('users').doc(customerId).get();
        if (userSnap.exists) {
          const userName = clampString(userSnap.data()?.displayName, 100);
          if (userName) customerName = userName;
        }
      }
    } catch {
      // Non-fatal fallback
    }

    const msgKey = `adm_msg_${messageId}`;
    await dispatchAdminNotification({
      notificationId: msgKey,
      dedupeKey: msgKey,
      category: 'customer_message',
      title: 'NEW CUSTOMER MESSAGE',
      message: `${customerName} sent you a message: ${preview}`,
      customerName,
      customerId,
      orderId: relatedOrderId,
      orderNumber: '',
      riderName: '',
      previousStatus: '',
      newStatus: 'unread',
      totalAmount: 0,
      orderDate: formatIsoTimestamp(msg.timestamp),
      actionTarget: 'conversation',
    });
  }
);

function isCustomerRegistrationAlert(entry: {
  notificationId?: string;
  title?: string;
  message?: string;
}): boolean {
  const idText = String(entry.notificationId || '').toLowerCase();
  if (
    /\b(new_customer|customer_register|customer_registered|customer_registration|customer_signup|user_registered)\b/.test(
      idText
    )
  ) {
    return true;
  }
  const combined = `${entry.title || ''} ${entry.message || ''}`.toLowerCase();
  return (
    combined.includes('new customer registered') ||
    combined.includes('new customer signed up') ||
    combined.includes('customer registration alert')
  );
}

function normalizeCustomerOrderNotifStatus(rawStatus: string): string {
  const s = String(rawStatus || '').trim().toLowerCase();
  if (s === 'rider_assigned' || s === 'ready_for_pickup' || s === 'ready') {
    return 'ready_for_delivery';
  }
  if (s === 'picked_up') return 'out_for_delivery';
  return s;
}

function buildCustomerOrderNotifCopy(status: string): { title: string; message: string } | null {
  switch (status) {
    case 'placed':
      return {
        title: 'Order Received!',
        message: 'Your BUHKARI HOUSE order has been successfully placed. Please wait for confirmation.',
      };
    case 'confirmed':
      return {
        title: 'Order Confirmed!',
        message: 'Good news! BUHKARI HOUSE has confirmed your order.',
      };
    case 'preparing':
      return {
        title: 'Your Food Is Being Prepared!',
        message: 'Our kitchen is now preparing your delicious order.',
      };
    case 'ready_for_delivery':
      return {
        title: 'Your Order Is Ready!',
        message: 'Your order is ready for delivery and waiting for rider pickup.',
      };
    case 'out_for_delivery':
      return {
        title: 'Your Order Is On Its Way!',
        message: 'Your BUHKARI HOUSE order is now out for delivery. Please get ready to receive it.',
      };
    case 'delivered':
      return {
        title: 'Order Successfully Delivered!',
        message: 'Your order has been delivered. Thank you for choosing BUHKARI HOUSE!',
      };
    case 'cancelled':
      return {
        title: 'Order Cancelled',
        message: 'Your order has been cancelled. Please check your order details for more information.',
      };
    default:
      return null;
  }
}

async function ensureCustomerOrderNotificationInCloudFunction(
  orderId: string,
  order: Record<string, unknown>,
  rawStatus: string
): Promise<void> {
  const customerId = clampString(order.customerId, 128);
  if (!customerId) return;
  const canonicalStatus = normalizeCustomerOrderNotifStatus(rawStatus);
  const copy = buildCustomerOrderNotifCopy(canonicalStatus);
  if (!copy) return;

  const notifId = sanitizeDocId(`ord_${orderId}_${canonicalStatus}`);
  const notifRef = db.collection('NOTIFICATIONS').doc(notifId);

  await db.runTransaction(async (tx) => {
    const existing = await tx.get(notifRef);
    if (existing.exists) return;
    const now = FieldValue.serverTimestamp();
    tx.set(notifRef, {
      notificationId: notifId,
      customerId: sanitizeDocId(customerId),
      orderId: clampString(orderId, 128),
      title: clampString(copy.title, 140),
      message: clampString(copy.message, 600),
      type: 'order',
      notificationType: 'order',
      orderStatus: canonicalStatus,
      relatedOrderId: clampString(orderId, 128),
      relatedPromotionId: '',
      actionTarget: 'orders',
      isRead: false,
      createdAt: now,
      updatedAt: now,
    });
  });
}

/**
 * 5. CUSTOMER CLOSED-APP BACKGROUND PUSH NOTIFICATIONS
 * Fires whenever any document is created in /NOTIFICATIONS/{notificationId}
 * (order updates, admin replies, promotions, announcements) and dispatches a high-priority
 * FCM push to all registered devices for that customer so alerts arrive even when the app is closed.
 */
export const onCustomerNotificationSendPush = onDocumentCreated(
  {
    document: 'NOTIFICATIONS/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
  },
  async (event) => {
    const notif = event.data?.data() as Record<string, unknown> | undefined;
    if (!notif) return;

    const notificationId = event.params.notificationId;
    const customerId = clampString(notif.customerId, 128);
    if (!customerId) return;

    const title = clampString(notif.title, 140) || 'BUHKARI HOUSE';
    const message = clampString(notif.message, 600);
    if (!message) return;

    if (isCustomerRegistrationAlert({ notificationId, title, message })) {
      logger.info('Skipped disabled customer registration push notification', { notificationId });
      return;
    }

    const notificationType = clampString(notif.notificationType || notif.type || 'order', 40).toLowerCase();
    const actionTarget = clampString(notif.actionTarget || 'notifications', 40).toLowerCase();
    const relatedOrderId = clampString(notif.relatedOrderId || notif.orderId, 128);
    const relatedPromotionId = clampString(notif.relatedPromotionId, 128);

    // 1. Respect customer's notification preferences & read any legacy fcmToken fallback
    let legacyToken = '';
    try {
      const settingsSnap = await db.collection('CUSTOMER_NOTIFICATION_SETTINGS').doc(customerId).get();
      if (settingsSnap.exists) {
        const prefs = settingsSnap.data() || {};
        if (notificationType === 'order' && prefs.orderNotifications === false) return;
        if (notificationType === 'message' && prefs.messageNotifications === false) return;
        if (notificationType === 'promotion' && prefs.promotionalNotifications === false) return;
        if (notificationType === 'account' && prefs.generalAnnouncements === false) return;
        legacyToken = clampString(prefs.fcmToken, 512);
      }
    } catch (prefErr) {
      logger.warn('Customer notification preference lookup warning', {
        customerId,
        error: String(prefErr),
      });
    }

    // 2. Gather all active multi-device tokens for this customer
    const tokenEntries: Array<{ docId: string | null; token: string }> = [];
    const seenTokens = new Set<string>();

    try {
      const tokensSnap = await db
        .collection('customer_fcm_tokens')
        .where('customerId', '==', customerId)
        .where('isActive', '==', true)
        .get();

      for (const docSnap of tokensSnap.docs) {
        const token = clampString(docSnap.data()?.token, 512);
        if (!token || token.length < 20 || seenTokens.has(token)) continue;
        seenTokens.add(token);
        tokenEntries.push({ docId: docSnap.id, token });
      }
    } catch (tokenErr) {
      logger.warn('Customer FCM token query warning', {
        customerId,
        error: String(tokenErr),
      });
    }

    if (legacyToken && legacyToken.length >= 20 && !seenTokens.has(legacyToken)) {
      seenTokens.add(legacyToken);
      tokenEntries.push({ docId: null, token: legacyToken });
    }

    if (tokenEntries.length === 0) {
      logger.info('No active customer FCM tokens registered yet', {
        customerId,
        notificationId,
      });
      return;
    }

    const payloadData: Record<string, string> = {
      notificationId,
      dedupeKey: notificationId,
      notificationType,
      actionTarget,
      tab: actionTarget,
      title,
      body: message,
      orderId: relatedOrderId,
      relatedOrderId,
      relatedPromotionId,
      customerId,
    };

    const invalidTokenDocIds: string[] = [];
    let clearLegacyToken = false;

    for (let i = 0; i < tokenEntries.length; i += 500) {
      const chunk = tokenEntries.slice(i, i + 500);
      const multicast: MulticastMessage = {
        tokens: chunk.map((entry) => entry.token),
        notification: {
          title,
          body: message,
        },
        data: payloadData,
        android: {
          priority: 'high',
          notification: {
            channelId: CUSTOMER_NOTIFICATION_CHANNEL_ID,
            sound: 'default',
            defaultVibrateTimings: true,
            notificationPriority: 'PRIORITY_MAX',
            visibility: 'PUBLIC',
            tag: notificationId,
          },
        },
        webpush: {
          headers: {
            Urgency: 'high',
          },
          notification: {
            title,
            body: message,
            icon: '/pwa-192x192.png',
            badge: '/pwa-192x192.png',
            tag: notificationId,
          },
        },
      };

      const response = await messaging.sendEachForMulticast(multicast);
      logger.info('Dispatched customer background FCM push', {
        customerId,
        notificationId,
        notificationType,
        successCount: response.successCount,
        failureCount: response.failureCount,
      });

      response.responses.forEach((res, idx) => {
        if (!res.success) {
          const code = res.error?.code || '';
          if (
            code === 'messaging/registration-token-not-registered' ||
            code === 'messaging/invalid-registration-token' ||
            code === 'messaging/mismatched-credential'
          ) {
            const entry = chunk[idx];
            if (entry.docId) {
              invalidTokenDocIds.push(entry.docId);
            } else {
              clearLegacyToken = true;
            }
          } else {
            logger.warn('FCM send warning for customer device', {
              customerId,
              docId: chunk[idx].docId || 'legacy_settings',
              code,
              message: res.error?.message,
            });
          }
        }
      });
    }

    if (invalidTokenDocIds.length > 0) {
      const batch = db.batch();
      for (const docId of invalidTokenDocIds) {
        batch.delete(db.collection('customer_fcm_tokens').doc(docId));
      }
      await batch.commit();
      logger.info('Cleaned up stale customer FCM tokens', {
        customerId,
        count: invalidTokenDocIds.length,
      });
    }

    if (clearLegacyToken) {
      try {
        await db.collection('CUSTOMER_NOTIFICATION_SETTINGS').doc(customerId).set(
          {
            fcmToken: '',
            updatedAt: FieldValue.serverTimestamp(),
          },
          { merge: true }
        );
      } catch {
        // Non-fatal cleanup
      }
    }
  }
);
