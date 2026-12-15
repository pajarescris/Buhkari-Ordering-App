import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  ExternalLink,
  HelpCircle,
  MessageSquare,
  Package,
  Send,
  Store,
  UtensilsCrossed,
} from 'lucide-react';
import { formatDateTime, getTimestampMs } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import { isStoreCurrentlyAcceptingOrders } from '../lib/marketplace';
import {
  buildStoreConversationId,
  getUnreadIncomingMessageIds,
  markStoreConversationRead,
  sendStoreChatMessage,
  subscribeToConversationMessages,
} from '../lib/storeMessaging';
import {
  FIELD_LIMITS,
  type MarketplaceStore,
  type Order,
  type StoreConversation,
  type StoreMessage,
  type StoreMessageTopic,
} from '../types';

export interface StoreChatTargetStore {
  storeId: string;
  name: string;
  logoUrl: string;
  ownerUid: string;
  category?: string;
  approvalStatus: MarketplaceStore['approvalStatus'];
  isActive: boolean;
  isOpen?: boolean;
  temporaryClosure?: boolean;
  operatingHours?: string;
}

interface StoreChatThreadProps {
  store: StoreChatTargetStore;
  existingConversation: StoreConversation | null;
  customerId: string;
  customerName: string;
  customerPhotoUrl?: string;
  orders: Order[];
  compactHeight?: boolean;
  isVisible?: boolean;
  onBack?: () => void;
  onOpenStore?: (storeId: string) => void;
  onError: (title: string, body: string) => void;
}

