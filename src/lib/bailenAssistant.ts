import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, db, handleFirestoreError, OperationType } from './firebase';
import {
  apiRequest,
  isNativeBundledApp,
} from './api';
import { resolveRemoteBackendUrl } from './backendConnection';
import { generateSafeId, getTimestampMs, sanitizeStr } from './catalog';
import { recordAdminNotificationIfMissing } from './adminNotifications';
import { sendAdminReplyOrAnnouncement } from './messaging';
import { sendAdminReplyToSeller } from './sellerAdminMessaging';
import {
  FIELD_LIMITS,
  type AiAssistantReplyPayload,
  type AiChatMessage,
  type AiConversation,
  type AiConversationRole,
  type AiKnowledgeEntry,
  type Conversation,
  type SupportTicket,
  type SupportTicketMessage,
  type SupportTicketStatus,
  type SupportTicketUserType,
} from '../types';

export const BAILEN_AI_AVATAR_URL =
  '/src/assets/images/bailen_ai_avatar_1798459041188.jpg';

export const BAILEN_AI_DISPLAY_NAME = 'Bailen AI Assistant';

function makeValidDocId(raw: string): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, FIELD_LIMITS.id);
  return cleaned || generateSafeId('id');
}

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function isFirestoreTimestampLike(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as { toMillis?: unknown; seconds?: unknown };
  return (
    typeof candidate.toMillis === 'function' ||
    typeof candidate.seconds === 'number'
  );
}

async function resolveExistingAiConversation(
  convRef: ReturnType<typeof doc>,
  fallbackConversation: AiConversation | null
): Promise<Record<string, unknown> | null> {
  try {
    const serverSnap = await getDocFromServer(convRef);
    return serverSnap.exists() ? (serverSnap.data() as Record<string, unknown>) : null;
  } catch {
    try {
      const cachedSnap = await getDoc(convRef);
      if (cachedSnap.exists()) {
        return cachedSnap.data() as Record<string, unknown>;
      }
      return fallbackConversation
        ? (fallbackConversation as unknown as Record<string, unknown>)
        : null;
    } catch {
      return fallbackConversation
        ? (fallbackConversation as unknown as Record<string, unknown>)
        : null;
    }
  }
}

export function getAiConversationId(
  role: AiConversationRole,
  userId: string,
  storeId?: string
): string {
  if (role === 'seller') {
    const cleanStore = makeValidDocId(storeId || 'store').slice(0, 48);
    const cleanUser = makeValidDocId(userId || 'seller').slice(0, 56);
    return makeValidDocId(`ai_seller_${cleanUser}_${cleanStore}`);
  }
  const cleanUser = makeValidDocId(userId || 'customer').slice(0, 96);
  return makeValidDocId(`ai_customer_${cleanUser}`);
}

export function generateTicketNumber(date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 6; i++) {
    suffix += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return `TKT-${yyyy}${mm}${dd}-${suffix}`;
}

export function buildEscalationTranscriptDescription(params: {
  issueDetails: string;
  messages: AiChatMessage[];
  maxMessages?: number;
}): string {
  const maxMsgs = Math.max(4, Math.min(20, params.maxMessages || 12));
  const issue = clampString(params.issueDetails, 1200) || 'Requested Admin assistance from Bailen AI Assistant.';
  const recent = (params.messages || [])
    .filter((m) => m.sender !== 'system' && m.text.trim().length > 0)
    .slice(-maxMsgs);

  if (recent.length === 0) {
    return issue;
  }

  const transcript = recent
    .map((m) => {
      const label = m.sender === 'user' ? 'User' : 'Bailen AI';
      return `${label}: ${clampString(m.text, 500)}`;
    })
    .join('\n');

  return `${issue}\n\n--- AI Conversation Transcript ---\n${transcript}`.slice(0, 4000);
}

