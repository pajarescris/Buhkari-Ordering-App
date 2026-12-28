import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  Check,
  CheckCheck,
  CheckCircle2,
  Edit3,
  ExternalLink,
  History,
  Image as ImageIcon,
  Loader2,
  Megaphone,
  MessageSquare,
  Package,
  Receipt,
  RefreshCw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Store,
  Ticket,
  Trash2,
  Truck,
  Upload,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { apiRequest, isNativeBundledApp } from '../lib/api';
import { uploadMenuDishPhoto } from '../lib/catalogSync';
import {
  BRAND_LOGO_URL,
  formatDateTime,
  formatPHP,
  getTimestampMs,
  IMAGE_PRESETS,
} from '../lib/catalog';
import { db, formatUserFriendlyError, handleFirestoreError, OperationType } from '../lib/firebase';
import { registerDeviceForPush } from '../lib/fcm';
import {
  formatAdminOrderStatusLabel,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
} from '../lib/adminNotifications';
import {
  deletePromotion,
  deleteStoreAnnouncement,
  dispatchPromotionCampaign,
  getMessagesCollectionRef,
  isCustomerRegistrationNotification,
  isSafeImageUrl,
  loadSharedAdminCustomerDirectory,
  markConversationReadByAdmin,
  savePromotion,
  sendAdminReplyOrAnnouncement,
  sendCustomerAnnouncement,
  togglePromotionActive,
  updateConversationStatus,
} from '../lib/messaging';
import {
  subscribeToAllConversationsForAdmin,
  subscribeToConversationMessages,
} from '../lib/storeMessaging';
import {
  getSellerAdminConversationId,
  markSellerAdminConversationRead,
  sendAdminReplyToSeller,
  setSellerAdminConversationStatus,
  subscribeToSellerAdminMessages,
} from '../lib/sellerAdminMessaging';
import {
  markSupportTicketReadByAdmin,
  sendAdminTicketReply,
  subscribeToEscalatedAiMessagesAdmin,
  subscribeToSupportTicketMessages,
  updateSupportTicketStatusAdmin,
} from '../lib/bailenAssistant';
import {
  checkCloudFunctionAiAvailability,
  checkRemoteServerAiHealth,
  readPlatformBackendConfig,
  savePublicBackendUrlAdmin,
} from '../lib/backendConnection';
import {
  FIELD_LIMITS,
  type AdminCustomerRecord,
  type AdminNotification,
  type AdminNotificationCategory,
  type AiChatMessage,
  type Conversation,
  type CustomerMessage,
  type MessageCategory,
  type Promotion,
  type PromotionTargetAudience,
  type PushDispatchLog,
  type SellerAdminConversation,
  type SellerAdminMessage,
  type StoreAnnouncement,
  type StoreConversation,
  type StoreMessage,
  type SupportTicket,
  type SupportTicketMessage,
  type SupportTicketStatus,
} from '../types';

export type AdminCommsMode = 'messages' | 'promotions' | 'notifications';

interface AdminCommunicationsHubProps {
  mode: AdminCommsMode;
  adminUid: string;
  conversations: Conversation[];
  sellerConversations?: SellerAdminConversation[];
  supportTickets?: SupportTicket[];
  promotions: Promotion[];
  adminNotifications?: AdminNotification[];
  adminDeviceCount?: number;
  externalSelectedCustomerId?: string | null;
  externalMessagesSubTab?: 'support' | 'seller_messages' | 'store_moderation' | 'tickets' | null;
  externalSelectedSellerStoreId?: string | null;
  externalSelectedTicketId?: string | null;
  onClearExternalSelectedCustomer?: () => void;
  onClearExternalSellerDeepLink?: () => void;
  onOpenOrder?: (orderId: string) => void;
  onOpenConversation?: (customerId: string) => void;
  onOpenStoreApplication?: (params: { storeId?: string; applicationId?: string }) => void;
  onOpenWithdrawalRequest?: (requestId: string) => void;
  onOpenCashInRequest?: (requestId: string) => void;
  onOpenSellerConversation?: (storeId: string) => void;
  onOpenSupportTicket?: (ticketId?: string) => void;
  onOpenGovernance?: () => void;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
}

const EXAMPLE_PROMO_TEMPLATES = [
  {
    label: 'Special Offer',
    title: 'BAILEN FOOD HUB SPECIAL OFFER!',
    description:
      'Craving local favorites, biryani, or grilled platters? Order today and enjoy our latest special offers!',
  },
  {
    label: 'New Menu Alert',
    title: 'NEW MENU ALERT!',
    description:
      'Discover delicious new dishes from Bailen kitchens. Order now through Bailen Food Hub!',
  },
  {
    label: 'Thank You Message',
    title: 'THANK YOU FOR ORDERING!',
    description:
      'Thank you for choosing Bailen Food Hub. We appreciate your support and look forward to serving you again!',
  },
];

function getTodayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function getDefaultExpiryIso(): string {
  const d = new Date();
  d.setDate(d.getDate() + 14);
  return d.toISOString().slice(0, 10);
}

