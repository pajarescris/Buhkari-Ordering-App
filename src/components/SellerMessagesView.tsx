import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCheck,
  MessageSquare,
  Search,
  Send,
  Store,
} from 'lucide-react';
import { formatDateTime, getTimestampMs } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  computeTotalSellerUnreadCount,
  formatUnreadBadgeCount,
  getUnreadIncomingMessageIds,
  markStoreConversationRead,
  sendStoreChatMessage,
  subscribeToConversationMessages,
} from '../lib/storeMessaging';
import {
  BAILEN_AI_DISPLAY_NAME,
  getAiConversationId,
  subscribeToAiConversation,
  subscribeToUserSupportTickets,
} from '../lib/bailenAssistant';
import {
  FIELD_LIMITS,
  type AiConversation,
  type MarketplaceStore,
  type Order,
  type StoreConversation,
  type StoreMessage,
  type StoreMessageTopic,
  type SupportTicket,
} from '../types';
import { BailenAiAvatar, BailenAiChatThread } from './BailenAiChatThread';

interface SellerMessagesViewProps {
  store: MarketplaceStore;
  sellerUid: string;
  sellerName?: string;
  sellerEmail?: string;
  sellerContextSummary?: string;
  conversations: StoreConversation[];
  orders: Order[];
  initialConversationId?: string | null;
  onClearInitialConversation?: () => void;
  onNotify: (text: string, kind?: 'ok' | 'err') => void;
}

const SELLER_QUICK_REPLIES = [
  'Yes, this dish is available today! Feel free to place your order.',
  'Freshly cooked upon order — usual prep time is 15–25 minutes.',
  'Sorry, that item is currently sold out for today.',
  'Your order is being prepared and will be handed to a Bailen rider shortly.',
];

function getInitials(name: string): string {
  const parts = String(name || 'C')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'C';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
}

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

function getTopicLabel(topic: StoreMessageTopic): string | null {
  switch (topic) {
    case 'availability':
      return 'Food Availability';
    case 'ingredients':
      return 'Ingredients & Options';
    case 'menu':
      return 'Menu Inquiry';
    case 'order':
      return 'Order Question';
    default:
      return null;
  }
}

