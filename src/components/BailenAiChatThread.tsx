import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Headphones,
  Loader2,
  RefreshCw,
  Send,
  Sparkles,
  Ticket,
  X,
} from 'lucide-react';
import { formatDateTime } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  BAILEN_AI_AVATAR_URL,
  BAILEN_AI_DISPLAY_NAME,
  createSupportTicketFromAi,
  getAiConversationId,
  markSupportTicketReadByUser,
  replyToSupportTicketAsUser,
  sendMessageToBailenAi,
  subscribeToAiConversation,
  subscribeToAiMessages,
  subscribeToPublishedKnowledgeBase,
  subscribeToSupportTicketMessages,
  subscribeToUserSupportTickets,
} from '../lib/bailenAssistant';
import type {
  AiChatMessage,
  AiConversation,
  AiConversationRole,
  AiKnowledgeEntry,
  SupportTicket,
  SupportTicketMessage,
} from '../types';

export interface BailenAiChatThreadProps {
  role: AiConversationRole;
  variant: 'light' | 'dark';
  userId: string;
  userName: string;
  userEmail: string;
  storeId?: string;
  storeName?: string;
  contextSummary?: string;
  isVisible?: boolean;
  onBack?: () => void;
  onError?: (title: string, body: string) => void;
}

const CUSTOMER_STARTERS = [
  'How do I track my food delivery order?',
  'What payment methods are supported?',
  'How can I contact a store or cancel an order?',
  'Need help from Bailen Food Hub Admin',
];

const SELLER_STARTERS = [
  'How do Earning Wallet and Top-Up Balance work?',
  'How does the 2.5% commission and withdrawal work?',
  'How do I feature a dish or run a store promo?',
  'What is the 5-item Ready for Pickup checklist?',
];

const CUSTOMER_TICKET_CATEGORIES = [
  'Order Status & Tracking',
  'Missing or Wrong Item',
  'Delivery & Rider Concern',
  'Account & Login Help',
  'Store Feedback / Dispute',
  'Technical / App Issue',
  'Other Customer Support',
];

const SELLER_TICKET_CATEGORIES = [
  'Seller Wallet & Top-Up',
  'Order Fulfillment Issue',
  'Store Verification & Profile',
  'Promos & Featured Ads',
  'Violation Appeal',
  'Technical / App Issue',
  'Other Seller Support',
];

export function BailenAiAvatar({
  sizeClass = 'w-11 h-11',
  variant = 'light',
}: {
  sizeClass?: string;
  variant?: 'light' | 'dark';
}) {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div
      className={`${sizeClass} rounded-full overflow-hidden shrink-0 flex items-center justify-center border ${
        variant === 'dark'
          ? 'bg-[#1F2128] border-amber-500/50 text-amber-400'
          : 'bg-zinc-900 border-amber-500/60 text-amber-300'
      }`}
    >
      {!imgFailed ? (
        <img
          src={BAILEN_AI_AVATAR_URL}
          alt={BAILEN_AI_DISPLAY_NAME}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className="w-full h-full object-cover"
        />
      ) : (
        <Bot className="w-5 h-5" />
      )}
    </div>
  );
}

function getTicketStatusStyle(status: SupportTicket['status'], isDark: boolean): string {
  if (status === 'Resolved' || status === 'Closed') {
    return isDark
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : 'bg-emerald-50 text-emerald-800 border-emerald-200';
  }
  if (status === 'Replied') {
    return isDark
      ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
      : 'bg-sky-50 text-sky-800 border-sky-200';
  }
  if (status === 'In Progress') {
    return isDark
      ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
      : 'bg-amber-50 text-amber-800 border-amber-200';
  }
  return isDark
    ? 'bg-red-500/15 text-red-300 border-red-500/30'
    : 'bg-red-50 text-red-800 border-red-200';
}