export function AdminCommunicationsHub({
  mode,
  adminUid,
  conversations,
  sellerConversations = [],
  supportTickets = [],
  promotions,
  adminNotifications = [],
  adminDeviceCount = 0,
  externalSelectedCustomerId = null,
  externalMessagesSubTab = null,
  externalSelectedSellerStoreId = null,
  externalSelectedTicketId = null,
  onClearExternalSelectedCustomer,
  onClearExternalSellerDeepLink,
  onOpenOrder,
  onOpenConversation,
  onOpenStoreApplication,
  onOpenWithdrawalRequest,
  onOpenCashInRequest,
  onOpenSellerConversation,
  onOpenSupportTicket,
  onOpenGovernance,
  onNotify,
}: AdminCommunicationsHubProps) {
  const [customers, setCustomers] = useState<AdminCustomerRecord[]>([]);
  const [loadingCustomers, setLoadingCustomers] = useState(false);

  const [historyLogs, setHistoryLogs] = useState<PushDispatchLog[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [adminAlertFilter, setAdminAlertFilter] = useState<'all' | AdminNotificationCategory>('all');
  const [showAllAdminAlerts, setShowAllAdminAlerts] = useState(false);
  const [markingAllAdminRead, setMarkingAllAdminRead] = useState(false);
  const [markingSingleNotifId, setMarkingSingleNotifId] = useState<string | null>(null);

  // Messaging state
  const [messagesSubTab, setMessagesSubTab] = useState<
    'support' | 'seller_messages' | 'store_moderation' | 'tickets'
  >('support');
  const [convFilter, setConvFilter] = useState<'all' | 'unread' | 'open' | 'resolved'>('all');
  const [convSearch, setConvSearch] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const [threadMessages, setThreadMessages] = useState<CustomerMessage[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [replyDraft, setReplyDraft] = useState('');
  const [replyCategory, setReplyCategory] = useState<MessageCategory>('general');
  const [sendingReply, setSendingReply] = useState(false);
  const [showNewChatPicker, setShowNewChatPicker] = useState(false);
  const [newChatSearch, setNewChatSearch] = useState('');
  const threadBottomRef = useRef<HTMLDivElement | null>(null);

  // Seller <-> Admin Direct Conversations
  const [sellerConvFilter, setSellerConvFilter] = useState<'all' | 'unread' | 'open' | 'resolved'>('all');
  const [sellerConvSearch, setSellerConvSearch] = useState('');
  const [selectedSellerConvId, setSelectedSellerConvId] = useState<string | null>(null);
  const [sellerMsgs, setSellerMsgs] = useState<SellerAdminMessage[]>([]);
  const [loadingSellerMsgs, setLoadingSellerMsgs] = useState(false);
  const [sellerReplyDraft, setSellerReplyDraft] = useState('');
  const [sendingSellerReply, setSendingSellerReply] = useState(false);
  const sellerThreadBottomRef = useRef<HTMLDivElement | null>(null);

  // Escalated Support Tickets (from Bailen AI Assistant)
  const [ticketFilter, setTicketFilter] = useState<'all' | 'unread' | 'customer' | 'seller' | 'resolved'>('all');
  const [ticketSearch, setTicketSearch] = useState('');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [ticketMsgs, setTicketMsgs] = useState<SupportTicketMessage[]>([]);
  const [loadingTicketMsgs, setLoadingTicketMsgs] = useState(false);
  const [ticketAiTranscript, setTicketAiTranscript] = useState<AiChatMessage[]>([]);
  const [ticketReplyDraft, setTicketReplyDraft] = useState('');
  const [sendingTicketReply, setSendingTicketReply] = useState(false);
  const [updatingTicketStatus, setUpdatingTicketStatus] = useState(false);
  const [apkBackendUrlInput, setApkBackendUrlInput] = useState('');
  const [savedApkBackendUrl, setSavedApkBackendUrl] = useState('');
  const [cfAiStatus, setCfAiStatus] = useState<'checking' | 'deployed' | 'missing'>('checking');
  const [savingApkBackendUrl, setSavingApkBackendUrl] = useState(false);

  // Admin Moderation: Customer <-> Partner Store conversations
  const [storeConvs, setStoreConvs] = useState<StoreConversation[]>([]);
  const [storeConvSearch, setStoreConvSearch] = useState('');
  const [selectedStoreConvId, setSelectedStoreConvId] = useState<string | null>(null);
  const [storeModerationMsgs, setStoreModerationMsgs] = useState<StoreMessage[]>([]);
  const [loadingStoreModerationMsgs, setLoadingStoreModerationMsgs] = useState(false);

  // Promotion form state
  const [editingPromo, setEditingPromo] = useState<Promotion | null>(null);
  const [promoForm, setPromoForm] = useState({
    title: '',
    description: '',
    imageUrl: '',
    startDate: getTodayIso(),
    expirationDate: getDefaultExpiryIso(),
    scheduledAt: '',
    targetAudience: 'all' as PromotionTargetAudience,
    targetCustomerIds: [] as string[],
    isActive: true,
  });
  const [promoCustomerSearch, setPromoCustomerSearch] = useState('');
  const [sendPromoOnSave, setSendPromoOnSave] = useState(true);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [savingPromo, setSavingPromo] = useState(false);
  const [busyPromoId, setBusyPromoId] = useState<string | null>(null);

  // General Announcement state (Notifications tab)
  const [announcementForm, setAnnouncementForm] = useState({
    title: '',
    message: '',
    targetAudience: 'all' as PromotionTargetAudience,
    targetCustomerIds: [] as string[],
  });
  const [sendingAnnouncement, setSendingAnnouncement] = useState(false);
  const [announcements, setAnnouncements] = useState<StoreAnnouncement[]>([]);
  const [busyAnnouncementId, setBusyAnnouncementId] = useState<string | null>(null);
  const [enablingAdminPush, setEnablingAdminPush] = useState(false);

  const loadCustomers = useCallback(async (): Promise<AdminCustomerRecord[]> => {
    setLoadingCustomers(true);
    try {
      let sqlList: AdminCustomerRecord[] = [];
      if (!isNativeBundledApp()) {
        try {
          const res = await apiRequest<AdminCustomerRecord[]>('/api/admin/customers', {
            requireAuth: true,
          });
          if (Array.isArray(res)) sqlList = res;
        } catch (sqlErr) {
          console.warn('Cloud SQL customer directory fallback note:', sqlErr);
        }
      }

      const merged = await loadSharedAdminCustomerDirectory(sqlList);
      setCustomers(merged);
      return merged;
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
      return [];
    } finally {
      setLoadingCustomers(false);
    }
  }, [onNotify]);

  const loadHistory = useCallback(async () => {
    if (isNativeBundledApp()) {
      setLoadingHistory(false);
      return;
    }
    setLoadingHistory(true);
    try {
      const list = await apiRequest<PushDispatchLog[]>('/api/admin/notification-history', {
        requireAuth: true,
      });
      if (Array.isArray(list)) {
        setHistoryLogs(list.filter((entry) => !isCustomerRegistrationNotification(entry)));
      }
    } catch (err) {
      console.warn('Notification history load note:', err);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  useEffect(() => {
    void loadCustomers();
  }, [loadCustomers]);

  useEffect(() => {
    if (mode !== 'notifications') return;
    void loadHistory();

    const unsub = onSnapshot(
      query(collection(db, 'ANNOUNCEMENTS'), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as StoreAnnouncement)
          .sort(
            (a, b) =>
              (getTimestampMs(b.createdAt) || Date.now()) -
              (getTimestampMs(a.createdAt) || Date.now())
          );
        setAnnouncements(list);
      },
      (err) => {
        console.warn('Admin announcements listener note:', err);
      }
    );
    return () => unsub();
  }, [mode, loadHistory]);

  // Honor deep-link navigation to a specific customer's conversation (from push tap or notification history)
  useEffect(() => {
    if (mode === 'messages' && externalSelectedCustomerId) {
      setMessagesSubTab('support');
      setSelectedCustomerId(externalSelectedCustomerId);
      setConvFilter('all');
      onClearExternalSelectedCustomer?.();
    }
  }, [mode, externalSelectedCustomerId, onClearExternalSelectedCustomer]);

  // Honor deep-link navigation to Seller <-> Admin direct conversation, Support Ticket, or sub-tab
  useEffect(() => {
    if (mode !== 'messages') return;
    if (!externalMessagesSubTab && !externalSelectedSellerStoreId && !externalSelectedTicketId) {
      return;
    }
    if (externalMessagesSubTab) {
      setMessagesSubTab(externalMessagesSubTab);
    }
    if (externalSelectedSellerStoreId) {
      setMessagesSubTab('seller_messages');
      setSellerConvFilter('all');
      setSelectedSellerConvId(getSellerAdminConversationId(externalSelectedSellerStoreId));
    }
    if (externalSelectedTicketId) {
      setMessagesSubTab('tickets');
      setTicketFilter('all');
      setSelectedTicketId(externalSelectedTicketId);
    }
    onClearExternalSellerDeepLink?.();
  }, [
    mode,
    externalMessagesSubTab,
    externalSelectedSellerStoreId,
    externalSelectedTicketId,
    onClearExternalSellerDeepLink,
  ]);

  const activeSellerConversation = useMemo(
    () =>
      sellerConversations.find((c) => c.conversationId === selectedSellerConvId) ||
      sellerConversations[0] ||
      null,
    [sellerConversations, selectedSellerConvId]
  );

  useEffect(() => {
    if (mode === 'messages' && messagesSubTab === 'seller_messages' && !selectedSellerConvId && sellerConversations[0]) {
      setSelectedSellerConvId(sellerConversations[0].conversationId);
    }
  }, [mode, messagesSubTab, selectedSellerConvId, sellerConversations]);

  // Real-time messages for selected Seller <-> Admin conversation
  useEffect(() => {
    if (mode !== 'messages' || messagesSubTab !== 'seller_messages' || !activeSellerConversation?.conversationId) {
      setSellerMsgs([]);
      return;
    }
    setLoadingSellerMsgs(true);
    const unsub = subscribeToSellerAdminMessages(
      activeSellerConversation.conversationId,
      (list) => {
        setSellerMsgs(list);
        setLoadingSellerMsgs(false);
      },
      (err) => {
        setLoadingSellerMsgs(false);
        onNotify(formatUserFriendlyError(err), 'error');
      }
    );
    return () => unsub();
  }, [mode, messagesSubTab, activeSellerConversation?.conversationId, onNotify]);

  // Auto-mark seller messages as read when Admin views thread
  useEffect(() => {
    if (mode !== 'messages' || messagesSubTab !== 'seller_messages' || !activeSellerConversation?.conversationId) {
      return;
    }
    const hasUnreadSellerMsgs = sellerMsgs.some(
      (m) => m.senderRole === 'seller' && m.readStatus !== 'read'
    );
    if (!hasUnreadSellerMsgs && !(activeSellerConversation.unreadAdminCount > 0)) return;
    void markSellerAdminConversationRead({
      conversationId: activeSellerConversation.conversationId,
      readerRole: 'admin',
      messages: sellerMsgs,
    });
  }, [mode, messagesSubTab, activeSellerConversation, sellerMsgs]);

  useEffect(() => {
    if (mode === 'messages' && messagesSubTab === 'seller_messages') {
      sellerThreadBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [mode, messagesSubTab, sellerMsgs.length]);

  const handleSendSellerReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeSellerConversation || !sellerReplyDraft.trim() || sendingSellerReply) return;
    setSendingSellerReply(true);
    try {
      await sendAdminReplyToSeller({
        storeId: activeSellerConversation.storeId,
        storeName: activeSellerConversation.storeName,
        storeLogoUrl: activeSellerConversation.storeLogoUrl,
        sellerUid: activeSellerConversation.sellerUid,
        sellerName: activeSellerConversation.sellerName,
        sellerEmail: activeSellerConversation.sellerEmail,
        adminUid,
        adminName: 'Bailen Food Hub Admin',
        messageText: sellerReplyDraft.trim(),
      });
      setSellerReplyDraft('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSendingSellerReply(false);
    }
  };

  // Support Tickets filtered + active selection
  const totalUnreadTickets = useMemo(
    () => supportTickets.filter((t) => t.unreadByAdmin).length,
    [supportTickets]
  );

  const filteredSupportTickets = useMemo(() => {
    const q = ticketSearch.trim().toLowerCase();
    return supportTickets.filter((t) => {
      if (ticketFilter === 'unread' && !t.unreadByAdmin) return false;
      if (ticketFilter === 'customer' && t.userType !== 'customer') return false;
      if (ticketFilter === 'seller' && t.userType !== 'seller') return false;
      if (ticketFilter === 'resolved' && t.status !== 'Resolved' && t.status !== 'Closed') {
        return false;
      }
      if (!q) return true;
      return (
        t.ticketNumber.toLowerCase().includes(q) ||
        t.subject.toLowerCase().includes(q) ||
        t.userName.toLowerCase().includes(q) ||
        (t.storeName || '').toLowerCase().includes(q) ||
        t.category.toLowerCase().includes(q)
      );
    });
  }, [supportTickets, ticketFilter, ticketSearch]);

  const activeTicket = useMemo(
    () =>
      supportTickets.find((t) => t.ticketId === selectedTicketId) ||
      filteredSupportTickets[0] ||
      null,
    [supportTickets, filteredSupportTickets, selectedTicketId]
  );

  useEffect(() => {
    if (mode === 'messages' && messagesSubTab === 'tickets' && !selectedTicketId && supportTickets[0]) {
      setSelectedTicketId(supportTickets[0].ticketId);
    }
  }, [mode, messagesSubTab, selectedTicketId, supportTickets]);

  useEffect(() => {
    if (mode !== 'messages' || messagesSubTab !== 'tickets' || !activeTicket) {
      setTicketMsgs([]);
      setTicketAiTranscript([]);
      return;
    }
    setLoadingTicketMsgs(true);
    const unsubMsgs = subscribeToSupportTicketMessages(
      activeTicket.ticketId,
      null,
      (list) => {
        setTicketMsgs(list);
        setLoadingTicketMsgs(false);
      },
      (err) => {
        setLoadingTicketMsgs(false);
        onNotify(formatUserFriendlyError(err), 'error');
      }
    );
    const unsubAiTranscript = activeTicket.conversationId
      ? subscribeToEscalatedAiMessagesAdmin(
          activeTicket.conversationId,
          true,
          setTicketAiTranscript
        )
      : () => {};

    if (activeTicket.unreadByAdmin) {
      void markSupportTicketReadByAdmin(activeTicket);
    }

    return () => {
      unsubMsgs();
      unsubAiTranscript();
    };
  }, [mode, messagesSubTab, activeTicket?.ticketId, activeTicket?.conversationId, activeTicket?.unreadByAdmin, onNotify]);

  useEffect(() => {
    if (mode !== 'messages' || messagesSubTab !== 'tickets') return;
    let active = true;
    setCfAiStatus('checking');
    void Promise.all([
      checkCloudFunctionAiAvailability(),
      readPlatformBackendConfig(),
    ]).then(([cf, cfg]) => {
      if (!active) return;
      setCfAiStatus(cf.deployed ? 'deployed' : 'missing');
      const savedUrl = cfg?.publicApiBaseUrl || '';
      setSavedApkBackendUrl(savedUrl);
      setApkBackendUrlInput(savedUrl);
    });
    return () => {
      active = false;
    };
  }, [mode, messagesSubTab]);

  const handleSendTicketAdminReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !ticketReplyDraft.trim() || sendingTicketReply) return;
    setSendingTicketReply(true);
    try {
      const res = await sendAdminTicketReply({
        ticket: activeTicket,
        adminUid,
        adminName: 'Bailen Food Hub Admin',
        replyText: ticketReplyDraft.trim(),
        nextStatus: 'Replied',
      });
      setTicketReplyDraft('');
      onNotify(
        res.deliveredToInbox
          ? `Replied to ${activeTicket.ticketNumber} and delivered to the user's Messages inbox.`
          : `Replied to ${activeTicket.ticketNumber}.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSendingTicketReply(false);
    }
  };

  const handleChangeTicketStatus = async (status: SupportTicketStatus) => {
    if (!activeTicket || updatingTicketStatus) return;
    setUpdatingTicketStatus(true);
    try {
      await updateSupportTicketStatusAdmin({
        ticket: activeTicket,
        status,
        adminUid,
        adminName: 'Bailen Food Hub Admin',
      });
      onNotify(`Ticket ${activeTicket.ticketNumber} updated to ${status}.`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setUpdatingTicketStatus(false);
    }
  };

  // Real-time moderation subscription to all partner store conversations for Admin
  useEffect(() => {
    if (mode !== 'messages' || messagesSubTab !== 'store_moderation') return;
    const unsub = subscribeToAllConversationsForAdmin(
      (list) => {
        setStoreConvs(list);
        setSelectedStoreConvId((prev) => prev || list[0]?.conversationId || null);
      },
      (err) => onNotify(formatUserFriendlyError(err), 'error')
    );
    return () => unsub();
  }, [mode, messagesSubTab, onNotify]);

  // Real-time messages for selected partner store conversation (Admin moderation)
  useEffect(() => {
    if (mode !== 'messages' || messagesSubTab !== 'store_moderation' || !selectedStoreConvId) {
      setStoreModerationMsgs([]);
      return;
    }
    setLoadingStoreModerationMsgs(true);
    const unsub = subscribeToConversationMessages(
      {
        conversationId: selectedStoreConvId,
        viewerRole: 'admin',
        viewerUid: adminUid,
      },
      (list) => {
        setStoreModerationMsgs(list);
        setLoadingStoreModerationMsgs(false);
      },
      (err) => {
        setLoadingStoreModerationMsgs(false);
        onNotify(formatUserFriendlyError(err), 'error');
      }
    );
    return () => unsub();
  }, [mode, messagesSubTab, selectedStoreConvId, adminUid, onNotify]);

  // Customer map for quick preference/profile lookup
  const customerMap = useMemo(
    () => new Map(customers.map((c) => [c.uid, c])),
    [customers]
  );

  // Conversations sorted with unread conversations prominently first
  const filteredConversations = useMemo(() => {
    const q = convSearch.trim().toLowerCase();
    return [...conversations]
      .filter((c) => {
        if (convFilter === 'unread' && c.unreadAdminCount <= 0) return false;
        if (convFilter === 'open' && c.conversationStatus !== 'open') return false;
        if (convFilter === 'resolved' && c.conversationStatus !== 'resolved') return false;
        if (q) {
          return (
            c.customerName.toLowerCase().includes(q) ||
            c.customerMobile.toLowerCase().includes(q) ||
            c.customerEmail.toLowerCase().includes(q)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (a.unreadAdminCount > 0 && b.unreadAdminCount === 0) return -1;
        if (a.unreadAdminCount === 0 && b.unreadAdminCount > 0) return 1;
        return getTimestampMs(b.lastMessageTimestamp) - getTimestampMs(a.lastMessageTimestamp);
      });
  }, [conversations, convFilter, convSearch]);

  const selectedConversation = useMemo(
    () => conversations.find((c) => c.customerId === selectedCustomerId) || null,
    [conversations, selectedCustomerId]
  );

  const selectedCustomerRecord = useMemo(
    () => (selectedCustomerId ? customerMap.get(selectedCustomerId) || null : null),
    [customerMap, selectedCustomerId]
  );

  // Subscribe to selected customer's real-time message thread
  useEffect(() => {
    if (mode !== 'messages' || !selectedCustomerId) {
      setThreadMessages([]);
      return;
    }

    setLoadingThread(true);
    const q = query(
      getMessagesCollectionRef(),
      where('customerId', '==', selectedCustomerId),
      limit(150)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CustomerMessage)
          .sort((a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp));
        setThreadMessages(list);
        setLoadingThread(false);
      },
      (err) => {
        setLoadingThread(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'CUSTOMER_MESSAGES');
        } catch (wrapped) {
          onNotify(formatUserFriendlyError(wrapped), 'error');
        }
      }
    );

    return () => unsub();
  }, [mode, selectedCustomerId, onNotify]);

  // Auto-scroll admin chat thread
  useEffect(() => {
    threadBottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [threadMessages.length]);

  // Auto-mark customer's messages read when Admin opens the thread
  useEffect(() => {
    if (mode !== 'messages' || !selectedCustomerId) return;
    const hasUnreadCustomerMsgs = threadMessages.some(
      (m) => m.senderRole === 'customer' && m.readStatus === 'unread'
    );
    const hasUnreadCounter = Boolean(
      selectedConversation && selectedConversation.unreadAdminCount > 0
    );
    if (!hasUnreadCustomerMsgs && !hasUnreadCounter) return;

    void markConversationReadByAdmin(
      selectedCustomerId,
      threadMessages,
      hasUnreadCounter
    ).catch((err) => {
      console.warn('Admin read receipt sync note:', err);
    });
  }, [mode, selectedCustomerId, threadMessages, selectedConversation]);

  const handleSendAdminReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomerId || !replyDraft.trim() || sendingReply) return;

    const targetName =
      selectedConversation?.customerName || selectedCustomerRecord?.displayName || 'Customer';
    const targetMobile =
      selectedConversation?.customerMobile || selectedCustomerRecord?.mobileNumber || '';
    const targetEmail =
      selectedConversation?.customerEmail ||
      selectedCustomerRecord?.email ||
      'customer@bailenfoodhub.app';

    setSendingReply(true);
    try {
      await sendAdminReplyOrAnnouncement({
        adminUid,
        customerId: selectedCustomerId,
        customerName: targetName,
        customerMobile: targetMobile,
        customerEmail: targetEmail,
        messageText: replyDraft,
        messageCategory: replyCategory,
        existingConversation: selectedConversation,
        customerAllowsMessageNotifications:
          selectedCustomerRecord?.preferences.messageNotifications !== false,
      });
      setReplyDraft('');
      setReplyCategory('general');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSendingReply(false);
    }
  };

  // Promotion Banner File Upload
  const handleBannerFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      onNotify('Banner image must be 3 MB or smaller (JPG, PNG, or WebP).', 'error');
      return;
    }

    setUploadingBanner(true);
    try {
      if (isNativeBundledApp()) {
        const fsUrl = await uploadMenuDishPhoto(file);
        setPromoForm((f) => ({ ...f, imageUrl: fsUrl }));
        onNotify('Promotional banner uploaded successfully.');
        return;
      }

      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('Failed to read image file.'));
        reader.readAsDataURL(file);
      });

      const res = await apiRequest<{ imageUrl: string }>('/api/admin/promotions/upload-banner', {
        method: 'POST',
        requireAuth: true,
        body: { dataUrl },
      });

      setPromoForm((f) => ({ ...f, imageUrl: res.imageUrl }));
      onNotify('Promotional banner uploaded successfully.');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setUploadingBanner(false);
      e.target.value = '';
    }
  };

  const resetPromoForm = () => {
    setEditingPromo(null);
    setSendPromoOnSave(true);
    setPromoForm({
      title: '',
      description: '',
      imageUrl: '',
      startDate: getTodayIso(),
      expirationDate: getDefaultExpiryIso(),
      scheduledAt: '',
      targetAudience: 'all',
      targetCustomerIds: [],
      isActive: true,
    });
  };

  const handleSavePromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    if (savingPromo) return;
    setSavingPromo(true);
    try {
      const savedPromotionId = await savePromotion({
        promotionId: editingPromo?.promotionId,
        ...promoForm,
        sentCount: editingPromo?.sentCount ?? 0,
        lastSentAtMs: editingPromo?.lastSentAtMs ?? 0,
      });

      const shouldNotifyNow = sendPromoOnSave && promoForm.isActive;
      if (shouldNotifyNow) {
        const latestCustomers = await loadCustomers();
        const promoPayload: Promotion = {
          promotionId: savedPromotionId,
          title: promoForm.title.trim(),
          description: promoForm.description.trim(),
          imageUrl: promoForm.imageUrl.trim(),
          startDate: promoForm.startDate,
          expirationDate: promoForm.expirationDate,
          scheduledAt: promoForm.scheduledAt,
          targetAudience: promoForm.targetAudience,
          targetCustomerIds: promoForm.targetCustomerIds,
          isActive: promoForm.isActive,
          sentCount: editingPromo?.sentCount ?? 0,
          lastSentAtMs: editingPromo?.lastSentAtMs ?? 0,
          createdAt: editingPromo?.createdAt ?? null,
          updatedAt: null,
        };
        const result = await dispatchPromotionCampaign({
          promotion: promoPayload,
          eligibleCustomers: latestCustomers.filter((c) => !c.isAdmin),
          adminPreviewUid: adminUid,
        });
        onNotify(
          `Saved & sent "${promoForm.title}" to ${result.inboxDeliveredCount} customer inbox(es) (${result.pushSentCount} push delivered, ${result.skippedOptOutCount} opted out).`
        );
      } else {
        onNotify(
          editingPromo
            ? `Updated promotion "${promoForm.title}".`
            : `Saved promotion "${promoForm.title}". Click "Send Notification Now" when ready.`
        );
      }
      resetPromoForm();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingPromo(false);
    }
  };

  const handleDispatchPromotion = async (promo: Promotion) => {
    if (busyPromoId) return;
    setBusyPromoId(promo.promotionId);
    try {
      const latestCustomers = await loadCustomers();
      const result = await dispatchPromotionCampaign({
        promotion: promo,
        eligibleCustomers: latestCustomers.filter((c) => !c.isAdmin),
        adminPreviewUid: adminUid,
      });
      onNotify(
        `Sent "${promo.title}" to ${result.inboxDeliveredCount} customer inbox(es) (${result.pushSentCount} push delivered, ${result.skippedOptOutCount} opted out).`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyPromoId(null);
    }
  };

  const handleTogglePromo = async (promo: Promotion) => {
    if (busyPromoId) return;
    setBusyPromoId(promo.promotionId);
    try {
      await togglePromotionActive(promo.promotionId, !promo.isActive);
      onNotify(
        `"${promo.title}" ${!promo.isActive ? 'activated' : 'deactivated'}.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyPromoId(null);
    }
  };

  const handleDeletePromo = async (promo: Promotion) => {
    if (busyPromoId) return;
    setBusyPromoId(promo.promotionId);
    try {
      await deletePromotion(promo.promotionId);
      if (editingPromo?.promotionId === promo.promotionId) {
        resetPromoForm();
      }
      onNotify(`Deleted promotion "${promo.title}".`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyPromoId(null);
    }
  };

  const handleSendAnnouncement = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sendingAnnouncement) return;
    setSendingAnnouncement(true);
    try {
      const latestCustomers = await loadCustomers();
      const result = await sendCustomerAnnouncement({
        ...announcementForm,
        customers: latestCustomers.filter((c) => !c.isAdmin),
        adminPreviewUid: adminUid,
      });
      onNotify(
        `Announcement published and delivered to ${result.inboxDeliveredCount} customer inbox(es) (${result.pushSentCount} push delivered, ${result.skippedOptOutCount} opted out).`
      );
      setAnnouncementForm({
        title: '',
        message: '',
        targetAudience: 'all',
        targetCustomerIds: [],
      });
      void loadHistory();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSendingAnnouncement(false);
    }
  };

  const handleDeleteAnnouncement = async (ann: StoreAnnouncement) => {
    if (busyAnnouncementId) return;
    setBusyAnnouncementId(ann.announcementId);
    try {
      await deleteStoreAnnouncement(ann.announcementId);
      onNotify(`Removed announcement "${ann.title}".`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyAnnouncementId(null);
    }
  };

  const handleEnableAdminDevicePush = async () => {
    if (enablingAdminPush) return;
    setEnablingAdminPush(true);
    try {
      const res = await registerDeviceForPush('admin');
      onNotify(res.message, res.status === 'enabled' ? 'success' : 'error');
    } finally {
      setEnablingAdminPush(false);
    }
  };

  const nonAdminCustomers = useMemo(
    () => customers.filter((c) => !c.isAdmin),
    [customers]
  );

  const unreadConvCount = useMemo(
    () => conversations.filter((c) => c.unreadAdminCount > 0).length,
    [conversations]
  );

  const toggleTargetCustomer = (
    uid: string,
    currentList: string[],
    setter: (next: string[]) => void
  ) => {
    if (currentList.includes(uid)) {
      setter(currentList.filter((id) => id !== uid));
    } else if (currentList.length < FIELD_LIMITS.maxTargetCustomers) {
      setter([...currentList, uid]);
    }
  };

  // ================= MODE 1: ADMIN MESSAGING DASHBOARD =================
  if (mode === 'messages') {
    const filteredNewChatCustomers = nonAdminCustomers.filter((c) => {
      const q = newChatSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.mobileNumber.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });

    const filteredSellerConvs = sellerConversations
      .filter((c) => {
        if (sellerConvFilter === 'unread' && c.unreadAdminCount <= 0) return false;
        if (sellerConvFilter === 'open' && c.status !== 'open') return false;
        if (sellerConvFilter === 'resolved' && c.status !== 'resolved') return false;
        const q = sellerConvSearch.trim().toLowerCase();
        if (!q) return true;
        return (
          c.storeName.toLowerCase().includes(q) ||
          c.sellerName.toLowerCase().includes(q) ||
          c.lastMessage.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.unreadAdminCount > 0 && b.unreadAdminCount === 0) return -1;
        if (a.unreadAdminCount === 0 && b.unreadAdminCount > 0) return 1;
        return (b.lastMessageAtMs || getTimestampMs(b.lastMessageAt)) - (a.lastMessageAtMs || getTimestampMs(a.lastMessageAt));
      });
    const totalUnreadSellerConvs = sellerConversations.reduce(
      (sum, c) => sum + (c.unreadAdminCount || 0),
      0
    );

    const filteredStoreConvs = storeConvs.filter((c) => {
      const q = storeConvSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        c.storeName.toLowerCase().includes(q) ||
        c.customerName.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q)
      );
    });
    const selectedStoreConv =
      storeConvs.find((c) => c.conversationId === selectedStoreConvId) ||
      filteredStoreConvs[0] ||
      null;

    return (
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold text-zinc-900">
              Admin Messaging Center
            </h1>
            <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">
              Reply directly to customer inquiries, partner seller support threads, and inspect store chats across Bailen.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-xl border border-zinc-200 bg-white p-1 gap-1">
              <button
                type="button"
                onClick={() => setMessagesSubTab('support')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  messagesSubTab === 'support'
                    ? 'bg-[#141416] text-white'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Customer Conversations</span>
              </button>
              <button
                type="button"
                onClick={() => setMessagesSubTab('seller_messages')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  messagesSubTab === 'seller_messages'
                    ? 'bg-[#991B1B] text-white'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <Store className="w-3.5 h-3.5" />
                <span>Seller Conversations</span>
                {totalUnreadSellerConvs > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {totalUnreadSellerConvs > 99 ? '99+' : totalUnreadSellerConvs}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setMessagesSubTab('store_moderation')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  messagesSubTab === 'store_moderation'
                    ? 'bg-[#141416] text-white'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>Partner Store Chats</span>
              </button>
              <button
                type="button"
                onClick={() => setMessagesSubTab('tickets')}
                className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  messagesSubTab === 'tickets'
                    ? 'bg-[#991B1B] text-white'
                    : 'text-zinc-600 hover:text-zinc-900'
                }`}
              >
                <Ticket className="w-3.5 h-3.5" />
                <span>Support Tickets</span>
                {totalUnreadTickets > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {totalUnreadTickets > 99 ? '99+' : totalUnreadTickets}
                  </span>
                )}
              </button>
            </div>

            {messagesSubTab === 'support' && (
              <button
                type="button"
                onClick={() => setShowNewChatPicker((v) => !v)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5 whitespace-nowrap"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Message Customer</span>
              </button>
            )}
          </div>
        </div>

        {/* SELLER <-> ADMIN DIRECT CONVERSATIONS */}
        {messagesSubTab === 'seller_messages' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[620px]">
            <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-2xl flex flex-col overflow-hidden">
              <div className="p-3 border-b border-zinc-200 bg-zinc-50 space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={sellerConvSearch}
                    onChange={(e) => setSellerConvSearch(e.target.value)}
                    placeholder="Search store or seller name..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-zinc-200 bg-white text-xs text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(['all', 'unread', 'open', 'resolved'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setSellerConvFilter(f)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize whitespace-nowrap ${
                        sellerConvFilter === f
                          ? 'bg-[#991B1B] text-white'
                          : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
                {filteredSellerConvs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">
                    No partner store messages match this view yet.
                  </div>
                ) : (
                  filteredSellerConvs.map((conv) => {
                    const isSelected =
                      activeSellerConversation?.conversationId === conv.conversationId;
                    return (
                      <button
                        key={conv.conversationId}
                        type="button"
                        onClick={() => setSelectedSellerConvId(conv.conversationId)}
                        className={`w-full text-left p-3.5 transition-colors border-l-4 ${
                          isSelected
                            ? 'bg-red-50/70 border-l-[#991B1B]'
                            : conv.unreadAdminCount > 0
                              ? 'bg-amber-50/40 hover:bg-amber-50/70 border-l-amber-500'
                              : 'hover:bg-zinc-50 border-l-transparent'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-zinc-900 truncate">
                            {conv.storeName}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {conv.unreadAdminCount > 0 && (
                              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                                {conv.unreadAdminCount}
                              </span>
                            )}
                            <span className="text-[10px] text-zinc-400">
                              {formatDateTime(conv.lastMessageAt || conv.updatedAt)}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] font-medium text-zinc-600 truncate mt-0.5">
                          Seller: {conv.sellerName}
                        </p>
                        <p className="text-xs text-zinc-500 truncate mt-0.5">
                          {conv.lastMessageSenderRole === 'admin' ? 'You: ' : ''}
                          {conv.lastMessage}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="lg:col-span-8 bg-white border border-zinc-200 rounded-2xl flex flex-col overflow-hidden">
              {!activeSellerConversation ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-zinc-500 space-y-2">
                  <Store className="w-8 h-8 text-zinc-300" />
                  <p>Select a partner store conversation to read or reply directly.</p>
                </div>
              ) : (
                <>
                  <div className="px-4 py-3 border-b border-zinc-200 bg-[#141416] text-white flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold truncate">
                        {activeSellerConversation.storeName}
                      </h2>
                      <p className="text-[11px] text-zinc-400 truncate">
                        Seller: {activeSellerConversation.sellerName}
                        {activeSellerConversation.sellerEmail
                          ? ` · ${activeSellerConversation.sellerEmail}`
                          : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        const nextStatus =
                          activeSellerConversation.status === 'resolved' ? 'open' : 'resolved';
                        void setSellerAdminConversationStatus(
                          activeSellerConversation.conversationId,
                          nextStatus
                        ).catch((err) => onNotify(formatUserFriendlyError(err), 'error'));
                      }}
                      className={`min-h-[34px] px-3 py-1 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                        activeSellerConversation.status === 'resolved'
                          ? 'bg-emerald-600/20 text-emerald-300 hover:bg-emerald-600/30'
                          : 'bg-white/10 text-zinc-200 hover:bg-white/20'
                      }`}
                    >
                      {activeSellerConversation.status === 'resolved' ? 'Resolved (Reopen)' : 'Mark Resolved'}
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFAFA]">
                    {loadingSellerMsgs ? (
                      <p className="text-xs text-zinc-500 text-center py-8">
                        Loading seller conversation...
                      </p>
                    ) : sellerMsgs.length === 0 ? (
                      <p className="text-xs text-zinc-500 text-center py-8">
                        No messages recorded in this partner store thread yet.
                      </p>
                    ) : (
                      sellerMsgs.map((msg) => {
                        const isAdminMsg = msg.senderRole === 'admin';
                        return (
                          <div
                            key={msg.messageId}
                            className={`flex ${isAdminMsg ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 space-y-1 border ${
                                isAdminMsg
                                  ? 'bg-[#991B1B] text-white border-[#991B1B]'
                                  : 'bg-white text-zinc-900 border-zinc-200'
                              }`}
                            >
                              <div
                                className={`text-[10px] font-bold uppercase tracking-wide ${
                                  isAdminMsg ? 'text-amber-200' : 'text-zinc-500'
                                }`}
                              >
                                {isAdminMsg ? 'Admin' : `${msg.sellerName} (${msg.storeName})`}
                              </div>
                              <p className="text-sm whitespace-pre-wrap break-words">
                                {msg.messageText}
                              </p>
                              <div
                                className={`text-[10px] flex items-center justify-end gap-1.5 ${
                                  isAdminMsg ? 'text-red-100/80' : 'text-zinc-400'
                                }`}
                              >
                                <span>{formatDateTime(msg.createdAt)}</span>
                                {isAdminMsg && (
                                  <span>· {msg.readStatus === 'read' ? 'Seen' : 'Sent'}</span>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                    <div ref={sellerThreadBottomRef} />
                  </div>

                  <form
                    onSubmit={handleSendSellerReply}
                    className="p-3.5 bg-white border-t border-zinc-200 flex items-center gap-2 shrink-0"
                  >
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.messageText}
                      value={sellerReplyDraft}
                      onChange={(e) => setSellerReplyDraft(e.target.value)}
                      placeholder={`Reply to ${activeSellerConversation.storeName}...`}
                      className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:outline-none focus:bg-white focus:border-[#991B1B]"
                    />
                    <button
                      type="submit"
                      disabled={sendingSellerReply || !sellerReplyDraft.trim()}
                      className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 flex items-center gap-1.5 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                      <span>{sendingSellerReply ? 'Sending...' : 'Send'}</span>
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
        ) : messagesSubTab === 'store_moderation' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[620px]">
            <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-2xl flex flex-col overflow-hidden">
              <div className="p-3 border-b border-zinc-200 bg-zinc-50 space-y-2">
                <div className="flex items-center justify-between text-xs font-semibold text-zinc-700">
                  <span className="inline-flex items-center gap-1.5">
                    <Store className="w-3.5 h-3.5 text-[#991B1B]" />
                    Store Conversations ({storeConvs.length})
                  </span>
                  <span className="text-[11px] text-zinc-500">Moderation View</span>
                </div>
                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={storeConvSearch}
                    onChange={(e) => setStoreConvSearch(e.target.value)}
                    placeholder="Filter by store or customer..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-zinc-200 bg-white text-xs text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                  />
                </div>
              </div>
              <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
                {filteredStoreConvs.length === 0 ? (
                  <div className="p-8 text-center text-xs text-zinc-500">
                    No customer-to-seller conversations found yet.
                  </div>
                ) : (
                  filteredStoreConvs.map((conv) => (
                    <button
                      key={conv.conversationId}
                      type="button"
                      onClick={() => setSelectedStoreConvId(conv.conversationId)}
                      className={`w-full text-left p-3.5 transition-colors ${
                        selectedStoreConv?.conversationId === conv.conversationId
                          ? 'bg-red-50/70 border-l-4 border-l-[#991B1B]'
                          : 'hover:bg-zinc-50 border-l-4 border-l-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-zinc-900 truncate">
                          {conv.storeName}
                        </span>
                        <span className="text-[10px] text-zinc-400 shrink-0">
                          {formatDateTime(conv.lastMessageAt || conv.updatedAt)}
                        </span>
                      </div>
                      <p className="text-[11px] font-medium text-[#991B1B] truncate mt-0.5">
                        Customer: {conv.customerName}
                      </p>
                      <p className="text-xs text-zinc-500 truncate mt-0.5">{conv.lastMessage}</p>
                    </button>
                  ))
                )}
              </div>
            </div>

            <div className="lg:col-span-8 bg-white border border-zinc-200 rounded-2xl flex flex-col overflow-hidden">
              {!selectedStoreConv ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-xs text-zinc-500 space-y-2">
                  <ShieldCheck className="w-8 h-8 text-zinc-300" />
                  <p>Select any customer-to-seller conversation to inspect messages.</p>
                </div>
              ) : (
                <>
                  <div className="px-4 py-3 border-b border-zinc-200 bg-[#141416] text-white flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <h2 className="text-sm font-bold truncate">
                        {selectedStoreConv.customerName} ↔ {selectedStoreConv.storeName}
                      </h2>
                      <p className="text-[11px] text-zinc-400 truncate">
                        Read-only moderation view · Real-time Firestore transcript
                      </p>
                    </div>
                    <span className="px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 text-[10px] font-bold uppercase tracking-wider shrink-0">
                      Moderation
                    </span>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFAFA]">
                    {loadingStoreModerationMsgs ? (
                      <p className="text-xs text-zinc-500 text-center py-8">
                        Loading conversation transcript...
                      </p>
                    ) : storeModerationMsgs.length === 0 ? (
                      <p className="text-xs text-zinc-500 text-center py-8">
                        No messages recorded in this thread yet.
                      </p>
                    ) : (
                      storeModerationMsgs.map((msg) => {
                        const isSeller = msg.senderRole === 'seller';
                        return (
                          <div
                            key={msg.messageId}
                            className={`flex ${isSeller ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 space-y-1 border ${
                                isSeller
                                  ? 'bg-[#991B1B] text-white border-[#991B1B]'
                                  : 'bg-white text-zinc-900 border-zinc-200'
                              }`}
                            >
                              <div
                                className={`text-[10px] font-bold uppercase tracking-wide ${
                                  isSeller ? 'text-amber-200' : 'text-zinc-500'
                                }`}
                              >
                                {isSeller ? `Seller · ${msg.senderName}` : `Customer · ${msg.senderName}`}
                              </div>
                              <p className="text-sm whitespace-pre-wrap break-words">
                                {msg.content}
                              </p>
                              <div
                                className={`text-[10px] flex items-center justify-end gap-1.5 ${
                                  isSeller ? 'text-red-100/80' : 'text-zinc-400'
                                }`}
                              >
                                <span>{formatDateTime(msg.createdAt)}</span>
                                <span>· {msg.isRead ? 'Read' : msg.deliveryStatus}</span>
                              </div>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        ) : messagesSubTab === 'tickets' ? (
          <div className="space-y-4">
            {/* Android APK AI Connection Status & Published Server URL */}
            <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#991B1B]" />
                  <div>
                    <h3 className="text-xs sm:text-sm font-bold text-zinc-900">
                      Bailen AI Assistant · Mobile APK Connection
                    </h3>
                    <p className="text-[11px] text-zinc-500">
                      The website uses your live server automatically. Android APKs connect via either your published site URL or the Firebase Cloud Function.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-semibold">
                  <span
                    className={`px-2 py-0.5 rounded-md border ${
                      cfAiStatus === 'deployed'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : cfAiStatus === 'missing'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                    }`}
                  >
                    {cfAiStatus === 'deployed'
                      ? 'Cloud Function: Live'
                      : cfAiStatus === 'missing'
                      ? 'Cloud Function: Not Deployed'
                      : 'Checking Cloud Function...'}
                  </span>
                  {savedApkBackendUrl && (
                    <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200">
                      APK URL: Connected
                    </span>
                  )}
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <input
                  type="url"
                  value={apkBackendUrlInput}
                  onChange={(e) => setApkBackendUrlInput(e.target.value)}
                  placeholder="https://your-published-site.run.app (avoid ais-dev / ais-pre preview links)"
                  className="flex-1 min-h-[40px] px-3 py-1.5 rounded-xl border border-zinc-300 bg-zinc-50 text-xs text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                />
                <button
                  type="button"
                  disabled={savingApkBackendUrl}
                  onClick={async () => {
                    setSavingApkBackendUrl(true);
                    try {
                      const trimmed = apkBackendUrlInput.trim();
                      if (!trimmed) {
                        await savePublicBackendUrlAdmin(adminUid, '');
                        setSavedApkBackendUrl('');
                        onNotify('Cleared saved Android APK server URL.', 'success');
                        return;
                      }
                      const health = await checkRemoteServerAiHealth(trimmed);
                      if (!health.reachable || !health.aiConfigured) {
                        onNotify(
                          health.error || 'Could not verify /api/ai/health on that URL.',
                          'error'
                        );
                        return;
                      }
                      const saved = await savePublicBackendUrlAdmin(adminUid, health.normalizedUrl);
                      setSavedApkBackendUrl(saved);
                      setApkBackendUrlInput(saved);
                      onNotify(
                        'Verified & saved! Android APKs will now connect to Bailen AI Assistant automatically.',
                        'success'
                      );
                    } catch (err) {
                      onNotify(formatUserFriendlyError(err), 'error');
                    } finally {
                      setSavingApkBackendUrl(false);
                    }
                  }}
                  className="min-h-[40px] px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  {savingApkBackendUrl ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>Test &amp; Save for APKs</span>
                </button>
                <button
                  type="button"
                  disabled={savingApkBackendUrl}
                  onClick={async () => {
                    setCfAiStatus('checking');
                    const [cf, cfg] = await Promise.all([
                      checkCloudFunctionAiAvailability(),
                      readPlatformBackendConfig(),
                    ]);
                    setCfAiStatus(cf.deployed ? 'deployed' : 'missing');
                    if (cfg?.publicApiBaseUrl) {
                      setSavedApkBackendUrl(cfg.publicApiBaseUrl);
                      setApkBackendUrlInput(cfg.publicApiBaseUrl);
                    }
                  }}
                  className="min-h-[40px] px-3 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-100 text-zinc-700 text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Recheck</span>
                </button>
              </div>
            </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[620px]">
            {/* Left Pane: Escalated AI Support Tickets List */}
            <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-2xl flex flex-col overflow-hidden h-[520px] lg:h-[680px]">
              <div className="p-3 border-b border-zinc-200 bg-zinc-50 space-y-2.5">
                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={ticketSearch}
                    onChange={(e) => setTicketSearch(e.target.value)}
                    placeholder="Search ticket #, subject, user..."
                    className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-xl border border-zinc-200 bg-white text-xs text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                  {(['all', 'unread', 'customer', 'seller', 'resolved'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setTicketFilter(f)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize whitespace-nowrap ${
                        ticketFilter === f
                          ? 'bg-[#991B1B] text-white'
                          : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-100'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
                {filteredSupportTickets.length === 0 ? (
                  <div className="p-8 text-center space-y-2 text-xs text-zinc-500">
                    <Ticket className="w-8 h-8 text-zinc-300 mx-auto" />
                    <p className="font-semibold text-zinc-700">No support tickets found</p>
                    <p>
                      Tickets escalated from Customer or Seller Bailen AI Assistant chats appear here in real time.
                    </p>
                  </div>
                ) : (
                  filteredSupportTickets.map((tkt) => {
                    const isSelected = activeTicket?.ticketId === tkt.ticketId;
                    return (
                      <button
                        key={tkt.ticketId}
                        type="button"
                        onClick={() => setSelectedTicketId(tkt.ticketId)}
                        className={`w-full text-left p-3.5 transition-colors border-l-4 ${
                          isSelected
                            ? 'bg-red-50/70 border-l-[#991B1B]'
                            : tkt.unreadByAdmin
                            ? 'bg-amber-50/40 hover:bg-amber-50/70 border-l-amber-500'
                            : 'hover:bg-zinc-50 border-l-transparent'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold font-mono-num text-[#991B1B]">
                            {tkt.ticketNumber}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                tkt.status === 'Resolved' || tkt.status === 'Closed'
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : tkt.status === 'Replied'
                                  ? 'bg-sky-50 text-sky-700'
                                  : 'bg-amber-50 text-amber-800'
                              }`}
                            >
                              {tkt.status}
                            </span>
                            {tkt.unreadByAdmin && (
                              <span className="w-2 h-2 rounded-full bg-[#991B1B]" />
                            )}
                          </div>
                        </div>
                        <p className="text-xs font-bold text-zinc-900 truncate mt-1">
                          {tkt.subject}
                        </p>
                        <p className="text-[11px] text-zinc-600 truncate mt-0.5">
                          {tkt.userType === 'seller'
                            ? `Seller · ${tkt.storeName || tkt.userName}`
                            : `Customer · ${tkt.userName}`}
                        </p>
                        <p className="text-xs text-zinc-500 truncate mt-0.5">
                          {tkt.lastMessagePreview}
                        </p>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            {/* Right Pane: Support Ticket Thread, Escalated AI Context & Reply */}
            <div className="lg:col-span-8 bg-white border border-zinc-200 rounded-2xl flex flex-col overflow-hidden h-[620px] lg:h-[680px]">
              {!activeTicket ? (
                <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2.5 text-zinc-500">
                  <Ticket className="w-10 h-10 text-zinc-300" />
                  <p className="font-display text-lg font-bold text-zinc-900">
                    Select a Support Ticket
                  </p>
                  <p className="text-xs max-w-sm">
                    Review customer or seller issues escalated from Bailen AI Assistant and reply directly into their Messages inbox.
                  </p>
                </div>
              ) : (
                <>
                  {/* Ticket Header */}
                  <div className="px-4 py-3.5 border-b border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-bold font-mono-num text-[#991B1B]">
                          {activeTicket.ticketNumber}
                        </span>
                        <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-zinc-200 text-zinc-800 capitalize">
                          {activeTicket.userType}
                        </span>
                        <span className="text-[11px] text-zinc-500">
                          {activeTicket.category}
                        </span>
                      </div>
                      <h2 className="text-sm sm:text-base font-bold text-zinc-900 mt-0.5">
                        {activeTicket.subject}
                      </h2>
                      <p className="text-xs text-zinc-500 truncate">
                        {activeTicket.userName}
                        {activeTicket.storeName ? ` · Store: ${activeTicket.storeName}` : ''}
                        {activeTicket.userEmail ? ` · ${activeTicket.userEmail}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center gap-2">
                      <select
                        value={activeTicket.status}
                        disabled={updatingTicketStatus}
                        onChange={(e) =>
                          void handleChangeTicketStatus(e.target.value as SupportTicketStatus)
                        }
                        aria-label="Update ticket status"
                        className="min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-300 bg-white text-xs font-semibold text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                      >
                        {(['New', 'Pending', 'In Progress', 'Replied', 'Resolved', 'Closed'] as SupportTicketStatus[]).map(
                          (s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          )
                        )}
                      </select>
                    </div>
                  </div>

                  {/* Escalated Issue Summary & AI Conversation Context */}
                  <div className="px-4 py-3 border-b border-zinc-200 bg-amber-50/50 space-y-2 max-h-48 overflow-y-auto shrink-0">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-600">
                      Escalated Issue &amp; Bailen AI Context
                    </p>
                    {ticketAiTranscript.length > 0 ? (
                      <div className="space-y-1.5">
                        <p className="text-xs text-zinc-800 whitespace-pre-wrap bg-white border border-zinc-200 rounded-xl p-2.5">
                          {activeTicket.description.split('\n\n--- AI Conversation Transcript ---')[0]}
                        </p>
                        <div className="space-y-1 pl-2 border-l-2 border-amber-300">
                          {ticketAiTranscript
                            .filter((m) => m.sender !== 'system')
                            .slice(-8)
                            .map((m) => (
                              <p key={m.messageId} className="text-[11px] text-zinc-700 leading-snug">
                                <strong className="text-zinc-900">
                                  {m.sender === 'user' ? activeTicket.userName : 'Bailen AI'}:
                                </strong>{' '}
                                {m.text}
                              </p>
                            ))}
                        </div>
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-800 whitespace-pre-wrap bg-white border border-zinc-200 rounded-xl p-2.5 leading-relaxed">
                        {activeTicket.description}
                      </p>
                    )}
                  </div>

                  {/* Ticket Messages Thread */}
                  <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFAFA]">
                    {loadingTicketMsgs ? (
                      <p className="text-xs text-zinc-500 text-center py-8">
                        Loading ticket messages...
                      </p>
                    ) : ticketMsgs.length === 0 ? (
                      <p className="text-xs text-zinc-500 text-center py-8">
                        No follow-up messages yet. Reply below to send directly to this user&apos;s Messages inbox.
                      </p>
                    ) : (
                      ticketMsgs.map((tm) => {
                        const isAdminMsg = tm.senderRole === 'admin';
                        return (
                          <div
                            key={tm.messageId}
                            className={`flex ${isAdminMsg ? 'justify-end' : 'justify-start'}`}
                          >
                            <div
                              className={`max-w-[82%] rounded-2xl px-4 py-2.5 space-y-1 border ${
                                isAdminMsg
                                  ? 'bg-[#141416] text-white border-[#141416] rounded-br-sm'
                                  : 'bg-white text-zinc-900 border-zinc-200 rounded-bl-sm'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-3 text-[10px] opacity-75">
                                <span className="font-bold">
                                  {isAdminMsg
                                    ? tm.senderName || 'Bailen Admin'
                                    : `${tm.senderName} (${tm.senderRole})`}
                                </span>
                                <span>{formatDateTime(tm.createdAt || tm.createdAtMs)}</span>
                              </div>
                              <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">
                                {tm.text}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>

                  {/* Admin Ticket Reply Composer (Also delivers directly to User Messages Inbox) */}
                  <form
                    onSubmit={handleSendTicketAdminReply}
                    className="p-3.5 bg-white border-t border-zinc-200 flex items-center gap-2 shrink-0"
                  >
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.messageText}
                      value={ticketReplyDraft}
                      onChange={(e) => setTicketReplyDraft(e.target.value)}
                      placeholder={`Reply to ${activeTicket.userName} (also sends to their Messages inbox)...`}
                      className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:outline-none focus:bg-white focus:border-[#991B1B]"
                    />
                    <button
                      type="submit"
                      disabled={sendingTicketReply || !ticketReplyDraft.trim()}
                      className="min-h-[44px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 flex items-center gap-1.5 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                      <span>{sendingTicketReply ? 'Sending...' : 'Reply & Deliver'}</span>
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>
          </div>
        ) : (
        <>

        {/* Optional Customer Directory Picker to initiate direct message / announcement */}
        {showNewChatPicker && (
          <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-zinc-900">
                Select a Customer to Message or Send Individual Announcement
              </p>
              <button
                type="button"
                onClick={() => setShowNewChatPicker(false)}
                className="p-1.5 text-zinc-500 hover:bg-zinc-100 rounded-lg"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <input
              type="search"
              value={newChatSearch}
              onChange={(e) => setNewChatSearch(e.target.value)}
              placeholder="Search customer by name, mobile number, or email..."
              className="w-full min-h-[40px] px-3.5 py-2 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
            />
            <div className="max-h-48 overflow-y-auto divide-y divide-zinc-100">
              {loadingCustomers ? (
                <p className="text-xs text-zinc-500 py-3">Loading customer directory...</p>
              ) : filteredNewChatCustomers.length === 0 ? (
                <p className="text-xs text-zinc-500 py-3">
                  No registered customers match your search yet.
                </p>
              ) : (
                filteredNewChatCustomers.map((c) => (
                  <button
                    key={c.uid}
                    type="button"
                    onClick={() => {
                      setSelectedCustomerId(c.uid);
                      setShowNewChatPicker(false);
                    }}
                    className="w-full text-left py-2.5 px-2 hover:bg-zinc-50 rounded-lg flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-zinc-900 truncate">
                        {c.displayName}
                      </p>
                      <p className="text-xs text-zinc-500 truncate">
                        {c.mobileNumber || 'No mobile'} · {c.email}
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-[#991B1B] shrink-0">Open Chat</span>
                  </button>
                ))
              )}
            </div>
          </div>
        )}

        {/* Split-Pane Messaging Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Left Pane: Conversations List */}
          <div className="lg:col-span-4 bg-white border border-zinc-200 rounded-2xl overflow-hidden flex flex-col max-h-[680px]">
            <div className="p-3.5 border-b border-zinc-200 space-y-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={convSearch}
                  onChange={(e) => setConvSearch(e.target.value)}
                  placeholder="Search name or mobile..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-xs sm:text-sm focus:outline-none focus:bg-white focus:border-[#991B1B]"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto">
                {(
                  [
                    ['all', `All (${conversations.length})`],
                    ['unread', `Unread (${unreadConvCount})`],
                    ['open', 'Open'],
                    ['resolved', 'Resolved'],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setConvFilter(key)}
                    className={`min-h-[32px] px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      convFilter === key
                        ? key === 'unread'
                          ? 'bg-[#991B1B] text-white'
                          : 'bg-[#141416] text-white'
                        : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
              {filteredConversations.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <MessageSquare className="w-8 h-8 text-zinc-300 mx-auto" />
                  <p className="text-sm font-semibold text-zinc-700">No conversations found</p>
                  <p className="text-xs text-zinc-500">
                    Customer messages will appear here immediately in real time.
                  </p>
                </div>
              ) : (
                filteredConversations.map((conv) => {
                  const isSelected = conv.customerId === selectedCustomerId;
                  const isUnread = conv.unreadAdminCount > 0;
                  return (
                    <button
                      key={conv.conversationId}
                      type="button"
                      onClick={() => setSelectedCustomerId(conv.customerId)}
                      className={`w-full text-left p-3.5 transition-colors flex items-start justify-between gap-2.5 ${
                        isSelected
                          ? 'bg-red-50/70 border-l-4 border-[#991B1B]'
                          : isUnread
                          ? 'bg-amber-50/40 hover:bg-amber-50/70'
                          : 'hover:bg-zinc-50'
                      }`}
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          <p
                            className={`text-sm truncate ${
                              isUnread ? 'font-bold text-zinc-950' : 'font-semibold text-zinc-800'
                            }`}
                          >
                            {conv.customerName}
                          </p>
                          {conv.conversationStatus === 'resolved' && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-500 font-medium">
                              Resolved
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-zinc-500 font-mono-num truncate">
                          {conv.customerMobile || conv.customerEmail}
                        </p>
                        <p
                          className={`text-xs truncate ${
                            isUnread ? 'text-zinc-900 font-medium' : 'text-zinc-500'
                          }`}
                        >
                          {conv.lastSenderRole === 'admin' ? 'You: ' : ''}
                          {conv.lastMessage}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1.5 shrink-0">
                        <span className="text-[10px] text-zinc-400 whitespace-nowrap">
                          {formatDateTime(conv.lastMessageTimestamp)}
                        </span>
                        {isUnread && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                            {conv.unreadAdminCount}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Pane: Individual Conversation Thread */}
          <div className="lg:col-span-8 bg-white border border-zinc-200 rounded-2xl overflow-hidden flex flex-col h-[560px] lg:h-[680px]">
            {!selectedCustomerId ? (
              <div className="flex-1 flex flex-col items-center justify-center text-center p-8 space-y-3">
                <MessageSquare className="w-10 h-10 text-zinc-300" />
                <div className="space-y-1 max-w-sm">
                  <p className="font-display text-lg font-bold text-zinc-900">
                    Select a customer conversation
                  </p>
                  <p className="text-xs text-zinc-500">
                    Open any conversation on the left to read full history, reply in real time, or click "Message Customer" to start a new thread.
                  </p>
                </div>
              </div>
            ) : (
              <>
                {/* Thread Header */}
                <div className="px-4 py-3.5 border-b border-zinc-200 bg-zinc-50 flex flex-wrap items-center justify-between gap-3 shrink-0">
                  <div className="min-w-0">
                    <h2 className="text-sm sm:text-base font-bold text-zinc-900 truncate">
                      {selectedConversation?.customerName ||
                        selectedCustomerRecord?.displayName ||
                        'Customer'}
                    </h2>
                    <p className="text-xs text-zinc-500 truncate">
                      {selectedConversation?.customerMobile ||
                        selectedCustomerRecord?.mobileNumber ||
                        'No mobile on file'}{' '}
                      ·{' '}
                      {selectedConversation?.customerEmail || selectedCustomerRecord?.email || ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {selectedConversation && selectedConversation.unreadAdminCount > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          void markConversationReadByAdmin(
                            selectedCustomerId,
                            threadMessages,
                            true
                          )
                        }
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                      >
                        Mark Read
                      </button>
                    )}
                    {selectedConversation && (
                      <button
                        type="button"
                        onClick={() =>
                          void updateConversationStatus(
                            selectedCustomerId,
                            selectedConversation.conversationStatus === 'open'
                              ? 'resolved'
                              : 'open'
                          )
                            .then(() =>
                              onNotify(
                                selectedConversation.conversationStatus === 'open'
                                  ? 'Conversation marked as resolved.'
                                  : 'Conversation reopened.'
                              )
                            )
                            .catch((err) => onNotify(formatUserFriendlyError(err), 'error'))
                        }
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-100"
                      >
                        {selectedConversation.conversationStatus === 'open'
                          ? 'Mark Resolved'
                          : 'Reopen'}
                      </button>
                    )}
                  </div>
                </div>

                {/* Messages History */}
                <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-[#FAFAFA]">
                  {loadingThread ? (
                    <p className="text-xs text-zinc-500 text-center py-6">
                      Loading conversation history...
                    </p>
                  ) : threadMessages.length === 0 ? (
                    <p className="text-xs text-zinc-500 text-center py-8">
                      No messages yet. Send a message or direct announcement below.
                    </p>
                  ) : (
                    threadMessages.map((msg) => {
                      const isAdminMsg = msg.senderRole === 'admin';
                      return (
                        <div
                          key={msg.messageId}
                          className={`flex items-end gap-2 ${
                            isAdminMsg ? 'justify-end' : 'justify-start'
                          }`}
                        >
                          {!isAdminMsg && (
                            <div className="w-7 h-7 rounded-full bg-zinc-200 text-zinc-700 text-xs font-bold flex items-center justify-center shrink-0 mb-1">
                              {(selectedConversation?.customerName || 'C').slice(0, 1).toUpperCase()}
                            </div>
                          )}
                          <div
                            className={`max-w-[80%] rounded-2xl px-4 py-2.5 space-y-1 shadow-xs ${
                              isAdminMsg
                                ? 'bg-[#141416] text-white rounded-br-sm'
                                : 'bg-white text-zinc-900 border border-zinc-200 rounded-bl-sm'
                            }`}
                          >
                            {msg.messageCategory === 'announcement' && (
                              <div className="flex items-center gap-1 text-[10px] font-semibold text-amber-300">
                                <Sparkles className="w-3 h-3" />
                                <span>Individual Announcement</span>
                              </div>
                            )}
                            <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                              {msg.messageText}
                            </p>
                            <div
                              className={`flex items-center justify-end gap-1.5 text-[10px] ${
                                isAdminMsg ? 'text-zinc-400' : 'text-zinc-400'
                              }`}
                            >
                              <span>
                                {getTimestampMs(msg.timestamp)
                                  ? formatDateTime(msg.timestamp)
                                  : 'Sending...'}
                              </span>
                              {isAdminMsg && (
                                <span className="inline-flex items-center gap-0.5">
                                  {msg.readStatus === 'read' ? (
                                    <>
                                      <CheckCheck className="w-3.5 h-3.5 text-amber-400" />
                                      <span>Read</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Sent</span>
                                    </>
                                  )}
                                </span>
                              )}
                            </div>
                          </div>
                          {isAdminMsg && (
                            <img
                              src={BRAND_LOGO_URL}
                              alt="Admin"
                              className="w-7 h-7 rounded-full object-cover border border-amber-500/40 shrink-0 mb-1"
                            />
                          )}
                        </div>
                      );
                    })
                  )}
                  <div ref={threadBottomRef} />
                </div>

                {/* Admin Reply Composer */}
                <form
                  onSubmit={handleSendAdminReply}
                  className="p-3.5 bg-white border-t border-zinc-200 space-y-2 shrink-0"
                >
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setReplyCategory('general')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        replyCategory !== 'announcement'
                          ? 'bg-[#141416] text-white'
                          : 'bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      Support Reply
                    </button>
                    <button
                      type="button"
                      onClick={() => setReplyCategory('announcement')}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                        replyCategory === 'announcement'
                          ? 'bg-amber-600 text-white'
                          : 'bg-zinc-100 text-zinc-600'
                      }`}
                    >
                      Direct Announcement
                    </button>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.messageText}
                      value={replyDraft}
                      onChange={(e) => setReplyDraft(e.target.value)}
                      placeholder={
                        replyCategory === 'announcement'
                          ? 'Send a personal announcement to this customer...'
                          : 'Write a reply to customer...'
                      }
                      className="flex-1 min-h-[46px] px-4 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-sm focus:outline-none focus:bg-white focus:border-[#991B1B]"
                    />
                    <button
                      type="submit"
                      disabled={sendingReply || !replyDraft.trim()}
                      className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 flex items-center gap-1.5 shrink-0"
                    >
                      <Send className="w-4 h-4" />
                      <span>{sendingReply ? 'Sending...' : 'Send'}</span>
                    </button>
                  </div>
                </form>
              </>
            )}
          </div>
        </div>
        </>
        )}
      </div>
    );
  }

  // ================= MODE 2: ADMIN PROMOTIONAL CAMPAIGNS =================
  if (mode === 'promotions') {
    const searchableCustomers = nonAdminCustomers.filter((c) => {
      const q = promoCustomerSearch.trim().toLowerCase();
      if (!q) return true;
      return (
        c.displayName.toLowerCase().includes(q) ||
        c.mobileNumber.toLowerCase().includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    });

    return (
      <div className="space-y-6">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900">
            Promotional Campaigns
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">
            Create special offers, upload banners, schedule validity windows, and send notifications to all or selected customers.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Left: Promotion Composer Form */}
          <form
            onSubmit={handleSavePromotion}
            className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-bold text-zinc-900">
                {editingPromo ? 'Edit Promotion' : 'Compose Promotional Message'}
              </h2>
              {editingPromo && (
                <button
                  type="button"
                  onClick={resetPromoForm}
                  className="text-xs font-semibold text-zinc-500 hover:text-zinc-900"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            {/* Optional Copy Templates (No invented prices or discounts) */}
            <div className="space-y-1.5">
              <p className="text-[11px] font-medium text-zinc-500">Quick message starters:</p>
              <div className="flex flex-wrap gap-1.5">
                {EXAMPLE_PROMO_TEMPLATES.map((tpl) => (
                  <button
                    key={tpl.label}
                    type="button"
                    onClick={() =>
                      setPromoForm((f) => ({
                        ...f,
                        title: tpl.title,
                        description: tpl.description,
                      }))
                    }
                    className="px-2.5 py-1 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-[11px] font-semibold text-zinc-800"
                  >
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Promotional Title *</span>
              <input
                required
                minLength={2}
                maxLength={FIELD_LIMITS.promotionTitle}
                placeholder="e.g., BAILEN FOOD HUB SPECIAL OFFER!"
                value={promoForm.title}
                onChange={(e) => setPromoForm((f) => ({ ...f, title: e.target.value }))}
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Promotional Description *</span>
              <textarea
                required
                rows={3}
                minLength={4}
                maxLength={FIELD_LIMITS.promotionDescription}
                placeholder="Write your promotional message or new menu announcement..."
                value={promoForm.description}
                onChange={(e) => setPromoForm((f) => ({ ...f, description: e.target.value }))}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            {/* Banner Image Upload + Dish Photo Presets */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-zinc-700 block">
                Promotional Banner Image (Optional)
              </span>
              <div className="flex items-center gap-2">
                <label className="min-h-[42px] px-3.5 py-2 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs font-semibold text-zinc-800 cursor-pointer inline-flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploadingBanner ? 'Uploading...' : 'Upload Banner'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    disabled={uploadingBanner}
                    onChange={handleBannerFileChange}
                    className="hidden"
                  />
                </label>
                {promoForm.imageUrl && (
                  <button
                    type="button"
                    onClick={() => setPromoForm((f) => ({ ...f, imageUrl: '' }))}
                    className="text-xs text-zinc-500 hover:text-[#991B1B]"
                  >
                    Remove
                  </button>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {IMAGE_PRESETS.slice(0, 4).map((preset) => (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setPromoForm((f) => ({ ...f, imageUrl: preset.url }))}
                    className={`px-2 py-1 rounded-lg border text-[11px] font-medium ${
                      promoForm.imageUrl === preset.url
                        ? 'border-[#991B1B] bg-red-50 text-[#991B1B]'
                        : 'border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <input
                type="text"
                maxLength={FIELD_LIMITS.imageUrl}
                placeholder="Or paste an https:// banner image URL"
                value={promoForm.imageUrl}
                onChange={(e) => setPromoForm((f) => ({ ...f, imageUrl: e.target.value }))}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
              />

              {promoForm.imageUrl && isSafeImageUrl(promoForm.imageUrl) && (
                <div className="aspect-[16/9] rounded-xl overflow-hidden border border-zinc-200 bg-zinc-100">
                  <img
                    src={promoForm.imageUrl}
                    alt="Banner preview"
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
              )}
            </div>

            {/* Dates & Optional Schedule */}
            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Start Date *</span>
                <input
                  required
                  type="date"
                  value={promoForm.startDate}
                  onChange={(e) => setPromoForm((f) => ({ ...f, startDate: e.target.value }))}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Expiration Date *</span>
                <input
                  required
                  type="date"
                  value={promoForm.expirationDate}
                  onChange={(e) => setPromoForm((f) => ({ ...f, expirationDate: e.target.value }))}
                  className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">
                Scheduled Send Date & Time (Optional)
              </span>
              <input
                type="datetime-local"
                value={promoForm.scheduledAt}
                onChange={(e) => setPromoForm((f) => ({ ...f, scheduledAt: e.target.value }))}
                className="w-full min-h-[42px] px-3 py-2 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            {/* Target Audience */}
            <div className="space-y-2">
              <span className="text-xs font-medium text-zinc-700 block">Target Audience</span>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setPromoForm((f) => ({ ...f, targetAudience: 'all', targetCustomerIds: [] }))
                  }
                  className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border ${
                    promoForm.targetAudience === 'all'
                      ? 'bg-[#141416] text-white border-[#141416]'
                      : 'bg-white text-zinc-700 border-zinc-200'
                  }`}
                >
                  All Customers ({nonAdminCustomers.length})
                </button>
                <button
                  type="button"
                  onClick={() => setPromoForm((f) => ({ ...f, targetAudience: 'selected' }))}
                  className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border ${
                    promoForm.targetAudience === 'selected'
                      ? 'bg-[#141416] text-white border-[#141416]'
                      : 'bg-white text-zinc-700 border-zinc-200'
                  }`}
                >
                  Selected ({promoForm.targetCustomerIds.length})
                </button>
              </div>

              {promoForm.targetAudience === 'selected' && (
                <div className="border border-zinc-200 rounded-xl p-3 space-y-2 bg-zinc-50">
                  <input
                    type="search"
                    value={promoCustomerSearch}
                    onChange={(e) => setPromoCustomerSearch(e.target.value)}
                    placeholder="Filter customers by name or mobile..."
                    className="w-full min-h-[36px] px-3 py-1.5 rounded-lg bg-white border border-zinc-200 text-xs focus:outline-none"
                  />
                  <div className="max-h-40 overflow-y-auto divide-y divide-zinc-200/70">
                    {searchableCustomers.map((c) => {
                      const checked = promoForm.targetCustomerIds.includes(c.uid);
                      return (
                        <label
                          key={c.uid}
                          className="py-2 flex items-center justify-between gap-2 text-xs cursor-pointer"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                toggleTargetCustomer(c.uid, promoForm.targetCustomerIds, (next) =>
                                  setPromoForm((f) => ({ ...f, targetCustomerIds: next }))
                                )
                              }
                              className="rounded border-zinc-300 text-[#991B1B]"
                            />
                            <div className="min-w-0">
                              <p className="font-semibold text-zinc-900 truncate">
                                {c.displayName}
                              </p>
                              <p className="text-[11px] text-zinc-500 truncate">
                                {c.mobileNumber || c.email}
                              </p>
                            </div>
                          </div>
                          {!c.preferences.promotionalNotifications && (
                            <span className="text-[10px] text-amber-700 font-medium shrink-0">
                              Opted out
                            </span>
                          )}
                        </label>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={promoForm.isActive}
                  onChange={(e) => setPromoForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="rounded border-zinc-300 text-[#991B1B]"
                />
                <span>Display as active promotion on customer homepage</span>
              </label>

              {promoForm.isActive && (
                <label className="flex items-center gap-2 text-xs font-medium text-zinc-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={sendPromoOnSave}
                    onChange={(e) => setSendPromoOnSave(e.target.checked)}
                    className="rounded border-zinc-300 text-[#991B1B]"
                  />
                  <span>Send to Customer Notifications immediately on save</span>
                </label>
              )}
            </div>

            <button
              type="submit"
              disabled={savingPromo}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-300"
            >
              {savingPromo
                ? 'Saving & Sending...'
                : editingPromo
                ? sendPromoOnSave && promoForm.isActive
                  ? 'Update & Notify Customers'
                  : 'Update Promotion'
                : sendPromoOnSave && promoForm.isActive
                ? 'Save & Send to Customers'
                : 'Save Promotional Campaign'}
            </button>
          </form>

          {/* Right: Configured Promotions List */}
          <div className="lg:col-span-7 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-zinc-900">
                Configured Promotions ({promotions.length})
              </h2>
              <span className="text-xs text-zinc-500">
                Respects customer promotional opt-out preferences
              </span>
            </div>

            {promotions.length === 0 ? (
              <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-2">
                <Sparkles className="w-9 h-9 text-zinc-300 mx-auto" />
                <p className="font-display text-lg font-bold text-zinc-900">
                  No promotional campaigns yet
                </p>
                <p className="text-xs text-zinc-500 max-w-sm mx-auto">
                  Compose your first Bailen Food Hub offer or new menu alert on the left, then send it directly to customers.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {promotions.map((promo) => (
                  <article
                    key={promo.promotionId}
                    className="bg-white border border-zinc-200 rounded-2xl overflow-hidden flex flex-col sm:flex-row"
                  >
                    {promo.imageUrl && isSafeImageUrl(promo.imageUrl) ? (
                      <div className="sm:w-44 aspect-[16/9] sm:aspect-auto bg-zinc-100 shrink-0">
                        <img
                          src={promo.imageUrl}
                          alt={promo.title}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="sm:w-28 bg-zinc-50 flex items-center justify-center p-4 text-zinc-300 shrink-0">
                        <ImageIcon className="w-7 h-7" />
                      </div>
                    )}

                    <div className="p-4 flex-1 min-w-0 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-sm font-bold text-zinc-900">{promo.title}</h3>
                            <span
                              className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                                promo.isActive
                                  ? 'bg-emerald-50 text-emerald-700'
                                  : 'bg-zinc-100 text-zinc-500'
                              }`}
                            >
                              {promo.isActive ? 'Active' : 'Inactive'}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-600 mt-1 leading-relaxed">
                            {promo.description}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3.5 h-3.5" />
                          {promo.startDate.slice(0, 10)} → {promo.expirationDate.slice(0, 10)}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          {promo.targetAudience === 'all'
                            ? 'All Customers'
                            : `${promo.targetCustomerIds.length} Selected`}
                        </span>
                        {promo.scheduledAt && (
                          <span className="text-amber-700 font-medium">
                            Scheduled: {promo.scheduledAt.replace('T', ' ')}
                          </span>
                        )}
                        <span className="font-mono-num">Sent: {promo.sentCount}</span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-100">
                        <button
                          type="button"
                          disabled={busyPromoId === promo.promotionId}
                          onClick={() => handleDispatchPromotion(promo)}
                          className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-300 flex items-center gap-1.5"
                        >
                          <Send className="w-3.5 h-3.5" />
                          <span>
                            {busyPromoId === promo.promotionId
                              ? 'Sending...'
                              : 'Send Notification Now'}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setEditingPromo(promo);
                            setSendPromoOnSave(false);
                            setPromoForm({
                              title: promo.title,
                              description: promo.description,
                              imageUrl: promo.imageUrl,
                              startDate: promo.startDate.slice(0, 10),
                              expirationDate: promo.expirationDate.slice(0, 10),
                              scheduledAt: promo.scheduledAt || '',
                              targetAudience: promo.targetAudience,
                              targetCustomerIds: promo.targetCustomerIds || [],
                              isActive: promo.isActive,
                            });
                          }}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>

                        <button
                          type="button"
                          disabled={busyPromoId === promo.promotionId}
                          onClick={() => handleTogglePromo(promo)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                        >
                          {promo.isActive ? 'Deactivate' : 'Activate'}
                        </button>

                        <button
                          type="button"
                          disabled={busyPromoId === promo.promotionId}
                          onClick={() => handleDeletePromo(promo)}
                          aria-label="Delete promotion"
                          className="min-h-[38px] px-2.5 py-1.5 rounded-xl border border-zinc-200 text-zinc-500 hover:text-[#991B1B] hover:border-red-200 flex items-center justify-center"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ================= MODE 3: NOTIFICATION MANAGEMENT & NOTIFICATION HISTORY =================
  const promoOptInCount = nonAdminCustomers.filter(
    (c) => c.preferences.promotionalNotifications
  ).length;
  const unreadAdminAlerts = adminNotifications.filter((item) => !item.isRead).length;
  const filteredAdminNotifications = adminNotifications.filter((item) =>
    adminAlertFilter === 'all' ? true : item.category === adminAlertFilter
  );
  const visibleAdminNotifications = showAllAdminAlerts
    ? filteredAdminNotifications
    : filteredAdminNotifications.slice(0, 20);

  const handleMarkSingleAdminNotificationRead = async (notificationId: string) => {
    if (markingSingleNotifId === notificationId) return;
    setMarkingSingleNotifId(notificationId);
    try {
      await markAdminNotificationRead(notificationId);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setMarkingSingleNotifId(null);
    }
  };

  const handleMarkAllAdminAlertsRead = async () => {
    if (unreadAdminAlerts === 0) return;
    setMarkingAllAdminRead(true);
    try {
      const updated = await markAllAdminNotificationsRead(adminNotifications);
      onNotify(`Marked ${updated} admin notification${updated === 1 ? '' : 's'} as read.`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setMarkingAllAdminRead(false);
    }
  };

  const getCategoryMeta = (category: AdminNotificationCategory) => {
    switch (category) {
      case 'store_registration':
        return {
          label: 'Store Registration',
          badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
          icon: <Store className="w-3.5 h-3.5 text-amber-700" />,
        };
      case 'withdrawal_request':
        return {
          label: 'Withdrawal Request',
          badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
          icon: <Wallet className="w-3.5 h-3.5 text-purple-700" />,
        };
      case 'cash_in_verification':
        return {
          label: 'Cash-In Verification',
          badgeClass: 'bg-cyan-50 text-cyan-800 border border-cyan-200',
          icon: <Receipt className="w-3.5 h-3.5 text-cyan-700" />,
        };
      case 'seller_message':
        return {
          label: 'Seller Message',
          badgeClass: 'bg-indigo-50 text-indigo-800 border border-indigo-200',
          icon: <Store className="w-3.5 h-3.5 text-indigo-700" />,
        };
      case 'new_order':
        return {
          label: 'New Order',
          badgeClass: 'bg-red-50 text-[#991B1B] border border-red-200',
          icon: <Package className="w-3.5 h-3.5 text-[#991B1B]" />,
        };
      case 'order_status':
        return {
          label: 'Order Update',
          badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
          icon: <Bell className="w-3.5 h-3.5 text-amber-700" />,
        };
      case 'rider_update':
        return {
          label: 'Rider Delivery',
          badgeClass: 'bg-blue-50 text-blue-800 border border-blue-200',
          icon: <Truck className="w-3.5 h-3.5 text-blue-700" />,
        };
      case 'customer_message':
        return {
          label: 'Customer Message',
          badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
          icon: <MessageSquare className="w-3.5 h-3.5 text-emerald-700" />,
        };
      case 'dispatch_unassigned_alert':
        return {
          label: 'Overdue Dispatch',
          badgeClass: 'bg-red-50 text-[#991B1B] border border-red-200',
          icon: <Truck className="w-3.5 h-3.5 text-[#991B1B]" />,
        };
      case 'rider_release_request':
        return {
          label: 'Release Request',
          badgeClass: 'bg-orange-50 text-orange-800 border border-orange-200',
          icon: <Truck className="w-3.5 h-3.5 text-orange-700" />,
        };
      case 'packaging_report':
        return {
          label: 'Packaging Report',
          badgeClass: 'bg-red-50 text-[#991B1B] border border-red-200',
          icon: <Package className="w-3.5 h-3.5 text-[#991B1B]" />,
        };
      case 'seller_appeal':
        return {
          label: 'Seller Appeal',
          badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
          icon: <ShieldCheck className="w-3.5 h-3.5 text-amber-700" />,
        };
      case 'support_ticket':
        return {
          label: 'Support Ticket',
          badgeClass: 'bg-red-50 text-[#991B1B] border border-red-200',
          icon: <Ticket className="w-3.5 h-3.5 text-[#991B1B]" />,
        };
      default:
        return {
          label: 'Admin Alert',
          badgeClass: 'bg-zinc-100 text-zinc-700 border border-zinc-200',
          icon: <Bell className="w-3.5 h-3.5 text-zinc-600" />,
        };
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900">
            Notification Management & History
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">
            Monitor real-time admin alerts for store registrations, withdrawals, cash-in proofs, seller and customer messages, orders, and register this admin device for push notifications.
          </p>
        </div>

        <button
          type="button"
          disabled={enablingAdminPush}
          onClick={handleEnableAdminDevicePush}
          className="min-h-[42px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <BellRing className="w-4 h-4 text-amber-300" />
          <span>{enablingAdminPush ? 'Enabling...' : 'Enable Admin Push Alerts'}</span>
        </button>
      </div>

      {/* Audience & Push Summary Metrics */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Unread Admin Alerts</p>
          <p className="font-mono-num text-xl font-bold text-[#991B1B] mt-1">
            {unreadAdminAlerts}
          </p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Admin Push Devices</p>
          <p className="font-mono-num text-xl font-bold text-emerald-700 mt-1">
            {adminDeviceCount}
          </p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Registered Customers</p>
          <p className="font-mono-num text-xl font-bold text-zinc-900 mt-1">
            {nonAdminCustomers.length}
          </p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Promotions Opt-In</p>
          <p className="font-mono-num text-xl font-bold text-zinc-900 mt-1">
            {promoOptInCount}
          </p>
        </div>
      </div>

      {/* Real-Time Admin Notification History Inbox */}
      <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 flex-wrap">
            <BellRing className="w-5 h-5 text-[#991B1B]" />
            <h2 className="text-base font-bold text-zinc-900">
              Admin Push Notification History
            </h2>
            {unreadAdminAlerts > 0 && (
              <span className="px-2.5 py-0.5 rounded-full bg-[#991B1B] text-white font-mono-num text-xs font-bold">
                {unreadAdminAlerts} Unread
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
            {filteredAdminNotifications.length > 20 && (
              <button
                type="button"
                onClick={() => setShowAllAdminAlerts((v) => !v)}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 whitespace-nowrap"
              >
                {showAllAdminAlerts
                  ? 'Show Recent (20)'
                  : `View All (${filteredAdminNotifications.length})`}
              </button>
            )}
            <button
              type="button"
              disabled={unreadAdminAlerts === 0 || markingAllAdminRead}
              onClick={() => void handleMarkAllAdminAlertsRead()}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>{markingAllAdminRead ? 'Marking...' : 'Mark All as Read'}</span>
            </button>
          </div>
        </div>

        {/* Category Filters */}
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {(
            [
              ['all', `All (${adminNotifications.length})`],
              [
                'store_registration',
                `Store Registrations (${adminNotifications.filter((n) => n.category === 'store_registration').length})`,
              ],
              [
                'withdrawal_request',
                `Withdrawal Requests (${adminNotifications.filter((n) => n.category === 'withdrawal_request').length})`,
              ],
              [
                'cash_in_verification',
                `Cash-In Verification (${adminNotifications.filter((n) => n.category === 'cash_in_verification').length})`,
              ],
              [
                'customer_message',
                `Customer Messages (${adminNotifications.filter((n) => n.category === 'customer_message').length})`,
              ],
              [
                'seller_message',
                `Seller Messages (${adminNotifications.filter((n) => n.category === 'seller_message').length})`,
              ],
              [
                'support_ticket',
                `Support Tickets (${adminNotifications.filter((n) => n.category === 'support_ticket').length})`,
              ],
              [
                'new_order',
                `New Orders (${adminNotifications.filter((n) => n.category === 'new_order').length})`,
              ],
              [
                'order_status',
                `Order Updates (${adminNotifications.filter((n) => n.category === 'order_status').length})`,
              ],
              [
                'rider_update',
                `Rider Updates (${adminNotifications.filter((n) => n.category === 'rider_update').length})`,
              ],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAdminAlertFilter(key)}
              className={`min-h-[34px] px-3 py-1 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 border transition-colors ${
                adminAlertFilter === key
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {filteredAdminNotifications.length === 0 ? (
          <div className="py-8 text-center space-y-2 border border-dashed border-zinc-200 rounded-xl bg-zinc-50/60">
            <Bell className="w-8 h-8 text-zinc-300 mx-auto" />
            <p className="text-sm font-semibold text-zinc-700">
              No admin notifications in this view yet
            </p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Store registrations, seller withdrawal requests, cash-in payment proofs, incoming seller & customer messages, and live order updates will appear here in real time.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 max-h-[540px] overflow-y-auto pr-1">
            {visibleAdminNotifications.map((item) => {
              const meta = getCategoryMeta(item.category);
              const statusBadge = item.recordStatus || item.newStatus;
              return (
                <div
                  key={item.notificationId}
                  className={`py-3.5 px-3 rounded-xl transition-colors ${
                    item.isRead ? 'bg-white' : 'bg-red-50/40'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1.5 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {!item.isRead && (
                          <span
                            className="w-2 h-2 rounded-full bg-[#991B1B] shrink-0"
                            title="Unread"
                          />
                        )}
                        <span
                          className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded-md ${meta.badgeClass}`}
                        >
                          {meta.icon}
                          <span>{meta.label}</span>
                        </span>
                        <p className="text-sm font-bold text-zinc-900">{item.title}</p>
                        <span
                          className={`text-[10px] font-semibold px-2 py-0.5 rounded-md ${
                            item.isRead
                              ? 'bg-zinc-100 text-zinc-500'
                              : 'bg-[#991B1B]/10 text-[#991B1B]'
                          }`}
                        >
                          {item.isRead ? 'Read' : 'Unread'}
                        </span>
                        {statusBadge && item.category !== 'order_status' && (
                          <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded-md bg-zinc-100 text-zinc-700">
                            <CheckCircle2 className="w-3 h-3 text-zinc-500" />
                            <span>{statusBadge.replace(/_/g, ' ')}</span>
                          </span>
                        )}
                      </div>

                      <p className="text-xs sm:text-sm text-zinc-700 leading-relaxed">
                        {item.message}
                      </p>

                      {item.messagePreview && (
                        <p className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200/80 rounded-lg px-2.5 py-1.5 italic">
                          "{item.messagePreview}"
                        </p>
                      )}

                      {/* Metadata row */}
                      <div className="flex items-center gap-x-3 gap-y-1 flex-wrap text-[11px] text-zinc-500">
                        {item.storeName && (
                          <span>
                            Store: <strong className="text-zinc-700">{item.storeName}</strong>
                          </span>
                        )}
                        {item.sellerName && (
                          <span>
                            Seller: <strong className="text-zinc-700">{item.sellerName}</strong>
                          </span>
                        )}
                        {item.customerName && !item.sellerName && (
                          <span>
                            Customer: <strong className="text-zinc-700">{item.customerName}</strong>
                          </span>
                        )}
                        {item.orderNumber &&
                          item.category !== 'withdrawal_request' &&
                          item.category !== 'cash_in_verification' && (
                            <span className="font-mono-num">
                              Order: <strong className="text-zinc-700">#{item.orderNumber}</strong>
                            </span>
                          )}
                        {item.referenceNumber && (
                          <span className="font-mono-num">
                            Ref: <strong className="text-zinc-700">{item.referenceNumber}</strong>
                          </span>
                        )}
                        {item.paymentMethod && (
                          <span>
                            Method: <strong className="text-zinc-700">{item.paymentMethod}</strong>
                          </span>
                        )}
                        {item.riderName && (
                          <span>
                            Rider: <strong className="text-zinc-700">{item.riderName}</strong>
                          </span>
                        )}
                        {item.totalAmount > 0 &&
                          (item.category === 'new_order' ||
                            item.category === 'withdrawal_request' ||
                            item.category === 'cash_in_verification') && (
                            <span className="font-mono-num font-semibold text-[#991B1B]">
                              {formatPHP(item.totalAmount)}
                            </span>
                          )}
                        {item.previousStatus && item.newStatus && item.category === 'order_status' && (
                          <span>
                            {formatAdminOrderStatusLabel(item.previousStatus)} →{' '}
                            <strong className="text-zinc-700">
                              {formatAdminOrderStatusLabel(item.newStatus)}
                            </strong>
                          </span>
                        )}
                        <span>
                          {item.eventTimestampMs
                            ? formatDateTime(new Date(item.eventTimestampMs).toISOString())
                            : formatDateTime(item.createdAt)}
                        </span>
                      </div>
                    </div>

                    {/* Action buttons */}
                    <div className="flex items-center gap-2 flex-wrap shrink-0 pt-1 sm:pt-0">
                      {!item.isRead && (
                        <button
                          type="button"
                          disabled={markingSingleNotifId === item.notificationId}
                          onClick={() => void handleMarkSingleAdminNotificationRead(item.notificationId)}
                          className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-55 flex items-center gap-1"
                        >
                          {markingSingleNotifId === item.notificationId ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {markingSingleNotifId === item.notificationId ? 'Marking...' : 'Mark as Read'}
                          </span>
                        </button>
                      )}

                      {item.category === 'store_registration' && onOpenStoreApplication && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!item.isRead) {
                              void handleMarkSingleAdminNotificationRead(item.notificationId);
                            }
                            onOpenStoreApplication({
                              storeId: item.storeId,
                              applicationId: item.applicationId,
                            });
                          }}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                        >
                          <Store className="w-3.5 h-3.5" />
                          <span>Review Store Application</span>
                        </button>
                      )}

                      {item.category === 'withdrawal_request' &&
                        item.requestId &&
                        onOpenWithdrawalRequest && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkSingleAdminNotificationRead(item.notificationId);
                              }
                              onOpenWithdrawalRequest(item.requestId!);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                          >
                            <Wallet className="w-3.5 h-3.5" />
                            <span>Review Withdrawal</span>
                          </button>
                        )}

                      {item.category === 'cash_in_verification' &&
                        item.requestId &&
                        onOpenCashInRequest && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkSingleAdminNotificationRead(item.notificationId);
                              }
                              onOpenCashInRequest(item.requestId!);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                          >
                            <Receipt className="w-3.5 h-3.5" />
                            <span>Verify Cash-In Proof</span>
                          </button>
                        )}

                      {(item.actionTarget === 'seller_conversation' ||
                        item.category === 'seller_message') &&
                        item.storeId &&
                        onOpenSellerConversation && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkSingleAdminNotificationRead(item.notificationId);
                              }
                              onOpenSellerConversation(item.storeId!);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                          >
                            <Store className="w-3.5 h-3.5" />
                            <span>Open Seller Chat</span>
                          </button>
                        )}

                      {item.customerId &&
                        (item.actionTarget === 'conversation' ||
                          item.actionTarget === 'customer_conversation') &&
                        onOpenConversation && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkSingleAdminNotificationRead(item.notificationId);
                              }
                              onOpenConversation(item.customerId);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                          >
                            <MessageSquare className="w-3.5 h-3.5" />
                            <span>Open Customer Chat</span>
                          </button>
                        )}

                      {(item.actionTarget === 'support_ticket' ||
                        item.category === 'support_ticket') &&
                        onOpenSupportTicket && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkSingleAdminNotificationRead(item.notificationId);
                              }
                              onOpenSupportTicket(item.requestId || undefined);
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                          >
                            <Ticket className="w-3.5 h-3.5" />
                            <span>Open Support Ticket</span>
                          </button>
                        )}

                      {(item.actionTarget === 'seller_governance' ||
                        item.category === 'packaging_report' ||
                        item.category === 'seller_appeal') &&
                        onOpenGovernance && (
                          <button
                            type="button"
                            onClick={() => {
                              if (!item.isRead) {
                                void handleMarkSingleAdminNotificationRead(item.notificationId);
                              }
                              onOpenGovernance();
                            }}
                            className="min-h-[34px] px-3 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                          >
                            <ShieldCheck className="w-3.5 h-3.5" />
                            <span>Open Strikes &amp; Disputes</span>
                          </button>
                        )}

                      {item.orderId && onOpenOrder && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!item.isRead) {
                              void handleMarkSingleAdminNotificationRead(item.notificationId);
                            }
                            onOpenOrder(item.orderId);
                          }}
                          className="min-h-[34px] px-3 py-1 rounded-lg bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                          <span>Open Related Order</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Store / Account Announcement Composer */}
        <form
          onSubmit={handleSendAnnouncement}
          className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-5 space-y-4"
        >
          <div className="flex items-center gap-2">
            <Megaphone className="w-4 h-4 text-[#991B1B]" />
            <h2 className="text-base font-bold text-zinc-900">Send Store Announcement</h2>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-zinc-700">Announcement Title *</span>
            <input
              required
              minLength={2}
              maxLength={FIELD_LIMITS.notificationTitle}
              placeholder="e.g., Holiday Delivery Hours Update"
              value={announcementForm.title}
              onChange={(e) => setAnnouncementForm((f) => ({ ...f, title: e.target.value }))}
              className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-medium text-zinc-700">Announcement Message *</span>
            <textarea
              required
              rows={3}
              minLength={4}
              maxLength={FIELD_LIMITS.notificationMessage}
              placeholder="Share service announcements, newly opened delivery areas, or account notices..."
              value={announcementForm.message}
              onChange={(e) => setAnnouncementForm((f) => ({ ...f, message: e.target.value }))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() =>
                setAnnouncementForm((f) => ({
                  ...f,
                  targetAudience: 'all',
                  targetCustomerIds: [],
                }))
              }
              className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border ${
                announcementForm.targetAudience === 'all'
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-white text-zinc-700 border-zinc-200'
              }`}
            >
              All Customers
            </button>
            <button
              type="button"
              onClick={() => setAnnouncementForm((f) => ({ ...f, targetAudience: 'selected' }))}
              className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold border ${
                announcementForm.targetAudience === 'selected'
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-white text-zinc-700 border-zinc-200'
              }`}
            >
              Selected ({announcementForm.targetCustomerIds.length})
            </button>
          </div>

          {announcementForm.targetAudience === 'selected' && (
            <div className="max-h-36 overflow-y-auto border border-zinc-200 rounded-xl p-2.5 bg-zinc-50 divide-y divide-zinc-200/70">
              {nonAdminCustomers.map((c) => (
                <label
                  key={c.uid}
                  className="py-1.5 flex items-center gap-2 text-xs cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={announcementForm.targetCustomerIds.includes(c.uid)}
                    onChange={() =>
                      toggleTargetCustomer(c.uid, announcementForm.targetCustomerIds, (next) =>
                        setAnnouncementForm((f) => ({ ...f, targetCustomerIds: next }))
                      )
                    }
                    className="rounded border-zinc-300 text-[#991B1B]"
                  />
                  <span className="font-medium text-zinc-900 truncate">{c.displayName}</span>
                  <span className="text-zinc-400 truncate">{c.mobileNumber || c.email}</span>
                </label>
              ))}
            </div>
          )}

          <button
            type="submit"
            disabled={sendingAnnouncement}
            className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-300 flex items-center justify-center gap-2"
          >
            <Bell className="w-4 h-4" />
            <span>{sendingAnnouncement ? 'Sending...' : 'Send Announcement Now'}</span>
          </button>
        </form>

        {/* Right: Active Store Announcements & Notification Dispatch History */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-[#991B1B]" />
                <h2 className="text-base font-bold text-zinc-900">
                  Published Store Announcements ({announcements.length})
                </h2>
              </div>
              <span className="text-[11px] text-zinc-500">
                Synced live to all customer inboxes
              </span>
            </div>

            {announcements.length === 0 ? (
              <p className="text-xs text-zinc-500 py-4 text-center">
                No store announcements published yet. Send one on the left to notify customers immediately.
              </p>
            ) : (
              <div className="divide-y divide-zinc-100 max-h-[260px] overflow-y-auto">
                {announcements.map((ann) => (
                  <div key={ann.announcementId} className="py-3 flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-semibold text-zinc-900">{ann.title}</p>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700">
                          {ann.targetAudience === 'all'
                            ? 'All Customers'
                            : `${ann.targetCustomerIds.length} Selected`}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-600 leading-relaxed">{ann.message}</p>
                      <p className="text-[11px] text-zinc-400">
                        {formatDateTime(ann.createdAt)} · Sent to {ann.sentCount} inbox(es)
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={busyAnnouncementId === ann.announcementId}
                      onClick={() => handleDeleteAnnouncement(ann)}
                      aria-label="Remove announcement"
                      title="Remove announcement"
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-zinc-200 text-zinc-400 hover:text-[#991B1B] hover:border-red-200 flex items-center justify-center shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-zinc-600" />
                <h2 className="text-base font-bold text-zinc-900">Notification History</h2>
              </div>
              <button
                type="button"
                disabled={loadingHistory}
                onClick={() => void loadHistory()}
                className="min-h-[36px] px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {loadingHistory ? (
              <p className="text-xs text-zinc-500 py-6 text-center">Loading notification history...</p>
            ) : historyLogs.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <Bell className="w-8 h-8 text-zinc-300 mx-auto" />
                <p className="text-sm font-semibold text-zinc-700">No push dispatches logged yet</p>
                <p className="text-xs text-zinc-500">
                  Order status alerts, admin replies, promotions, and announcements will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-100 max-h-[400px] overflow-y-auto">
                {historyLogs.map((log) => (
                  <div key={log.dedupeKey} className="py-3 space-y-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[10px] font-bold uppercase tracking-wide px-2 py-0.5 rounded bg-zinc-100 text-zinc-700 shrink-0">
                          {log.notificationType}
                        </span>
                        <p className="text-sm font-semibold text-zinc-900 truncate">{log.title}</p>
                      </div>
                      <span className="text-[11px] text-zinc-400 whitespace-nowrap shrink-0">
                        {formatDateTime(log.createdAt)}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-600 line-clamp-2">{log.body}</p>
                    <div className="flex items-center gap-3 text-[11px] text-zinc-400">
                      <span>Targets: {log.targetCount}</span>
                      <span>Push Sent: {log.sentCount}</span>
                      <span>Status: {log.deliveryStatus.replace(/_/g, ' ')}</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
