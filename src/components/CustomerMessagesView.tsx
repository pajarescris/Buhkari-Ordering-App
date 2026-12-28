import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  MessageSquare,
  Package,
  Plus,
  Search,
  Send,
  Sparkles,
  Store,
  Tag,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  BRAND_LOGO_URL,
  formatDateTime,
  getTimestampMs,
} from '../lib/catalog';
import { formatUserFriendlyError, handleFirestoreError, OperationType } from '../lib/firebase';
import { isStoreCurrentlyAcceptingOrders } from '../lib/marketplace';
import {
  getMessagesCollectionRef,
  markConversationReadByCustomer,
  sendCustomerMessage,
} from '../lib/messaging';
import {
  FIELD_LIMITS,
  type Conversation,
  type CustomerMessage,
  type MarketplaceStore,
  type MessageCategory,
  type Order,
  type StoreConversation,
} from '../types';
import {
  computeTotalCustomerUnreadCount,
  formatUnreadBadgeCount,
} from '../lib/storeMessaging';
import {
  BAILEN_AI_DISPLAY_NAME,
  getAiConversationId,
  subscribeToAiConversation,
  subscribeToUserSupportTickets,
} from '../lib/bailenAssistant';
import type { AiConversation, SupportTicket } from '../types';
import { BailenAiAvatar, BailenAiChatThread } from './BailenAiChatThread';
import { StoreChatThread, type StoreChatTargetStore } from './StoreChatThread';

export interface CustomerMessageTarget {
  conversationId?: string;
  storeId?: string;
}

interface CustomerMessagesViewProps {
  customerId: string;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  customerPhotoUrl?: string;
  conversation: Conversation | null;
  storeConversations: StoreConversation[];
  approvedStores: MarketplaceStore[];
  orders: Order[];
  initialTarget?: CustomerMessageTarget | null;
  onClearInitialTarget?: () => void;
  onOpenStore?: (storeId: string) => void;
  onError: (title: string, body: string) => void;
}

const QUICK_TOPICS: Array<{
  label: string;
  category: MessageCategory;
  starter: string;
  icon: 'product' | 'promotion' | 'order' | 'general';
}> = [
  {
    label: 'Menu & Prices',
    category: 'product',
    starter: 'Hi Bailen Food Hub! I would like to ask about menu availability and prices.',
    icon: 'product',
  },
  {
    label: 'Promotions',
    category: 'promotion',
    starter: 'Hello! Are there any current promotions or special offers available today?',
    icon: 'promotion',
  },
  {
    label: 'Order & Delivery',
    category: 'order',
    starter: 'Hi! I have a question about my delivery order.',
    icon: 'order',
  },
];

