import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import { getTimestampMs } from './catalog';
import type {
  SellerAdminConversation,
  SellerAdminMessage,
} from '../types';

function sanitizeId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 120);
  return cleaned || `sa_${Date.now()}`;
}

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

export function getSellerAdminConversationId(storeId: string): string {
  return sanitizeId(`conv_seller_${storeId}`);
}

export function subscribeToAllSellerAdminConversationsAdmin(
  onUpdate: (conversations: SellerAdminConversation[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'seller_admin_conversations'), limit(120)),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as SellerAdminConversation)
        .sort(
          (a, b) =>
            (b.lastMessageAtMs || getTimestampMs(b.lastMessageAt)) -
            (a.lastMessageAtMs || getTimestampMs(a.lastMessageAt))
        );
      onUpdate(list);
    },
    (err) => {
      console.warn('Seller-Admin conversations admin listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerAdminConversation(
  storeId: string,
  sellerUid: string,
  onUpdate: (conversation: SellerAdminConversation | null) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!storeId || !sellerUid) {
    onUpdate(null);
    return () => {};
  }
  const conversationId = getSellerAdminConversationId(storeId);
  return onSnapshot(
    doc(db, 'seller_admin_conversations', conversationId),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as SellerAdminConversation);
    },
    (err) => {
      console.warn('Seller-Admin conversation listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerAdminMessages(
  conversationId: string,
  onUpdate: (messages: SellerAdminMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!conversationId) {
    onUpdate([]);
    return () => {};
  }
  return onSnapshot(
    query(
      collection(db, 'seller_admin_messages'),
      where('conversationId', '==', conversationId),
      limit(150)
    ),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as SellerAdminMessage)
        .sort(
          (a, b) =>
            (a.createdAtMs || getTimestampMs(a.createdAt)) -
            (b.createdAtMs || getTimestampMs(b.createdAt))
        );
      onUpdate(list);
    },
    (err) => {
      console.warn('Seller-Admin messages listener note:', err);
      onError?.(err);
    }
  );
}