export function BailenAiChatThread({
  role,
  variant,
  userId,
  userName,
  userEmail,
  storeId,
  storeName,
  contextSummary = '',
  isVisible = true,
  onBack,
  onError,
}: BailenAiChatThreadProps) {
  const isDark = variant === 'dark';
  const conversationId = useMemo(
    () => getAiConversationId(role, userId, storeId),
    [role, userId, storeId]
  );

  const [conversation, setConversation] = useState<AiConversation | null>(null);
  const [messages, setMessages] = useState<AiChatMessage[]>([]);
  const [knowledgeEntries, setKnowledgeEntries] = useState<AiKnowledgeEntry[]>([]);
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [loading, setLoading] = useState(true);

  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [lastFailedPrompt, setLastFailedPrompt] = useState<string | null>(null);
  const [inlineError, setInlineError] = useState<string | null>(null);

  // Escalation composer state
  const [escalationOpen, setEscalationOpen] = useState(false);
  const [ticketSubject, setTicketSubject] = useState('');
  const [ticketCategory, setTicketCategory] = useState(
    role === 'seller' ? SELLER_TICKET_CATEGORIES[0] : CUSTOMER_TICKET_CATEGORIES[0]
  );
  const [ticketDetails, setTicketDetails] = useState('');
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [createdBanner, setCreatedBanner] = useState<string | null>(null);

  // Active ticket detail drawer state
  const [ticketDrawerOpen, setTicketDrawerOpen] = useState(false);
  const [activeTicketId, setActiveTicketId] = useState<string>('');
  const [ticketMessages, setTicketMessages] = useState<SupportTicketMessage[]>([]);
  const [ticketReplyDraft, setTicketReplyDraft] = useState('');
  const [sendingTicketReply, setSendingTicketReply] = useState(false);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setLoading(true);
    const unsubConv = subscribeToAiConversation(conversationId, setConversation);
    const unsubMsgs = subscribeToAiMessages(conversationId, userId, (list) => {
      setMessages(list);
      setLoading(false);
    });
    const unsubKb = subscribeToPublishedKnowledgeBase(role, setKnowledgeEntries);
    const unsubTickets = subscribeToUserSupportTickets(userId, role, (list) => {
      setTickets(list);
      if (list.length > 0 && !activeTicketId) {
        setActiveTicketId(list[0].ticketId);
      }
    });

    return () => {
      unsubConv();
      unsubMsgs();
      unsubKb();
      unsubTickets();
    };
  }, [conversationId, userId, role]);

  const activeTicket = useMemo(() => {
    if (tickets.length === 0) return null;
    return tickets.find((t) => t.ticketId === activeTicketId) || tickets[0];
  }, [tickets, activeTicketId]);

  const unreadTicketCount = useMemo(
    () => tickets.filter((t) => t.unreadByUser).length,
    [tickets]
  );

  useEffect(() => {
    if (!ticketDrawerOpen || !activeTicket) {
      setTicketMessages([]);
      return;
    }
    const unsub = subscribeToSupportTicketMessages(
      activeTicket.ticketId,
      userId,
      setTicketMessages
    );
    if (isVisible && activeTicket.unreadByUser) {
      void markSupportTicketReadByUser(activeTicket);
    }
    return () => unsub();
  }, [ticketDrawerOpen, activeTicket, userId, isVisible]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages.length, sending, escalationOpen, inlineError]);

  const latestAiMessage = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].sender === 'assistant') return messages[i];
    }
    return null;
  }, [messages]);

  const openEscalationForm = (prefillSubject?: string, prefillCategory?: string, prefillDetails?: string) => {
    const lastUserMsg = [...messages].reverse().find((m) => m.sender === 'user');
    setTicketSubject(
      prefillSubject ||
        latestAiMessage?.suggestedTicketSubject ||
        (role === 'seller'
          ? 'Seller Assistance Request'
          : 'Customer Assistance Request')
    );
    setTicketCategory(
      prefillCategory ||
        latestAiMessage?.suggestedTicketCategory ||
        (role === 'seller' ? SELLER_TICKET_CATEGORIES[0] : CUSTOMER_TICKET_CATEGORIES[0])
    );
    setTicketDetails(
      prefillDetails ||
        lastUserMsg?.text ||
        'I need help from a Bailen Food Hub Admin regarding my concern.'
    );
    setCreatedBanner(null);
    setEscalationOpen(true);
  };

  const handleSendPrompt = async (
    promptText: string,
    retryWithoutSavingUserMessage = false
  ) => {
    const trimmed = promptText.trim();
    if (!trimmed || sending) return;

    if (!retryWithoutSavingUserMessage) {
      setDraft('');
    }
    setInlineError(null);
    setLastFailedPrompt(null);
    setSending(true);

    try {
      await sendMessageToBailenAi({
        role,
        userId,
        userName,
        storeId,
        storeName,
        messageText: trimmed,
        existingConversation: conversation,
        history: messages,
        knowledgeEntries,
        contextSummary,
        skipSaveUserMessage: retryWithoutSavingUserMessage,
      });
      inputRef.current?.focus();
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setInlineError(msg);
      setLastFailedPrompt(trimmed);
    } finally {
      setSending(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void handleSendPrompt(draft);
  };

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingTicket) return;
    if (!ticketDetails.trim()) {
      setInlineError('Please briefly describe your issue before submitting a ticket.');
      return;
    }

    setCreatingTicket(true);
    setInlineError(null);
    try {
      const result = await createSupportTicketFromAi({
        role,
        userId,
        userName,
        userEmail,
        storeId,
        storeName,
        subject: ticketSubject,
        category: ticketCategory,
        issueDetails: ticketDetails,
        conversationId,
        existingConversation: conversation,
        messages,
      });
      setEscalationOpen(false);
      setActiveTicketId(result.ticketId);
      setTicketDrawerOpen(true);
      setCreatedBanner(
        `Ticket ${result.ticketNumber} submitted to Admin. Replies will appear in your Messages inbox.`
      );
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setInlineError(msg);
      onError?.('Could not submit support ticket', msg);
    } finally {
      setCreatingTicket(false);
    }
  };

  const handleSendTicketFollowUp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTicket || !ticketReplyDraft.trim() || sendingTicketReply) return;
    setSendingTicketReply(true);
    try {
      await replyToSupportTicketAsUser({
        ticket: activeTicket,
        userId,
        userName,
        messageText: ticketReplyDraft,
      });
      setTicketReplyDraft('');
    } catch (err) {
      onError?.('Could not send ticket reply', formatUserFriendlyError(err));
    } finally {
      setSendingTicketReply(false);
    }
  };

  const starters = role === 'seller' ? SELLER_STARTERS : CUSTOMER_STARTERS;
  const ticketCategories =
    role === 'seller' ? SELLER_TICKET_CATEGORIES : CUSTOMER_TICKET_CATEGORIES;

  return (
    <div
      className={`flex flex-col h-full overflow-hidden ${
        isDark ? 'bg-[#0F1117] text-zinc-100' : 'bg-white text-zinc-900'
      }`}
    >
      {/* Thread Header */}
      <div
        className={`px-4 py-3 flex items-center justify-between gap-2.5 shrink-0 ${
          isDark
            ? 'bg-[#161821] border-b border-zinc-800 text-white'
            : 'bg-[#141416] text-white'
        }`}
      >
        <div className="flex items-center gap-2.5 min-w-0">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to conversations"
              className="w-10 h-10 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center text-white shrink-0 md:hidden transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          )}
          <BailenAiAvatar sizeClass="w-10 h-10" variant={variant} />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="font-display text-sm sm:text-base font-bold tracking-tight truncate">
                {BAILEN_AI_DISPLAY_NAME}
              </h2>
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 text-[10px] font-semibold shrink-0">
                <Sparkles className="w-2.5 h-2.5" />
                AI
              </span>
            </div>
            <p className="text-[11px] text-zinc-300 truncate">
              {role === 'seller'
                ? '24/7 Seller Dashboard, Wallet & Store Help'
                : '24/7 Orders, Delivery & Customer Help'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {tickets.length > 0 && (
            <button
              type="button"
              onClick={() => setTicketDrawerOpen((prev) => !prev)}
              className="min-h-[38px] px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
            >
              <Ticket className="w-3.5 h-3.5 text-amber-300" />
              <span className="hidden sm:inline">Tickets ({tickets.length})</span>
              {unreadTicketCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-bold tabular-nums flex items-center justify-center">
                  {unreadTicketCount}
                </span>
              )}
              {ticketDrawerOpen ? (
                <ChevronUp className="w-3.5 h-3.5" />
              ) : (
                <ChevronDown className="w-3.5 h-3.5" />
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => openEscalationForm()}
            className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <Headphones className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Ask Admin</span>
          </button>
        </div>
      </div>

      {/* Submitted Ticket Confirmation Banner */}
      {createdBanner && (
        <div
          className={`px-4 py-2.5 text-xs flex items-center justify-between gap-2 shrink-0 ${
            isDark
              ? 'bg-emerald-950/60 border-b border-emerald-800/60 text-emerald-200'
              : 'bg-emerald-50 border-b border-emerald-200 text-emerald-900'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
            <span className="truncate font-medium">{createdBanner}</span>
          </div>
          <button
            type="button"
            onClick={() => setCreatedBanner(null)}
            className="p-1 rounded-lg hover:bg-black/10 shrink-0"
            aria-label="Dismiss notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Collapsible Active Support Tickets Drawer */}
      {ticketDrawerOpen && activeTicket && (
        <div
          className={`px-4 py-3 border-b shrink-0 space-y-2.5 max-h-64 overflow-y-auto ${
            isDark
              ? 'bg-[#141720] border-zinc-800 text-zinc-100'
              : 'bg-zinc-50 border-zinc-200 text-zinc-900'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Ticket className="w-4 h-4 text-amber-500 shrink-0" />
              <span className="text-xs font-bold tabular-nums">
                {activeTicket.ticketNumber}
              </span>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-md border ${getTicketStatusStyle(
                  activeTicket.status,
                  isDark
                )}`}
              >
                {activeTicket.status}
              </span>
              <span className="text-xs font-medium truncate opacity-80">
                {activeTicket.subject}
              </span>
            </div>
            {tickets.length > 1 && (
              <select
                value={activeTicket.ticketId}
                onChange={(e) => setActiveTicketId(e.target.value)}
                aria-label="Select support ticket"
                className={`text-xs rounded-lg px-2 py-1 border ${
                  isDark
                    ? 'bg-[#1C1F2A] border-zinc-700 text-zinc-100'
                    : 'bg-white border-zinc-300 text-zinc-800'
                }`}
              >
                {tickets.map((t) => (
                  <option key={t.ticketId} value={t.ticketId}>
                    {t.ticketNumber} — {t.status}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-1.5 max-h-32 overflow-y-auto pr-1">
            {ticketMessages.length === 0 ? (
              <p className="text-xs opacity-70">
                Ticket submitted. Waiting for Bailen Food Hub Admin response.
              </p>
            ) : (
              ticketMessages.map((tm) => {
                const isAdminMsg = tm.senderRole === 'admin';
                return (
                  <div
                    key={tm.messageId}
                    className={`rounded-xl px-3 py-2 text-xs ${
                      isAdminMsg
                        ? isDark
                          ? 'bg-sky-950/60 border border-sky-800/50 text-sky-100'
                          : 'bg-sky-50 border border-sky-200 text-sky-950'
                        : isDark
                        ? 'bg-zinc-800/70 text-zinc-200'
                        : 'bg-white border border-zinc-200 text-zinc-800'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-[10px] opacity-75 mb-0.5">
                      <span className="font-semibold">
                        {isAdminMsg ? tm.senderName || 'Bailen Admin' : 'You'}
                      </span>
                      <span>
                        {tm.createdAtMs ? formatDateTime(tm.createdAtMs) : 'Just now'}
                      </span>
                    </div>
                    <p className="whitespace-pre-wrap break-words">{tm.text}</p>
                  </div>
                );
              })
            )}
          </div>

          {activeTicket.status !== 'Closed' && (
            <form onSubmit={handleSendTicketFollowUp} className="flex items-center gap-2">
              <input
                type="text"
                value={ticketReplyDraft}
                onChange={(e) => setTicketReplyDraft(e.target.value)}
                maxLength={1200}
                placeholder={`Add follow-up to ${activeTicket.ticketNumber}...`}
                className={`flex-1 min-h-[38px] px-3 py-1.5 rounded-lg text-xs border focus:outline-none ${
                  isDark
                    ? 'bg-[#1B1E28] border-zinc-700 text-white placeholder:text-zinc-500 focus:border-amber-500'
                    : 'bg-white border-zinc-300 text-zinc-900 placeholder:text-zinc-400 focus:border-[#991B1B]'
                }`}
              />
              <button
                type="submit"
                disabled={sendingTicketReply || !ticketReplyDraft.trim()}
                className="min-h-[38px] px-3 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold shrink-0"
              >
                {sendingTicketReply ? 'Sending...' : 'Reply Ticket'}
              </button>
            </form>
          )}
        </div>
      )}

      {/* Message History Scroll Canvas */}
      <div
        className={`flex-1 overflow-y-auto px-3.5 sm:px-5 py-4 space-y-3 ${
          isDark ? 'bg-[#0B0C10]' : 'bg-[#FAFAFA]'
        }`}
      >
        {loading ? (
          <div className="space-y-3 py-4">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className={`flex ${n % 2 === 0 ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`h-14 w-56 rounded-2xl animate-pulse ${
                    isDark ? 'bg-zinc-800/80' : 'bg-zinc-200/80'
                  }`}
                />
              </div>
            ))}
          </div>
        ) : messages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4 py-6 space-y-4">
            <BailenAiAvatar sizeClass="w-16 h-16" variant={variant} />
            <div className="space-y-1.5 max-w-md">
              <h3
                className={`font-display text-lg font-bold ${
                  isDark ? 'text-white' : 'text-zinc-900'
                }`}
              >
                Hi {userName.split(' ')[0] || 'there'}! I&apos;m {BAILEN_AI_DISPLAY_NAME}
              </h3>
              <p
                className={`text-xs sm:text-sm leading-relaxed ${
                  isDark ? 'text-zinc-400' : 'text-zinc-600'
                }`}
              >
                {role === 'seller'
                  ? 'Ask me anything about managing your store, orders, Dual Wallet balances, promos, featured dishes, or seller policies. Need human help? You can escalate anytime.'
                  : 'Ask me about placing orders, Cash on Delivery fees, tracking deliveries, messaging stores, or Bailen Food Hub policies. Need an Admin? Escalate anytime.'}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-lg pt-1">
              {starters.map((starter) => (
                <button
                  key={starter}
                  type="button"
                  onClick={() => void handleSendPrompt(starter)}
                  className={`min-h-[44px] px-3.5 py-2.5 rounded-xl text-left text-xs font-medium border transition-colors ${
                    isDark
                      ? 'bg-[#171922] border-zinc-800 text-zinc-200 hover:border-amber-500/60 hover:bg-[#1D202C]'
                      : 'bg-white border-zinc-200 text-zinc-800 hover:border-[#991B1B]/60 hover:bg-red-50/40'
                  }`}
                >
                  {starter}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              if (msg.sender === 'system') {
                return (
                  <div key={msg.messageId} className="flex justify-center py-1">
                    <div
                      className={`max-w-md rounded-xl px-3.5 py-2 text-xs text-center border ${
                        isDark
                          ? 'bg-emerald-950/40 border-emerald-800/50 text-emerald-200'
                          : 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      }`}
                    >
                      {msg.text}
                    </div>
                  </div>
                );
              }

              const isUser = msg.sender === 'user';
              return (
                <div
                  key={msg.messageId}
                  className={`flex items-end gap-2 ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  {!isUser && <BailenAiAvatar sizeClass="w-8 h-8" variant={variant} />}

                  <div
                    className={`max-w-[85%] sm:max-w-[76%] rounded-2xl px-4 py-3 space-y-2 shadow-xs ${
                      isUser
                        ? isDark
                          ? 'bg-[#991B1B] text-white rounded-br-sm'
                          : 'bg-[#991B1B] text-white rounded-br-sm'
                        : isDark
                        ? 'bg-[#171923] text-zinc-100 border border-zinc-800 rounded-bl-sm'
                        : 'bg-white text-zinc-900 border border-zinc-200 rounded-bl-sm'
                    }`}
                  >
                    <p className="text-sm leading-relaxed whitespace-pre-wrap break-words">
                      {msg.text}
                    </p>

                    {!isUser && msg.sourceTitles && msg.sourceTitles.length > 0 && (
                      <p
                        className={`text-[11px] ${
                          isDark ? 'text-zinc-400' : 'text-zinc-500'
                        }`}
                      >
                        Guide: {msg.sourceTitles.join(' · ')}
                      </p>
                    )}

                    {!isUser && msg.quickFollowUps && msg.quickFollowUps.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {msg.quickFollowUps.map((followUp) => (
                          <button
                            key={followUp}
                            type="button"
                            onClick={() => void handleSendPrompt(followUp)}
                            disabled={sending}
                            className={`min-h-[34px] px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors text-left ${
                              isDark
                                ? 'bg-[#1F2230] border-zinc-700 text-zinc-200 hover:border-amber-400'
                                : 'bg-zinc-50 border-zinc-200 text-zinc-700 hover:border-[#991B1B]'
                            }`}
                          >
                            {followUp}
                          </button>
                        ))}
                      </div>
                    )}

                    {!isUser && msg.needsHumanSupport && (
                      <div
                        className={`rounded-xl p-2.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                          isDark
                            ? 'bg-amber-950/35 border-amber-700/50 text-amber-100'
                            : 'bg-amber-50 border-amber-200 text-amber-950'
                        }`}
                      >
                        <p className="text-[11px] leading-snug">
                          {msg.escalationReason ||
                            'Need personalized review? Forward this chat to Bailen Food Hub Admin.'}
                        </p>
                        <button
                          type="button"
                          onClick={() =>
                            openEscalationForm(
                              msg.suggestedTicketSubject,
                              msg.suggestedTicketCategory
                            )
                          }
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 shrink-0"
                        >
                          <Headphones className="w-3.5 h-3.5" />
                          <span>Request Admin Assistance</span>
                        </button>
                      </div>
                    )}

                    <div
                      className={`flex items-center justify-end gap-2 text-[10px] ${
                        isUser
                          ? 'text-red-100/90'
                          : isDark
                          ? 'text-zinc-500'
                          : 'text-zinc-400'
                      }`}
                    >
                      <span>
                        {msg.createdAtMs ? formatDateTime(msg.createdAtMs) : 'Just now'}
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}

            {sending && (
              <div className="flex items-end gap-2 justify-start">
                <BailenAiAvatar sizeClass="w-8 h-8" variant={variant} />
                <div
                  className={`rounded-2xl rounded-bl-sm px-4 py-3 border flex items-center gap-2 text-xs ${
                    isDark
                      ? 'bg-[#171923] border-zinc-800 text-zinc-300'
                      : 'bg-white border-zinc-200 text-zinc-600'
                  }`}
                >
                  <Loader2 className="w-4 h-4 animate-spin text-[#991B1B]" />
                  <span>Bailen AI is thinking...</span>
                </div>
              </div>
            )}
          </>
        )}

        {/* Inline Error + Retry + Request Admin Assistance */}
        {inlineError && (
          <div
            className={`rounded-xl p-3.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              isDark
                ? 'bg-red-950/40 border-red-800/60 text-red-100'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-start gap-2.5 text-xs">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-500" />
              <p className="leading-relaxed">{inlineError}</p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {lastFailedPrompt && (
                <button
                  type="button"
                  onClick={() => void handleSendPrompt(lastFailedPrompt, true)}
                  disabled={sending}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 ${
                    isDark
                      ? 'bg-zinc-900 border-zinc-700 text-white hover:bg-zinc-800'
                      : 'bg-white border-zinc-300 text-zinc-900 hover:bg-zinc-50'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Retry</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => openEscalationForm(undefined, undefined, lastFailedPrompt || undefined)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Headphones className="w-3.5 h-3.5" />
                <span>Request Admin</span>
              </button>
            </div>
          </div>
        )}

        {/* Inline Admin Escalation Composer Card */}
        {escalationOpen && (
          <form
            onSubmit={handleCreateTicket}
            className={`rounded-2xl p-4 border space-y-3 ${
              isDark
                ? 'bg-[#161923] border-zinc-700 text-zinc-100'
                : 'bg-white border-zinc-300 text-zinc-900 shadow-sm'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Headphones className="w-4 h-4 text-[#991B1B]" />
                <h3 className="font-display text-sm font-bold">
                  Request Admin Assistance (Support Ticket)
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEscalationOpen(false)}
                className="p-1.5 rounded-lg hover:bg-black/10"
                aria-label="Close ticket form"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className={`text-xs ${isDark ? 'text-zinc-400' : 'text-zinc-600'}`}>
              Your recent AI conversation will be attached automatically so Bailen Food Hub Admin can assist you quickly and reply directly to your Messages inbox.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold mb-1 opacity-80">
                  Category
                </label>
                <select
                  value={ticketCategory}
                  onChange={(e) => setTicketCategory(e.target.value)}
                  className={`w-full min-h-[42px] px-3 py-2 rounded-xl text-xs border focus:outline-none ${
                    isDark
                      ? 'bg-[#0F1117] border-zinc-700 text-white'
                      : 'bg-zinc-50 border-zinc-300 text-zinc-900'
                  }`}
                >
                  {ticketCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold mb-1 opacity-80">
                  Subject
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={ticketSubject}
                  onChange={(e) => setTicketSubject(e.target.value)}
                  placeholder="Short summary of your issue"
                  className={`w-full min-h-[42px] px-3 py-2 rounded-xl text-xs border focus:outline-none ${
                    isDark
                      ? 'bg-[#0F1117] border-zinc-700 text-white'
                      : 'bg-zinc-50 border-zinc-300 text-zinc-900'
                  }`}
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold mb-1 opacity-80">
                Issue Details
              </label>
              <textarea
                rows={3}
                required
                maxLength={1200}
                value={ticketDetails}
                onChange={(e) => setTicketDetails(e.target.value)}
                placeholder="Describe what happened or include your order number / store concern..."
                className={`w-full px-3 py-2 rounded-xl text-xs border focus:outline-none ${
                  isDark
                    ? 'bg-[#0F1117] border-zinc-700 text-white'
                    : 'bg-zinc-50 border-zinc-300 text-zinc-900'
                }`}
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setEscalationOpen(false)}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-semibold border ${
                  isDark
                    ? 'border-zinc-700 text-zinc-300 hover:bg-zinc-800'
                    : 'border-zinc-300 text-zinc-700 hover:bg-zinc-100'
                }`}
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creatingTicket}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
              >
                {creatingTicket ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>Submitting Ticket...</span>
                  </>
                ) : (
                  <>
                    <Ticket className="w-3.5 h-3.5" />
                    <span>Submit Support Ticket</span>
                  </>
                )}
              </button>
            </div>
          </form>
        )}

        <div ref={bottomRef} />
      </div>

      {/* Bottom Message Composer */}
      <form
        onSubmit={handleFormSubmit}
        className={`p-3 sm:p-3.5 border-t flex items-center gap-2 shrink-0 ${
          isDark
            ? 'bg-[#161821] border-zinc-800'
            : 'bg-white border-zinc-200'
        }`}
      >
        <input
          ref={inputRef}
          type="text"
          maxLength={2000}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={
            role === 'seller'
              ? 'Ask Bailen AI about orders, wallet, menu, or policies...'
              : 'Ask Bailen AI about orders, delivery, or stores...'
          }
          className={`flex-1 min-h-[46px] px-3.5 py-2.5 rounded-xl text-sm border focus:outline-none ${
            isDark
              ? 'bg-[#0D0F14] border-zinc-700 text-white placeholder:text-zinc-500 focus:border-amber-500'
              : 'bg-zinc-50 border-zinc-200 text-zinc-900 placeholder:text-zinc-400 focus:bg-white focus:border-[#991B1B]'
          }`}
        />
        <button
          type="submit"
          disabled={sending || !draft.trim()}
          aria-label="Send question to Bailen AI Assistant"
          className="min-h-[46px] px-4 sm:px-5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:opacity-45 transition-colors flex items-center justify-center gap-1.5 shrink-0"
        >
          {sending ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : (
            <Send className="w-4 h-4" />
          )}
          <span className="hidden sm:inline">{sending ? 'Sending...' : 'Send'}</span>
        </button>
      </form>
    </div>
  );
}
