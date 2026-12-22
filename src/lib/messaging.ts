import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db, emailToId, handleFirestoreError, OperationType } from './firebase';
import { apiRequest, isNativeBundledApp } from './api';
import { generateSafeId, sanitizeStr } from './catalog';
import {
  FIELD_LIMITS,
  type AdminCustomerRecord,
  type AppNotification,
  type Conversation,
  type CustomerMessage,
  type CustomerNotificationSettings,
  type MessageCategory,
  type NotificationActionTarget,
  type NotificationType,
  type Order,
  type OrderStatus,
  type Promotion,
  type PromotionTargetAudience,
  type Rider,
  type StoreAnnouncement,
} from '../types';

export const DEFAULT_NOTIFICATION_SETTINGS: Omit<CustomerNotificationSettings, 'customerId'> = {
  orderNotifications: true,
  messageNotifications: true,
  promotionalNotifications: true,
  generalAnnouncements: true,
};

/**
 * Returns true if a notification or push log represents a disabled "New Customer Registered"
 * event so it is never created, pushed, counted in badges, or shown in any notification center.
 */
export function isCustomerRegistrationNotification(entry: {
  notificationId?: string | null;
  dedupeKey?: string | null;
  title?: string | null;
  message?: string | null;
  body?: string | null;
}): boolean {
  const key = `${entry.notificationId || ''} ${entry.dedupeKey || ''}`.toLowerCase();
  if (
    /\b(new_customer|customer_register|customer_registered|customer_registration|customer_signup|user_registered)\b/.test(
      key
    )
  ) {
    return true;
  }
  const text = `${entry.title || ''} ${entry.message || ''} ${entry.body || ''}`.toLowerCase();
  return (
    text.includes('new customer registered') ||
    text.includes('new customer signed up') ||
    text.includes('customer registration alert')
  );
}

