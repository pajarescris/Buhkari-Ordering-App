import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { getTimestampMs } from './catalog';
import type {
  AdminFcmToken,
  AdminNotification,
  AdminNotificationActionTarget,
  AdminNotificationCategory,
  AdminNotificationLog,
  CashInRequest,
  Conversation,
  Order,
  SellerAdminConversation,
  StoreApplication,
  WithdrawalRequest,
} from '../types';

export interface AdminAlertDraft {
  notificationId: string;
  dedupeKey: string;
  category: AdminNotificationCategory;
  title: string;
  message: string;
  customerName: string;
  customerId: string;
  orderId: string;
  orderNumber: string;
  riderName: string;
  previousStatus: string;
  newStatus: string;
  totalAmount: number;
  storeId?: string;
  storeName?: string;
  sellerName?: string;
  sellerUid?: string;
  applicationId?: string;
  requestId?: string;
  referenceNumber?: string;
  conversationId?: string;
  paymentMethod?: string;
  messagePreview?: string;
  recordStatus?: string;
  eventTimestampMs?: number;
  actionTarget: AdminNotificationActionTarget;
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

function hashTokenShort(token: string): string {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function formatPhpAmount(amount: number): string {
  const num = Number(amount);
  if (!Number.isFinite(num) || num < 0) return '0.00';
  return num.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

export function formatAdminOrderStatusLabel(status: string): string {
  const key = String(status || '').trim().toLowerCase();
  return ORDER_STATUS_LABELS[key] || (key ? key.replace(/_/g, ' ') : 'Updated');
}

function getOrderCustomerName(order: Order): string {
  return (
    clampString(order.customerName, 100) ||
    clampString(order.deliveryAddress?.fullName, 100) ||
    clampString(order.customerEmail, 100) ||
    'Customer'
  );
}

function getOrderNumber(order: Order): string {
  return clampString(order.orderNumber, 40) || order.id.slice(0, 12).toUpperCase();
}

function getOrderRiderName(order: Order): string {
  return clampString(order.riderName, 100) || 'Assigned Rider';
}

function detectDeviceLabel(platform: 'android' | 'web'): string {
  if (typeof navigator === 'undefined') {
    return platform === 'android' ? 'Android Admin Device' : 'Admin Web Browser';
  }
  const ua = navigator.userAgent || '';
  if (platform === 'android') {
    const match = ua.match(/Android\s[\d.]+;\s*([^;)]+)/i);
    if (match && match[1]) {
      return clampString(match[1], 100);
    }
    return 'Android Admin APK';
  }
  if (/Edg\//i.test(ua)) return 'Microsoft Edge (Admin Web)';
  if (/Chrome\//i.test(ua)) return 'Google Chrome (Admin Web)';
  if (/Safari\//i.test(ua)) return 'Safari (Admin Web)';
  if (/Firefox\//i.test(ua)) return 'Firefox (Admin Web)';
  return 'Admin Web Browser';
}

/**
 * Registers or refreshes the current authorized admin's FCM token in /admin_fcm_tokens/{tokenId}.
 * Supports multiple concurrent admin devices (Android APKs + Web browsers).
 */
export async function saveAdminFcmTokenToFirestore(params: {
  token: string;
  platform: 'android' | 'web';
  appPackage?: string;
}): Promise<string | null> {
  const currentUser = auth.currentUser;
  const cleanToken = clampString(params.token, 512);
  if (!currentUser || !cleanToken || cleanToken.length < 20) return null;

  const adminEmail = clampString(currentUser.email, 160);
  if (!adminEmail) return null;

  const tokenId = sanitizeDocId(
    `adm_tok_${currentUser.uid.slice(0, 24)}_${params.platform}_${hashTokenShort(cleanToken)}`
  );
  const ref = doc(db, 'admin_fcm_tokens', tokenId);
  const deviceLabel = detectDeviceLabel(params.platform);
  const appPackage = clampString(
    params.appPackage || (params.platform === 'android' ? 'com.buhkarihouse.admin' : 'web'),
    120
  );

  try {
    const existing = await getDoc(ref).catch(() => null);
    if (existing?.exists()) {
      await updateDoc(ref, {
        token: cleanToken,
        platform: params.platform,
        deviceLabel,
        appPackage,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        tokenId,
        adminUid: currentUser.uid,
        adminEmail,
        token: cleanToken,
        platform: params.platform,
        deviceLabel,
        appPackage,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return tokenId;
  } catch (err) {
    console.warn('Could not persist admin FCM token:', err);
    return null;
  }
}

export function subscribeToAdminFcmTokens(
  onUpdate: (tokens: AdminFcmToken[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'admin_fcm_tokens'), limit(50)),
    (snap) => {
      const activeTokens = snap.docs
        .map((d) => d.data() as AdminFcmToken)
        .filter((t) => t && t.isActive !== false && Boolean(t.token));
      onUpdate(activeTokens);
    },
    (err) => {
      console.warn('Admin FCM token listener note:', err);
    }
  );
}

export function subscribeToAdminNotifications(
  onUpdate: (items: AdminNotification[]) => void,
  onError?: (error: unknown) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'admin_notifications'), limit(150)),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as AdminNotification)
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onUpdate(list);
    },
    (err) => {
      console.warn('Admin notifications listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAdminNotificationLogs(
  onUpdate: (logs: AdminNotificationLog[]) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'admin_notification_logs'), limit(80)),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as AdminNotificationLog)
        .sort((a, b) => (b.createdAtMs || getTimestampMs(b.createdAt)) - (a.createdAtMs || getTimestampMs(a.createdAt)));
      onUpdate(list);
    },
    (err) => {
      console.warn('Admin notification logs listener note:', err);
    }
  );
}

/**
 * Deterministic write helper so real-time client listeners and Firebase Cloud Functions
 * share the exact same notificationId and NEVER create duplicate admin_notifications records.
 */
export async function recordAdminNotificationIfMissing(
  draft: AdminAlertDraft
): Promise<boolean> {
  const notificationId = sanitizeDocId(draft.notificationId);
  const ref = doc(db, 'admin_notifications', notificationId);
  const eventTimestampMs =
    typeof draft.eventTimestampMs === 'number' && Number.isFinite(draft.eventTimestampMs) && draft.eventTimestampMs > 0
      ? Math.floor(draft.eventTimestampMs)
      : Date.now();
  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      return false;
    }
    await setDoc(ref, {
      notificationId,
      dedupeKey: clampString(draft.dedupeKey || notificationId, 160),
      category: draft.category,
      title: clampString(draft.title, 140),
      message: clampString(draft.message, 600),
      customerName: clampString(draft.customerName, 100),
      customerId: clampString(draft.customerId, 128),
      orderId: clampString(draft.orderId, 128),
      orderNumber: clampString(draft.orderNumber, 80),
      riderName: clampString(draft.riderName, 100),
      previousStatus: clampString(draft.previousStatus, 60),
      newStatus: clampString(draft.newStatus, 60),
      totalAmount:
        typeof draft.totalAmount === 'number' && Number.isFinite(draft.totalAmount) && draft.totalAmount >= 0
          ? Number(draft.totalAmount.toFixed(2))
          : 0,
      storeId: clampString(draft.storeId, 128),
      storeName: clampString(draft.storeName, 100),
      sellerName: clampString(draft.sellerName, 100),
      sellerUid: clampString(draft.sellerUid, 128),
      applicationId: clampString(draft.applicationId, 128),
      requestId: clampString(draft.requestId, 128),
      referenceNumber: clampString(draft.referenceNumber, 80),
      conversationId: clampString(draft.conversationId, 128),
      paymentMethod: clampString(draft.paymentMethod, 40),
      messagePreview: clampString(draft.messagePreview, 240),
      recordStatus: clampString(draft.recordStatus || draft.newStatus || '', 60),
      eventTimestampMs,
      actionTarget: draft.actionTarget,
      isRead: false,
      source: 'client_sync',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch {
    // Non-fatal: Cloud Function may have written concurrently or rules may reject duplicate
    return false;
  }
}

export async function syncAdminNotificationRecordStatusClient(params: {
  notificationId: string;
  recordStatus: string;
}): Promise<void> {
  const cleanId = sanitizeDocId(params.notificationId);
  if (!cleanId) return;
  try {
    const ref = doc(db, 'admin_notifications', cleanId);
    const snap = await getDoc(ref);
    if (!snap.exists()) return;
    const data = snap.data() as Partial<AdminNotification>;
    const nextStatus = clampString(params.recordStatus, 60);
    if (!nextStatus || data.recordStatus === nextStatus) return;
    await updateDoc(ref, {
      recordStatus: nextStatus,
      newStatus: nextStatus,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal if Cloud Function already updated or doc missing
  }
}

export async function markAdminNotificationRead(notificationId: string): Promise<void> {
  if (!notificationId) return;
  try {
    await updateDoc(doc(db, 'admin_notifications', notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `admin_notifications/${notificationId}`);
  }
}

export async function markAllAdminNotificationsRead(
  items: AdminNotification[]
): Promise<number> {
  const unread = items.filter((item) => !item.isRead && item.notificationId);
  if (unread.length === 0) return 0;
  try {
    const batch = writeBatch(db);
    for (const item of unread.slice(0, 450)) {
      batch.update(doc(db, 'admin_notifications', item.notificationId), {
        isRead: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return unread.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'admin_notifications');
    return 0;
  }
}

// === Exact Copy Builders (1-to-1 parity with functions/src/index.ts) ===

export function buildNewOrderAdminAlert(order: Order): AdminAlertDraft {
  const customerName = getOrderCustomerName(order);
  const orderNumber = getOrderNumber(order);
  const totalAmount = Number(order.totalAmount || 0);
  const id = sanitizeDocId(`adm_new_order_${order.id}`);

  return {
    notificationId: id,
    dedupeKey: id,
    category: 'new_order',
    title: 'NEW ORDER RECEIVED!',
    message: `New order from ${customerName} – Order #${orderNumber} – ₱${formatPhpAmount(totalAmount)}.`,
    customerName,
    customerId: clampString(order.customerId, 128),
    orderId: order.id,
    orderNumber,
    riderName: clampString(order.riderName, 100),
    previousStatus: '',
    newStatus: order.status || 'placed',
    totalAmount: Number.isFinite(totalAmount) ? totalAmount : 0,
    actionTarget: 'order',
  };
}

export function buildOrderUpdateAdminAlerts(prev: Order, next: Order): AdminAlertDraft[] {
  const alerts: AdminAlertDraft[] = [];
  const customerName = getOrderCustomerName(next);
  const orderNumber = getOrderNumber(next);
  const totalAmount = Number(next.totalAmount || 0);

  const prevStatus = String(prev.status || prev.orderStatus || '').toLowerCase();
  const nextStatus = String(next.status || next.orderStatus || '').toLowerCase();
  const statusChanged = Boolean(nextStatus) && prevStatus !== nextStatus;

  const prevRiderId = clampString(prev.riderId || prev.assignedRiderId, 128);
  const nextRiderId = clampString(next.riderId || next.assignedRiderId, 128);
  const riderName = getOrderRiderName(next);
  const riderAssignedChanged = Boolean(nextRiderId) && nextRiderId !== prevRiderId;
  const riderAcceptedNow = prev.riderAcknowledged !== true && next.riderAcknowledged === true;

  const prevRiderStage = clampString(prev.riderDeliveryStage, 40).toLowerCase();
  const nextRiderStage = clampString(next.riderDeliveryStage, 40).toLowerCase();
  const riderStageChanged = Boolean(nextRiderStage) && nextRiderStage !== prevRiderStage;

  const prevIssueReason = clampString(prev.deliveryIssueReason, 60).toLowerCase();
  const nextIssueReason = clampString(next.deliveryIssueReason, 60).toLowerCase();
  const prevIssueTs = Number(prev.deliveryIssueReportedAtMs || 0);
  const nextIssueTs = Number(next.deliveryIssueReportedAtMs || 0);
  const deliveryIssueReported =
    Boolean(nextIssueReason) &&
    (nextIssueReason !== prevIssueReason || nextIssueTs !== prevIssueTs);

  if (
    !statusChanged &&
    !riderAssignedChanged &&
    !riderAcceptedNow &&
    !riderStageChanged &&
    !deliveryIssueReported
  ) {
    return alerts;
  }

  if (riderAcceptedNow) {
    const id = sanitizeDocId(`adm_rider_accepted_${next.id}_${nextRiderId || 'rider'}`);
    alerts.push({
      notificationId: id,
      dedupeKey: id,
      category: 'rider_update',
      title: 'RIDER ACCEPTED ORDER',
      message: `Rider ${riderName} accepted Order #${orderNumber}.`,
      customerName,
      customerId: clampString(next.customerId, 128),
      orderId: next.id,
      orderNumber,
      riderName,
      previousStatus: prevStatus,
      newStatus: nextStatus,
      totalAmount,
      actionTarget: 'order',
    });
  }

  if (deliveryIssueReported) {
    const issueLabel = DELIVERY_ISSUE_LABELS[nextIssueReason] || nextIssueReason.replace(/_/g, ' ');
    const issueNote = clampString(next.deliveryIssueNote, 180);
    const reasonSuffix = issueNote ? `${issueLabel} (${issueNote})` : issueLabel;
    const id = sanitizeDocId(
      `adm_rider_issue_${next.id}_${nextIssueReason}_${nextIssueTs || Date.now()}`
    );
    alerts.push({
      notificationId: id,
      dedupeKey: id,
      category: 'rider_update',
      title: 'DELIVERY FAILED',
      message: `Delivery failed for Order #${orderNumber}. Reason: ${reasonSuffix}.`,
      customerName,
      customerId: clampString(next.customerId, 128),
      orderId: next.id,
      orderNumber,
      riderName,
      previousStatus: prevStatus,
      newStatus: nextIssueReason === 'customer_unavailable' ? 'customer_unavailable' : 'delivery_failed',
      totalAmount,
      actionTarget: 'order',
    });
  }

  if (riderStageChanged && nextRiderStage !== 'assigned' && nextRiderStage !== 'delivered') {
    const stageCopy: Record<string, { title: string; message: string }> = {
      arrived_at_store: {
        title: 'RIDER ARRIVED AT STORE',
        message: `Rider ${riderName} has arrived at the store for Order #${orderNumber}.`,
      },
      arrived_at_restaurant: {
        title: 'RIDER ARRIVED AT STORE',
        message: `Rider ${riderName} has arrived at the store for Order #${orderNumber}.`,
      },
      picked_up: {
        title: 'ORDER PICKED UP',
        message: `Rider ${riderName} has picked up Order #${orderNumber}.`,
      },
      on_the_way: {
        title: 'RIDER ON THE WAY',
        message: `Rider ${riderName} is on the way to the customer. Order #${orderNumber}.`,
      },
      arrived_at_customer: {
        title: 'RIDER ARRIVED AT CUSTOMER',
        message: `Rider ${riderName} has arrived at the customer's location. Order #${orderNumber}.`,
      },
    };
    const matchedStage = stageCopy[nextRiderStage];
    if (matchedStage) {
      const stageId = sanitizeDocId(`adm_rider_stage_${next.id}_${nextRiderStage}`);
      alerts.push({
        notificationId: stageId,
        dedupeKey: stageId,
        category: 'rider_update',
        title: matchedStage.title,
        message: matchedStage.message,
        customerName,
        customerId: clampString(next.customerId, 128),
        orderId: next.id,
        orderNumber,
        riderName,
        previousStatus: prevRiderStage || prevStatus,
        newStatus: nextRiderStage,
        totalAmount,
        actionTarget: 'order',
      });
    }
  }

  if (riderAssignedChanged && nextStatus !== 'out_for_delivery' && nextStatus !== 'delivered') {
    const id = sanitizeDocId(`adm_rider_assigned_${next.id}_${nextRiderId}`);
    alerts.push({
      notificationId: id,
      dedupeKey: id,
      category: 'rider_update',
      title: 'RIDER ASSIGNED',
      message: `Rider ${riderName} was assigned to Order #${orderNumber}.`,
      customerName,
      customerId: clampString(next.customerId, 128),
      orderId: next.id,
      orderNumber,
      riderName,
      previousStatus: prevStatus,
      newStatus: nextStatus || 'rider_assigned',
      totalAmount,
      actionTarget: 'order',
    });
    if (nextStatus === 'rider_assigned') {
      return alerts;
    }
  }

  if (statusChanged) {
    if (nextStatus === 'out_for_delivery' && nextRiderStage === 'picked_up') {
      // Avoid emitting duplicate ORDER PICKED UP alert when adm_rider_stage_${id}_picked_up was already created
      return alerts;
    }
    if (nextStatus === 'out_for_delivery') {
      const pickedUpNow = !prev.pickedUpAt && Boolean(next.pickedUpAt);
      const id = sanitizeDocId(`adm_status_${next.id}_out_for_delivery`);
      alerts.push({
        notificationId: id,
        dedupeKey: id,
        category: 'rider_update',
        title: pickedUpNow ? 'ORDER PICKED UP' : 'RIDER ON THE WAY',
        message: pickedUpNow
          ? `Rider ${riderName} has picked up Order #${orderNumber} and is on the way to the customer.`
          : `Rider ${riderName} is on the way to the customer. Order #${orderNumber}.`,
        customerName,
        customerId: clampString(next.customerId, 128),
        orderId: next.id,
        orderNumber,
        riderName,
        previousStatus: prevStatus,
        newStatus: nextStatus,
        totalAmount,
        actionTarget: 'order',
      });
      return alerts;
    }

    if (nextStatus === 'delivered') {
      const id = sanitizeDocId(`adm_status_${next.id}_delivered`);
      alerts.push({
        notificationId: id,
        dedupeKey: id,
        category: 'rider_update',
        title: 'DELIVERY COMPLETED',
        message: nextRiderId
          ? `Order #${orderNumber} has been delivered by Rider ${riderName}.`
          : `Order #${orderNumber} is now Delivered.`,
        customerName,
        customerId: clampString(next.customerId, 128),
        orderId: next.id,
        orderNumber,
        riderName,
        previousStatus: prevStatus,
        newStatus: nextStatus,
        totalAmount,
        actionTarget: 'order',
      });
      return alerts;
    }

    const statusLabel = formatAdminOrderStatusLabel(nextStatus);
    const id = sanitizeDocId(`adm_status_${next.id}_${nextStatus}`);
    alerts.push({
      notificationId: id,
      dedupeKey: id,
      category: 'order_status',
      title: 'ORDER STATUS UPDATED',
      message: `Order #${orderNumber} is now ${statusLabel}.`,
      customerName,
      customerId: clampString(next.customerId, 128),
      orderId: next.id,
      orderNumber,
      riderName: nextRiderId ? riderName : '',
      previousStatus: prevStatus,
      newStatus: nextStatus,
      totalAmount,
      actionTarget: 'order',
    });
  }

  return alerts;
}

export function buildCustomerMessageAdminAlert(conv: Conversation): AdminAlertDraft | null {
  if (conv.lastSenderRole !== 'customer') return null;
  const customerId = clampString(conv.customerId || conv.conversationId, 128);
  if (!customerId) return null;
  const customerName = clampString(conv.customerName, 100) || 'Customer';
  const rawText = clampString(conv.lastMessage, 400);
  const preview =
    rawText.length > 140 ? `${rawText.slice(0, 137)}...` : rawText || 'Sent a new message';
  const msgTs = getTimestampMs(conv.lastMessageTimestamp) || Date.now();
  const id = sanitizeDocId(`adm_conv_msg_${customerId}_${msgTs}`);

  return {
    notificationId: id,
    dedupeKey: id,
    category: 'customer_message',
    title: 'New Customer Message!',
    message: 'You have received a new message from a customer.',
    customerName,
    customerId,
    conversationId: customerId,
    messagePreview: preview,
    recordStatus: 'unread',
    eventTimestampMs: msgTs,
    orderId: '',
    orderNumber: '',
    riderName: '',
    previousStatus: '',
    newStatus: 'unread',
    totalAmount: 0,
    actionTarget: 'customer_conversation',
  };
}

export function buildStoreRegistrationAdminAlert(
  app: StoreApplication
): AdminAlertDraft | null {
  if (!app?.applicationId) return null;
  const status = clampString(app.status, 40).toUpperCase() || 'PENDING';
  if (status !== 'PENDING') return null;

  const id = sanitizeDocId(`adm_store_app_${app.applicationId}`);
  const storeName = clampString(app.storeName, 100) || 'New Store';
  const ownerName = clampString(app.ownerName, 100) || 'Store Owner';
  const ownerUid = clampString(app.ownerUid, 128);

  return {
    notificationId: id,
    dedupeKey: id,
    category: 'store_registration',
    title: 'New Store Registration!',
    message: 'A new store has registered and is waiting for your approval.',
    customerName: ownerName,
    customerId: ownerUid,
    storeId: clampString(app.storeId, 128),
    storeName,
    sellerName: ownerName,
    sellerUid: ownerUid,
    applicationId: app.applicationId,
    recordStatus: status,
    eventTimestampMs: getTimestampMs(app.createdAt) || Date.now(),
    orderId: '',
    orderNumber: '',
    riderName: '',
    previousStatus: '',
    newStatus: status,
    totalAmount: 0,
    actionTarget: 'store_registration',
  };
}

export function buildWithdrawalRequestAdminAlert(
  req: WithdrawalRequest
): AdminAlertDraft | null {
  if (!req?.requestId || req.status !== 'pending' || !(Number(req.requestedAmount) > 0)) {
    return null;
  }
  const id = sanitizeDocId(`adm_withdrawal_${req.requestId}`);
  const storeName = clampString(req.storeName, 100) || 'Partner Store';
  const sellerName = clampString(req.sellerName, 100) || 'Partner Seller';

  return {
    notificationId: id,
    dedupeKey: id,
    category: 'withdrawal_request',
    title: 'New Seller Withdrawal Request!',
    message: 'A seller has submitted a withdrawal request. Please review and process it.',
    customerName: sellerName,
    customerId: clampString(req.sellerUid, 128),
    storeId: clampString(req.storeId, 128),
    storeName,
    sellerName,
    sellerUid: clampString(req.sellerUid, 128),
    requestId: req.requestId,
    referenceNumber: req.requestId,
    paymentMethod: req.withdrawalMethod === 'bank_transfer' ? 'Bank Transfer' : 'GCash',
    recordStatus: req.status,
    eventTimestampMs: req.requestedAtMs || getTimestampMs(req.createdAt) || Date.now(),
    orderId: '',
    orderNumber: req.requestId,
    riderName: '',
    previousStatus: '',
    newStatus: req.status,
    totalAmount: Number(req.requestedAmount),
    actionTarget: 'withdrawal_request',
  };
}

export function buildCashInRequestAdminAlert(
  req: CashInRequest
): AdminAlertDraft | null {
  if (
    !req?.requestId ||
    req.status !== 'pending_verification' ||
    !(Number(req.requestedAmount) > 0) ||
    !clampString(req.proofImageUrl, 1024)
  ) {
    return null;
  }
  const id = sanitizeDocId(`adm_cashin_${req.requestId}`);
  const storeName = clampString(req.storeName, 100) || 'Partner Store';
  const sellerName = clampString(req.sellerName, 100) || 'Partner Seller';
  const refNum =
    clampString(req.referenceNumber, 80) ||
    clampString(req.gcashReferenceNumber, 80) ||
    req.requestId;

  return {
    notificationId: id,
    dedupeKey: id,
    category: 'cash_in_verification',
    title: 'Cash-In Verification Required!',
    message: 'A seller has submitted a cash-in payment proof. Please verify the payment.',
    customerName: sellerName,
    customerId: clampString(req.sellerUid, 128),
    storeId: clampString(req.storeId, 128),
    storeName,
    sellerName,
    sellerUid: clampString(req.sellerUid, 128),
    requestId: req.requestId,
    referenceNumber: refNum,
    paymentMethod: 'GCash',
    recordStatus: req.status,
    eventTimestampMs: req.submittedAtMs || getTimestampMs(req.createdAt) || Date.now(),
    orderId: '',
    orderNumber: refNum,
    riderName: '',
    previousStatus: '',
    newStatus: req.status,
    totalAmount: Number(req.requestedAmount),
    actionTarget: 'cash_in_verification',
  };
}

export function buildSellerMessageAdminAlert(
  conv: SellerAdminConversation
): AdminAlertDraft | null {
  if (!conv?.storeId || conv.lastMessageSenderRole !== 'seller') return null;
  const msgTs = conv.lastMessageAtMs || getTimestampMs(conv.lastMessageAt) || Date.now();
  const id = sanitizeDocId(`adm_seller_conv_${conv.storeId}_${msgTs}`);
  const rawText = clampString(conv.lastMessage, 400);
  const preview =
    rawText.length > 140 ? `${rawText.slice(0, 137)}...` : rawText || 'Sent a new message';

  return {
    notificationId: id,
    dedupeKey: id,
    category: 'seller_message',
    title: 'New Seller Message!',
    message: 'You have received a new message from a partner store.',
    customerName: clampString(conv.sellerName, 100) || 'Partner Seller',
    customerId: clampString(conv.sellerUid, 128),
    storeId: clampString(conv.storeId, 128),
    storeName: clampString(conv.storeName, 100) || 'Partner Store',
    sellerName: clampString(conv.sellerName, 100) || 'Partner Seller',
    sellerUid: clampString(conv.sellerUid, 128),
    conversationId: clampString(conv.conversationId, 128),
    messagePreview: preview,
    recordStatus: 'unread',
    eventTimestampMs: msgTs,
    orderId: '',
    orderNumber: '',
    riderName: '',
    previousStatus: '',
    newStatus: 'unread',
    totalAmount: 0,
    actionTarget: 'seller_conversation',
  };
}