function formatCompactTime(ts: Parameters<typeof getTimestampMs>[0]): string {
  const ms = getTimestampMs(ts);
  if (!ms) return '';
  const now = new Date();
  const date = new Date(ms);
  const sameDay =
    now.getFullYear() === date.getFullYear() &&
    now.getMonth() === date.getMonth() &&
    now.getDate() === date.getDate();
  if (sameDay) {
    return date.toLocaleTimeString('en-PH', { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleDateString('en-PH', { month: 'short', day: 'numeric' });
}

function StoreAvatar({
  logoUrl,
  name,
  sizeClass = 'w-11 h-11',
}: {
  logoUrl?: string;
  name: string;
  sizeClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  return (
    <div
      className={`${sizeClass} rounded-xl overflow-hidden bg-zinc-900 border border-zinc-200 flex items-center justify-center shrink-0`}
    >
      {logoUrl && !imgFailed ? (
        <img
          src={logoUrl}
          alt={name}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <Store className="w-5 h-5 text-amber-400" />
      )}
    </div>
  );
}

/**
 * Preserved BUHKARI HOUSE Support Thread (Admin <-> Customer)
 */
function BuhkariSupportThread({
  customerId,
  customerName,
  customerMobile,
  customerEmail,
  conversation,
  orders,
  isVisible = true,
  onBack,
  onError,
}: {
  customerId: string;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  conversation: Conversation | null;
  orders: Order[];
  isVisible?: boolean;
  onBack?: () => void;
  onError: (title: string, body: string) => void;
}) {
  const [messages, setMessages] = useState<CustomerMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<MessageCategory>('general');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [sending, setSending] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const recentOrders = useMemo(() => orders.slice(0, 5), [orders]);

  useEffect(() => {
    setLoading(true);
    const q = query(
      getMessagesCollectionRef(),
      where('customerId', '==', customerId),
      limit(150)
    );

    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CustomerMessage)
          .sort((a, b) => getTimestampMs(a.timestamp) - getTimestampMs(b.timestamp));
        setMessages(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'CUSTOMER_MESSAGES');
        } catch (wrapped) {
          onError('Unable to load messages', formatUserFriendlyError(wrapped));
        }
      }
    );

    return () => unsub();
  }, [customerId, onError]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  useEffect(() => {
    if (!isVisible) return;
    const hasUnreadAdminMessages = messages.some(
      (m) => m.senderRole === 'admin' && m.readStatus === 'unread'
    );
    const hasUnreadCounter = Boolean(conversation && conversation.unreadCustomerCount > 0);
    if (!hasUnreadAdminMessages && !hasUnreadCounter) return;

    void markConversationReadByCustomer(customerId, messages, hasUnreadCounter).catch((err) => {
      console.warn('Read receipt sync note:', err);
    });
  }, [customerId, messages, conversation, isVisible]);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending) return;

    setSending(true);
    try {
      await sendCustomerMessage({
        customerId,
        customerName,
        customerMobile,
        customerEmail,
        messageText: trimmed,
        messageCategory: selectedCategory,
        relatedOrderId: selectedOrderId,
        hasExistingConversation: Boolean(conversation),
      });
      setDraft('');
      setSelectedCategory('general');
      setSelectedOrderId('');
      inputRef.current?.focus();
    } catch (err) {
      onError('Could not send message', formatUserFriendlyError(err));
    } finally {
      setSending(false);
    }
  };

  const applyQuickTopic = (topic: (typeof QUICK_TOPICS)[number]) => {
    setSelectedCategory(topic.category);
    if (topic.category === 'order' && recentOrders.length > 0) {
      const latest = recentOrders[0];
      setSelectedOrderId(latest.id);
      setDraft(`Hi Bailen Food Hub! I have a question about my order ${latest.orderNumber}.`);
    } else {
      setSelectedOrderId('');
      setDraft(topic.starter);
    }
    inputRef.current?.focus();
  };

  return (
    <div className="flex flex-col h-full bg-white overflow-hidden">
      {/* Chat Header */}
      <div className="px-4 py-3 bg-[#141416] text-white flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to conversations"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0 md:hidden transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <img
            src={BRAND_LOGO_URL}
            alt="Bailen Food Hub Support"
            className="w-10 h-10 rounded-full object-cover border border-amber-500/60 shrink-0"
          />
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold tracking-tight truncate">
              Bailen Food Hub Support
            </h2>
            <p className="text-[11px] text-zinc-300 truncate">
              Bailen Food Hub &amp; Marketplace Helpdesk
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300 shrink-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          Live
        </span>
      </div>

      {/* Quick Inquiry Topics Bar */}
      <div className="px-3.5 py-2 bg-zinc-50 border-b border-zinc-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
        <span className="text-[11px] font-medium text-zinc-500 shrink-0">Quick ask:</span>
        {QUICK_TOPICS.map((topic) => (
          <button
            key={topic.label}
            type="button"
            onClick={() => applyQuickTopic(topic)}
            className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
              selectedCategory === topic.category
                ? 'bg-[#991B1B] text-white border-[#991B1B]'
                : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
            }`}
          >
            {topic.icon === 'product' && <UtensilsCrossed className="w-3.5 h-3.5" />}
            {topic.icon === 'promotion' && <Tag className="w-3.5 h-3.5" />}
            {topic.icon === 'order' && <Package className="w-3.5 h-3.5" />}
            <span>{topic.label}</span>
          </button>
        ))}
      </div>

      {/* Message Thread Canvas */}
      <div className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-3 bg-[#FAFAFA]">
        {loading ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className={`flex ${n % 2 === 0 ? 'justify-end' : 'justify-start'}`}
              >
                <div className="h-14 w-56 rounded-2xl bg-zinc-200/80 animate-pulse" />
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-10 space-y-3">
            <div className="w-14 h-14 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-800">
              <MessageSquare className="w-7 h-7" />
            </div>
            <div className="space-y-1 max-w-sm">
              <h3 className="font-display text-lg font-bold text-zinc-900">
                Start a conversation with Bailen Food Hub
              </h3>
              <p className="text-xs sm:text-sm text-zinc-500 leading-relaxed">
                Ask about our Biryani, Bukhari, or Kabsa platters, delivery availability, special
                offers, or an active order. Your chat is completely private.
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const isCustomer = msg.senderRole === 'customer';
            const linkedOrder = msg.relatedOrderId
              ? orders.find((o) => o.id === msg.relatedOrderId)
              : null;

            return (
              <div
                key={msg.messageId}
                className={`flex items-end gap-2 ${isCustomer ? 'justify-end' : 'justify-start'}`}
              >
                {!isCustomer && (
                  <img
                    src={BRAND_LOGO_URL}
                    alt="Bailen Food Hub"
                    className="w-7 h-7 rounded-full object-cover border border-amber-500/40 shrink-0 mb-1"
                  />
                )}

                <div
                  className={`max-w-[82%] sm:max-w-[74%] rounded-2xl px-4 py-2.5 space-y-1 shadow-xs ${
                    isCustomer
                      ? 'bg-[#991B1B] text-white rounded-br-sm'
                      : 'bg-white text-zinc-900 border border-zinc-200 rounded-bl-sm'
                  }`}
                >
                  {!isCustomer && msg.messageCategory === 'announcement' && (
                    <div className="flex items-center gap-1 text-[11px] font-semibold text-amber-700 pb-0.5">
                      <Sparkles className="w-3 h-3" />
                      <span>Direct Announcement</span>
                    </div>
                  )}

                  {linkedOrder && (
                    <div
                      className={`text-[11px] font-mono-num font-medium px-2 py-0.5 rounded-md inline-block mb-0.5 ${
                        isCustomer
                          ? 'bg-white/15 text-amber-100'
                          : 'bg-zinc-100 text-zinc-700'
                      }`}
                    >
                      Order {linkedOrder.orderNumber}
                    </div>
                  )}

                  <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                    {msg.messageText}
                  </p>

                  <div
                    className={`flex items-center justify-end gap-1.5 text-[10px] pt-0.5 ${
                      isCustomer ? 'text-red-100/90' : 'text-zinc-400'
                    }`}
                  >
                    <span>
                      {getTimestampMs(msg.timestamp) ? formatDateTime(msg.timestamp) : 'Sending...'}
                    </span>
                    {isCustomer && (
                      <span
                        className="inline-flex items-center gap-0.5"
                        title={msg.readStatus === 'read' ? 'Read by Bailen Food Hub' : 'Sent'}
                      >
                        {msg.readStatus === 'read' ? (
                          <>
                            <CheckCheck className="w-3.5 h-3.5 text-amber-300" />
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
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>

      {/* Optional Order Reference Bar */}
      {selectedCategory === 'order' && recentOrders.length > 0 && (
        <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 flex items-center justify-between gap-2 text-xs shrink-0">
          <span className="text-amber-900 font-medium shrink-0">Regarding order:</span>
          <select
            value={selectedOrderId}
            onChange={(e) => setSelectedOrderId(e.target.value)}
            className="flex-1 max-w-xs bg-white border border-amber-300 rounded-lg px-2.5 py-1 text-xs text-zinc-800 focus:outline-none"
          >
            <option value="">General delivery question</option>
            {recentOrders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber} ({o.status.replace(/_/g, ' ')})
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Message Input Composer */}
      <form
        onSubmit={handleSend}
        className="p-3 sm:p-3.5 bg-white border-t border-zinc-200 flex items-center gap-2 shrink-0"
      >
        <input
          ref={inputRef}
          type="text"
          maxLength={FIELD_LIMITS.messageText}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message Bailen Food Hub..."
          className="flex-1 min-h-[46px] px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-[#991B1B]"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label="Send message"
          className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-1.5 shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
        </button>
      </form>
    </div>
  );
}

type SelectedThread =
  | { kind: 'ai' }
  | { kind: 'support' }
  | { kind: 'store'; storeId: string; conversationId?: string };

export function CustomerMessagesView({
  customerId,
  customerName,
  customerMobile,
  customerEmail,
  customerPhotoUrl = '',
  conversation,
  storeConversations,
  approvedStores,
  orders,
  initialTarget = null,
  onClearInitialTarget,
  onOpenStore,
  onError,
}: CustomerMessagesViewProps) {
  const [selectedThread, setSelectedThread] = useState<SelectedThread>({ kind: 'support' });
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [newChatModalOpen, setNewChatModalOpen] = useState(false);
  const [storePickerSearch, setStorePickerSearch] = useState('');
  const [aiConversation, setAiConversation] = useState<AiConversation | null>(null);
  const [customerTickets, setCustomerTickets] = useState<SupportTicket[]>([]);

  const aiConversationId = useMemo(
    () => getAiConversationId('customer', customerId),
    [customerId]
  );

  useEffect(() => {
    const unsubAiConv = subscribeToAiConversation(aiConversationId, setAiConversation);
    const unsubTickets = subscribeToUserSupportTickets(
      customerId,
      'customer',
      setCustomerTickets
    );
    return () => {
      unsubAiConv();
      unsubTickets();
    };
  }, [aiConversationId, customerId]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(min-width: 768px)');
    const onChange = () => setIsDesktop(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const isThreadPaneVisible = isDesktop || mobileShowThread;

  // Map approved stores by storeId for live metadata (logo, OPEN/CLOSED, approvalStatus)
  const storeById = useMemo(() => {
    const map = new Map<string, MarketplaceStore>();
    for (const s of approvedStores) {
      map.set(s.storeId, s);
    }
    return map;
  }, [approvedStores]);

  // Honor deep-links from "Message Store" button or FCM push notification tap
  useEffect(() => {
    if (!initialTarget) return;

    if (initialTarget.storeId) {
      setSelectedThread({
        kind: 'store',
        storeId: initialTarget.storeId,
        conversationId: initialTarget.conversationId,
      });
      setMobileShowThread(true);
      onClearInitialTarget?.();
      return;
    }

    if (initialTarget.conversationId) {
      const matched = storeConversations.find(
        (c) => c.conversationId === initialTarget.conversationId
      );
      if (matched) {
        setSelectedThread({
          kind: 'store',
          storeId: matched.storeId,
          conversationId: matched.conversationId,
        });
        setMobileShowThread(true);
        onClearInitialTarget?.();
      }
    }
  }, [initialTarget, storeConversations, onClearInitialTarget]);

  // Eligible approved & active stores customer can start a new chat with
  const messageableStores = useMemo(
    () =>
      approvedStores.filter(
        (s) => s.approvalStatus === 'APPROVED' && s.isActive && s.ownerUid !== customerId
      ),
    [approvedStores, customerId]
  );

  const filteredPickerStores = useMemo(() => {
    const q = storePickerSearch.trim().toLowerCase();
    if (!q) return messageableStores;
    return messageableStores.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.barangay.toLowerCase().includes(q)
    );
  }, [messageableStores, storePickerSearch]);

  const filteredStoreConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return storeConversations;
    return storeConversations.filter(
      (c) =>
        c.storeName.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q)
    );
  }, [storeConversations, searchQuery]);

  const totalStoreUnread = useMemo(
    () => computeTotalCustomerUnreadCount(storeConversations, null),
    [storeConversations]
  );

  const aiUnreadCount = useMemo(
    () => customerTickets.filter((t) => t.unreadByUser).length,
    [customerTickets]
  );

  const customerContextSummary = useMemo(() => {
    const latestOrders = orders
      .slice(0, 3)
      .map(
        (o) =>
          `Order ${o.orderNumber}: status=${o.status}, total=₱${Number(o.totalAmount || 0).toFixed(2)}`
      )
      .join('; ');
    return `Active approved stores: ${approvedStores.length}. ${
      latestOrders ? `Customer recent orders: ${latestOrders}.` : 'Customer has no recent orders yet.'
    }`;
  }, [orders, approvedStores.length]);

  const supportUnread = Math.max(0, Math.floor(Number(conversation?.unreadCustomerCount) || 0));
  const totalUnread = supportUnread + totalStoreUnread + aiUnreadCount;

  // Resolve active store chat target details
  const activeStoreChat = useMemo((): {
    targetStore: StoreChatTargetStore;
    existingConv: StoreConversation | null;
  } | null => {
    if (selectedThread.kind !== 'store') return null;
    const liveStore = storeById.get(selectedThread.storeId);
    const existingConv =
      storeConversations.find(
        (c) =>
          (selectedThread.conversationId && c.conversationId === selectedThread.conversationId) ||
          c.storeId === selectedThread.storeId
      ) || null;

    if (liveStore) {
      return {
        targetStore: {
          storeId: liveStore.storeId,
          name: liveStore.name,
          logoUrl: liveStore.logoUrl,
          ownerUid: liveStore.ownerUid,
          category: liveStore.category,
          approvalStatus: liveStore.approvalStatus,
          isActive: liveStore.isActive,
          isOpen: liveStore.isOpen,
          temporaryClosure: liveStore.temporaryClosure,
          operatingHours: liveStore.operatingHours,
        },
        existingConv,
      };
    }

    if (existingConv) {
      return {
        targetStore: {
          storeId: existingConv.storeId,
          name: existingConv.storeName,
          logoUrl: existingConv.storeLogoUrl,
          ownerUid: existingConv.storeOwnerUid,
          approvalStatus: 'SUSPENDED',
          isActive: false,
          isOpen: false,
          temporaryClosure: false,
        },
        existingConv,
      };
    }

    return null;
  }, [selectedThread, storeById, storeConversations]);

  const handleOpenAi = () => {
    setSelectedThread({ kind: 'ai' });
    setMobileShowThread(true);
  };

  const handleOpenSupport = () => {
    setSelectedThread({ kind: 'support' });
    setMobileShowThread(true);
  };

  const handleOpenStoreConversation = (storeId: string, conversationId?: string) => {
    setSelectedThread({ kind: 'store', storeId, conversationId });
    setMobileShowThread(true);
    setNewChatModalOpen(false);
    setStorePickerSearch('');
  };

  return (
    <div className="max-w-6xl mx-auto">
      <div className="h-[calc(100vh-11.5rem)] md:h-[calc(100vh-9.5rem)] min-h-[520px] bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-sm grid grid-cols-1 md:grid-cols-12">
        {/* LEFT PANE: Conversation List */}
        <aside
          className={`md:col-span-4 lg:col-span-4 border-r border-zinc-200 flex-col bg-white overflow-hidden ${
            mobileShowThread ? 'hidden md:flex' : 'flex'
          }`}
        >
          {/* Sidebar Header */}
          <div className="px-4 py-3.5 bg-[#141416] text-white flex items-center justify-between gap-2 shrink-0">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-display text-base sm:text-lg font-bold tracking-tight truncate">
                  Messages
                </h1>
                {totalUnread > 0 && (
                  <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono-num leading-none flex items-center justify-center">
                    {formatUnreadBadgeCount(totalUnread)}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-zinc-400 truncate">
                Bailen partner stores &amp; customer support
              </p>
            </div>
            <button
              type="button"
              onClick={() => setNewChatModalOpen(true)}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Message Store</span>
            </button>
          </div>

          {/* Search Conversations */}
          <div className="p-3 border-b border-zinc-200 bg-zinc-50 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search store conversations..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-white border border-zinc-200 text-xs sm:text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-[#991B1B]"
              />
            </div>
          </div>

          {/* Conversations Scroll Area */}
          <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
            {/* Pinned Bailen AI Assistant */}
            {(!searchQuery.trim() ||
              'bailen ai assistant help bot'.includes(searchQuery.trim().toLowerCase())) && (
              <button
                type="button"
                onClick={handleOpenAi}
                className={`w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors ${
                  selectedThread.kind === 'ai'
                    ? 'bg-red-50/70 border-l-4 border-l-[#991B1B]'
                    : 'hover:bg-zinc-50 border-l-4 border-l-transparent'
                }`}
              >
                <BailenAiAvatar sizeClass="w-11 h-11" variant="light" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-bold text-zinc-900 truncate">
                        {BAILEN_AI_DISPLAY_NAME}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold shrink-0">
                        AI
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-400 shrink-0">
                      {aiConversation?.updatedAtMs
                        ? formatCompactTime(aiConversation.updatedAtMs)
                        : '24/7'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-xs text-zinc-500 truncate">
                      {aiConversation?.lastMessagePreview ||
                        'Instant answers for orders, delivery & app help'}
                    </p>
                    {aiUnreadCount > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono-num leading-none flex items-center justify-center shrink-0">
                        {formatUnreadBadgeCount(aiUnreadCount)}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )}

            {/* Pinned Bailen Food Hub Support */}
            {(!searchQuery.trim() ||
              'bailen food hub support'.includes(searchQuery.trim().toLowerCase())) && (
              <button
                type="button"
                onClick={handleOpenSupport}
                className={`w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors ${
                  selectedThread.kind === 'support'
                    ? 'bg-red-50/70 border-l-4 border-l-[#991B1B]'
                    : 'hover:bg-zinc-50 border-l-4 border-l-transparent'
                }`}
              >
                <img
                  src={BRAND_LOGO_URL}
                  alt="Bailen Food Hub Support"
                  className="w-11 h-11 rounded-xl object-cover border border-amber-500/60 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-zinc-900 truncate">
                      Bailen Food Hub Support
                    </span>
                    <span className="text-[10px] text-zinc-400 shrink-0">
                      {formatCompactTime(conversation?.lastMessageTimestamp)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-xs text-zinc-500 truncate">
                      {conversation?.lastMessage || 'Ask Bailen Food Hub & delivery support'}
                    </p>
                    {supportUnread > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono-num leading-none flex items-center justify-center shrink-0">
                        {formatUnreadBadgeCount(supportUnread)}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )}

            {/* Section Header: Partner Stores */}
            <div className="px-3.5 py-2 bg-zinc-50/80 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-zinc-500">
              <span>Partner Store Chats ({storeConversations.length})</span>
              {totalStoreUnread > 0 && (
                <span className="text-[#991B1B]">{totalStoreUnread} unread</span>
              )}
            </div>

            {filteredStoreConversations.length === 0 ? (
              <div className="p-6 text-center space-y-2.5">
                <div className="w-11 h-11 rounded-xl bg-zinc-100 text-zinc-500 flex items-center justify-center mx-auto">
                  <Store className="w-5 h-5" />
                </div>
                <p className="text-xs font-semibold text-zinc-800">
                  {searchQuery.trim()
                    ? 'No matching store chats'
                    : 'No partner store conversations yet'}
                </p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  {searchQuery.trim()
                    ? 'Try searching a different store name.'
                    : 'Tap "Message Store" above or visit any approved Bailen partner store to start chatting.'}
                </p>
                {!searchQuery.trim() && messageableStores.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setNewChatModalOpen(true)}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 text-white text-xs font-semibold transition-colors"
                  >
                    Browse Partner Stores
                  </button>
                )}
              </div>
            ) : (
              filteredStoreConversations.map((conv) => {
                const liveStore = storeById.get(conv.storeId);
                const storeOpen = liveStore ? isStoreCurrentlyAcceptingOrders(liveStore) : false;
                const isSelected =
                  selectedThread.kind === 'store' && selectedThread.storeId === conv.storeId;

                return (
                  <button
                    key={conv.conversationId}
                    type="button"
                    onClick={() =>
                      handleOpenStoreConversation(conv.storeId, conv.conversationId)
                    }
                    className={`w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors ${
                      isSelected
                        ? 'bg-red-50/70 border-l-4 border-l-[#991B1B]'
                        : 'hover:bg-zinc-50 border-l-4 border-l-transparent'
                    }`}
                  >
                    <div className="relative shrink-0">
                      <StoreAvatar
                        logoUrl={liveStore?.logoUrl || conv.storeLogoUrl}
                        name={liveStore?.name || conv.storeName}
                      />
                      <span
                        title={storeOpen ? 'Store Open' : 'Store Closed'}
                        className={`w-2.5 h-2.5 rounded-full border-2 border-white absolute -bottom-0.5 -right-0.5 ${
                          storeOpen ? 'bg-emerald-500' : 'bg-zinc-400'
                        }`}
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm truncate ${
                            conv.unreadCustomerCount > 0
                              ? 'font-extrabold text-zinc-950'
                              : 'font-bold text-zinc-900'
                          }`}
                        >
                          {liveStore?.name || conv.storeName}
                        </span>
                        <span className="text-[10px] text-zinc-400 shrink-0">
                          {formatCompactTime(conv.lastMessageAt || conv.updatedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p
                          className={`text-xs truncate ${
                            conv.unreadCustomerCount > 0
                              ? 'font-semibold text-zinc-800'
                              : 'text-zinc-500'
                          }`}
                        >
                          {conv.lastMessageSenderRole === 'customer' ? 'You: ' : ''}
                          {conv.lastMessage || 'Tap to view conversation'}
                        </p>
                        {conv.unreadCustomerCount > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white text-[10px] font-bold font-mono-num leading-none flex items-center justify-center shrink-0">
                            {formatUnreadBadgeCount(conv.unreadCustomerCount)}
                          </span>
                        )}
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        {/* RIGHT PANE: Active Conversation Thread */}
        <section
          className={`md:col-span-8 lg:col-span-8 flex-col overflow-hidden bg-white ${
            mobileShowThread ? 'flex' : 'hidden md:flex'
          }`}
        >
          {selectedThread.kind === 'ai' ? (
            <BailenAiChatThread
              role="customer"
              variant="light"
              userId={customerId}
              userName={customerName}
              userEmail={customerEmail}
              contextSummary={customerContextSummary}
              isVisible={isThreadPaneVisible}
              onBack={() => setMobileShowThread(false)}
              onError={onError}
            />
          ) : selectedThread.kind === 'support' ? (
            <BuhkariSupportThread
              customerId={customerId}
              customerName={customerName}
              customerMobile={customerMobile}
              customerEmail={customerEmail}
              conversation={conversation}
              orders={orders}
              isVisible={isThreadPaneVisible}
              onBack={() => setMobileShowThread(false)}
              onError={onError}
            />
          ) : activeStoreChat ? (
            <StoreChatThread
              store={activeStoreChat.targetStore}
              existingConversation={activeStoreChat.existingConv}
              customerId={customerId}
              customerName={customerName}
              customerPhotoUrl={customerPhotoUrl}
              orders={orders}
              isVisible={isThreadPaneVisible}
              onBack={() => setMobileShowThread(false)}
              onOpenStore={onOpenStore}
              onError={onError}
            />
          ) : (
            <div className="h-full flex flex-col items-center justify-center p-8 text-center space-y-3 bg-[#FAFAFA]">
              <MessageSquare className="w-10 h-10 text-zinc-300" />
              <h2 className="font-display text-lg font-bold text-zinc-900">
                Select a conversation
              </h2>
              <p className="text-xs sm:text-sm text-zinc-500 max-w-sm">
                Choose a partner store from your conversation list or start a new chat with any
                approved Bailen store.
              </p>
            </div>
          )}
        </section>
      </div>

      {/* NEW PARTNER STORE CHAT PICKER MODAL */}
      {newChatModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setNewChatModalOpen(false)}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-xl border border-zinc-200 overflow-hidden max-h-[82vh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 bg-[#141416] text-white flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-base font-bold">Message a Partner Store</h2>
                <p className="text-[11px] text-zinc-300">
                  Approved &amp; active food stores in Bailen
                </p>
              </div>
              <button
                type="button"
                onClick={() => setNewChatModalOpen(false)}
                aria-label="Close store picker"
                className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-zinc-200 bg-zinc-50">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={storePickerSearch}
                  onChange={(e) => setStorePickerSearch(e.target.value)}
                  placeholder="Search store name or category..."
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 rounded-xl bg-white border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-zinc-100">
              {filteredPickerStores.length === 0 ? (
                <div className="p-8 text-center text-xs text-zinc-500">
                  No approved partner stores match your search right now.
                </div>
              ) : (
                filteredPickerStores.map((store) => {
                  const open = isStoreCurrentlyAcceptingOrders(store);
                  return (
                    <button
                      key={store.storeId}
                      type="button"
                      onClick={() => handleOpenStoreConversation(store.storeId)}
                      className="w-full px-4 py-3 text-left flex items-center gap-3 hover:bg-zinc-50 transition-colors"
                    >
                      <StoreAvatar logoUrl={store.logoUrl} name={store.name} sizeClass="w-11 h-11" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-bold text-zinc-900 truncate">
                            {store.name}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                              open
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-zinc-100 text-zinc-600 border border-zinc-200'
                            }`}
                          >
                            {open ? 'Open' : 'Closed'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 truncate mt-0.5">
                          {store.category} · Brgy. {store.barangay}
                        </p>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