export function isSafeImageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (/^fsmedia:\/\/[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function makeValidDocId(raw: string): string {
  const clean = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, FIELD_LIMITS.id);
  return clean || generateSafeId('id');
}

export function normalizeNotificationOrderStatus(status: OrderStatus): OrderStatus {
  return status;
}

export function buildOrderNotificationCopy(
  _orderNumber: string,
  status: OrderStatus,
  extra?: { riderName?: string; cancelReason?: string }
): { title: string; message: string } {
  const canonical = normalizeNotificationOrderStatus(status);
  switch (canonical) {
    case 'placed':
      return {
        title: 'Order Received!',
        message:
          'Your Bailen Food Hub order has been successfully placed. Please wait for confirmation.',
      };
    case 'confirmed':
      return {
        title: 'Order Confirmed!',
        message: 'Good news! Bailen Food Hub has confirmed your order.',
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
    case 'rider_assigned':
      return {
        title: 'Rider Assigned to Your Order',
        message: extra?.riderName
          ? `Rider ${extra.riderName} has accepted your order and is heading to the store for pickup.`
          : 'A Bailen Food Hub rider has accepted your order and is heading to the store.',
      };
    case 'out_for_delivery':
      return {
        title: 'Your Order Is On Its Way!',
        message:
          'Your Bailen Food Hub order is now out for delivery. Please get ready to receive it.',
      };
    case 'delivered':
      return {
        title: 'Order Successfully Delivered!',
        message: 'Your order has been delivered. Thank you for choosing Bailen Food Hub!',
      };
    case 'cancelled':
      return {
        title: 'Order Cancelled',
        message:
          'Your order has been cancelled. Please check your order details for more information.',
      };
    default:
      return {
        title: 'Order Update',
        message: 'Your Bailen Food Hub order status has been updated.',
      };
  }
}

/**
 * Customer sends a private message to Bailen Food Hub Admin.
 * Atomically writes CUSTOMER_MESSAGES + CONVERSATIONS (required by existsAfter rule),
 * then triggers a real FCM alert to Admin devices.
 */
export async function sendCustomerMessage(params: {
  customerId: string;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  messageText: string;
  messageCategory?: MessageCategory;
  relatedOrderId?: string;
  hasExistingConversation: boolean;
}): Promise<string> {
  const cleanText = sanitizeStr(params.messageText, FIELD_LIMITS.messageText);
  if (!cleanText) {
    throw new Error('Please type a message before sending.');
  }

  const conversationId = makeValidDocId(params.customerId);
  const messageId = generateSafeId('msg');
  const convRef = doc(db, 'CONVERSATIONS', conversationId);
  const msgRef = doc(db, 'CUSTOMER_MESSAGES', messageId);

  const safeName = sanitizeStr(params.customerName || 'Customer', FIELD_LIMITS.displayName) || 'Customer';
  const safeMobile = sanitizeStr(params.customerMobile || '', FIELD_LIMITS.mobileNumber);
  const safeEmail = sanitizeStr(params.customerEmail, FIELD_LIMITS.email).toLowerCase();
  const safePreview = sanitizeStr(cleanText, FIELD_LIMITS.lastMessage);
  const safeOrderId = sanitizeStr(params.relatedOrderId || '', FIELD_LIMITS.id);
  const category: MessageCategory = params.messageCategory || 'general';

  try {
    const batch = writeBatch(db);
    if (!params.hasExistingConversation) {
      batch.set(convRef, {
        conversationId,
        customerId: conversationId,
        customerName: safeName,
        customerMobile: safeMobile,
        customerEmail: safeEmail,
        lastMessage: safePreview,
        lastMessageTimestamp: serverTimestamp(),
        lastSenderRole: 'customer',
        unreadCustomerCount: 0,
        unreadAdminCount: 1,
        conversationStatus: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(convRef, {
        customerName: safeName,
        customerMobile: safeMobile,
        lastMessage: safePreview,
        lastMessageTimestamp: serverTimestamp(),
        lastSenderRole: 'customer',
        unreadAdminCount: increment(1),
        conversationStatus: 'open',
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(msgRef, {
      conversationId,
      customerId: conversationId,
      adminId: '',
      messageId,
      senderRole: 'customer',
      messageText: cleanText,
      messageCategory: category,
      relatedOrderId: safeOrderId,
      timestamp: serverTimestamp(),
      readStatus: 'unread',
    });

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `CUSTOMER_MESSAGES/${messageId}`);
  }

  // Trigger backend FCM push notification to Admin devices (best-effort)
  void apiRequest('/api/push/send', {
    method: 'POST',
    requireAuth: true,
    body: {
      kind: 'admin_new_message',
      dedupeKey: `cmsg_${messageId}`,
      title: `New Message from ${safeName}`,
      body: safePreview,
    },
  }).catch(() => {});

  return messageId;
}

/**
 * Admin sends a reply or direct customer announcement into a private conversation.
 * Atomically writes CONVERSATIONS + CUSTOMER_MESSAGES + NOTIFICATIONS (if customer enabled messages),
 * then triggers a real FCM push notification to the customer.
 */
export async function sendAdminReplyOrAnnouncement(params: {
  adminUid: string;
  customerId: string;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  messageText: string;
  messageCategory?: MessageCategory;
  relatedOrderId?: string;
  existingConversation?: Conversation | null;
  customerAllowsMessageNotifications?: boolean;
}): Promise<string> {
  const cleanText = sanitizeStr(params.messageText, FIELD_LIMITS.messageText);
  if (!cleanText) {
    throw new Error('Please type a reply before sending.');
  }

  const conversationId = makeValidDocId(params.customerId);
  const messageId = generateSafeId('msg');
  const notifId = makeValidDocId(`msg_${messageId}`);
  const convRef = doc(db, 'CONVERSATIONS', conversationId);
  const msgRef = doc(db, 'CUSTOMER_MESSAGES', messageId);
  const notifRef = doc(db, 'NOTIFICATIONS', notifId);

  const safeName = sanitizeStr(params.customerName || 'Customer', FIELD_LIMITS.displayName) || 'Customer';
  const safeMobile = sanitizeStr(params.customerMobile || '', FIELD_LIMITS.mobileNumber);
  const safeEmail = sanitizeStr(params.customerEmail || '', FIELD_LIMITS.email).toLowerCase();
  const safePreview = sanitizeStr(cleanText, FIELD_LIMITS.lastMessage);
  const category: MessageCategory = params.messageCategory || 'general';
  const safeOrderId = sanitizeStr(params.relatedOrderId || '', FIELD_LIMITS.id);

  try {
    const batch = writeBatch(db);
    if (!params.existingConversation) {
      batch.set(convRef, {
        conversationId,
        customerId: conversationId,
        customerName: safeName,
        customerMobile: safeMobile,
        customerEmail: safeEmail,
        lastMessage: safePreview,
        lastMessageTimestamp: serverTimestamp(),
        lastSenderRole: 'admin',
        unreadCustomerCount: 1,
        unreadAdminCount: 0,
        conversationStatus: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(convRef, {
        customerName: safeName,
        customerMobile: safeMobile,
        customerEmail: safeEmail,
        lastMessage: safePreview,
        lastMessageTimestamp: serverTimestamp(),
        lastSenderRole: 'admin',
        unreadCustomerCount: increment(1),
        unreadAdminCount: 0,
        conversationStatus: 'open',
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(msgRef, {
      conversationId,
      customerId: conversationId,
      adminId: params.adminUid,
      messageId,
      senderRole: 'admin',
      messageText: cleanText,
      messageCategory: category,
      relatedOrderId: safeOrderId,
      timestamp: serverTimestamp(),
      readStatus: 'unread',
    });

    if (params.customerAllowsMessageNotifications !== false) {
      const notifTitle =
        category === 'announcement'
          ? 'Announcement from Bailen Food Hub'
          : 'New Reply from Bailen Food Hub';
      batch.set(notifRef, {
        notificationId: notifId,
        customerId: conversationId,
        orderId: safeOrderId,
        title: sanitizeStr(notifTitle, FIELD_LIMITS.notificationTitle),
        message: sanitizeStr(cleanText, FIELD_LIMITS.notificationMessage),
        type: 'message' as NotificationType,
        notificationType: 'message' as NotificationType,
        orderStatus: '',
        relatedOrderId: safeOrderId,
        relatedPromotionId: '',
        actionTarget: 'messages' as NotificationActionTarget,
        isRead: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `CUSTOMER_MESSAGES/${messageId}`);
  }

  // Real server-side FCM push notification (enforces customer preferences & dedupeKey)
  void apiRequest('/api/push/send', {
    method: 'POST',
    requireAuth: true,
    body: {
      kind: 'message_reply',
      dedupeKey: `amsg_${messageId}`,
      targetUserIds: [conversationId],
      title:
        category === 'announcement'
          ? 'Announcement from Bailen Food Hub'
          : 'New Message from Bailen Food Hub',
      body: safePreview,
    },
  }).catch(() => {});

  return messageId;
}

export async function markConversationReadByCustomer(
  customerId: string,
  messages: CustomerMessage[],
  hasUnreadCounter: boolean
): Promise<void> {
  const unreadAdminMsgs = messages.filter(
    (m) => m.senderRole === 'admin' && m.readStatus === 'unread'
  );
  if (unreadAdminMsgs.length === 0 && !hasUnreadCounter) return;

  try {
    const batch = writeBatch(db);
    if (hasUnreadCounter) {
      batch.update(doc(db, 'CONVERSATIONS', makeValidDocId(customerId)), {
        unreadCustomerCount: 0,
        updatedAt: serverTimestamp(),
      });
    }
    for (const msg of unreadAdminMsgs.slice(0, 40)) {
      batch.update(doc(db, 'CUSTOMER_MESSAGES', msg.messageId), {
        readStatus: 'read',
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `CONVERSATIONS/${customerId}`);
  }
}

export async function markConversationReadByAdmin(
  customerId: string,
  messages: CustomerMessage[],
  hasUnreadCounter: boolean
): Promise<void> {
  const unreadCustomerMsgs = messages.filter(
    (m) => m.senderRole === 'customer' && m.readStatus === 'unread'
  );
  if (unreadCustomerMsgs.length === 0 && !hasUnreadCounter) return;

  try {
    const batch = writeBatch(db);
    if (hasUnreadCounter) {
      batch.update(doc(db, 'CONVERSATIONS', makeValidDocId(customerId)), {
        unreadAdminCount: 0,
        updatedAt: serverTimestamp(),
      });
    }
    for (const msg of unreadCustomerMsgs.slice(0, 40)) {
      batch.update(doc(db, 'CUSTOMER_MESSAGES', msg.messageId), {
        readStatus: 'read',
      });
    }
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `CONVERSATIONS/${customerId}`);
  }
}

export async function updateConversationStatus(
  customerId: string,
  status: 'open' | 'resolved'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'CONVERSATIONS', makeValidDocId(customerId)), {
      conversationStatus: status,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `CONVERSATIONS/${customerId}`);
  }
}

/**
 * Ensures a single deterministic order-status notification exists in Firestore NOTIFICATIONS
 * without overwriting read status or creating duplicates.
 * Ignores no-op transitions (when previousStatus === nextStatus).
 */
export async function ensureOrderNotification(
  order: Pick<Order, 'id' | 'orderNumber' | 'customerId' | 'status' | 'riderName' | 'cancelReason'>,
  statusOverride?: OrderStatus,
  previousStatus?: OrderStatus
): Promise<boolean> {
  const status = normalizeNotificationOrderStatus(statusOverride || order.status);
  if (previousStatus && normalizeNotificationOrderStatus(previousStatus) === status) {
    return false;
  }

  const notifId = makeValidDocId(`ord_${order.id}_${status}`);
  const ref = doc(db, 'NOTIFICATIONS', notifId);

  try {
    if (status !== 'placed') {
      try {
        const existingSnap = await getDoc(ref);
        if (existingSnap.exists()) return false;
      } catch {
        // Non-admin callers cannot read a non-existent notification doc before creating it
      }
    }

    const copy = buildOrderNotificationCopy(order.orderNumber, status, {
      riderName: order.riderName,
      cancelReason: order.cancelReason,
    });
    const safeOrderId = sanitizeStr(order.id, FIELD_LIMITS.id);

    await setDoc(ref, {
      notificationId: notifId,
      customerId: makeValidDocId(order.customerId),
      orderId: safeOrderId,
      title: sanitizeStr(copy.title, FIELD_LIMITS.notificationTitle),
      message: sanitizeStr(copy.message, FIELD_LIMITS.notificationMessage),
      type: 'order' as NotificationType,
      notificationType: 'order' as NotificationType,
      orderStatus: status,
      relatedOrderId: safeOrderId,
      relatedPromotionId: '',
      actionTarget: 'orders' as NotificationActionTarget,
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.warn('Order notification sync note:', error);
    return false;
  }
}

/**
 * Ensures a deterministic, deduplicated customer notification in Firestore NOTIFICATIONS
 * for granular rider milestones (arrived_at_store, picked_up, on_the_way, arrived_at_customer, delivered).
 */
export async function ensureRiderStageCustomerNotification(params: {
  order: Pick<Order, 'id' | 'orderNumber' | 'customerId'>;
  stageKey: string;
  canonicalOrderStatus: OrderStatus;
  title: string;
  message: string;
}): Promise<boolean> {
  const { order, stageKey, canonicalOrderStatus, title, message } = params;
  if (!order.customerId || !order.id) return false;

  const notifId = makeValidDocId(`ord_${order.id}_stg_${stageKey}`);
  const ref = doc(db, 'NOTIFICATIONS', notifId);
  const safeOrderId = sanitizeStr(order.id, FIELD_LIMITS.id);

  try {
    await setDoc(ref, {
      notificationId: notifId,
      customerId: makeValidDocId(order.customerId),
      orderId: safeOrderId,
      title: sanitizeStr(title, FIELD_LIMITS.notificationTitle),
      message: sanitizeStr(message, FIELD_LIMITS.notificationMessage),
      type: 'order' as NotificationType,
      notificationType: 'order' as NotificationType,
      orderStatus: normalizeNotificationOrderStatus(canonicalOrderStatus),
      relatedOrderId: safeOrderId,
      relatedPromotionId: '',
      actionTarget: 'orders' as NotificationActionTarget,
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return true;
  } catch (error) {
    console.warn(`Rider stage customer notification note (${stageKey}):`, error);
    return false;
  }
}

/**
 * Dispatches a deduplicated server-side FCM push notification for a verified order status change.
 * Safe to invoke from Admin or Active Rider after Firestore status persistence succeeds.
 */
export async function triggerOrderStatusPush(
  order: Pick<Order, 'id' | 'orderNumber' | 'customerId' | 'status'>,
  statusOverride?: OrderStatus,
  previousStatus?: OrderStatus
): Promise<void> {
  const status = normalizeNotificationOrderStatus(statusOverride || order.status);
  if (previousStatus && normalizeNotificationOrderStatus(previousStatus) === status) {
    return;
  }
  const copy = buildOrderNotificationCopy(order.orderNumber, status);
  try {
    await apiRequest('/api/push/send', {
      method: 'POST',
      requireAuth: true,
      body: {
        kind: 'order_status',
        dedupeKey: `ord_${order.id}_${status}`,
        customerId: order.customerId,
        orderId: order.id,
        orderNumber: order.orderNumber,
        orderStatus: status,
        title: copy.title,
        body: copy.message,
      },
    });
  } catch (err) {
    console.warn('Order status push note:', err);
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'NOTIFICATIONS', notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `NOTIFICATIONS/${notificationId}`);
  }
}

export async function markAllNotificationsRead(notifications: AppNotification[]): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;

  try {
    for (let i = 0; i < unread.length; i += 400) {
      const batch = writeBatch(db);
      for (const n of unread.slice(i, i + 400)) {
        batch.update(doc(db, 'NOTIFICATIONS', n.notificationId), {
          isRead: true,
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'NOTIFICATIONS');
  }
}

export async function deleteNotification(notificationId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'NOTIFICATIONS', notificationId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `NOTIFICATIONS/${notificationId}`);
  }
}

export async function saveCustomerNotificationSettings(
  customerId: string,
  settings: Omit<CustomerNotificationSettings, 'customerId' | 'updatedAt'>
): Promise<void> {
  const cleanId = makeValidDocId(customerId);
  try {
    const ref = doc(db, 'CUSTOMER_NOTIFICATION_SETTINGS', cleanId);
    const existingSnap = await getDoc(ref).catch(() => null);
    const existing = existingSnap?.exists()
      ? (existingSnap.data() as Record<string, unknown>)
      : {};
    const payload: Record<string, unknown> = {
      customerId: cleanId,
      orderNotifications: Boolean(settings.orderNotifications),
      messageNotifications: Boolean(settings.messageNotifications),
      promotionalNotifications: Boolean(settings.promotionalNotifications),
      generalAnnouncements: Boolean(settings.generalAnnouncements),
      updatedAt: serverTimestamp(),
    };
    if (typeof existing.pushEnabled === 'boolean') {
      payload.pushEnabled = existing.pushEnabled;
    }
    if (existing.pushPlatform === 'android' || existing.pushPlatform === 'web') {
      payload.pushPlatform = existing.pushPlatform;
    }
    if (typeof existing.fcmToken === 'string' && existing.fcmToken.trim()) {
      payload.fcmToken = existing.fcmToken.trim().slice(0, 512);
    }
    await setDoc(ref, payload);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `CUSTOMER_NOTIFICATION_SETTINGS/${cleanId}`
    );
  }

  // Mirror preferences to Cloud SQL when connected to backend API (skipped in offline-bundled Android APK)
  if (!isNativeBundledApp()) {
    try {
      await apiRequest('/api/notification-settings', {
        method: 'PUT',
        requireAuth: true,
        body: {
          orderNotifications: Boolean(settings.orderNotifications),
          messageNotifications: Boolean(settings.messageNotifications),
          promotionalNotifications: Boolean(settings.promotionalNotifications),
          generalAnnouncements: Boolean(settings.generalAnnouncements),
        },
      });
    } catch {
      // Firestore settings are already saved; ignore transient SQL mirror failures
    }
  }
}

// === Admin Promotional Campaigns & Direct Announcements ===

export interface SavePromotionInput {
  promotionId?: string;
  title: string;
  description: string;
  imageUrl: string;
  startDate: string;
  expirationDate: string;
  scheduledAt: string;
  targetAudience: PromotionTargetAudience;
  targetCustomerIds: string[];
  isActive: boolean;
  sentCount?: number;
  lastSentAtMs?: number;
}

export async function savePromotion(input: SavePromotionInput): Promise<string> {
  const title = sanitizeStr(input.title, FIELD_LIMITS.promotionTitle);
  const description = sanitizeStr(input.description, FIELD_LIMITS.promotionDescription);
  const imageUrl = sanitizeStr(input.imageUrl, FIELD_LIMITS.imageUrl);
  const startDate = sanitizeStr(input.startDate, 40);
  const expirationDate = sanitizeStr(input.expirationDate, 40);
  const scheduledAt = sanitizeStr(input.scheduledAt || '', 40);

  if (title.length < 2) throw new Error('Promotion title must be at least 2 characters.');
  if (description.length < 4) throw new Error('Promotion description must be at least 4 characters.');
  if (!isSafeImageUrl(imageUrl)) {
    throw new Error('Banner image must be an uploaded image or a valid https:// URL.');
  }
  if (startDate.length < 10 || expirationDate.length < 10) {
    throw new Error('Please set both start and expiration dates.');
  }
  if (expirationDate < startDate) {
    throw new Error('Expiration date cannot be earlier than the start date.');
  }

  const targetCustomerIds =
    input.targetAudience === 'selected'
      ? Array.from(
          new Set(
            input.targetCustomerIds
              .map((id) => id.trim())
              .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
          )
        ).slice(0, FIELD_LIMITS.maxTargetCustomers)
      : [];

  if (input.targetAudience === 'selected' && targetCustomerIds.length === 0) {
    throw new Error('Please select at least one customer for a targeted promotion.');
  }

  const isUpdate = Boolean(input.promotionId);
  const promotionId = isUpdate ? makeValidDocId(input.promotionId!) : generateSafeId('promo');
  const ref = doc(db, 'PROMOTIONS', promotionId);

  try {
    if (isUpdate) {
      await updateDoc(ref, {
        title,
        description,
        imageUrl,
        startDate,
        expirationDate,
        scheduledAt,
        targetAudience: input.targetAudience,
        targetCustomerIds,
        isActive: Boolean(input.isActive),
        sentCount: Math.max(0, Math.floor(input.sentCount ?? 0)),
        lastSentAtMs: Math.max(0, Math.floor(input.lastSentAtMs ?? 0)),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        promotionId,
        title,
        description,
        imageUrl,
        startDate,
        expirationDate,
        scheduledAt,
        targetAudience: input.targetAudience,
        targetCustomerIds,
        isActive: Boolean(input.isActive),
        sentCount: 0,
        lastSentAtMs: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return promotionId;
  } catch (error) {
    handleFirestoreError(
      error,
      isUpdate ? OperationType.UPDATE : OperationType.CREATE,
      `PROMOTIONS/${promotionId}`
    );
  }
}

export async function togglePromotionActive(
  promotionId: string,
  isActive: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'PROMOTIONS', promotionId), {
      isActive,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `PROMOTIONS/${promotionId}`);
  }
}

export async function deletePromotion(promotionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'PROMOTIONS', promotionId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `PROMOTIONS/${promotionId}`);
  }
}

/**
 * Loads the complete customer directory across shared Firestore (users, orders,
 * CONVERSATIONS, CUSTOMER_NOTIFICATION_SETTINGS) merged with any Cloud SQL records.
 * Guarantees customers who signed up or ordered on any environment (dev, shared/PWA, mobile)
 * receive promotions and announcements, with their latest Firestore opt-out preferences respected.
 */
export async function loadSharedAdminCustomerDirectory(
  cloudSqlCustomers: AdminCustomerRecord[] = []
): Promise<AdminCustomerRecord[]> {
  const byUid = new Map<string, AdminCustomerRecord>();

  for (const c of cloudSqlCustomers) {
    if (!c?.uid) continue;
    byUid.set(c.uid, {
      ...c,
      preferences: {
        orderNotifications: c.preferences?.orderNotifications !== false,
        messageNotifications: c.preferences?.messageNotifications !== false,
        promotionalNotifications: c.preferences?.promotionalNotifications !== false,
        generalAnnouncements: c.preferences?.generalAnnouncements !== false,
      },
    });
  }

  const [usersSnap, settingsSnap, convSnap, ordersSnap] = await Promise.all([
    getDocs(query(collection(db, 'users'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'CUSTOMER_NOTIFICATION_SETTINGS'), limit(500))).catch(() => null),
    getDocs(query(collection(db, 'CONVERSATIONS'), limit(300))).catch(() => null),
    getDocs(query(collection(db, 'orders'), limit(500))).catch(() => null),
  ]);

  const firestoreSettings = new Map<
    string,
    {
      orderNotifications: boolean;
      messageNotifications: boolean;
      promotionalNotifications: boolean;
      generalAnnouncements: boolean;
    }
  >();

  if (settingsSnap) {
    for (const d of settingsSnap.docs) {
      const data = d.data() as Partial<CustomerNotificationSettings>;
      const uid = String(data.customerId || d.id || '').trim();
      if (!uid) continue;
      firestoreSettings.set(uid, {
        orderNotifications: data.orderNotifications !== false,
        messageNotifications: data.messageNotifications !== false,
        promotionalNotifications: data.promotionalNotifications !== false,
        generalAnnouncements: data.generalAnnouncements !== false,
      });
    }
  }

  const upsertCustomer = (entry: {
    uid: string;
    displayName?: string;
    email?: string;
    mobileNumber?: string;
    isAdmin?: boolean;
  }) => {
    const uid = entry.uid.trim();
    if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid)) return;
    const existing = byUid.get(uid);
    const prefs = firestoreSettings.get(uid) ||
      existing?.preferences || {
        orderNotifications: true,
        messageNotifications: true,
        promotionalNotifications: true,
        generalAnnouncements: true,
      };

    if (existing) {
      byUid.set(uid, {
        ...existing,
        displayName:
          existing.displayName && existing.displayName !== 'Customer'
            ? existing.displayName
            : entry.displayName || existing.displayName || 'Customer',
        email: existing.email || entry.email || '',
        mobileNumber: existing.mobileNumber || entry.mobileNumber || '',
        isAdmin: existing.isAdmin || Boolean(entry.isAdmin),
        preferences: prefs,
      });
    } else {
      byUid.set(uid, {
        uid,
        displayName: entry.displayName?.trim() || 'Customer',
        email: entry.email?.trim().toLowerCase() || '',
        mobileNumber: entry.mobileNumber?.trim() || '',
        isAdmin: Boolean(entry.isAdmin),
        createdAt: '',
        preferences: prefs,
        pushTokenCount: 0,
      });
    }
  };

  if (usersSnap) {
    for (const d of usersSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const uid = String(data.uid || d.id || '').trim();
      const email = String(data.email || '').trim().toLowerCase();
      upsertCustomer({
        uid,
        displayName: String(data.displayName || ''),
        email,
        mobileNumber: String(data.mobileNumber || ''),
        isAdmin: data.role === 'admin' || email === 'pajareschristopher@gmail.com',
      });
    }
  }

  if (convSnap) {
    for (const d of convSnap.docs) {
      const data = d.data() as Partial<Conversation>;
      const uid = String(data.customerId || d.id || '').trim();
      upsertCustomer({
        uid,
        displayName: data.customerName,
        email: data.customerEmail,
        mobileNumber: data.customerMobile,
      });
    }
  }

  if (ordersSnap) {
    for (const d of ordersSnap.docs) {
      const data = d.data() as Record<string, unknown>;
      const uid = String(data.customerId || '').trim();
      const addr = (data.deliveryAddress || {}) as Record<string, unknown>;
      upsertCustomer({
        uid,
        displayName: String(data.customerName || addr.fullName || ''),
        email: String(data.customerEmail || ''),
        mobileNumber: String(data.customerPhone || addr.mobileNumber || ''),
      });
    }
  }

  // Ensure any customer who only saved notification settings also gets preferences synced
  for (const [uid, prefs] of firestoreSettings.entries()) {
    const existing = byUid.get(uid);
    if (existing) {
      byUid.set(uid, { ...existing, preferences: prefs });
    }
  }

  return Array.from(byUid.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName)
  );
}

/**
 * Dispatches a promotional campaign to eligible customers' Firestore NOTIFICATIONS inbox
 * (strictly respecting each customer's `promotionalNotifications` preference)
 * AND sends a deduplicated server-side FCM push notification.
 */
export async function dispatchPromotionCampaign(params: {
  promotion: Promotion;
  eligibleCustomers: Array<{
    uid: string;
    preferences: { promotionalNotifications: boolean };
  }>;
  adminPreviewUid?: string;
}): Promise<{ inboxDeliveredCount: number; pushSentCount: number; skippedOptOutCount: number }> {
  const { promotion, eligibleCustomers, adminPreviewUid } = params;

  const dedupedEligible = Array.from(
    new Map(eligibleCustomers.filter((c) => c?.uid).map((c) => [c.uid, c])).values()
  );

  const targeted =
    promotion.targetAudience === 'selected'
      ? dedupedEligible.filter((c) => promotion.targetCustomerIds.includes(c.uid))
      : dedupedEligible;

  const optedIn = targeted.filter((c) => c.preferences.promotionalNotifications !== false);
  const skippedOptOutCount = targeted.length - optedIn.length;

  // Include admin's own customer-view inbox on broadcast sends so admin can verify immediately
  const inboxRecipients = [...optedIn];
  if (
    promotion.targetAudience === 'all' &&
    adminPreviewUid &&
    !inboxRecipients.some((c) => c.uid === adminPreviewUid)
  ) {
    inboxRecipients.push({
      uid: adminPreviewUid,
      preferences: { promotionalNotifications: true },
    });
  }

  const runTag = Date.now().toString(36);

  try {
    // Write Firestore inbox notifications in batches of 400
    for (let i = 0; i < inboxRecipients.length; i += 400) {
      const batch = writeBatch(db);
      for (const cust of inboxRecipients.slice(i, i + 400)) {
        const notifId = makeValidDocId(`promo_${promotion.promotionId}_${runTag}_${cust.uid}`);
        batch.set(doc(db, 'NOTIFICATIONS', notifId), {
          notificationId: notifId,
          customerId: makeValidDocId(cust.uid),
          orderId: '',
          title: sanitizeStr(promotion.title, FIELD_LIMITS.notificationTitle),
          message: sanitizeStr(promotion.description, FIELD_LIMITS.notificationMessage),
          type: 'promotion' as NotificationType,
          notificationType: 'promotion' as NotificationType,
          orderStatus: '',
          relatedOrderId: '',
          relatedPromotionId: promotion.promotionId,
          actionTarget: 'promotions' as NotificationActionTarget,
          isRead: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }

    await updateDoc(doc(db, 'PROMOTIONS', promotion.promotionId), {
      sentCount: (promotion.sentCount || 0) + optedIn.length,
      lastSentAtMs: Date.now(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `PROMOTIONS/${promotion.promotionId}`);
  }

  let pushSentCount = 0;
  try {
    const pushRes = await apiRequest<{ sentCount?: number }>('/api/push/send', {
      method: 'POST',
      requireAuth: true,
      body: {
        kind: 'promotion',
        dedupeKey: `promo_${promotion.promotionId}_${runTag}`,
        targetAudience: promotion.targetAudience,
        targetCustomerIds:
          promotion.targetAudience === 'selected' ? optedIn.map((c) => c.uid) : [],
        broadcastToAllCustomers: promotion.targetAudience === 'all',
        targetUserIds:
          promotion.targetAudience === 'selected' ? optedIn.map((c) => c.uid) : undefined,
        title: promotion.title,
        body: promotion.description,
        promotionId: promotion.promotionId,
        relatedPromotionId: promotion.promotionId,
      },
    });
    pushSentCount = pushRes.sentCount || 0;
  } catch (err) {
    console.warn('Promotion FCM dispatch note:', err);
  }

  return {
    inboxDeliveredCount: optedIn.length,
    pushSentCount,
    skippedOptOutCount,
  };
}

/**
 * Admin sends a general account/store announcement to all or selected customers,
 * persisting a shared ANNOUNCEMENTS broadcast doc AND writing per-customer NOTIFICATIONS docs,
 * while strictly respecting `generalAnnouncements` preferences.
 */
export async function sendCustomerAnnouncement(params: {
  title: string;
  message: string;
  targetAudience: PromotionTargetAudience;
  targetCustomerIds: string[];
  customers: Array<{
    uid: string;
    preferences: { generalAnnouncements: boolean };
  }>;
  adminPreviewUid?: string;
}): Promise<{
  announcementId: string;
  inboxDeliveredCount: number;
  pushSentCount: number;
  skippedOptOutCount: number;
}> {
  const title = sanitizeStr(params.title, FIELD_LIMITS.notificationTitle);
  const message = sanitizeStr(params.message, FIELD_LIMITS.notificationMessage);
  if (title.length < 2 || message.length < 4) {
    throw new Error('Please provide both an announcement title and message.');
  }

  const cleanTargetCustomerIds =
    params.targetAudience === 'selected'
      ? Array.from(
          new Set(
            params.targetCustomerIds
              .map((id) => id.trim())
              .filter((id) => /^[a-zA-Z0-9_-]{1,128}$/.test(id))
          )
        ).slice(0, FIELD_LIMITS.maxTargetCustomers)
      : [];

  if (params.targetAudience === 'selected' && cleanTargetCustomerIds.length === 0) {
    throw new Error('Please select at least one customer for a targeted announcement.');
  }

  const dedupedCustomers = Array.from(
    new Map(params.customers.filter((c) => c?.uid).map((c) => [c.uid, c])).values()
  );

  const targeted =
    params.targetAudience === 'selected'
      ? dedupedCustomers.filter((c) => cleanTargetCustomerIds.includes(c.uid))
      : dedupedCustomers;

  const optedIn = targeted.filter((c) => c.preferences.generalAnnouncements !== false);
  const skippedOptOutCount = targeted.length - optedIn.length;

  // Include admin's own customer-view inbox on broadcast sends so admin can verify immediately
  const inboxRecipients = [...optedIn];
  if (
    params.targetAudience === 'all' &&
    params.adminPreviewUid &&
    !inboxRecipients.some((c) => c.uid === params.adminPreviewUid)
  ) {
    inboxRecipients.push({
      uid: params.adminPreviewUid,
      preferences: { generalAnnouncements: true },
    });
  }

  const announcementId = generateSafeId('ann');

  try {
    // 1. Save shared ANNOUNCEMENTS document so every signed-in customer (including new signups
    //    and cross-environment PWA devices) immediately receives the announcement in real time.
    await setDoc(doc(db, 'ANNOUNCEMENTS', announcementId), {
      announcementId,
      title,
      message,
      targetAudience: params.targetAudience,
      targetCustomerIds: cleanTargetCustomerIds,
      isActive: true,
      sentCount: optedIn.length,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `ANNOUNCEMENTS/${announcementId}`);
  }

  try {
    // 2. Write per-customer NOTIFICATIONS inbox documents for immediate unread badge + alerts
    for (let i = 0; i < inboxRecipients.length; i += 400) {
      const batch = writeBatch(db);
      for (const cust of inboxRecipients.slice(i, i + 400)) {
        const notifId = makeValidDocId(`acct_${announcementId}_${cust.uid}`);
        batch.set(doc(db, 'NOTIFICATIONS', notifId), {
          notificationId: notifId,
          customerId: makeValidDocId(cust.uid),
          orderId: '',
          title,
          message,
          type: 'account' as NotificationType,
          notificationType: 'account' as NotificationType,
          orderStatus: '',
          relatedOrderId: '',
          relatedPromotionId: '',
          actionTarget: 'account' as NotificationActionTarget,
          isRead: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      await batch.commit();
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'NOTIFICATIONS');
  }

  let pushSentCount = 0;
  try {
    const pushRes = await apiRequest<{ sentCount?: number }>('/api/push/send', {
      method: 'POST',
      requireAuth: true,
      body: {
        kind: 'announcement',
        dedupeKey: `acct_${announcementId}`,
        targetAudience: params.targetAudience,
        targetCustomerIds:
          params.targetAudience === 'selected' ? optedIn.map((c) => c.uid) : [],
        broadcastToAllCustomers: params.targetAudience === 'all',
        targetUserIds:
          params.targetAudience === 'selected' ? optedIn.map((c) => c.uid) : undefined,
        title,
        body: message,
      },
    });
    pushSentCount = pushRes.sentCount || 0;
  } catch (err) {
    console.warn('Announcement FCM dispatch note:', err);
  }

  return {
    announcementId,
    inboxDeliveredCount: optedIn.length,
    pushSentCount,
    skippedOptOutCount,
  };
}

export async function deleteStoreAnnouncement(announcementId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'ANNOUNCEMENTS', announcementId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `ANNOUNCEMENTS/${announcementId}`);
  }
}

export function isAnnouncementVisibleToCustomer(
  announcement: StoreAnnouncement,
  customerId?: string | null
): boolean {
  if (!announcement.isActive) return false;
  if (announcement.targetAudience === 'all') return true;
  if (!customerId) return false;
  return announcement.targetCustomerIds.includes(customerId);
}

/**
 * Best-effort mirror of rider record to Firestore `/riders/{emailToId(email)}`
 * so `isActiveRider()` in firestore.rules authorizes Rider order-status notifications.
 */
export async function mirrorRiderToFirestore(rider: Rider): Promise<void> {
  try {
    const riderDocId = emailToId(rider.email);
    const ref = doc(db, 'riders', riderDocId);
    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      // Firestore is the authoritative real-time source of truth for rider status & availability
      return;
    }
    const cleanPhone = sanitizeStr(rider.mobileNumber || rider.phone, FIELD_LIMITS.mobileNumber);
    const cleanUid = sanitizeStr(rider.authUid || rider.uid || '', FIELD_LIMITS.id);
    const isActive = Boolean(rider.isActive);
    const isAvailable = Boolean(rider.isAvailable);
    const shortSuffix = riderDocId.slice(-4).toUpperCase().replace(/[^A-Z0-9]/g, 'X');

    await setDoc(ref, {
      id: riderDocId,
      riderId: sanitizeStr(rider.riderId || `RDR-${shortSuffix}`, 40),
      fullName: sanitizeStr(rider.fullName, FIELD_LIMITS.displayName),
      email: sanitizeStr(rider.email, FIELD_LIMITS.email).toLowerCase(),
      phone: cleanPhone,
      mobileNumber: cleanPhone,
      profileImage: sanitizeStr(rider.profileImage || '', 500),
      vehicleType: sanitizeStr(rider.vehicleType, FIELD_LIMITS.vehicleType),
      plateNumber: sanitizeStr(rider.plateNumber, FIELD_LIMITS.plateNumber),
      role: 'rider',
      isActive,
      accountStatus: isActive ? 'active' : 'inactive',
      isAvailable,
      availability: isAvailable ? 'online' : 'offline',
      activeDispatchId: String(rider.activeDispatchId || ''),
      uid: cleanUid,
      authUid: cleanUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Rider Firestore mirror note:', err);
  }
}

export function isPromotionCurrentlyActive(promo: Promotion, nowDate = new Date()): boolean {
  if (!promo.isActive) return false;
  const todayIso = nowDate.toISOString().slice(0, 10);
  if (promo.startDate && todayIso < promo.startDate.slice(0, 10)) return false;
  if (promo.expirationDate && todayIso > promo.expirationDate.slice(0, 10)) return false;
  return true;
}

export function isPromotionVisibleToCustomer(promo: Promotion, customerId?: string | null): boolean {
  if (!isPromotionCurrentlyActive(promo)) return false;
  if (promo.targetAudience === 'all') return true;
  if (!customerId) return false;
  return promo.targetCustomerIds.includes(customerId);
}

export function getMessagesCollectionRef() {
  return collection(db, 'CUSTOMER_MESSAGES');
}
