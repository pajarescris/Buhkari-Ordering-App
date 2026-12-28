import { GoogleGenAI } from '@google/genai';
import type {
  AiAssistantReplyPayload,
  AiConfidenceLevel,
  AiConversationRole,
} from '../types.ts';

const GEMINI_MODEL = 'gemini-3.5-flash-lite';
const RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_PER_USER_MINUTE_LIMIT = 20;

const userRequestTimestamps = new Map<string, number[]>();

export class AiServiceError extends Error {
  statusCode: number;
  rateLimited: boolean;

  constructor(message: string, statusCode = 500, rateLimited = false) {
    super(message);
    this.name = 'AiServiceError';
    this.statusCode = statusCode;
    this.rateLimited = rateLimited;
  }
}

export interface AiHistoryTurn {
  sender: 'user' | 'assistant' | 'system';
  text: string;
}

export interface AiKnowledgeContextItem {
  title: string;
  category?: string;
  content: string;
}

export interface AiAssistantRequestParams {
  uid: string;
  role: AiConversationRole;
  userName?: string;
  message: string;
  history?: AiHistoryTurn[];
  knowledgeArticles?: AiKnowledgeContextItem[];
  contextSummary?: string;
  perUserPerMinuteLimit?: number;
  maxResponseSentences?: number;
}

function clampString(value: unknown, maxLen: number): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function clampMultiline(value: unknown, maxLen: number): string {
  return String(value ?? '').trim().slice(0, maxLen);
}

function checkRateLimit(uid: string, limitPerMinute: number): void {
  const safeLimit = Math.max(3, Math.min(60, Math.floor(limitPerMinute || DEFAULT_PER_USER_MINUTE_LIMIT)));
  const now = Date.now();
  const timestamps = (userRequestTimestamps.get(uid) || []).filter(
    (ts) => now - ts < RATE_LIMIT_WINDOW_MS
  );
  if (timestamps.length >= safeLimit) {
    throw new AiServiceError(
      'You are sending messages too quickly. Please wait a moment and try again, or request Admin assistance.',
      429,
      true
    );
  }
  timestamps.push(now);
  userRequestTimestamps.set(uid, timestamps);
}

function buildSystemInstruction(
  role: AiConversationRole,
  maxSentences: number
): string {
  const sentenceCap = Math.max(3, Math.min(10, Math.floor(maxSentences || 5)));

  const commonRules = [
    `You are the Bailen AI Assistant inside Bailen Food Hub (serving General Emilio Aguinaldo / Bailen, Cavite, Philippines).`,
    `Language: Reply clearly in warm, polite English or Tagalog/Taglish matching the user's language.`,
    `Accuracy & Honesty: Only state policies, numbers, and steps that you know from the provided platform guidelines, knowledge articles, or user context. NEVER invent order statuses, wallet balances, refund approvals, delivery fees, or admin decisions.`,
    `Conciseness: Keep "reply" helpful, well-structured, and under ${sentenceCap} sentences unless step-by-step instructions are clearly needed.`,
    `Human Escalation Rules: Set "needsHumanSupport": true and "confidence": "low" (or "medium" when partially certain) whenever:
- The user asks for manual intervention (refund dispute, cancelled order payout, missing/incorrect GCash top-up, manual withdrawal approval, account suspension/strike appeal, verification delay, bug/crash investigation, or complaint against a rider/store).
- You do not have enough verified context to answer the user's specific account or order question reliably.
- The user explicitly asks to speak to an admin, human support, or customer service.`,
    `When "needsHumanSupport" is true, briefly tell the user they can click "Request Admin Assistance" right inside this chat to forward this conversation to a Bailen Food Hub Admin support ticket.`,
  ].join('\n\n');

  if (role === 'seller') {
    return [
      commonRules,
      `Role Scope: You are assisting a SELLER / PARTNER STORE OWNER in the Bailen Food Hub Seller Dashboard. Never expose private customer data or internal admin-only endpoints.`,
      `Key Seller Platform Facts:
- Seller Dashboard Tabs: Orders (confirm, prepare, mark ready_for_delivery), Food Menu (add/edit/delete products, prices, stock, photos), Featured Menu (1st featured dish slot can be free per eligibility; extra featured dishes / Paid Featured Store Ads may use Top-Up Balance), Promo (store promo codes/discounts), Delivery Fee & Coverage, Messages (customer chats + Bailen AI Assistant + Admin Support Chat), Reviews, Analytics, Wallet, Violations & Appeals.
- Dual Wallet System:
  1) Earning Wallet: receives net product sales payouts after completed deliveries; used for verified seller withdrawals.
  2) Top-Up Balance: used to settle platform commission deductions (2.5% commission on completed food sales, delivery commission rules if applicable) and promotional/featured store ad fees. Sellers top up via GCash or approved admin top-up channels and submit reference proof for Admin review.
- Mandatory 5-Item Packaging Checklist: Before marking an order Ready for Pickup, sellers must confirm clean containers, secure lids/seals, leak-resistant liquid packing, intact food packaging, and order accuracy.
- 3-Strike Policy & Appeals: Policy or packaging violations reviewed by Admin can incur strikes; sellers can view violation details and submit formal appeals inside Violations & Appeals, or request Admin assistance for urgent reviews.`,
      `Ticket Categories for Sellers: Pick one of ["Seller Wallet & Top-Up", "Order Fulfillment Issue", "Store Verification & Profile", "Promos & Featured Ads", "Violation Appeal", "Technical / App Issue", "Other Seller Support"].`,
    ].join('\n\n');
  }

  return [
    commonRules,
    `Role Scope: You are assisting a CUSTOMER in the Bailen Food Hub app. Never share internal admin/seller credentials or other users' private details.`,
    `Key Customer Platform Facts:
- Ordering & Coverage: Customers can browse verified local stores and food/grocery items across General Emilio Aguinaldo (Bailen), Cavite, add items from a store to cart, review delivery fee breakdown, and place Cash on Delivery (COD) orders.
- Order Tracking & Updates: Customers track live status updates (Placed -> Confirmed -> Preparing -> Ready for Delivery -> Rider Assigned -> Out for Delivery -> Delivered) under Orders and receive notifications.
- Store & Support Messaging: Customers can message a partner store directly during active orders, chat with Bailen Food Hub Support (Admin), or chat with Bailen AI Assistant right here in Messages.
- Cancellations & Delivery Issues: Pending orders that have not yet been prepared/dispatched can be cancelled per platform rules; once preparing or out for delivery, customers should contact Admin support or the store if an urgent change or missing-item report is needed.`,
    `Ticket Categories for Customers: Pick one of ["Order Status & Tracking", "Missing or Wrong Item", "Delivery & Rider Concern", "Account & Login Help", "Store Feedback / Dispute", "Technical / App Issue", "Other Customer Support"].`,
  ].join('\n\n');
}

