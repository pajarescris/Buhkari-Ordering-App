import {
  collection,
  doc,
  getDoc,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { getTimestampMs } from './catalog';
import {
  FIELD_LIMITS,
  type MarketplaceStore,
  type MessageDeliveryStatus,
  type SellerNotification,
  type StoreConversation,
  type StoreMessage,
  type StoreMessageTopic,
} from '../types';

function sanitizeStr(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

function sanitizeSafeUrl(value: unknown, maxLen = 500): string {
  const clean = sanitizeStr(value, maxLen);
  if (!clean) return '';
  if (
    clean.startsWith('https://') ||
    clean.startsWith('http://') ||
    clean.startsWith('/')
  ) {
    return clean;
  }
  return '';
}

function sanitizeIdPart(raw: string, maxLen: number): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, maxLen);
  return cleaned || 'id';
}

function generateMessageId(prefix: string): string {
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${ts}_${rand}`.slice(0, 120);
}

/**
 * Deterministic, rules-safe conversation ID per (storeId, customerId) pair.
 * Guaranteed <= 128 chars and matching ^[a-zA-Z0-9_-]+$.
 */
export function buildStoreConversationId(storeId: string, customerId: string): string {
  const safeStore = sanitizeIdPart(storeId, 56);
  const safeCustomer = sanitizeIdPart(customerId, 56);
  return `conv_${safeStore}_${safeCustomer}`.slice(0, 128);
}

/**
 * Deterministic, rules-safe participant ID per (conversationId, userUid).
 */
export function buildParticipantDocId(conversationId: string, userUid: string): string {
  const safeConv = sanitizeIdPart(conversationId, 76);
  const safeUid = sanitizeIdPart(userUid, 44);
  return `part_${safeConv}_${safeUid}`.slice(0, 128);
}

/**
 * Formats an unread notification badge count: hidden when <= 0, capped at "99+" above 99.
 */
export function formatUnreadBadgeCount(count: number): string {
  const safe = Math.max(0, Math.floor(Number(count) || 0));
  if (safe <= 0) return '';
  return safe > 99 ? '99+' : String(safe);
}

/**
 * Computes total unread messages for a customer across all store conversations
 * (deduplicated by conversationId) plus optional Buhkari support conversation.
 */
export function computeTotalCustomerUnreadCount(
  storeConversations: ReadonlyArray<Pick<StoreConversation, 'conversationId' | 'unreadCustomerCount'>>,
  supportConversation?: { unreadCustomerCount?: number } | null
): number {
  const seen = new Set<string>();
  let total = 0;
  for (const conv of storeConversations) {
    if (!conv || !conv.conversationId || seen.has(conv.conversationId)) continue;
    seen.add(conv.conversationId);
    total += Math.max(0, Math.floor(Number(conv.unreadCustomerCount) || 0));
  }
  if (supportConversation) {
    total += Math.max(0, Math.floor(Number(supportConversation.unreadCustomerCount) || 0));
  }
  return total;
}

/**
 * Computes total unread customer messages for a seller across all store conversations
 * (deduplicated by conversationId).
 */
export function computeTotalSellerUnreadCount(
  storeConversations: ReadonlyArray<Pick<StoreConversation, 'conversationId' | 'unreadSellerCount'>>
): number {
  const seen = new Set<string>();
  let total = 0;
  for (const conv of storeConversations) {
    if (!conv || !conv.conversationId || seen.has(conv.conversationId)) continue;
    seen.add(conv.conversationId);
    total += Math.max(0, Math.floor(Number(conv.unreadSellerCount) || 0));
  }
  return total;
}

/**
 * Returns unread incoming message IDs strictly addressed to viewerUid and NOT sent by viewerUid.
 * Guarantees messages sent by the current user are never treated as unread.
 */
export function getUnreadIncomingMessageIds(
  messages: ReadonlyArray<Pick<StoreMessage, 'messageId' | 'recipientUid' | 'senderUid' | 'isRead'>>,
  viewerUid: string
): string[] {
  if (!viewerUid) return [];
  const ids: string[] = [];
  for (const m of messages) {
    if (m.recipientUid === viewerUid && m.senderUid !== viewerUid && !m.isRead) {
      ids.push(m.messageId);
    }
  }
  return ids;
}

function normalizeConversation(id: string, raw: Record<string, unknown>): StoreConversation {
  return {
    conversationId: sanitizeStr(raw.conversationId || id, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName || 'Partner Store', 100),
    storeLogoUrl: sanitizeSafeUrl(raw.storeLogoUrl, 500),
    storeOwnerUid: sanitizeStr(raw.storeOwnerUid, 128),
    customerId: sanitizeStr(raw.customerId, 128),
    customerName: sanitizeStr(raw.customerName || 'Bailen Customer', 100),
    customerPhotoUrl: sanitizeSafeUrl(raw.customerPhotoUrl, 500),
    lastMessage: sanitizeStr(raw.lastMessage, FIELD_LIMITS.lastMessage),
    lastMessageSenderUid: sanitizeStr(raw.lastMessageSenderUid, 128),
    lastMessageSenderRole: raw.lastMessageSenderRole === 'seller' ? 'seller' : 'customer',
    lastMessageAt: (raw.lastMessageAt as StoreConversation['lastMessageAt']) ?? null,
    unreadCustomerCount: Math.max(0, Math.floor(Number(raw.unreadCustomerCount) || 0)),
    unreadSellerCount: Math.max(0, Math.floor(Number(raw.unreadSellerCount) || 0)),
    relatedOrderId: sanitizeStr(raw.relatedOrderId, 128),
    status: raw.status === 'archived' ? 'archived' : 'open',
    createdAt: (raw.createdAt as StoreConversation['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as StoreConversation['updatedAt']) ?? null,
  };
}

function normalizeMessage(id: string, raw: Record<string, unknown>): StoreMessage {
  const rawTopic = String(raw.topic || 'general');
  const topic: StoreMessageTopic =
    rawTopic === 'availability' ||
    rawTopic === 'ingredients' ||
    rawTopic === 'order' ||
    rawTopic === 'menu'
      ? rawTopic
      : 'general';
  const rawDelivery = String(raw.deliveryStatus || (raw.isRead ? 'read' : 'sent'));
  const deliveryStatus: MessageDeliveryStatus =
    rawDelivery === 'read' || rawDelivery === 'delivered' ? rawDelivery : 'sent';

  return {
    messageId: sanitizeStr(raw.messageId || id, 128),
    conversationId: sanitizeStr(raw.conversationId, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeOwnerUid: sanitizeStr(raw.storeOwnerUid, 128),
    customerId: sanitizeStr(raw.customerId, 128),
    senderUid: sanitizeStr(raw.senderUid, 128),
    recipientUid: sanitizeStr(raw.recipientUid, 128),
    senderRole: raw.senderRole === 'seller' ? 'seller' : 'customer',
    senderName: sanitizeStr(raw.senderName || 'User', 100),
    content: sanitizeStr(raw.content, FIELD_LIMITS.messageText),
    topic,
    relatedOrderId: sanitizeStr(raw.relatedOrderId, 128),
    deliveryStatus,
    isRead: Boolean(raw.isRead),
    deliveredAtMs: Math.max(0, Math.floor(Number(raw.deliveredAtMs) || 0)),
    readAtMs: Math.max(0, Math.floor(Number(raw.readAtMs) || 0)),
    createdAt: (raw.createdAt as StoreMessage['createdAt']) ?? null,
  };
}

// === Real-Time Conversation Subscriptions ===

export function subscribeToCustomerConversations(
  customerId: string,
  onData: (conversations: StoreConversation[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!customerId) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'conversations'),
    where('customerId', '==', customerId),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeConversation(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (getTimestampMs(b.lastMessageAt) || getTimestampMs(b.updatedAt)) -
            (getTimestampMs(a.lastMessageAt) || getTimestampMs(a.updatedAt))
        );
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'conversations');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeToSellerConversations(
  storeOwnerUid: string,
  storeId: string,
  onData: (conversations: StoreConversation[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!storeOwnerUid || !storeId) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'conversations'),
    where('storeOwnerUid', '==', storeOwnerUid),
    where('storeId', '==', storeId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeConversation(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (getTimestampMs(b.lastMessageAt) || getTimestampMs(b.updatedAt)) -
            (getTimestampMs(a.lastMessageAt) || getTimestampMs(a.updatedAt))
        );
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'conversations');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export function subscribeToAllConversationsForAdmin(
  onData: (conversations: StoreConversation[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const q = query(collection(db, 'conversations'), limit(120));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeConversation(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (getTimestampMs(b.lastMessageAt) || getTimestampMs(b.updatedAt)) -
            (getTimestampMs(a.lastMessageAt) || getTimestampMs(a.updatedAt))
        );
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'conversations');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

// === Real-Time Message Thread Subscription ===

export function subscribeToConversationMessages(
  params: {
    conversationId: string;
    viewerRole: 'customer' | 'seller' | 'admin';
    viewerUid: string;
  },
  onData: (messages: StoreMessage[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  const { conversationId, viewerRole, viewerUid } = params;
  if (!conversationId || !viewerUid) {
    onData([]);
    return () => {};
  }

  // Strictly scope query to match Firestore security rule allow-list constraints
  const constraints =
    viewerRole === 'customer'
      ? [
          where('conversationId', '==', conversationId),
          where('customerId', '==', viewerUid),
          limit(200),
        ]
      : viewerRole === 'seller'
      ? [
          where('conversationId', '==', conversationId),
          where('storeOwnerUid', '==', viewerUid),
          limit(200),
        ]
      : [where('conversationId', '==', conversationId), limit(200)];

  const q = query(collection(db, 'messages'), ...constraints);

  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeMessage(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => {
          const aMs = getTimestampMs(a.createdAt) || Date.now();
          const bMs = getTimestampMs(b.createdAt) || Date.now();
          return aMs - bMs;
        });
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, `messages/${conversationId}`);
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

// === Real-Time Customer Subscription for Seller Reply Notifications (/notifications) ===

export function subscribeToCustomerStoreReplyNotifications(
  customerId: string,
  onData: (notifications: SellerNotification[]) => void,
  onError?: (error: Error) => void
): Unsubscribe {
  if (!customerId) {
    onData([]);
    return () => {};
  }
  const q = query(
    collection(db, 'notifications'),
    where('recipientUid', '==', customerId),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => {
          const raw = d.data() as Record<string, unknown>;
          return {
            notificationId: sanitizeStr(raw.notificationId || d.id, 128),
            recipientUid: sanitizeStr(raw.recipientUid, 128),
            storeId: sanitizeStr(raw.storeId, 128),
            storeName: sanitizeStr(raw.storeName, 100),
            type: (raw.type as SellerNotification['type']) || 'seller_message',
            title: sanitizeStr(raw.title, 140),
            message: sanitizeStr(raw.message, 600),
            relatedOrderId: sanitizeStr(raw.relatedOrderId, 128),
            orderNumber: sanitizeStr(raw.orderNumber, 40),
            conversationId: sanitizeStr(raw.conversationId, 128),
            senderUid: sanitizeStr(raw.senderUid, 128),
            senderName: sanitizeStr(raw.senderName, 100),
            senderRole: (raw.senderRole as SellerNotification['senderRole']) || '',
            actionTarget: (raw.actionTarget as SellerNotification['actionTarget']) || '',
            isRead: Boolean(raw.isRead),
            createdAt: (raw.createdAt as SellerNotification['createdAt']) ?? null,
            updatedAt: (raw.updatedAt as SellerNotification['updatedAt']) ?? null,
          } satisfies SellerNotification;
        })
        .filter((n) => n.type === 'seller_message')
        .sort(
          (a, b) =>
            (getTimestampMs(b.createdAt) || Date.now()) -
            (getTimestampMs(a.createdAt) || Date.now())
        );
      onData(list);
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, 'notifications');
      } catch (wrapped) {
        onError?.(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
      }
    }
  );
}

export async function markMarketplaceNotificationRead(notificationId: string): Promise<void> {
  if (!notificationId) return;
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

// === Send Message (Atomic Batch across conversations + messages + messageParticipants + notifications) ===

export interface SendStoreChatMessageInput {
  store: Pick<
    MarketplaceStore,
    'storeId' | 'name' | 'logoUrl' | 'ownerUid' | 'approvalStatus' | 'isActive'
  >;
  customerId: string;
  customerName: string;
  customerPhotoUrl?: string;
  senderUid: string;
  senderRole: 'customer' | 'seller';
  content: string;
  topic?: StoreMessageTopic;
  relatedOrderId?: string;
  orderNumber?: string;
}

export async function sendStoreChatMessage(
  input: SendStoreChatMessageInput
): Promise<{ conversationId: string; messageId: string }> {
  const cleanContent = sanitizeStr(input.content, FIELD_LIMITS.messageText);
  if (!cleanContent) {
    throw new Error('Please type a message before sending.');
  }
  if (!input.store.storeId || !input.store.ownerUid) {
    throw new Error('Store details are incomplete.');
  }
  if (input.store.approvalStatus !== 'APPROVED' || !input.store.isActive) {
    throw new Error('Only approved and active partner stores can receive messages.');
  }
  if (!input.customerId || input.customerId === input.store.ownerUid) {
    throw new Error('You cannot send a customer message to your own store.');
  }

  const conversationId = buildStoreConversationId(input.store.storeId, input.customerId);
  const messageId = generateMessageId('msg');
  const notifId = generateMessageId('msgn');

  const convRef = doc(db, 'conversations', conversationId);
  const msgRef = doc(db, 'messages', messageId);
  const custPartId = buildParticipantDocId(conversationId, input.customerId);
  const sellerPartId = buildParticipantDocId(conversationId, input.store.ownerUid);
  const custPartRef = doc(db, 'messageParticipants', custPartId);
  const sellerPartRef = doc(db, 'messageParticipants', sellerPartId);
  const notifRef = doc(db, 'notifications', notifId);

  const safeStoreName = sanitizeStr(input.store.name || 'Partner Store', 100);
  const safeStoreLogo = sanitizeSafeUrl(input.store.logoUrl, 500);
  const safeCustomerName = sanitizeStr(input.customerName || 'Bailen Customer', 100);
  const safeCustomerPhoto = sanitizeSafeUrl(input.customerPhotoUrl, 500);
  const safeOrderId = sanitizeStr(input.relatedOrderId || '', 128);
  const safeOrderNum = sanitizeStr(input.orderNumber || '', 40);
  const topic: StoreMessageTopic = input.topic || 'general';
  const lastMessagePreview = cleanContent.slice(0, FIELD_LIMITS.lastMessage);

  const isCustomer = input.senderRole === 'customer';
  const senderName = isCustomer ? safeCustomerName : safeStoreName;
  const recipientUid = isCustomer ? input.store.ownerUid : input.customerId;

  try {
    const [existingConvSnap, existingCustPartSnap, existingSellerPartSnap] = await Promise.all([
      getDoc(convRef),
      getDoc(custPartRef),
      getDoc(sellerPartRef),
    ]);

    const existingConv = existingConvSnap.exists()
      ? (existingConvSnap.data() as Record<string, unknown>)
      : null;

    if (!existingConv && !isCustomer) {
      throw new Error('Conversation has not been initiated by the customer yet.');
    }

    const prevUnreadCustomer = existingConv
      ? Math.max(0, Math.floor(Number(existingConv.unreadCustomerCount) || 0))
      : 0;
    const prevUnreadSeller = existingConv
      ? Math.max(0, Math.floor(Number(existingConv.unreadSellerCount) || 0))
      : 0;

    const nextUnreadCustomer = isCustomer ? 0 : Math.min(10000, prevUnreadCustomer + 1);
    const nextUnreadSeller = isCustomer ? Math.min(10000, prevUnreadSeller + 1) : 0;
    const atomicUnreadCustomerUpdate = isCustomer
      ? 0
      : prevUnreadCustomer >= 10000
      ? 10000
      : increment(1);
    const atomicUnreadSellerUpdate = isCustomer
      ? prevUnreadSeller >= 10000
        ? 10000
        : increment(1)
      : 0;

    const nowMs = Date.now();
    const batch = writeBatch(db);

    // 1. Conversation document
    if (!existingConv) {
      batch.set(convRef, {
        conversationId,
        storeId: input.store.storeId,
        storeName: safeStoreName,
        storeLogoUrl: safeStoreLogo,
        storeOwnerUid: input.store.ownerUid,
        customerId: input.customerId,
        customerName: safeCustomerName,
        customerPhotoUrl: safeCustomerPhoto,
        lastMessage: lastMessagePreview,
        lastMessageSenderUid: input.senderUid,
        lastMessageSenderRole: 'customer',
        lastMessageAt: serverTimestamp(),
        unreadCustomerCount: 0,
        unreadSellerCount: 1,
        relatedOrderId: safeOrderId,
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else if (isCustomer) {
      batch.update(convRef, {
        lastMessage: lastMessagePreview,
        lastMessageSenderUid: input.senderUid,
        lastMessageSenderRole: 'customer',
        lastMessageAt: serverTimestamp(),
        unreadCustomerCount: 0,
        unreadSellerCount: atomicUnreadSellerUpdate,
        relatedOrderId: safeOrderId || sanitizeStr(existingConv.relatedOrderId, 128),
        customerName: safeCustomerName,
        customerPhotoUrl: safeCustomerPhoto || sanitizeSafeUrl(existingConv.customerPhotoUrl, 500),
        storeName: safeStoreName,
        storeLogoUrl: safeStoreLogo || sanitizeSafeUrl(existingConv.storeLogoUrl, 500),
        status: 'open',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(convRef, {
        lastMessage: lastMessagePreview,
        lastMessageSenderUid: input.senderUid,
        lastMessageSenderRole: 'seller',
        lastMessageAt: serverTimestamp(),
        unreadCustomerCount: atomicUnreadCustomerUpdate,
        unreadSellerCount: 0,
        storeName: safeStoreName,
        storeLogoUrl: safeStoreLogo || sanitizeSafeUrl(existingConv.storeLogoUrl, 500),
        status: 'open',
        updatedAt: serverTimestamp(),
      });
    }

    // 2. Message document
    batch.set(msgRef, {
      messageId,
      conversationId,
      storeId: input.store.storeId,
      storeOwnerUid: input.store.ownerUid,
      customerId: input.customerId,
      senderUid: input.senderUid,
      recipientUid,
      senderRole: input.senderRole,
      senderName,
      content: cleanContent,
      topic,
      relatedOrderId: safeOrderId,
      deliveryStatus: 'sent',
      isRead: false,
      deliveredAtMs: 0,
      readAtMs: 0,
      createdAt: serverTimestamp(),
    });

    // 3. Message Participants (customer + seller)
    if (!existingCustPartSnap.exists()) {
      batch.set(custPartRef, {
        participantId: custPartId,
        conversationId,
        storeId: input.store.storeId,
        storeOwnerUid: input.store.ownerUid,
        customerId: input.customerId,
        userUid: input.customerId,
        role: 'customer',
        displayName: safeCustomerName,
        avatarUrl: safeCustomerPhoto,
        unreadCount: nextUnreadCustomer,
        lastReadAtMs: isCustomer ? nowMs : 0,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(custPartRef, {
        displayName: safeCustomerName,
        avatarUrl: safeCustomerPhoto || sanitizeSafeUrl(existingCustPartSnap.data()?.avatarUrl, 500),
        unreadCount: nextUnreadCustomer,
        lastReadAtMs: isCustomer
          ? nowMs
          : Math.max(0, Math.floor(Number(existingCustPartSnap.data()?.lastReadAtMs) || 0)),
        updatedAt: serverTimestamp(),
      });
    }

    if (!existingSellerPartSnap.exists()) {
      batch.set(sellerPartRef, {
        participantId: sellerPartId,
        conversationId,
        storeId: input.store.storeId,
        storeOwnerUid: input.store.ownerUid,
        customerId: input.customerId,
        userUid: input.store.ownerUid,
        role: 'seller',
        displayName: safeStoreName,
        avatarUrl: safeStoreLogo,
        unreadCount: nextUnreadSeller,
        lastReadAtMs: !isCustomer ? nowMs : 0,
        joinedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.update(sellerPartRef, {
        displayName: safeStoreName,
        avatarUrl: safeStoreLogo || sanitizeSafeUrl(existingSellerPartSnap.data()?.avatarUrl, 500),
        unreadCount: nextUnreadSeller,
        lastReadAtMs: !isCustomer
          ? nowMs
          : Math.max(0, Math.floor(Number(existingSellerPartSnap.data()?.lastReadAtMs) || 0)),
        updatedAt: serverTimestamp(),
      });
    }

    // 4. Push-triggering notification document in /notifications
    const previewBody =
      cleanContent.length > 160 ? `${cleanContent.slice(0, 157)}...` : cleanContent;

    batch.set(notifRef, {
      notificationId: notifId,
      recipientUid,
      storeId: input.store.storeId,
      storeName: safeStoreName,
      type: isCustomer ? 'customer_message' : 'seller_message',
      title: isCustomer
        ? `New message from ${safeCustomerName}`
        : `Reply from ${safeStoreName}`,
      message: previewBody,
      relatedOrderId: safeOrderId,
      orderNumber: safeOrderNum,
      conversationId,
      senderUid: input.senderUid,
      senderName,
      senderRole: input.senderRole,
      actionTarget: isCustomer ? 'seller_messages' : 'customer_messages',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { conversationId, messageId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `conversations/${conversationId}`);
  }
}

// === Delivery & Read Receipts ===

export async function markStoreMessagesDelivered(
  messages: StoreMessage[],
  viewerUid: string
): Promise<void> {
  if (!viewerUid || messages.length === 0) return;
  const pending = messages.filter(
    (m) => m.recipientUid === viewerUid && !m.isRead && m.deliveryStatus === 'sent'
  );
  if (pending.length === 0) return;

  const nowMs = Date.now();
  const batch = writeBatch(db);
  for (const msg of pending.slice(0, 40)) {
    batch.update(doc(db, 'messages', msg.messageId), {
      deliveryStatus: 'delivered',
      deliveredAtMs: nowMs,
    });
  }
  try {
    await batch.commit();
  } catch {
    // Non-fatal receipt update
  }
}

const inFlightConversationReads = new Set<string>();

export async function markStoreConversationRead(params: {
  conversation: StoreConversation;
  messages: StoreMessage[];
  viewerRole: 'customer' | 'seller';
  viewerUid: string;
}): Promise<void> {
  const { conversation, messages, viewerRole, viewerUid } = params;
  if (!viewerUid || !conversation.conversationId) return;

  // Strictly filter incoming messages addressed to viewerUid and NOT sent by viewerUid
  const unreadIncoming = messages.filter(
    (m) => m.recipientUid === viewerUid && m.senderUid !== viewerUid && !m.isRead
  );
  const unreadCountOnConv =
    viewerRole === 'customer'
      ? Math.max(0, Math.floor(Number(conversation.unreadCustomerCount) || 0))
      : Math.max(0, Math.floor(Number(conversation.unreadSellerCount) || 0));

  if (unreadIncoming.length === 0 && unreadCountOnConv === 0) {
    return;
  }

  const lockKey = `${conversation.conversationId}:${viewerRole}:${viewerUid}`;
  if (inFlightConversationReads.has(lockKey)) {
    return;
  }
  inFlightConversationReads.add(lockKey);

  try {
    const nowMs = Date.now();

    // Check participant doc safely in isolation so a missing/legacy doc never blocks read sync
    let participantExists = false;
    const partId = buildParticipantDocId(conversation.conversationId, viewerUid);
    try {
      const partSnap = await getDoc(doc(db, 'messageParticipants', partId));
      participantExists = partSnap.exists();
    } catch {
      participantExists = false;
    }

    // Commit in chunks of 40 so even conversations with >40 unread messages clear completely
    const chunkSize = 40;
    const totalChunks = Math.max(1, Math.ceil(unreadIncoming.length / chunkSize));

    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx += 1) {
      const batch = writeBatch(db);
      const slice = unreadIncoming.slice(chunkIdx * chunkSize, (chunkIdx + 1) * chunkSize);

      for (const msg of slice) {
        batch.update(doc(db, 'messages', msg.messageId), {
          deliveryStatus: 'read',
          isRead: true,
          deliveredAtMs: msg.deliveredAtMs > 0 ? msg.deliveredAtMs : nowMs,
          readAtMs: nowMs,
        });
      }

      if (chunkIdx === 0) {
        if (unreadCountOnConv > 0) {
          batch.update(
            doc(db, 'conversations', conversation.conversationId),
            viewerRole === 'customer'
              ? { unreadCustomerCount: 0, updatedAt: serverTimestamp() }
              : { unreadSellerCount: 0, updatedAt: serverTimestamp() }
          );
        }

        if (participantExists) {
          batch.update(doc(db, 'messageParticipants', partId), {
            unreadCount: 0,
            lastReadAtMs: nowMs,
            updatedAt: serverTimestamp(),
          });
        }
      }

      await batch.commit();
    }
  } catch (err) {
    console.warn('Conversation read receipt sync note:', err);
  } finally {
    inFlightConversationReads.delete(lockKey);
  }
}