export function subscribeToAiConversation(
  conversationId: string,
  onUpdate: (conversation: AiConversation | null) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!conversationId) {
    onUpdate(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'aiConversations', conversationId),
    (snap) => {
      if (!snap.exists()) {
        onUpdate(null);
        return;
      }
      onUpdate(snap.data() as AiConversation);
    },
    (err) => {
      console.warn('AI conversation listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAiMessages(
  conversationId: string,
  userId: string,
  onUpdate: (messages: AiChatMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!conversationId || !userId) {
    onUpdate([]);
    return () => {};
  }
  return onSnapshot(
    query(
      collection(db, 'aiConversations', conversationId, 'messages'),
      where('userId', '==', userId),
      limit(120)
    ),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as AiChatMessage)
        .sort(
          (a, b) =>
            (a.createdAtMs || getTimestampMs(a.createdAt)) -
            (b.createdAtMs || getTimestampMs(b.createdAt))
        );
      onUpdate(list);
    },
    (err) => {
      console.warn('AI messages listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToEscalatedAiMessagesAdmin(
  conversationId: string,
  sharedWithSupport: boolean,
  onUpdate: (messages: AiChatMessage[]) => void
): () => void {
  if (!conversationId || !sharedWithSupport) {
    onUpdate([]);
    return () => {};
  }
  return onSnapshot(
    query(
      collection(db, 'aiConversations', conversationId, 'messages'),
      limit(120)
    ),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as AiChatMessage)
        .sort(
          (a, b) =>
            (a.createdAtMs || getTimestampMs(a.createdAt)) -
            (b.createdAtMs || getTimestampMs(b.createdAt))
        );
      onUpdate(list);
    },
    () => {
      // Non-bootstrapped admins fall back gracefully to ticket.description transcript
      onUpdate([]);
    }
  );
}

export function subscribeToPublishedKnowledgeBase(
  audience: 'customer' | 'seller',
  onUpdate: (entries: AiKnowledgeEntry[]) => void
): () => void {
  return onSnapshot(
    query(
      collection(db, 'aiKnowledgeBase'),
      where('isPublished', '==', true),
      limit(60)
    ),
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as AiKnowledgeEntry)
        .filter((e) => e.audience === 'both' || e.audience === audience)
        .sort((a, b) => Number(b.priority || 0) - Number(a.priority || 0))
        .slice(0, 24);
      onUpdate(items);
    },
    () => {
      onUpdate([]);
    }
  );
}