const AI_REPLY_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    reply: {
      type: 'string',
      description: 'Direct, helpful response for the user in English or Tagalog/Taglish.',
    },
    confidence: {
      type: 'string',
      enum: ['high', 'medium', 'low'],
      description: 'Self-assessed confidence in answering completely and accurately.',
    },
    needsHumanSupport: {
      type: 'boolean',
      description: 'True if Admin human support / ticket escalation is recommended or requested.',
    },
    escalationReason: {
      type: 'string',
      description: 'Short explanation of why Admin assistance is helpful (empty string if not needed).',
    },
    suggestedTicketSubject: {
      type: 'string',
      description: 'Concise 4-10 word support ticket subject line if escalated.',
    },
    suggestedTicketCategory: {
      type: 'string',
      description: 'Best matching support ticket category for this issue.',
    },
    quickFollowUps: {
      type: 'array',
      items: { type: 'string' },
      description: 'Up to 3 short follow-up question prompts the user might tap next.',
    },
    sourceTitles: {
      type: 'array',
      items: { type: 'string' },
      description: 'Titles of knowledge base articles referenced, if any.',
    },
  },
  required: [
    'reply',
    'confidence',
    'needsHumanSupport',
    'escalationReason',
    'suggestedTicketSubject',
    'suggestedTicketCategory',
    'quickFollowUps',
    'sourceTitles',
  ],
} as const;