function CustomerAvatar({
  photoUrl,
  name,
  sizeClass = 'w-10 h-10',
}: {
  photoUrl?: string;
  name: string;
  sizeClass?: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  return (
    <div
      className={`${sizeClass} rounded-full overflow-hidden bg-zinc-800 border border-zinc-700 flex items-center justify-center shrink-0`}
    >
      {photoUrl && !imgFailed ? (
        <img
          src={photoUrl}
          alt={name}
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <span className="text-xs font-bold text-amber-300">{getInitials(name)}</span>
      )}
    </div>
  );
}

export function SellerMessagesView({
  store,
  sellerUid,
  sellerName,
  sellerEmail,
  sellerContextSummary,
  conversations,
  orders,
  initialConversationId = null,
  onClearInitialConversation,
  onNotify,
}: SellerMessagesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'unread'>('all');
  const [selectedKind, setSelectedKind] = useState<'ai' | 'customer' | null>(null);
  const [selectedConvId, setSelectedConvId] = useState<string | null>(null);
  const [mobileShowThread, setMobileShowThread] = useState(false);
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const [aiConversation, setAiConversation] = useState<AiConversation | null>(null);
  const [sellerTickets, setSellerTickets] = useState<SupportTicket[]>([]);

  const [messages, setMessages] = useState<StoreMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [sessionUnreadIds, setSessionUnreadIds] = useState<Set<string>>(new Set());
  const [replyDraft, setReplyDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [storeLogoFailed, setStoreLogoFailed] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const capturedUnreadConvRef = useRef<string | null>(null);

  const aiConversationId = useMemo(
    () => getAiConversationId('seller', sellerUid, store.storeId),
    [sellerUid, store.storeId]
  );

  useEffect(() => {
    const unsubAiConv = subscribeToAiConversation(aiConversationId, setAiConversation);
    const unsubTickets = subscribeToUserSupportTickets(
      sellerUid,
      'seller',
      setSellerTickets
    );
    return () => {
      unsubAiConv();
      unsubTickets();
    };
  }, [aiConversationId, sellerUid]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const onChange = () => setIsDesktop(mql.matches);
    onChange();
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  const isThreadPaneVisible = isDesktop || mobileShowThread;

  useEffect(() => {
    setStoreLogoFailed(false);
  }, [store.logoUrl]);

  // Honor deep-links from push notification tap or Store Alerts click
  useEffect(() => {
    if (!initialConversationId) return;
    setSelectedKind('customer');
    setSelectedConvId(initialConversationId);
    setMobileShowThread(true);
    onClearInitialConversation?.();
  }, [initialConversationId, onClearInitialConversation]);

  // Auto-select first conversation (or Bailen AI Assistant when inbox has no customer chats yet)
  useEffect(() => {
    if (selectedKind !== null) return;
    if (conversations.length > 0) {
      setSelectedKind('customer');
      setSelectedConvId(conversations[0].conversationId);
    } else {
      setSelectedKind('ai');
    }
  }, [conversations, selectedKind]);

  const unreadAiTicketsCount = useMemo(
    () => sellerTickets.filter((t) => t.unreadByUser).length,
    [sellerTickets]
  );

  const computedSellerContext = useMemo(() => {
    if (sellerContextSummary) return sellerContextSummary;
    const pendingCount = orders.filter((o) =>
      ['placed', 'pending', 'confirmed', 'preparing'].includes(String(o.status || '').toLowerCase())
    ).length;
    return `Store: ${store.name} (${store.category}). Status: ${store.approvalStatus}, currently ${
      store.isOpen ? 'OPEN' : 'CLOSED'
    }. Active/pending orders: ${pendingCount}. Total strikes: ${store.strikeCount || 0}.`;
  }, [sellerContextSummary, store, orders]);

  const unreadConversationsCount = useMemo(
    () => conversations.filter((c) => c.unreadSellerCount > 0).length + (unreadAiTicketsCount > 0 ? 1 : 0),
    [conversations, unreadAiTicketsCount]
  );

  const totalUnreadMessages = useMemo(
    () => computeTotalSellerUnreadCount(conversations) + unreadAiTicketsCount,
    [conversations, unreadAiTicketsCount]
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (filterMode === 'unread' && c.unreadSellerCount === 0) return false;
      if (!q) return true;
      return (
        c.customerName.toLowerCase().includes(q) ||
        c.lastMessage.toLowerCase().includes(q)
      );
    });
  }, [conversations, searchQuery, filterMode]);

  const showAiConversationItem = useMemo(() => {
    if (filterMode === 'unread' && unreadAiTicketsCount === 0) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return 'bailen ai assistant help wallet store support'.includes(q);
  }, [filterMode, unreadAiTicketsCount, searchQuery]);

  const activeConversation = useMemo(() => {
    if (selectedKind === 'ai') return null;
    return (
      conversations.find((c) => c.conversationId === selectedConvId) ||
      filteredConversations[0] ||
      null
    );
  }, [selectedKind, conversations, filteredConversations, selectedConvId]);

  // Real-time messages subscription strictly scoped to this seller + selected conversation
  useEffect(() => {
    if (selectedKind === 'ai' || !activeConversation || !sellerUid) {
      setMessages([]);
      setLoadingMessages(false);
      return;
    }

    setLoadingMessages(true);
    const unsub = subscribeToConversationMessages(
      {
        conversationId: activeConversation.conversationId,
        viewerRole: 'seller',
        viewerUid: sellerUid,
      },
      (list) => {
        setMessages(list);
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        onNotify(formatUserFriendlyError(err), 'err');
      }
    );

    return () => unsub();
  }, [activeConversation?.conversationId, sellerUid, onNotify]);

  // Auto-scroll when messages arrive
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, activeConversation?.conversationId]);

  // Reset per-open unread indicator when switching conversations
  useEffect(() => {
    capturedUnreadConvRef.current = null;
    setSessionUnreadIds(new Set());
  }, [activeConversation?.conversationId]);

  // Capture incoming unread customer messages on open & mark them read when thread is actually visible
  useEffect(() => {
    if (!activeConversation || !sellerUid || !isThreadPaneVisible) return;

    const unreadIds = getUnreadIncomingMessageIds(messages, sellerUid);
    if (
      !loadingMessages &&
      unreadIds.length > 0 &&
      capturedUnreadConvRef.current !== activeConversation.conversationId
    ) {
      capturedUnreadConvRef.current = activeConversation.conversationId;
      setSessionUnreadIds(new Set(unreadIds));
    }

    const hasUnreadCounter = activeConversation.unreadSellerCount > 0;
    if (unreadIds.length === 0 && !hasUnreadCounter) return;

    void markStoreConversationRead({
      conversation: activeConversation,
      messages,
      viewerRole: 'seller',
      viewerUid: sellerUid,
    });
  }, [activeConversation, messages, sellerUid, isThreadPaneVisible, loadingMessages]);

  const handleSelectAi = () => {
    setSelectedKind('ai');
    setMobileShowThread(true);
  };

  const handleSelectConversation = (conv: StoreConversation) => {
    setSelectedKind('customer');
    setSelectedConvId(conv.conversationId);
    setMobileShowThread(true);
  };

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = replyDraft.trim();
    if (!trimmed || sending || !activeConversation) return;

    setSending(true);
    try {
      await sendStoreChatMessage({
        store,
        customerId: activeConversation.customerId,
        customerName: activeConversation.customerName,
        customerPhotoUrl: activeConversation.customerPhotoUrl,
        senderUid: sellerUid,
        senderRole: 'seller',
        content: trimmed,
        topic: 'general',
        relatedOrderId: activeConversation.relatedOrderId || '',
      });
      setReplyDraft('');
      setSessionUnreadIds(new Set());
      inputRef.current?.focus();
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'err');
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-serif text-xl font-bold text-white">Customer Messages</h2>
          <p className="text-xs text-zinc-400">
            Private real-time chat exclusively for {store.name} ·{' '}
            {totalUnreadMessages > 0
              ? `${totalUnreadMessages} unread message${totalUnreadMessages === 1 ? '' : 's'}`
              : 'All caught up'}
          </p>
        </div>
      </div>

      <div className="rounded-2xl border border-zinc-800 bg-[#141416] overflow-hidden grid grid-cols-1 lg:grid-cols-12 h-[calc(100vh-14.5rem)] min-h-[520px]">
        {/* LEFT PANE: Customer Conversation List */}
        <aside
          className={`lg:col-span-4 border-r border-zinc-800/90 flex-col overflow-hidden ${
            mobileShowThread ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Search & Filter Controls */}
          <div className="p-3.5 border-b border-zinc-800/90 space-y-2.5 bg-zinc-950/60 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search customer or message..."
                className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`flex-1 min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  filterMode === 'all'
                    ? 'bg-[#991B1B] text-white'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
                }`}
              >
                All ({conversations.length})
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('unread')}
                className={`flex-1 min-h-[34px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  filterMode === 'unread'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-900 text-zinc-400 hover:text-white border border-zinc-800'
                }`}
              >
                Unread ({unreadConversationsCount})
              </button>
            </div>
          </div>

          {/* Conversations List */}
          <div className="flex-1 overflow-y-auto divide-y divide-zinc-800/70">
            {/* Pinned Seller Bailen AI Assistant */}
            {showAiConversationItem && (
              <button
                type="button"
                onClick={handleSelectAi}
                className={`w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors ${
                  selectedKind === 'ai'
                    ? 'bg-zinc-800/90 border-l-4 border-l-amber-400'
                    : 'hover:bg-zinc-900/80 border-l-4 border-l-transparent'
                }`}
              >
                <BailenAiAvatar sizeClass="w-10 h-10" variant="dark" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-bold text-white truncate">
                        {BAILEN_AI_DISPLAY_NAME}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-bold shrink-0">
                        AI
                      </span>
                    </div>
                    <span className="text-[10px] text-zinc-500 shrink-0">
                      {aiConversation?.updatedAtMs
                        ? formatCompactTime(aiConversation.updatedAtMs)
                        : '24/7'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between gap-2 mt-0.5">
                    <p className="text-xs text-zinc-400 truncate">
                      {aiConversation?.lastMessagePreview ||
                        'Ask about orders, Dual Wallet, promos & policies'}
                    </p>
                    {unreadAiTicketsCount > 0 && (
                      <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shrink-0">
                        {formatUnreadBadgeCount(unreadAiTicketsCount)}
                      </span>
                    )}
                  </div>
                </div>
              </button>
            )}

            {filteredConversations.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <MessageSquare className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-xs font-semibold text-zinc-300">
                  {searchQuery.trim()
                    ? 'No matching customer conversations'
                    : filterMode === 'unread'
                    ? 'No unread customer messages'
                    : 'No customer messages yet'}
                </p>
                <p className="text-[11px] text-zinc-500 leading-relaxed">
                  When Bailen customers message {store.name} from your storefront, their chats will
                  appear here in real time.
                </p>
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isSelected =
                  selectedKind !== 'ai' &&
                  activeConversation?.conversationId === conv.conversationId;
                return (
                  <button
                    key={conv.conversationId}
                    type="button"
                    onClick={() => handleSelectConversation(conv)}
                    className={`w-full text-left px-3.5 py-3 flex items-center gap-3 transition-colors ${
                      isSelected
                        ? 'bg-zinc-800/90 border-l-4 border-l-amber-400'
                        : 'hover:bg-zinc-900/80 border-l-4 border-l-transparent'
                    }`}
                  >
                    <CustomerAvatar
                      photoUrl={conv.customerPhotoUrl}
                      name={conv.customerName}
                      sizeClass="w-10 h-10"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-sm truncate ${
                            conv.unreadSellerCount > 0
                              ? 'font-extrabold text-white'
                              : 'font-semibold text-zinc-200'
                          }`}
                        >
                          {conv.customerName}
                        </span>
                        <span className="text-[10px] text-zinc-500 shrink-0">
                          {formatCompactTime(conv.lastMessageAt || conv.updatedAt)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 mt-0.5">
                        <p
                          className={`text-xs truncate ${
                            conv.unreadSellerCount > 0
                              ? 'text-zinc-200 font-medium'
                              : 'text-zinc-400'
                          }`}
                        >
                          {conv.lastMessageSenderRole === 'seller' ? 'You: ' : ''}
                          {conv.lastMessage}
                        </p>
                        {conv.unreadSellerCount > 0 && (
                          <span className="min-w-[20px] h-5 px-1.5 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shrink-0">
                            {formatUnreadBadgeCount(conv.unreadSellerCount)}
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

        {/* RIGHT PANE: Active AI or Customer Thread */}
        <section
          className={`lg:col-span-8 flex-col overflow-hidden bg-[#101013] ${
            mobileShowThread ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {selectedKind === 'ai' ? (
            <BailenAiChatThread
              role="seller"
              variant="dark"
              userId={sellerUid}
              userName={sellerName || store.ownerName || store.name}
              userEmail={sellerEmail || store.ownerEmail || ''}
              storeId={store.storeId}
              storeName={store.name}
              contextSummary={computedSellerContext}
              isVisible={isThreadPaneVisible}
              onBack={() => setMobileShowThread(false)}
              onError={(_title, body) => onNotify(body, 'err')}
            />
          ) : !activeConversation ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2.5">
              <div className="w-14 h-14 rounded-2xl bg-zinc-900 border border-zinc-800 flex items-center justify-center text-amber-400">
                <MessageSquare className="w-7 h-7" />
              </div>
              <h3 className="font-serif text-lg font-bold text-white">
                Select a conversation
              </h3>
              <p className="text-xs text-zinc-400 max-w-sm">
                Chat with Bailen AI Assistant for instant store help, or reply to customer food and order inquiries in real time.
              </p>
            </div>
          ) : (
            <>
              {/* Active Thread Header */}
              <div className="px-4 py-3 border-b border-zinc-800 bg-[#141416] flex items-center justify-between gap-3 shrink-0">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setMobileShowThread(false)}
                    aria-label="Back to customer list"
                    className="w-9 h-9 rounded-xl bg-zinc-800 hover:bg-zinc-700 flex items-center justify-center text-zinc-100 lg:hidden shrink-0"
                  >
                    <ArrowLeft className="w-4 h-4" />
                  </button>
                  <CustomerAvatar
                    photoUrl={activeConversation.customerPhotoUrl}
                    name={activeConversation.customerName}
                    sizeClass="w-10 h-10"
                  />
                  <div className="min-w-0">
                    <h3 className="text-sm sm:text-base font-bold text-white truncate">
                      {activeConversation.customerName}
                    </h3>
                    <p className="text-[11px] text-zinc-400 truncate">
                      Customer inquiry · {store.name}
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-400 shrink-0">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" />
                  Live
                </span>
              </div>

              {/* Quick Seller Reply Bar */}
              <div className="px-3.5 py-2 border-b border-zinc-800/80 bg-zinc-950/60 flex items-center gap-1.5 overflow-x-auto shrink-0">
                <span className="text-[11px] font-medium text-zinc-500 shrink-0 mr-0.5">
                  Quick reply:
                </span>
                {SELLER_QUICK_REPLIES.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      setReplyDraft(preset);
                      inputRef.current?.focus();
                    }}
                    className="min-h-[32px] px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-200 whitespace-nowrap shrink-0 transition-colors"
                  >
                    {preset.length > 36 ? `${preset.slice(0, 36)}…` : preset}
                  </button>
                ))}
              </div>

              {/* Messages Scroll Area */}
              <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3">
                {loadingMessages ? (
                  <div className="space-y-3 py-4">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className={`flex ${n % 2 === 0 ? 'justify-end' : 'justify-start'}`}
                      >
                        <div className="h-14 w-52 rounded-2xl bg-zinc-800/80 animate-pulse" />
                      </div>
                    ))}
                  </div>
                ) : messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                    No messages in this thread yet.
                  </div>
                ) : (
                  messages.map((msg, idx) => {
                    const isSeller = msg.senderRole === 'seller';
                    const isSessionUnread = !isSeller && sessionUnreadIds.has(msg.messageId);
                    const prevMsg = idx > 0 ? messages[idx - 1] : null;
                    const showUnreadDivider =
                      isSessionUnread &&
                      (!prevMsg || prevMsg.senderRole === 'seller' || !sessionUnreadIds.has(prevMsg.messageId));
                    const linkedOrder = msg.relatedOrderId
                      ? orders.find((o) => o.id === msg.relatedOrderId)
                      : null;
                    const topicLabel = getTopicLabel(msg.topic);

                    return (
                      <React.Fragment key={msg.messageId}>
                        {showUnreadDivider && (
                          <div className="flex items-center gap-2 py-1" role="status">
                            <div className="flex-1 h-px bg-red-500/35" />
                            <span className="text-[10px] font-bold uppercase tracking-wider text-red-400 flex items-center gap-1.5">
                              <span className="w-1.5 h-1.5 rounded-full bg-red-500" />
                              Unread messages
                            </span>
                            <div className="flex-1 h-px bg-red-500/35" />
                          </div>
                        )}
                      <div
                        className={`flex items-end gap-2 ${
                          isSeller ? 'justify-end' : 'justify-start'
                        }`}
                      >
                        {!isSeller && (
                          <CustomerAvatar
                            photoUrl={activeConversation.customerPhotoUrl}
                            name={activeConversation.customerName}
                            sizeClass="w-7 h-7"
                          />
                        )}

                        <div
                          className={`max-w-[82%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 space-y-1 ${
                            isSeller
                              ? 'bg-[#991B1B] text-white rounded-br-sm'
                              : 'bg-zinc-800/95 text-zinc-100 border border-zinc-700/80 rounded-bl-sm'
                          }`}
                        >
                          {(topicLabel || linkedOrder) && (
                            <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                              {topicLabel && (
                                <span
                                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                    isSeller
                                      ? 'bg-white/15 text-amber-100'
                                      : 'bg-zinc-900 text-amber-300 border border-zinc-700'
                                  }`}
                                >
                                  {topicLabel}
                                </span>
                              )}
                              {linkedOrder && (
                                <span
                                  className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                                    isSeller
                                      ? 'bg-amber-400/20 text-amber-100'
                                      : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                  }`}
                                >
                                  Order {linkedOrder.orderNumber}
                                </span>
                              )}
                            </div>
                          )}

                          <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                            {msg.content}
                          </p>

                          <div
                            className={`flex items-center justify-end gap-1.5 text-[10px] pt-0.5 ${
                              isSeller ? 'text-red-100/85' : 'text-zinc-400'
                            }`}
                          >
                            <span>
                              {getTimestampMs(msg.createdAt)
                                ? formatDateTime(msg.createdAt)
                                : 'Sending...'}
                            </span>
                            {isSeller && (
                              <span className="inline-flex items-center gap-0.5">
                                {msg.isRead || msg.deliveryStatus === 'read' ? (
                                  <>
                                    <CheckCheck className="w-3.5 h-3.5 text-amber-300" />
                                    <span>Read</span>
                                  </>
                                ) : msg.deliveryStatus === 'delivered' ? (
                                  <>
                                    <CheckCheck className="w-3.5 h-3.5 text-red-100" />
                                    <span>Delivered</span>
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

                        {isSeller && (
                          <div className="w-7 h-7 rounded-full overflow-hidden bg-zinc-900 border border-amber-500/50 flex items-center justify-center shrink-0 mb-1">
                            {store.logoUrl && !storeLogoFailed ? (
                              <img
                                src={store.logoUrl}
                                alt={store.name}
                                onError={() => setStoreLogoFailed(true)}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <Store className="w-3.5 h-3.5 text-amber-400" />
                            )}
                          </div>
                        )}
                      </div>
                      </React.Fragment>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              {/* Seller Reply Input */}
              <form
                onSubmit={handleSendReply}
                className="p-3 sm:p-3.5 border-t border-zinc-800 bg-[#141416] flex items-center gap-2 shrink-0"
              >
                <input
                  ref={inputRef}
                  type="text"
                  maxLength={FIELD_LIMITS.messageText}
                  value={replyDraft}
                  onChange={(e) => setReplyDraft(e.target.value)}
                  placeholder={`Reply to ${activeConversation.customerName}...`}
                  className="flex-1 min-h-[46px] px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={sending || !replyDraft.trim()}
                  aria-label="Send reply"
                  className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-sm font-bold disabled:opacity-45 transition-colors inline-flex items-center justify-center gap-1.5 shrink-0"
                >
                  <Send className="w-4 h-4" />
                  <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
                </button>
              </form>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