export async function sendSellerMessageToAdmin(params: {
  storeId: string;
  storeName: string;
  storeLogoUrl?: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail?: string;
  messageText: string;
}): Promise<{ conversationId: string; messageId: string }> {
  const trimmed = clampString(params.messageText, 1500);
  if (!trimmed) {
    throw new Error('Please enter a message before sending.');
  }
  const storeId = clampString(params.storeId, 128);
  const sellerUid = clampString(params.sellerUid, 128);
  const conversationId = getSellerAdminConversationId(storeId);
  const nowMs = Date.now();
  const rand = Math.random().toString(36).slice(2, 7);
  const messageId = sanitizeId(`sam_${nowMs.toString(36)}_${rand}`);
  const storeName = clampString(params.storeName, 100) || 'Partner Store';
  const sellerName = clampString(params.sellerName, 100) || 'Partner Seller';

  const convRef = doc(db, 'seller_admin_conversations', conversationId);
  const msgRef = doc(db, 'seller_admin_messages', messageId);

  try {
    const existingConv = await getDoc(convRef).catch(() => null);
    const prevUnreadAdmin = existingConv?.exists()
      ? Math.max(0, Number(existingConv.data()?.unreadAdminCount || 0))
      : 0;

    const batch = writeBatch(db);
    if (existingConv?.exists()) {
      batch.update(convRef, {
        storeName,
        storeLogoUrl: clampString(params.storeLogoUrl || existingConv.data()?.storeLogoUrl, 500),
        sellerName,
        sellerEmail: clampString(params.sellerEmail || existingConv.data()?.sellerEmail, 160),
        lastMessage: trimmed.slice(0, 400),
        lastMessageSenderUid: sellerUid,
        lastMessageSenderRole: 'seller',
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
        unreadAdminCount: prevUnreadAdmin + 1,
        unreadSellerCount: 0,
        status: 'open',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(convRef, {
        conversationId,
        storeId,
        storeName,
        storeLogoUrl: clampString(params.storeLogoUrl, 500),
        sellerUid,
        sellerName,
        sellerEmail: clampString(params.sellerEmail, 160),
        lastMessage: trimmed.slice(0, 400),
        lastMessageSenderUid: sellerUid,
        lastMessageSenderRole: 'seller',
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
        unreadAdminCount: 1,
        unreadSellerCount: 0,
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(msgRef, {
      messageId,
      conversationId,
      storeId,
      storeName,
      sellerUid,
      sellerName,
      senderUid: sellerUid,
      senderName: sellerName,
      senderRole: 'seller',
      messageText: trimmed,
      readStatus: 'sent',
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });

    await batch.commit();
    return { conversationId, messageId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `seller_admin_messages/${messageId}`);
    throw err;
  }
}

export async function sendAdminReplyToSeller(params: {
  storeId: string;
  storeName: string;
  storeLogoUrl?: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail?: string;
  adminUid: string;
  adminName?: string;
  messageText: string;
}): Promise<{ conversationId: string; messageId: string }> {
  const trimmed = clampString(params.messageText, 1500);
  if (!trimmed) {
    throw new Error('Please enter a reply message.');
  }
  const storeId = clampString(params.storeId, 128);
  const sellerUid = clampString(params.sellerUid, 128);
  const adminUid = clampString(params.adminUid, 128);
  const adminName = clampString(params.adminName, 100) || 'Bailen Food Hub Admin';
  const conversationId = getSellerAdminConversationId(storeId);
  const nowMs = Date.now();
  const rand = Math.random().toString(36).slice(2, 7);
  const messageId = sanitizeId(`sam_${nowMs.toString(36)}_${rand}`);
  const storeName = clampString(params.storeName, 100) || 'Partner Store';
  const sellerName = clampString(params.sellerName, 100) || 'Partner Seller';

  const convRef = doc(db, 'seller_admin_conversations', conversationId);
  const msgRef = doc(db, 'seller_admin_messages', messageId);
  const sellerNotifId = sanitizeId(`sadmsg_${messageId}`);
  const sellerNotifRef = doc(db, 'notifications', sellerNotifId);

  try {
    const existingConv = await getDoc(convRef).catch(() => null);
    const prevUnreadSeller = existingConv?.exists()
      ? Math.max(0, Number(existingConv.data()?.unreadSellerCount || 0))
      : 0;

    const batch = writeBatch(db);
    if (existingConv?.exists()) {
      batch.update(convRef, {
        storeName,
        storeLogoUrl: clampString(params.storeLogoUrl || existingConv.data()?.storeLogoUrl, 500),
        sellerName,
        sellerEmail: clampString(params.sellerEmail || existingConv.data()?.sellerEmail, 160),
        lastMessage: trimmed.slice(0, 400),
        lastMessageSenderUid: adminUid,
        lastMessageSenderRole: 'admin',
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
        unreadAdminCount: 0,
        unreadSellerCount: prevUnreadSeller + 1,
        status: 'open',
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(convRef, {
        conversationId,
        storeId,
        storeName,
        storeLogoUrl: clampString(params.storeLogoUrl, 500),
        sellerUid,
        sellerName,
        sellerEmail: clampString(params.sellerEmail, 160),
        lastMessage: trimmed.slice(0, 400),
        lastMessageSenderUid: adminUid,
        lastMessageSenderRole: 'admin',
        lastMessageAt: serverTimestamp(),
        lastMessageAtMs: nowMs,
        unreadAdminCount: 0,
        unreadSellerCount: 1,
        status: 'open',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(msgRef, {
      messageId,
      conversationId,
      storeId,
      storeName,
      sellerUid,
      sellerName,
      senderUid: adminUid,
      senderName: adminName,
      senderRole: 'admin',
      messageText: trimmed,
      readStatus: 'sent',
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });

    const preview = trimmed.length > 140 ? `${trimmed.slice(0, 137)}...` : trimmed;
    batch.set(sellerNotifRef, {
      notificationId: sellerNotifId,
      recipientUid: sellerUid,
      storeId,
      storeName,
      type: 'seller_message',
      title: 'Reply from Bailen Food Hub Admin',
      message: preview,
      relatedOrderId: '',
      orderNumber: '',
      conversationId,
      senderUid: adminUid,
      senderName: adminName,
      senderRole: 'admin',
      actionTarget: 'seller_messages',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
    return { conversationId, messageId };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `seller_admin_messages/${messageId}`);
    throw err;
  }
}

export async function markSellerAdminConversationRead(params: {
  conversationId: string;
  readerRole: 'admin' | 'seller';
  messages?: SellerAdminMessage[];
}): Promise<void> {
  const { conversationId, readerRole, messages = [] } = params;
  if (!conversationId) return;

  const targetSenderRole = readerRole === 'admin' ? 'seller' : 'admin';
  const unreadToMark = messages.filter(
    (m) => m.senderRole === targetSenderRole && m.readStatus !== 'read'
  );

  try {
    const batch = writeBatch(db);
    const convRef = doc(db, 'seller_admin_conversations', conversationId);
    const convSnap = await getDoc(convRef).catch(() => null);
    if (convSnap?.exists()) {
      batch.update(convRef, {
        ...(readerRole === 'admin' ? { unreadAdminCount: 0 } : { unreadSellerCount: 0 }),
        updatedAt: serverTimestamp(),
      });
    }
    for (const msg of unreadToMark.slice(0, 100)) {
      batch.update(doc(db, 'seller_admin_messages', msg.messageId), {
        readStatus: 'read',
      });
    }
    if (convSnap?.exists() || unreadToMark.length > 0) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Could not mark seller-admin conversation read:', err);
  }
}

export async function setSellerAdminConversationStatus(
  conversationId: string,
  status: 'open' | 'resolved'
): Promise<void> {
  if (!conversationId) return;
  try {
    await updateDoc(doc(db, 'seller_admin_conversations', conversationId), {
      status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `seller_admin_conversations/${conversationId}`);
  }
}