function parseAiJsonResponse(rawText: string): Partial<AiAssistantReplyPayload> {
  const cleaned = rawText
    .trim()
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/```\s*$/i, '')
    .trim();

  if (!cleaned) {
    throw new AiServiceError('Bailen AI Assistant returned an empty response. Please try again.', 502);
  }

  try {
    return JSON.parse(cleaned) as Partial<AiAssistantReplyPayload>;
  } catch {
    // Fallback if model returned plain text despite schema
    return {
      reply: cleaned.slice(0, 1800),
      confidence: 'medium',
      needsHumanSupport: false,
      escalationReason: '',
      suggestedTicketSubject: 'Bailen Food Hub Support Request',
      suggestedTicketCategory: 'Other Support',
      quickFollowUps: [],
      sourceTitles: [],
    };
  }
}

export async function generateBailenAiReply(
  params: AiAssistantRequestParams
): Promise<AiAssistantReplyPayload> {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new AiServiceError(
      'Bailen AI Assistant is currently unavailable because the server AI key is not configured. You can still Request Admin Assistance below.',
      503
    );
  }

  const role: AiConversationRole = params.role === 'seller' ? 'seller' : 'customer';
  const cleanMessage = clampMultiline(params.message, 2000);
  if (!cleanMessage) {
    throw new AiServiceError('Please type a message before sending.', 400);
  }

  checkRateLimit(
    `${role}:${params.uid}`,
    params.perUserPerMinuteLimit || DEFAULT_PER_USER_MINUTE_LIMIT
  );

  const safeHistory = Array.isArray(params.history)
    ? params.history
        .slice(-16)
        .filter((h) => h && typeof h.text === 'string' && h.text.trim().length > 0)
        .map((h) => ({
          sender: h.sender === 'assistant' ? 'assistant' : h.sender === 'system' ? 'system' : 'user',
          text: clampMultiline(h.text, 1000),
        }))
    : [];

  const safeArticles = Array.isArray(params.knowledgeArticles)
    ? params.knowledgeArticles
        .slice(0, 24)
        .filter((a) => a && typeof a.title === 'string' && typeof a.content === 'string')
        .map((a) => ({
          title: clampString(a.title, 140),
          category: clampString(a.category || '', 80),
          content: clampMultiline(a.content, 1200),
        }))
    : [];

  const contextSections: string[] = [];
  if (params.userName) {
    contextSections.push(`User Display Name: ${clampString(params.userName, 100)} (${role})`);
  }
  if (params.contextSummary && params.contextSummary.trim()) {
    contextSections.push(`Account/Portal Context:\n${clampMultiline(params.contextSummary, 1600)}`);
  }
  if (safeArticles.length > 0) {
    const formattedArticles = safeArticles
      .map(
        (a, idx) =>
          `[${idx + 1}] ${a.title}${a.category ? ` (${a.category})` : ''}\n${a.content}`
      )
      .join('\n\n');
    contextSections.push(`Published Knowledge Base Articles:\n${formattedArticles}`);
  }
  if (safeHistory.length > 0) {
    const formattedHistory = safeHistory
      .map((turn) => `${turn.sender.toUpperCase()}: ${turn.text}`)
      .join('\n');
    contextSections.push(`Recent Conversation History:\n${formattedHistory}`);
  }

  contextSections.push(`Current User Message:\n${cleanMessage}`);

  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  try {
    const interaction = await ai.interactions.create({
      model: GEMINI_MODEL,
      system_instruction: buildSystemInstruction(
        role,
        params.maxResponseSentences || 5
      ),
      input: contextSections.join('\n\n---\n\n'),
      generation_config: {
        thinking_level: 'minimal',
      },
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: AI_REPLY_RESPONSE_SCHEMA,
      },
      store: false,
    });

    let rawOutput =
      typeof interaction?.output_text === 'string' ? interaction.output_text : '';
    if (!rawOutput.trim() && Array.isArray(interaction?.steps)) {
      for (const step of interaction.steps) {
        if (step && step.type === 'model_output' && Array.isArray(step.content)) {
          for (const part of step.content) {
            if (part && part.type === 'text' && typeof part.text === 'string') {
              rawOutput += part.text;
            }
          }
        }
      }
    }
    const parsed = parseAiJsonResponse(rawOutput);

    const confidence: AiConfidenceLevel =
      parsed.confidence === 'high' || parsed.confidence === 'low'
        ? parsed.confidence
        : 'medium';

    const replyText = clampMultiline(parsed.reply || '', 2400);
    if (!replyText) {
      throw new AiServiceError(
        'Bailen AI Assistant could not generate a complete answer right now. Please try again or request Admin assistance.',
        502
      );
    }

    const quickFollowUps = Array.isArray(parsed.quickFollowUps)
      ? parsed.quickFollowUps
          .map((item) => clampString(item, 80))
          .filter(Boolean)
          .slice(0, 3)
      : [];

    const sourceTitles = Array.isArray(parsed.sourceTitles)
      ? parsed.sourceTitles
          .map((item) => clampString(item, 140))
          .filter(Boolean)
          .slice(0, 5)
      : [];

    return {
      reply: replyText,
      confidence,
      needsHumanSupport: Boolean(parsed.needsHumanSupport) || confidence === 'low',
      escalationReason: clampString(parsed.escalationReason || '', 240),
      suggestedTicketSubject:
        clampString(parsed.suggestedTicketSubject || '', 120) ||
        (role === 'seller'
          ? 'Seller Support Request via Bailen AI'
          : 'Customer Support Request via Bailen AI'),
      suggestedTicketCategory:
        clampString(parsed.suggestedTicketCategory || '', 80) ||
        (role === 'seller' ? 'Other Seller Support' : 'Other Customer Support'),
      quickFollowUps,
      sourceTitles,
      fallbackUsed: false,
      modelUsed: GEMINI_MODEL,
    };
  } catch (err) {
    if (err instanceof AiServiceError) {
      throw err;
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.error('Bailen AI Assistant Gemini error:', detail);
    throw new AiServiceError(
      'Unable to reach Bailen AI Assistant right now. Please try again in a moment or request Admin assistance.',
      502
    );
  }
}
