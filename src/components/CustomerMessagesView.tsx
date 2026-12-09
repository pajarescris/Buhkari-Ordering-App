import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCheck,
  MessageSquare,
  Package,
  Send,
  Sparkles,
  Tag,
  UtensilsCrossed,
} from 'lucide-react';
import { limit, onSnapshot, query, where } from 'firebase/firestore';
import {
  BRAND_LOGO_URL,
  formatDateTime,
  getTimestampMs,
} from '../lib/catalog';
import { formatUserFriendlyError, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  getMessagesCollectionRef,
  markConversationReadByCustomer,
  sendCustomerMessage,
} from '../lib/messaging';
import {
  FIELD_LIMITS,
  type Conversation,
  type CustomerMessage,
  type MessageCategory,
  type Order,
} from '../types';

interface CustomerMessagesViewProps {
  customerId: string;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  conversation: Conversation | null;
  orders: Order[];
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
    starter: 'Hi BUHKARI HOUSE! I would like to ask about menu availability and prices.',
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

export function CustomerMessagesView({
  customerId,
  customerName,
  customerMobile,
  customerEmail,
  conversation,
  orders,
  onError,
}: CustomerMessagesViewProps) {
  const [messages, setMessages] = useState<CustomerMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<MessageCategory>('general');
  const [selectedOrderId, setSelectedOrderId] = useState<string>('');
  const [sending, setSending] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const recentOrders = useMemo(() => orders.slice(0, 5), [orders]);

  // Real-time Firestore subscription strictly scoped to this customer's private messages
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

  // Auto-scroll to latest message
  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length]);

  // Auto-mark Admin messages as read while chat screen is open
  useEffect(() => {
    const hasUnreadAdminMessages = messages.some(
      (m) => m.senderRole === 'admin' && m.readStatus === 'unread'
    );
    const hasUnreadCounter = Boolean(conversation && conversation.unreadCustomerCount > 0);
    if (!hasUnreadAdminMessages && !hasUnreadCounter) return;

    void markConversationReadByCustomer(customerId, messages, hasUnreadCounter).catch((err) => {
      console.warn('Read receipt sync note:', err);
    });
  }, [customerId, messages, conversation]);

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
      setDraft(`Hi BUHKARI HOUSE! I have a question about my order ${latest.orderNumber}.`);
    } else {
      setSelectedOrderId('');
      setDraft(topic.starter);
    }
    inputRef.current?.focus();
  };

  return (
    <div className="max-w-3xl mx-auto flex flex-col h-[calc(100vh-11.5rem)] md:h-[calc(100vh-9.5rem)] bg-white border border-zinc-200 rounded-2xl overflow-hidden shadow-sm">
      {/* Chat Header */}
      <div className="px-4 sm:px-5 py-3.5 bg-[#141416] text-white flex items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src={BRAND_LOGO_URL}
            alt="BUHKARI HOUSE Support"
            className="w-10 h-10 rounded-full object-cover border border-amber-500/60 shrink-0"
          />
          <div className="min-w-0">
            <h1 className="font-display text-base sm:text-lg font-bold tracking-tight truncate">
              BUHKARI HOUSE Support
            </h1>
            <p className="text-xs text-zinc-300 truncate">
              Private direct chat · Ask about food, prices, offers, or deliveries
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-emerald-300 shrink-0">
          <span className="w-2 h-2 rounded-full bg-emerald-400" />
          Live Sync
        </span>
      </div>

      {/* Quick Inquiry Topics Bar */}
      <div className="px-4 py-2.5 bg-zinc-50 border-b border-zinc-200 flex items-center gap-2 overflow-x-auto shrink-0">
        <span className="text-[11px] font-medium text-zinc-500 shrink-0">Quick ask:</span>
        {QUICK_TOPICS.map((topic) => (
          <button
            key={topic.label}
            type="button"
            onClick={() => applyQuickTopic(topic)}
            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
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
      <div className="flex-1 overflow-y-auto px-4 sm:px-5 py-4 space-y-3 bg-[#FAFAFA]">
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
              <h2 className="font-display text-lg font-bold text-zinc-900">
                Start a conversation with BUHKARI HOUSE
              </h2>
              <p className="text-xs sm:text-sm text-zinc-500 leading-relaxed">
                Ask about our Biryani, Bukhari, or Kabsa platters, delivery availability, special offers, or an active order. Your chat is completely private.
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
                    alt="BUHKARI HOUSE"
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
                        title={msg.readStatus === 'read' ? 'Read by BUHKARI HOUSE' : 'Sent'}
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

      {/* Optional Order Reference Bar when asking about an order */}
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
        className="p-3 sm:p-4 bg-white border-t border-zinc-200 flex items-center gap-2 shrink-0"
      >
        <input
          ref={inputRef}
          type="text"
          maxLength={FIELD_LIMITS.messageText}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Message BUHKARI HOUSE..."
          className="flex-1 min-h-[48px] px-4 py-2.5 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:border-[#991B1B]"
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label="Send message"
          className="min-h-[48px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-1.5 shrink-0"
        >
          <Send className="w-4 h-4" />
          <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
        </button>
      </form>
    </div>
  );
}
