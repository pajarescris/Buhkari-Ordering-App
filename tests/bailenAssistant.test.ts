import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  BAILEN_AI_AVATAR_URL,
  BAILEN_AI_DISPLAY_NAME,
  buildEscalationTranscriptDescription,
  generateTicketNumber,
  getAiConversationId,
} from '../src/lib/bailenAssistant';
import type { AiChatMessage } from '../src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');

function readRel(relPath: string): string {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

test('Customer and Seller AI conversation IDs are strictly separated', () => {
  const customerId = getAiConversationId('customer', 'uid_123');
  const sellerId = getAiConversationId('seller', 'uid_123', 'store_abc');
  const otherSellerStore = getAiConversationId('seller', 'uid_123', 'store_xyz');

  assert.notEqual(customerId, sellerId);
  assert.notEqual(sellerId, otherSellerStore);
  assert.match(customerId, /^ai_customer_[a-zA-Z0-9_-]+$/);
  assert.match(sellerId, /^ai_seller_[a-zA-Z0-9_-]+$/);
});

test('Generated ticket numbers match Firestore security rules format', () => {
  for (let i = 0; i < 15; i++) {
    const ticketNumber = generateTicketNumber(new Date('2026-12-28T08:00:00Z'));
    assert.match(ticketNumber, /^TKT-[0-9]{8}-[A-Z0-9]{4,8}$/);
  }
});

test('Escalation transcript includes issue details and non-system AI chat turns', () => {
  const sampleMsgs: AiChatMessage[] = [
    {
      messageId: 'm1',
      conversationId: 'c1',
      userId: 'u1',
      userRole: 'customer',
      sender: 'user',
      text: 'Where is my GCash refund for my cancelled order?',
      createdAtMs: 1000,
      createdAt: 1000,
    },
    {
      messageId: 'm2',
      conversationId: 'c1',
      userId: 'u1',
      userRole: 'customer',
      sender: 'assistant',
      text: 'I can connect you with Bailen Food Hub Admin to check that manually.',
      createdAtMs: 2000,
      createdAt: 2000,
    },
    {
      messageId: 'm3',
      conversationId: 'c1',
      userId: 'u1',
      userRole: 'customer',
      sender: 'system',
      text: 'Internal notice',
      createdAtMs: 3000,
      createdAt: 3000,
    },
  ];

  const desc = buildEscalationTranscriptDescription({
    issueDetails: 'Need Admin check for Order #BFH-202',
    messages: sampleMsgs,
  });

  assert.ok(desc.includes('Need Admin check for Order #BFH-202'));
  assert.ok(desc.includes('User: Where is my GCash refund'));
  assert.ok(desc.includes('Bailen AI: I can connect you'));
  assert.ok(!desc.includes('Internal notice'));
});

test('Bailen AI Assistant avatar asset exists in workspace', () => {
  assert.equal(BAILEN_AI_DISPLAY_NAME, 'Bailen AI Assistant');
  const avatarRel = BAILEN_AI_AVATAR_URL.replace(/^\//, '');
  assert.ok(fs.existsSync(path.join(ROOT, avatarRel)));
});

test('No floating AI chat button is rendered in CustomerPortal or SellerDashboard', () => {
  const customerPortal = readRel('src/components/CustomerPortal.tsx');
  const sellerDashboard = readRel('src/components/SellerDashboard.tsx');
  const appFile = readRel('src/App.tsx');

  assert.equal(customerPortal.includes('BailenAiChatThread'), false);
  assert.equal(sellerDashboard.includes('BailenAiChatThread'), false);
  assert.equal(appFile.includes('BailenAiChatThread'), false);
});

test('CustomerMessagesView and SellerMessagesView embed Bailen AI Assistant directly', () => {
  const customerMsgs = readRel('src/components/CustomerMessagesView.tsx');
  const sellerMsgs = readRel('src/components/SellerMessagesView.tsx');

  assert.ok(customerMsgs.includes('BAILEN_AI_DISPLAY_NAME'));
  assert.ok(customerMsgs.includes('role="customer"'));
  assert.ok(sellerMsgs.includes('BAILEN_AI_DISPLAY_NAME'));
  assert.ok(sellerMsgs.includes('role="seller"'));
});

test('Server endpoint enforces requireAuth and uses Gemini Interactions API server-side', () => {
  const serverCode = readRel('server.ts');
  const backendCode = readRel('src/db/aiAssistantBackend.ts');

  assert.ok(serverCode.includes("app.post('/api/ai/assistant', requireAuth"));
  assert.ok(backendCode.includes('ai.interactions.create'));
  assert.ok(backendCode.includes("'gemini-3.5-flash-lite'"));
  assert.ok(backendCode.includes('process.env.GEMINI_API_KEY'));
});

test('AdminCommunicationsHub supports Support Tickets and AdminPortal subscribes to tickets', () => {
  const adminHub = readRel('src/components/AdminCommunicationsHub.tsx');
  const adminPortal = readRel('src/components/AdminPortal.tsx');
  const serviceCode = readRel('src/lib/bailenAssistant.ts');

  assert.ok(adminHub.includes('Support Tickets'));
  assert.ok(adminHub.includes('sendAdminTicketReply'));
  assert.ok(adminPortal.includes('subscribeToAllSupportTicketsAdmin'));
  assert.ok(serviceCode.includes('sendAdminReplyOrAnnouncement'));
  assert.ok(serviceCode.includes('sendAdminReplyToSeller'));
});

test('Firestore rules safely allow get when aiConversations doc does not exist yet and use getAfter for supportTicket messages', () => {
  const rules = readRel('firestore.rules');

  assert.ok(rules.includes('match /aiConversations/{conversationId}'));
  assert.ok(rules.includes("(resource == null && conversationId.matches('^ai_(customer|seller)_[a-zA-Z0-9_-]+$'))"));
  assert.ok(rules.includes("allow list: if (authed() && resource.data.userId == request.auth.uid)"));
  assert.ok(rules.includes("('createdAt' in existing() && existing().createdAt is timestamp) ? crSame() : crNow()"));
  assert.ok(rules.includes('existsAfter(/databases/$(database)/documents/supportTickets/$(ticketId))'));
  assert.ok(rules.includes('getAfter(/databases/$(database)/documents/supportTickets/$(ticketId)).data.userId == request.auth.uid'));
});

test('AI chat and ticket escalation check server document state before batching writes', () => {
  const serviceCode = readRel('src/lib/bailenAssistant.ts');
  const threadCode = readRel('src/components/BailenAiChatThread.tsx');
  const apiCode = readRel('src/lib/api.ts');
  const serverCode = readRel('server.ts');

  assert.ok(serviceCode.includes('getDocFromServer(convRef)'));
  assert.ok(serviceCode.includes('resolveExistingAiConversation'));
  assert.ok(serviceCode.includes('hasExistingCreatedAtTs'));
  assert.ok(serviceCode.includes('skipSaveUserMessage'));
  assert.ok(serviceCode.includes("httpsCallable"));
  assert.ok(serviceCode.includes("'bailenAiAssistant'"));
  assert.ok(threadCode.includes('handleSendPrompt(lastFailedPrompt, true)'));
  assert.ok(apiCode.includes('resolveApiUrl'));
  assert.ok(serverCode.includes('Access-Control-Allow-Origin'));

  const fnCode = readRel('functions/src/index.ts');
  const fnPkg = readRel('functions/package.json');
  assert.ok(fnCode.includes('export const bailenAiAssistant = onCall'));
  assert.ok(fnCode.includes('ai.interactions.create'));
  assert.ok(fnPkg.includes('@google/genai'));
});

test('Runtime APK backend URL discovery validates public HTTPS URLs and blocks preview domains', async () => {
  const { isValidPublicBackendUrl } = await import('../src/lib/api');

  assert.equal(isValidPublicBackendUrl('https://bailen-food-hub.a.run.app/'), 'https://bailen-food-hub.a.run.app');
  assert.equal(isValidPublicBackendUrl('https://ais-pre-abc.asia-east1.run.app'), '');
  assert.equal(isValidPublicBackendUrl('https://ais-dev-abc.asia-east1.run.app'), '');
  assert.equal(isValidPublicBackendUrl('http://bailen-food-hub.a.run.app'), '');
  assert.equal(isValidPublicBackendUrl('https://localhost'), '');

  const rules = readRel('firestore.rules');
  const serverCode = readRel('server.ts');
  const backendConn = readRel('src/lib/backendConnection.ts');
  const wf = readRel('.github/workflows/deploy-firebase-functions.yml');

  assert.ok(rules.includes("allow get: if settingId in ['launch', 'delivery_coverage', 'backend'];"));
  assert.ok(serverCode.includes("app.get('/api/ai/health'"));
  assert.ok(backendConn.includes('autoRegisterPublishedBackendUrlIfAdmin'));
  assert.ok(backendConn.includes('resolveRemoteBackendUrl'));
  assert.ok(wf.includes('firebase-tools deploy --only functions'));
});