const FOOD_INQUIRY_TOPICS: Array<{
  label: string;
  topic: StoreMessageTopic;
  starter: (storeName: string) => string;
  icon: 'availability' | 'ingredients' | 'menu' | 'order';
}> = [
  {
    label: 'Availability',
    topic: 'availability',
    starter: (name) => `Hi ${name}! Are your dishes currently available for delivery today?`,
    icon: 'availability',
  },
  {
    label: 'Ingredients & Options',
    topic: 'ingredients',
    starter: (name) =>
      `Hello ${name}! Could you share the ingredients and menu options for your dishes?`,
    icon: 'ingredients',
  },
  {
    label: 'Menu Inquiry',
    topic: 'menu',
    starter: (name) => `Hi ${name}! I have a quick question about your menu and serving sizes.`,
    icon: 'menu',
  },
  {
    label: 'My Order',
    topic: 'order',
    starter: (name) => `Hi ${name}! I have a question regarding my order.`,
    icon: 'order',
  },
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

export function StoreChatThread({
  store,
  existingConversation,
  customerId,
  customerName,
  customerPhotoUrl = '',
  orders,
  compactHeight = false,
  isVisible = true,
  onBack,
  onOpenStore,
  onError,
}: StoreChatThreadProps) {
  const conversationId = useMemo(
    () => existingConversation?.conversationId || buildStoreConversationId(store.storeId, customerId),
    [existingConversation?.conversationId, store.storeId, customerId]
  );

  const [messages, setMessages] = useState<StoreMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionUnreadIds, setSessionUnreadIds] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState('');
  const [selectedTopic, setSelectedTopic] = useState<StoreMessageTopic>('general');
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [sending, setSending] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [customerAvatarError, setCustomerAvatarError] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const capturedUnreadConvRef = useRef<string | null>(null);

  useEffect(() => {
    setLogoError(false);
  }, [store.logoUrl]);

  useEffect(() => {
    setCustomerAvatarError(false);
  }, [customerPhotoUrl]);

  // Orders linked to this store first, then other recent orders
  const relevantOrders = useMemo(() => {
    const storeOrders = orders.filter((o) => o.storeId === store.storeId);
    const otherOrders = orders.filter((o) => o.storeId !== store.storeId);
    return [...storeOrders, ...otherOrders].slice(0, 6);
  }, [orders, store.storeId]);

  const isOwnStore = Boolean(customerId && store.ownerUid && customerId === store.ownerUid);
  const canSendNewMessages =
    !isOwnStore && store.approvalStatus === 'APPROVED' && Boolean(store.isActive);

  const storeAcceptingOrders = useMemo(() => {
    if (store.approvalStatus !== 'APPROVED' || !store.isActive) return false;
    return isStoreCurrentlyAcceptingOrders({
      approvalStatus: store.approvalStatus,
      isActive: store.isActive,
      isOpen: store.isOpen ?? true,
      temporaryClosure: store.temporaryClosure ?? false,
    } as MarketplaceStore);
  }, [store.approvalStatus, store.isActive, store.isOpen, store.temporaryClosure]);

  // Real-time Firestore listener scoped strictly to this customer + conversation
  useEffect(() => {
    if (!customerId || !conversationId || isOwnStore) {
      setMessages([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    const unsub = subscribeToConversationMessages(
      {
        conversationId,
        viewerRole: 'customer',
        viewerUid: customerId,
      },
      (list) => {
        setMessages(list);
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        onError('Unable to load store chat', formatUserFriendlyError(err));
      }
    );
    return () => unsub();
  }, [conversationId, customerId, isOwnStore, onError]);

  // Smooth auto-scroll on new messages
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  // Reset per-open unread indicator when switching conversations
  useEffect(() => {
    capturedUnreadConvRef.current = null;
    setSessionUnreadIds(new Set());
  }, [conversationId]);

  // Capture incoming unread store replies on open & automatically mark them read while visible
  useEffect(() => {
    if (!existingConversation || isOwnStore || !isVisible) return;

    const unreadIds = getUnreadIncomingMessageIds(messages, customerId);
    if (
      !loading &&
      unreadIds.length > 0 &&
      capturedUnreadConvRef.current !== conversationId
    ) {
      capturedUnreadConvRef.current = conversationId;
      setSessionUnreadIds(new Set(unreadIds));
    }

    const hasUnreadCounter = existingConversation.unreadCustomerCount > 0;
    if (unreadIds.length === 0 && !hasUnreadCounter) return;

    void markStoreConversationRead({
      conversation: existingConversation,
      messages,
      viewerRole: 'customer',
      viewerUid: customerId,
    });
  }, [existingConversation, messages, customerId, isOwnStore, isVisible, loading, conversationId]);

  const handleSelectTopic = (item: (typeof FOOD_INQUIRY_TOPICS)[number]) => {
    setSelectedTopic(item.topic);
    if (item.topic === 'order' && relevantOrders.length > 0) {
      const targetOrder = relevantOrders[0];
      setSelectedOrderId(targetOrder.id);
      setDraft(`Hi ${store.name}! I have a question about my order ${targetOrder.orderNumber}.`);
    } else {
      setSelectedOrderId('');
      setDraft(item.starter(store.name));
    }
    inputRef.current?.focus();
  };

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || sending || !canSendNewMessages) return;

    const chosenOrder = selectedOrderId
      ? orders.find((o) => o.id === selectedOrderId)
      : undefined;

    setSending(true);
    try {
      await sendStoreChatMessage({
        store: {
          storeId: store.storeId,
          name: store.name,
          logoUrl: store.logoUrl,
          ownerUid: store.ownerUid,
          approvalStatus: store.approvalStatus,
          isActive: store.isActive,
        },
        customerId,
        customerName,
        customerPhotoUrl,
        senderUid: customerId,
        senderRole: 'customer',
        content: trimmed,
        topic: selectedTopic,
        relatedOrderId: chosenOrder?.id || '',
        orderNumber: chosenOrder?.orderNumber || '',
      });
      setDraft('');
      setSelectedTopic('general');
      setSelectedOrderId('');
      setSessionUnreadIds(new Set());
      inputRef.current?.focus();
    } catch (err) {
      onError('Could not send message', formatUserFriendlyError(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className={`flex flex-col bg-white overflow-hidden ${
        compactHeight
          ? 'h-[540px] rounded-2xl border border-zinc-200 shadow-sm'
          : 'h-full'
      }`}
    >
      {/* Store Chat Header */}
      <div className="px-4 py-3 bg-[#141416] text-white flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to conversations"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <div className="w-10 h-10 rounded-xl overflow-hidden bg-zinc-800 border border-amber-500/50 flex items-center justify-center shrink-0">
            {store.logoUrl && !logoError ? (
              <img
                src={store.logoUrl}
                alt={store.name}
                onError={() => setLogoError(true)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Store className="w-5 h-5 text-amber-400" />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="font-display text-sm sm:text-base font-bold truncate">{store.name}</h2>
              <span
                className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0 ${
                  storeAcceptingOrders
                    ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                    : 'bg-zinc-700 text-zinc-300 border border-zinc-600'
                }`}
              >
                {storeAcceptingOrders ? 'Open' : 'Closed'}
              </span>
            </div>
            <p className="text-[11px] text-zinc-300 truncate">
              {store.category ? `${store.category} · ` : ''}
              Direct partner store chat
            </p>
          </div>
        </div>

        {onOpenStore && store.approvalStatus === 'APPROVED' && store.isActive && (
          <button
            type="button"
            onClick={() => onOpenStore(store.storeId)}
            className="min-h-[36px] px-2.5 sm:px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold text-amber-200 inline-flex items-center gap-1.5 shrink-0 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Storefront</span>
          </button>
        )}
      </div>

      {/* Quick Food Inquiry Bar */}
      {canSendNewMessages && (
        <div className="px-3.5 py-2 bg-zinc-50 border-b border-zinc-200 flex items-center gap-1.5 overflow-x-auto shrink-0">
          <span className="text-[11px] font-medium text-zinc-500 shrink-0 mr-0.5">Quick ask:</span>
          {FOOD_INQUIRY_TOPICS.map((item) => (
            <button
              key={item.topic}
              type="button"
              onClick={() => handleSelectTopic(item)}
              className={`min-h-[34px] px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                selectedTopic === item.topic
                  ? 'bg-[#991B1B] text-white border-[#991B1B]'
                  : 'bg-white text-zinc-700 border-zinc-200 hover:border-zinc-400'
              }`}
            >
              {item.icon === 'availability' && <UtensilsCrossed className="w-3.5 h-3.5" />}
              {item.icon === 'ingredients' && <HelpCircle className="w-3.5 h-3.5" />}
              {item.icon === 'menu' && <Store className="w-3.5 h-3.5" />}
              {item.icon === 'order' && <Package className="w-3.5 h-3.5" />}
              <span>{item.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Own Store Notice */}
      {isOwnStore ? (
        <div className="flex-1 flex flex-col items-center justify-center p-6 text-center bg-[#FAFAFA] space-y-2">
          <Store className="w-10 h-10 text-[#991B1B]" />
          <h3 className="font-display text-base font-bold text-zinc-900">
            This is your partner store
          </h3>
          <p className="text-xs sm:text-sm text-zinc-600 max-w-sm leading-relaxed">
            To view and reply to customer messages for {store.name}, open the Messages section inside
            your Seller Dashboard.
          </p>
        </div>
      ) : (
        <>
          {/* Live Message Thread */}
          <div className="flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-3 bg-[#FAFAFA]">
            {loading ? (
              <div className="space-y-3 py-4">
                {[1, 2, 3].map((n) => (
                  <div
                    key={n}
                    className={`flex ${n % 2 === 0 ? 'justify-end' : 'justify-start'}`}
                  >
                    <div className="h-14 w-52 rounded-2xl bg-zinc-200/80 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-4 py-8 space-y-3">
                <div className="w-14 h-14 rounded-2xl bg-red-50 border border-red-200 flex items-center justify-center text-[#991B1B]">
                  <MessageSquare className="w-7 h-7" />
                </div>
                <div className="space-y-1 max-w-sm">
                  <h3 className="font-display text-base sm:text-lg font-bold text-zinc-900">
                    Message {store.name}
                  </h3>
                  <p className="text-xs sm:text-sm text-zinc-500 leading-relaxed">
                    Ask directly about dish availability, ingredients, menu options, serving sizes,
                    or your order. Replies arrive here in real time.
                  </p>
                </div>
              </div>
            ) : (
              messages.map((msg, idx) => {
                const isCustomer = msg.senderRole === 'customer';
                const isSessionUnread =
                  !isCustomer &&
                  msg.senderUid !== customerId &&
                  sessionUnreadIds.has(msg.messageId);
                const prevMsg = idx > 0 ? messages[idx - 1] : null;
                const showUnreadDivider =
                  isSessionUnread &&
                  (!prevMsg ||
                    prevMsg.senderRole === 'customer' ||
                    !sessionUnreadIds.has(prevMsg.messageId));
                const linkedOrder = msg.relatedOrderId
                  ? orders.find((o) => o.id === msg.relatedOrderId)
                  : null;
                const topicLabel = getTopicLabel(msg.topic);

                return (
                  <React.Fragment key={msg.messageId}>
                    {showUnreadDivider && (
                      <div className="flex items-center gap-2 py-1" role="status">
                        <div className="flex-1 h-px bg-red-200" />
                        <span className="text-[10px] font-bold uppercase tracking-wider text-red-600 flex items-center gap-1.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-red-600" />
                          New messages
                        </span>
                        <div className="flex-1 h-px bg-red-200" />
                      </div>
                    )}
                  <div
                    className={`flex items-end gap-2 ${isCustomer ? 'justify-end' : 'justify-start'}`}
                  >
                    {/* Store Logo Avatar for Seller Replies */}
                    {!isCustomer && (
                      <div className="w-7 h-7 rounded-full overflow-hidden bg-zinc-900 border border-amber-500/50 flex items-center justify-center shrink-0 mb-1">
                        {store.logoUrl && !logoError ? (
                          <img
                            src={store.logoUrl}
                            alt={store.name}
                            onError={() => setLogoError(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Store className="w-3.5 h-3.5 text-amber-400" />
                        )}
                      </div>
                    )}

                    {/* Message Bubble */}
                    <div
                      className={`max-w-[82%] sm:max-w-[74%] rounded-2xl px-3.5 py-2.5 space-y-1 shadow-xs ${
                        isCustomer
                          ? 'bg-[#991B1B] text-white rounded-br-sm'
                          : 'bg-white text-zinc-900 border border-zinc-200 rounded-bl-sm'
                      }`}
                    >
                      {(topicLabel || linkedOrder) && (
                        <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                          {topicLabel && (
                            <span
                              className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${
                                isCustomer
                                  ? 'bg-white/15 text-amber-100'
                                  : 'bg-zinc-100 text-zinc-700'
                              }`}
                            >
                              {topicLabel}
                            </span>
                          )}
                          {linkedOrder && (
                            <span
                              className={`text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded ${
                                isCustomer
                                  ? 'bg-amber-400/20 text-amber-100'
                                  : 'bg-amber-50 text-amber-900 border border-amber-200'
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
                          isCustomer ? 'text-red-100/90' : 'text-zinc-400'
                        }`}
                      >
                        <span>
                          {getTimestampMs(msg.createdAt)
                            ? formatDateTime(msg.createdAt)
                            : 'Sending...'}
                        </span>
                        {isCustomer && (
                          <span
                            className="inline-flex items-center gap-0.5"
                            title={
                              msg.isRead || msg.deliveryStatus === 'read'
                                ? `Read by ${store.name}`
                                : msg.deliveryStatus === 'delivered'
                                ? 'Delivered'
                                : 'Sent'
                            }
                          >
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

                    {/* Customer Profile Avatar */}
                    {isCustomer && (
                      <div className="w-7 h-7 rounded-full overflow-hidden bg-zinc-800 border border-zinc-300 flex items-center justify-center shrink-0 mb-1">
                        {customerPhotoUrl && !customerAvatarError ? (
                          <img
                            src={customerPhotoUrl}
                            alt={customerName}
                            onError={() => setCustomerAvatarError(true)}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <span className="text-[10px] font-bold text-white">
                            {getInitials(customerName)}
                          </span>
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

          {/* Optional Order Reference Bar */}
          {canSendNewMessages && selectedTopic === 'order' && relevantOrders.length > 0 && (
            <div className="px-4 py-2 bg-amber-50 border-t border-amber-200 flex items-center justify-between gap-2 text-xs shrink-0">
              <span className="text-amber-900 font-medium shrink-0">Attach order:</span>
              <select
                value={selectedOrderId}
                onChange={(e) => setSelectedOrderId(e.target.value)}
                className="flex-1 max-w-xs bg-white border border-amber-300 rounded-lg px-2.5 py-1.5 text-xs text-zinc-800 focus:outline-none"
              >
                <option value="">General order inquiry</option>
                {relevantOrders.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.orderNumber} · {o.storeName || 'Order'} ({o.status.replace(/_/g, ' ')})
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Inactive / Unapproved Store Guard Notice */}
          {!canSendNewMessages ? (
            <div className="p-3.5 bg-zinc-100 border-t border-zinc-200 flex items-center gap-2 text-xs text-zinc-600 shrink-0">
              <AlertCircle className="w-4 h-4 text-zinc-500 shrink-0" />
              <span>
                This store is currently inactive and cannot receive new messages right now. Your
                past chat history remains visible above.
              </span>
            </div>
          ) : (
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
                placeholder={`Message ${store.name}...`}
                className="flex-1 min-h-[46px] px-3.5 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-[#991B1B]"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label="Send message to store"
                className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors inline-flex items-center justify-center gap-1.5 shrink-0"
              >
                <Send className="w-4 h-4" />
                <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
              </button>
            </form>
          )}
        </>
      )}
    </div>
  );
}