export function subscribeToUserSupportTickets(
  userId: string,
  userType: SupportTicketUserType,
  onUpdate: (tickets: SupportTicket[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!userId) {
    onUpdate([]);
    return () => {};
  }
  return onSnapshot(
    query(
      collection(db, 'supportTickets'),
      where('userId', '==', userId),
      limit(60)
    ),
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as SupportTicket)
        .filter((t) => t.userType === userType)
        .sort(
          (a, b) =>
            (b.lastMessageAtMs || b.updatedAtMs || getTimestampMs(b.updatedAt)) -
            (a.lastMessageAtMs || a.updatedAtMs || getTimestampMs(a.updatedAt))
        );
      onUpdate(items);
    },
    (err) => {
      console.warn('User support tickets listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllSupportTicketsAdmin(
  onUpdate: (tickets: SupportTicket[]) => void,
  onError?: (err: unknown) => void
): () => void {
  return onSnapshot(
    query(collection(db, 'supportTickets'), limit(150)),
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as SupportTicket)
        .sort(
          (a, b) =>
            (b.lastMessageAtMs || b.updatedAtMs || getTimestampMs(b.updatedAt)) -
            (a.lastMessageAtMs || a.updatedAtMs || getTimestampMs(a.updatedAt))
        );
      onUpdate(items);
    },
    (err) => {
      console.warn('Admin support tickets listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSupportTicketMessages(
  ticketId: string,
  ticketOwnerUid: string | null,
  onUpdate: (messages: SupportTicketMessage[]) => void,
  onError?: (err: unknown) => void
): () => void {
  if (!ticketId) {
    onUpdate([]);
    return () => {};
  }
  const q = ticketOwnerUid
    ? query(
        collection(db, 'supportTickets', ticketId, 'messages'),
        where('ticketOwnerUid', '==', ticketOwnerUid),
        limit(120)
      )
    : query(collection(db, 'supportTickets', ticketId, 'messages'), limit(120));

  return onSnapshot(
    q,
    (snap) => {
      const items = snap.docs
        .map((d) => d.data() as SupportTicketMessage)
        .sort(
          (a, b) =>
            (a.createdAtMs || getTimestampMs(a.createdAt)) -
            (b.createdAtMs || getTimestampMs(b.createdAt))
        );
      onUpdate(items);
    },
    (err) => {
      console.warn('Support ticket messages listener note:', err);
      onError?.(err);
    }
  );
}

export async function sendMessageToBailenAi(params: {
  role: AiConversationRole;
  userId: string;
  userName: string;
  storeId?: string;
  storeName?: string;
  messageText: string;
  existingConversation: AiConversation | null;
  history: AiChatMessage[];
  knowledgeEntries?: AiKnowledgeEntry[];
  contextSummary?: string;
  skipSaveUserMessage?: boolean;
}): Promise<AiAssistantReplyPayload> {
  const trimmed = clampString(params.messageText, 2000);
  if (!trimmed) {
    throw new Error('Please enter a question before sending.');
  }

  const conversationId = getAiConversationId(
    params.role,
    params.userId,
    params.storeId
  );
  const nowMs = Date.now();
  const userMessageId = makeValidDocId(
    `aim_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const convRef = doc(db, 'aiConversations', conversationId);
  const userMsgRef = doc(
    db,
    'aiConversations',
    conversationId,
    'messages',
    userMessageId
  );

  const safeUserName = clampString(params.userName, 100) || 'Bailen User';
  const safeStoreId = params.role === 'seller' ? clampString(params.storeId, 128) : '';
  const safeStoreName = params.role === 'seller' ? clampString(params.storeName, 120) : '';

  const existingDocData = await resolveExistingAiConversation(
    convRef,
    params.existingConversation
  );
  const prevCount = Math.max(
    0,
    Number(existingDocData?.messageCount ?? params.existingConversation?.messageCount ?? 0)
  );
  const resolvedConversationId =
    typeof existingDocData?.conversationId === 'string' && existingDocData.conversationId
      ? existingDocData.conversationId
      : conversationId;
  const resolvedUserId =
    typeof existingDocData?.userId === 'string' && existingDocData.userId
      ? existingDocData.userId
      : params.userId;
  const resolvedUserRole: AiConversationRole =
    existingDocData?.userRole === 'customer' || existingDocData?.userRole === 'seller'
      ? existingDocData.userRole
      : params.role;
  const hasExistingCreatedAtTs = existingDocData
    ? isFirestoreTimestampLike(existingDocData.createdAt)
    : false;

  if (!params.skipSaveUserMessage) {
    try {
      const batch = writeBatch(db);
      if (!existingDocData) {
        batch.set(convRef, {
          conversationId,
          userId: params.userId,
          userRole: params.role,
          userName: safeUserName,
          ...(safeStoreId ? { storeId: safeStoreId } : {}),
          ...(safeStoreName ? { storeName: safeStoreName } : {}),
          title: BAILEN_AI_DISPLAY_NAME,
          lastMessagePreview: trimmed.slice(0, 180),
          messageCount: 1,
          sharedWithSupport: false,
          createdAtMs: nowMs,
          updatedAtMs: nowMs,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(convRef, {
          conversationId: resolvedConversationId,
          userId: resolvedUserId,
          userRole: resolvedUserRole,
          userName: safeUserName,
          ...(typeof existingDocData.title === 'string' && existingDocData.title
            ? {}
            : { title: BAILEN_AI_DISPLAY_NAME }),
          ...(typeof existingDocData.sharedWithSupport === 'boolean'
            ? {}
            : { sharedWithSupport: false }),
          ...(hasExistingCreatedAtTs
            ? {}
            : {
                createdAt: serverTimestamp(),
                createdAtMs:
                  typeof existingDocData.createdAtMs === 'number'
                    ? existingDocData.createdAtMs
                    : nowMs,
              }),
          ...(safeStoreName ? { storeName: safeStoreName } : {}),
          lastMessagePreview: trimmed.slice(0, 180),
          messageCount: prevCount + 1,
          updatedAtMs: nowMs,
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(userMsgRef, {
        messageId: userMessageId,
        conversationId,
        userId: params.userId,
        userRole: resolvedUserRole,
        sender: 'user',
        text: trimmed,
        createdAtMs: nowMs,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `aiConversations/${conversationId}`);
      throw err;
    }
  }

  const requestBody = {
    role: params.role,
    userName: safeUserName,
    message: trimmed,
    history: (params.history || [])
      .filter((m) => m.sender !== 'system')
      .slice(-14)
      .map((m) => ({
        sender: m.sender,
        text: m.text,
      })),
    knowledgeArticles: (params.knowledgeEntries || []).slice(0, 20).map((k) => ({
      title: k.title,
      category: k.category,
      content: k.content,
    })),
    contextSummary: params.contextSummary || '',
  };

  const invokeCloudFunction = async (): Promise<AiAssistantReplyPayload> => {
    const fns = getFunctions(app, 'us-central1');
    const callable = httpsCallable<typeof requestBody, AiAssistantReplyPayload>(
      fns,
      'bailenAiAssistant',
      { timeout: 45_000 }
    );
    const res = await callable(requestBody);
    return res.data;
  };

  const startedAt = Date.now();
  let payload: AiAssistantReplyPayload;
  const isNativeApk = isNativeBundledApp();
  const remoteBackendUrl = isNativeApk ? await resolveRemoteBackendUrl() : '';

  if (isNativeApk && !remoteBackendUrl) {
    try {
      payload = await invokeCloudFunction();
    } catch (cfErr) {
      const errCode =
        cfErr && typeof cfErr === 'object' && 'code' in cfErr
          ? String((cfErr as { code?: unknown }).code || '').toLowerCase()
          : '';
      const errMsg = cfErr instanceof Error ? cfErr.message : String(cfErr || '');
      if (errCode.includes('failed-precondition') || errMsg.includes('GEMINI_API_KEY')) {
        throw new Error(
          'Bailen AI Assistant Cloud Function is missing GEMINI_API_KEY on Firebase. You can tap Request Admin below to send your concern directly to Admin.'
        );
      }
      if (errCode.includes('unauthenticated')) {
        throw new Error(
          'Please sign out and sign in again to refresh your session for Bailen AI Assistant, or tap Request Admin below.'
        );
      }
      throw new Error(
        'Bailen AI Assistant is not yet connected on this Android app because no published server URL is saved in Admin Settings and the Firebase Cloud Function is not deployed yet. Tap Request Admin below to send your concern directly to Admin.'
      );
    }
  } else {
    try {
      payload = await apiRequest<AiAssistantReplyPayload>('/api/ai/assistant', {
        method: 'POST',
        requireAuth: true,
        timeoutMs: 45_000,
        body: requestBody,
        ...(remoteBackendUrl ? { baseUrlOverride: remoteBackendUrl } : {}),
      });
    } catch (apiErr) {
      try {
        payload = await invokeCloudFunction();
      } catch {
        throw apiErr;
      }
    }
  }

  const replyMs = Date.now();
  const aiMsgId = makeValidDocId(
    `aim_${replyMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const aiMsgRef = doc(db, 'aiConversations', conversationId, 'messages', aiMsgId);

  try {
    const batch = writeBatch(db);
    batch.set(aiMsgRef, {
      messageId: aiMsgId,
      conversationId,
      userId: params.userId,
      userRole: resolvedUserRole,
      sender: 'assistant',
      text: clampString(payload.reply, 2400),
      confidence: payload.confidence,
      needsHumanSupport: Boolean(payload.needsHumanSupport),
      escalationReason: clampString(payload.escalationReason, 240),
      suggestedTicketSubject: clampString(payload.suggestedTicketSubject, 120),
      suggestedTicketCategory: clampString(payload.suggestedTicketCategory, 80),
      quickFollowUps: (payload.quickFollowUps || []).slice(0, 3),
      sourceTitles: (payload.sourceTitles || []).slice(0, 5),
      createdAtMs: replyMs,
      createdAt: serverTimestamp(),
    });

    batch.update(convRef, {
      conversationId: resolvedConversationId,
      userId: resolvedUserId,
      userRole: resolvedUserRole,
      lastMessagePreview: clampString(payload.reply, 180),
      messageCount: prevCount + (params.skipSaveUserMessage ? 1 : 2),
      updatedAtMs: replyMs,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    console.warn('Could not save AI reply message to Firestore:', err);
  }

  // Best-effort analytics log
  const logId = makeValidDocId(`ailog_${replyMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const d = new Date(replyMs);
  const dateKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
  void writeBatch(db)
    .set(doc(db, 'aiUsageLogs', logId), {
      logId,
      userId: params.userId,
      userRole: params.role,
      userName: safeUserName,
      conversationId,
      model: payload.modelUsed || 'gemini-3.5-flash-lite',
      confidence: payload.confidence || 'medium',
      escalated: false,
      fallbackUsed: Boolean(payload.fallbackUsed),
      promptChars: trimmed.length,
      responseChars: payload.reply.length,
      latencyMs: Math.max(0, replyMs - startedAt),
      dateKey,
      createdAtMs: replyMs,
      createdAt: serverTimestamp(),
    })
    .commit()
    .catch(() => {});

  return payload;
}

export async function createSupportTicketFromAi(params: {
  role: SupportTicketUserType;
  userId: string;
  userName: string;
  userEmail: string;
  storeId?: string;
  storeName?: string;
  subject: string;
  category: string;
  issueDetails: string;
  conversationId: string;
  existingConversation: AiConversation | null;
  messages: AiChatMessage[];
}): Promise<{ ticketId: string; ticketNumber: string }> {
  const nowMs = Date.now();
  const ticketId = makeValidDocId(
    `tkt_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const ticketNumber = generateTicketNumber(new Date(nowMs));
  const cleanSubject =
    clampString(params.subject, 140) ||
    (params.role === 'seller'
      ? 'Seller Assistance Request'
      : 'Customer Assistance Request');
  const cleanCategory =
    clampString(params.category, 80) ||
    (params.role === 'seller' ? 'Other Seller Support' : 'Other Customer Support');
  const cleanIssue =
    clampString(params.issueDetails, 1200) ||
    'User requested Admin assistance from Bailen AI Assistant.';
  const description = buildEscalationTranscriptDescription({
    issueDetails: cleanIssue,
    messages: params.messages,
  });

  const safeUserName = clampString(params.userName, 100) || 'Bailen User';
  const safeUserEmail = clampString(params.userEmail, 160);
  const safeStoreId = params.role === 'seller' ? clampString(params.storeId, 128) : '';
  const safeStoreName = params.role === 'seller' ? clampString(params.storeName, 120) : '';

  const initialTicketMsgId = makeValidDocId(
    `tmsg_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const systemAiMsgId = makeValidDocId(
    `aim_sys_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );

  const ticketRef = doc(db, 'supportTickets', ticketId);
  const ticketMsgRef = doc(
    db,
    'supportTickets',
    ticketId,
    'messages',
    initialTicketMsgId
  );
  const convRef = doc(db, 'aiConversations', params.conversationId);
  const systemAiMsgRef = doc(
    db,
    'aiConversations',
    params.conversationId,
    'messages',
    systemAiMsgId
  );

  const existingConvDoc = await resolveExistingAiConversation(
    convRef,
    params.existingConversation
  );
  const resolvedConvId =
    typeof existingConvDoc?.conversationId === 'string' && existingConvDoc.conversationId
      ? existingConvDoc.conversationId
      : params.conversationId;
  const resolvedConvUserId =
    typeof existingConvDoc?.userId === 'string' && existingConvDoc.userId
      ? existingConvDoc.userId
      : params.userId;
  const resolvedConvRole: AiConversationRole =
    existingConvDoc?.userRole === 'customer' || existingConvDoc?.userRole === 'seller'
      ? existingConvDoc.userRole
      : params.role;
  const hasExistingConvCreatedAtTs = existingConvDoc
    ? isFirestoreTimestampLike(existingConvDoc.createdAt)
    : false;

  try {
    const batch = writeBatch(db);

    batch.set(ticketRef, {
      ticketId,
      ticketNumber,
      userId: params.userId,
      userType: params.role,
      userName: safeUserName,
      userEmail: safeUserEmail,
      ...(safeStoreId ? { storeId: safeStoreId } : {}),
      ...(safeStoreName ? { storeName: safeStoreName } : {}),
      category: cleanCategory,
      subject: cleanSubject,
      description,
      status: 'New' as SupportTicketStatus,
      priority: 'Normal',
      conversationId: params.conversationId,
      lastMessagePreview: cleanIssue.slice(0, 180),
      lastMessageAtMs: nowMs,
      unreadByAdmin: true,
      unreadByUser: false,
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    batch.set(ticketMsgRef, {
      messageId: initialTicketMsgId,
      ticketId,
      ticketOwnerUid: params.userId,
      senderUid: params.userId,
      senderName: safeUserName,
      senderRole: params.role,
      text: cleanIssue,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    });

    if (existingConvDoc) {
      batch.update(convRef, {
        conversationId: resolvedConvId,
        userId: resolvedConvUserId,
        userRole: resolvedConvRole,
        ...(typeof existingConvDoc.title === 'string' && existingConvDoc.title
          ? {}
          : { title: BAILEN_AI_DISPLAY_NAME }),
        ...(hasExistingConvCreatedAtTs
          ? {}
          : {
              createdAt: serverTimestamp(),
              createdAtMs:
                typeof existingConvDoc.createdAtMs === 'number'
                  ? existingConvDoc.createdAtMs
                  : nowMs,
            }),
        sharedWithSupport: true,
        linkedTicketId: ticketId,
        linkedTicketNumber: ticketNumber,
        lastMessagePreview: `Ticket ${ticketNumber} sent to Admin`,
        updatedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    } else {
      batch.set(convRef, {
        conversationId: params.conversationId,
        userId: params.userId,
        userRole: params.role,
        userName: safeUserName,
        ...(safeStoreId ? { storeId: safeStoreId } : {}),
        ...(safeStoreName ? { storeName: safeStoreName } : {}),
        title: BAILEN_AI_DISPLAY_NAME,
        lastMessagePreview: `Ticket ${ticketNumber} sent to Admin`,
        messageCount: 1,
        sharedWithSupport: true,
        linkedTicketId: ticketId,
        linkedTicketNumber: ticketNumber,
        createdAtMs: nowMs,
        updatedAtMs: nowMs,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(systemAiMsgRef, {
      messageId: systemAiMsgId,
      conversationId: params.conversationId,
      userId: params.userId,
      userRole: params.role,
      sender: 'system',
      text: `Support Ticket ${ticketNumber} created (${cleanSubject}). Our Admin team has received your conversation and will reply to your Messages inbox.`,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `supportTickets/${ticketId}`);
    throw err;
  }

  // Record Admin Notification (best-effort; non-verified users like Facebook still succeed cleanly)
  const notifId = makeValidDocId(`adm_tkt_${ticketId}`);
  void recordAdminNotificationIfMissing({
    notificationId: notifId,
    dedupeKey: notifId,
    category: 'support_ticket',
    title:
      params.role === 'seller'
        ? `Seller Support Ticket ${ticketNumber}`
        : `Customer Support Ticket ${ticketNumber}`,
    message: `${safeUserName}${safeStoreName ? ` (${safeStoreName})` : ''}: ${cleanSubject}`,
    customerName: safeUserName,
    customerId: params.userId,
    orderId: '',
    orderNumber: '',
    riderName: '',
    previousStatus: '',
    newStatus: 'New',
    totalAmount: 0,
    storeId: safeStoreId,
    storeName: safeStoreName,
    sellerName: params.role === 'seller' ? safeUserName : '',
    sellerUid: params.role === 'seller' ? params.userId : '',
    requestId: ticketId,
    referenceNumber: ticketNumber,
    conversationId: params.conversationId,
    messagePreview: cleanIssue.slice(0, 220),
    recordStatus: 'New',
    eventTimestampMs: nowMs,
    actionTarget: 'support_ticket',
  }).catch(() => {});

  return { ticketId, ticketNumber };
}

export async function replyToSupportTicketAsUser(params: {
  ticket: SupportTicket;
  userId: string;
  userName: string;
  messageText: string;
}): Promise<string> {
  const cleanText = clampString(params.messageText, 1500);
  if (!cleanText) {
    throw new Error('Please enter a message before sending.');
  }

  const nowMs = Date.now();
  const messageId = makeValidDocId(
    `tmsg_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const ticketRef = doc(db, 'supportTickets', params.ticket.ticketId);
  const msgRef = doc(
    db,
    'supportTickets',
    params.ticket.ticketId,
    'messages',
    messageId
  );

  // Firestore rules allow user updates only when incoming().status is in ['Pending', 'Replied', 'Resolved', 'Closed']
  const nextStatus: SupportTicketStatus =
    params.ticket.status === 'New' ||
    params.ticket.status === 'Resolved' ||
    params.ticket.status === 'Closed'
      ? 'Pending'
      : params.ticket.status === 'Replied'
      ? 'Pending'
      : params.ticket.status;

  try {
    const batch = writeBatch(db);
    batch.set(msgRef, {
      messageId,
      ticketId: params.ticket.ticketId,
      ticketOwnerUid: params.userId,
      senderUid: params.userId,
      senderName: clampString(params.userName, 100) || params.ticket.userName,
      senderRole: params.ticket.userType,
      text: cleanText,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    });
    batch.update(ticketRef, {
      status: nextStatus,
      lastMessagePreview: cleanText.slice(0, 180),
      lastMessageAtMs: nowMs,
      unreadByAdmin: true,
      unreadByUser: false,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
    return messageId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `supportTickets/${params.ticket.ticketId}/messages`);
    throw err;
  }
}

export async function markSupportTicketReadByUser(
  ticket: SupportTicket
): Promise<void> {
  // Non-admin update rule requires status in ['Pending', 'Replied', 'Resolved', 'Closed']
  if (!ticket.unreadByUser || ticket.status === 'New' || ticket.status === 'In Progress') {
    return;
  }
  try {
    await updateDoc(doc(db, 'supportTickets', ticket.ticketId), {
      status: ticket.status,
      unreadByUser: false,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }
}

export async function markSupportTicketReadByAdmin(
  ticket: SupportTicket
): Promise<void> {
  if (!ticket.unreadByAdmin) return;
  try {
    await updateDoc(doc(db, 'supportTickets', ticket.ticketId), {
      unreadByAdmin: false,
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }
}

export async function updateSupportTicketStatusAdmin(params: {
  ticket: SupportTicket;
  status: SupportTicketStatus;
  adminUid: string;
  adminName?: string;
}): Promise<void> {
  const nowMs = Date.now();
  try {
    await updateDoc(doc(db, 'supportTickets', params.ticket.ticketId), {
      status: params.status,
      assignedAdminUid: params.adminUid,
      assignedAdminName: clampString(params.adminName, 100) || 'Bailen Food Hub Admin',
      unreadByAdmin: false,
      ...(params.status === 'Resolved' ? { resolvedAtMs: nowMs } : {}),
      ...(params.status === 'Closed' ? { closedAtMs: nowMs } : {}),
      updatedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `supportTickets/${params.ticket.ticketId}`);
    throw err;
  }
}

/**
 * Admin sends a reply to a Support Ticket AND delivers that reply into the user's
 * Messages inbox (CONVERSATIONS/CUSTOMER_MESSAGES for customers, or
 * seller_admin_conversations/seller_admin_messages for sellers).
 */
export async function sendAdminTicketReply(params: {
  ticket: SupportTicket;
  adminUid: string;
  adminName?: string;
  replyText: string;
  nextStatus?: SupportTicketStatus;
}): Promise<{ ticketMessageId: string; deliveredToInbox: boolean }> {
  const trimmed = clampString(params.replyText, 1500);
  if (!trimmed) {
    throw new Error('Please enter a reply before sending.');
  }

  const nowMs = Date.now();
  const ticketMessageId = makeValidDocId(
    `tmsg_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`
  );
  const adminName = clampString(params.adminName, 100) || 'Bailen Food Hub Admin';
  const nextStatus: SupportTicketStatus = params.nextStatus || 'Replied';

  const ticketRef = doc(db, 'supportTickets', params.ticket.ticketId);
  const msgRef = doc(
    db,
    'supportTickets',
    params.ticket.ticketId,
    'messages',
    ticketMessageId
  );

  try {
    const batch = writeBatch(db);
    batch.set(msgRef, {
      messageId: ticketMessageId,
      ticketId: params.ticket.ticketId,
      ticketOwnerUid: params.ticket.userId,
      senderUid: params.adminUid,
      senderName: adminName,
      senderRole: 'admin',
      text: trimmed,
      createdAtMs: nowMs,
      createdAt: serverTimestamp(),
    });

    batch.update(ticketRef, {
      status: nextStatus,
      assignedAdminUid: params.adminUid,
      assignedAdminName: adminName,
      lastMessagePreview: trimmed.slice(0, 180),
      lastMessageAtMs: nowMs,
      unreadByAdmin: false,
      unreadByUser: true,
      ...(nextStatus === 'Resolved' ? { resolvedAtMs: nowMs } : {}),
      ...(nextStatus === 'Closed' ? { closedAtMs: nowMs } : {}),
      updatedAtMs: nowMs,
      updatedAt: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `supportTickets/${params.ticket.ticketId}`);
    throw err;
  }

  // Deliver directly into the user's Messages inbox so they see it in both their main Admin Support inbox and Ticket view
  let deliveredToInbox = false;
  const inboxText = sanitizeStr(
    `[Support Ticket ${params.ticket.ticketNumber} — ${params.ticket.subject}]\n${trimmed}`,
    FIELD_LIMITS.messageText
  );

  try {
    if (params.ticket.userType === 'seller' && params.ticket.storeId) {
      await sendAdminReplyToSeller({
        storeId: params.ticket.storeId,
        storeName: params.ticket.storeName || 'Partner Store',
        sellerUid: params.ticket.userId,
        sellerName: params.ticket.userName || 'Partner Seller',
        sellerEmail: params.ticket.userEmail || '',
        adminUid: params.adminUid,
        adminName,
        messageText: inboxText,
      });
      deliveredToInbox = true;
    } else if (params.ticket.userType === 'customer') {
      const convId = makeValidDocId(params.ticket.userId);
      const existingSnap = await getDoc(doc(db, 'CONVERSATIONS', convId)).catch(() => null);
      const existingConversation = existingSnap?.exists()
        ? (existingSnap.data() as Conversation)
        : null;
      await sendAdminReplyOrAnnouncement({
        adminUid: params.adminUid,
        customerId: params.ticket.userId,
        customerName: params.ticket.userName || 'Customer',
        customerMobile: existingConversation?.customerMobile || '',
        customerEmail: params.ticket.userEmail || existingConversation?.customerEmail || '',
        messageText: inboxText,
        messageCategory: 'general',
        existingConversation,
        customerAllowsMessageNotifications: true,
      });
      deliveredToInbox = true;
    }
  } catch (err) {
    console.warn('Could not mirror support ticket reply into user Messages inbox:', err);
  }

  return { ticketMessageId, deliveredToInbox };
}
