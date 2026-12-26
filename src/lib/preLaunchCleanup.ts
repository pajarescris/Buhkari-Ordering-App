import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  writeBatch,
  type DocumentData,
  type Query,
  type QueryDocumentSnapshot,
  type QuerySnapshot,
} from 'firebase/firestore';
import { get, ref as rtdbRef, remove as rtdbRemove } from 'firebase/database';
import { db, firebaseConfig, handleFirestoreError, OperationType, rtdb } from './firebase';
import { fetchLaunchSettingsOnce } from './launchMode';
import { checkRtdbReachable } from './liveTrackingService';

export type CleanupScopeKey =
  | 'orders_dispatch'
  | 'notifications'
  | 'messages_chats'
  | 'financial_order_linked'
  | 'financial_wallet_requests'
  | 'reviews_ratings';

export type WalletBalanceStrategy =
  | 'preserve_balances'
  | 'recalculate_from_preserved_transactions';

export interface CleanupSelectionConfig {
  scopes: Record<CleanupScopeKey, boolean>;
  excludedKeys: string[]; // `${collectionName}:${docId}` explicitly preserved by Admin
  walletStrategy: WalletBalanceStrategy;
  resetPromoCounters: boolean;
  resetStoreRatings: boolean;
  resetReceiptCounter: boolean;
  clearRiderActiveDispatch: boolean;
  clearRtdbTracking: boolean;
}

export const DEFAULT_CLEANUP_SELECTION: CleanupSelectionConfig = {
  scopes: {
    orders_dispatch: true,
    notifications: true,
    messages_chats: true,
    financial_order_linked: true,
    financial_wallet_requests: false, // Borderline manual cash-ins / withdrawals / paid featured: unchecked until Admin reviews
    reviews_ratings: false, // Borderline store reviews: unchecked until Admin reviews
  },
  excludedKeys: [],
  walletStrategy: 'recalculate_from_preserved_transactions',
  resetPromoCounters: true,
  resetStoreRatings: false,
  resetReceiptCounter: true,
  clearRiderActiveDispatch: true,
  clearRtdbTracking: true,
};

export interface AuditedDocumentSummary {
  key: string; // `${collectionName}:${docId}`
  collectionName: string;
  docId: string;
  scope: CleanupScopeKey;
  title: string;
  subtitle: string;
  relatedOrderId?: string;
  storeId?: string;
  sellerUid?: string;
  customerId?: string;
  riderDocId?: string;
  amount?: number;
  createdAtIso?: string;
  isStandaloneFinancial?: boolean;
  data: Record<string, unknown>;
}

export interface AuditedCollectionStat {
  collectionName: string;
  label: string;
  scope: CleanupScopeKey;
  totalCount: number;
  documents: AuditedDocumentSummary[];
}

export interface PreservedCollectionStat {
  collectionName: string;
  label: string;
  totalCount: number;
  note: string;
}

export interface OrderRelationshipNode {
  orderId: string;
  orderNumber: string;
  status: string;
  totalAmount: number;
  customerId: string;
  customerName: string;
  storeId: string;
  storeName: string;
  riderDocId: string;
  linkedDispatches: string[];
  linkedDispatchEvents: string[];
  linkedReceipts: string[];
  linkedCodCollections: string[];
  linkedRiderFeeTx: string[];
  linkedWalletTx: string[];
  linkedCommissionTx: string[];
  linkedPromoRedemptions: string[];
  linkedNotifications: string[];
  linkedMessages: string[];
  linkedLiveTracking: boolean;
}

export interface RelationshipAnalysis {
  orderNodes: OrderRelationshipNode[];
  orphanedCounts: {
    dispatchesWithoutOrder: number;
    receiptsWithoutOrder: number;
    codCollectionsWithoutOrder: number;
    riderFeesWithoutOrder: number;
    walletTxLinkedToMissingOrder: number;
    commissionTxWithoutOrder: number;
    promoRedemptionsWithoutOrder: number;
    notificationsLinkedToMissingOrder: number;
    liveTrackingWithoutOrder: number;
  };
  staleRidersWithActiveDispatch: Array<{
    riderId: string;
    fullName: string;
    activeDispatchId: string;
  }>;
  storesWithReviewsCount: number;
  promoCodesWithUsageCount: number;
}

export interface SellerWalletReconciliationPreview {
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  before: {
    availableBalance: number;
    topUpBalance: number;
    pendingBalance: number;
    reservedPromoBalance: number;
    totalEarnings: number;
    totalWithdrawals: number;
    totalCommissionPaid: number;
    totalTopUps: number;
    totalPromoSpent: number;
    totalPromoShippingSpent: number;
  };
  afterRecalculated: {
    availableBalance: number;
    topUpBalance: number;
    pendingBalance: number;
    reservedPromoBalance: number;
    totalEarnings: number;
    totalWithdrawals: number;
    totalCommissionPaid: number;
    totalTopUps: number;
    totalPromoSpent: number;
    totalPromoShippingSpent: number;
  };
  preservedTxCount: number;
  deletedTxCount: number;
  standaloneCashInTotal: number;
}

export interface RtdbTrackingAudit {
  reachable: boolean;
  liveTrackingKeys: string[];
  trackingAccessKeys: string[];
  liveTrackingData: Record<string, unknown>;
  trackingAccessData: Record<string, unknown>;
}

export interface PreLaunchAuditReport {
  auditedAtIso: string;
  auditedByEmail: string;
  projectId: string;
  firestoreDatabaseId: string;
  launchMode: 'pre_launch' | 'official_launch';
  cleanupCollections: AuditedCollectionStat[];
  preservedCollections: PreservedCollectionStat[];
  preservedSnapshots: {
    riders: Array<{ id: string; data: Record<string, unknown> }>;
    stores: Array<{ id: string; data: Record<string, unknown> }>;
    promoCodes: Array<{ id: string; data: Record<string, unknown> }>;
    sellerWallets: Array<{ id: string; data: Record<string, unknown> }>;
    sellerPayoutAccounts: Array<{ id: string; data: Record<string, unknown> }>;
    receiptCounterOrders: Record<string, unknown> | null;
  };
  rtdbTracking: RtdbTrackingAudit;
  relationships: RelationshipAnalysis;
  totalCleanupCandidateDocs: number;
  totalPreservedDocs: number;
  receiptCounterExists: boolean;
  receiptCounterSequence: number;
}

export interface PreLaunchCleanupExecutionResult {
  executedAtIso: string;
  executedByEmail: string;
  deletedByCollection: Record<string, number>;
  totalDeletedFirestoreDocs: number;
  rtdbClearedPaths: string[];
  ridersClearedCount: number;
  walletsUpdatedCount: number;
  storesRatingResetCount: number;
  promosResetCount: number;
  receiptCounterDeleted: boolean;
  walletStrategyUsed: WalletBalanceStrategy;
  excludedCount: number;
  warnings: string[];
}

export interface VerificationCheckItem {
  id: string;
  label: string;
  passed: boolean;
  detail: string;
}

export interface PreLaunchVerificationResult {
  verifiedAtIso: string;
  allPassed: boolean;
  checks: VerificationCheckItem[];
  remainingCounts: Record<string, number>;
  preservedCounts: Record<string, number>;
}

export const ORDER_LINKED_WALLET_TX_TYPES = new Set([
  'order_earnings',
  'commission_deduction',
  'commission_refund',
  'promo_shipping_reserve',
  'promo_shipping_refund',
  'promo_shipping_settled',
]);

export const STANDALONE_WALLET_TX_TYPES = new Set([
  'cash_in_credit',
  'earning_to_topup_out',
  'earning_to_topup_in',
  'topup_adjustment',
  'featured_menu_fee',
  'withdrawal_reservation',
  'withdrawal_refund',
  'withdrawal_payment',
  'admin_adjustment',
]);

export function roundPeso2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 100) / 100;
}

export function sanitizeFirestoreValueForJson(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'object') {
    if (
      'toDate' in value &&
      typeof (value as { toDate?: unknown }).toDate === 'function'
    ) {
      try {
        return (value as { toDate: () => Date }).toDate().toISOString();
      } catch {
        return null;
      }
    }
    if (
      'seconds' in value &&
      typeof (value as { seconds?: unknown }).seconds === 'number'
    ) {
      const sec = Number((value as { seconds: number }).seconds || 0);
      const ns = Number((value as { nanoseconds?: number }).nanoseconds || 0);
      return new Date(sec * 1000 + Math.floor(ns / 1_000_000)).toISOString();
    }
    if (Array.isArray(value)) {
      return value.map((item) => sanitizeFirestoreValueForJson(item));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = sanitizeFirestoreValueForJson(v);
    }
    return out;
  }
  return String(value);
}

function extractIsoTimestamp(raw: Record<string, unknown>): string {
  const candidates = [raw.createdAt, raw.updatedAt, raw.timestamp, raw.createdAtMs, raw.updatedAtMs];
  for (const c of candidates) {
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      return new Date(c).toISOString();
    }
    const sanitized = sanitizeFirestoreValueForJson(c);
    if (typeof sanitized === 'string' && sanitized.includes('T')) {
      return sanitized;
    }
  }
  return '';
}

export function isWalletTransactionStandalone(raw: Record<string, unknown>): boolean {
  const txType = String(raw.type || '');
  if (STANDALONE_WALLET_TX_TYPES.has(txType)) return true;
  if (ORDER_LINKED_WALLET_TX_TYPES.has(txType)) return false;
  return !String(raw.orderId || '').trim();
}

function summarizeDoc(
  collectionName: string,
  docId: string,
  scope: CleanupScopeKey,
  raw: Record<string, unknown>
): AuditedDocumentSummary {
  const relatedOrderId = String(
    raw.relatedOrderId || raw.orderId || (collectionName === 'orders' ? docId : '') || ''
  ).trim();
  const storeId = String(raw.storeId || '').trim();
  const sellerUid = String(raw.sellerUid || raw.storeOwnerUid || '').trim();
  const customerId = String(raw.customerId || '').trim();
  const riderDocId = String(raw.riderDocId || raw.assignedRiderDocId || raw.riderId || '').trim();
  const createdAtIso = extractIsoTimestamp(raw);

  let title = docId;
  let subtitle = collectionName;
  let amount: number | undefined;
  let isStandaloneFinancial = false;

  if (collectionName === 'orders') {
    title = String(raw.orderNumber || docId);
    subtitle = `${String(raw.status || 'unknown')} • ${String(raw.customerName || 'Customer')} • ${String(raw.storeName || 'Store')}`;
    amount = Number(raw.totalAmount || 0);
  } else if (collectionName === 'deliveryDispatches') {
    title = String(raw.orderNumber || docId);
    subtitle = `dispatch:${String(raw.status || '')} • ${String(raw.assignedRiderName || 'Unassigned')}`;
    amount = Number(raw.orderTotalAmount || 0);
  } else if (collectionName === 'receipts') {
    title = String(raw.receiptNumber || docId);
    subtitle = `Order ${String(raw.orderNumber || '')} • ${String(raw.paymentStatus || '')}`;
    amount = Number(raw.totalAmount || 0);
  } else if (collectionName === 'rider_cod_collections') {
    title = String(raw.orderNumber || docId);
    subtitle = `${String(raw.reconciliationStatus || '')} • Rider ${String(raw.riderName || riderDocId)}`;
    amount = Number(raw.collectedAmount || 0);
  } else if (collectionName === 'rider_delivery_fee_transactions') {
    title = String(raw.orderNumber || docId);
    subtitle = `Rider ${String(raw.riderName || riderDocId)} • Net ₱${Number(raw.riderNetFee || 0).toFixed(2)}`;
    amount = Number(raw.deliveryFee || 0);
  } else if (collectionName === 'walletTransactions') {
    const txType = String(raw.type || '');
    isStandaloneFinancial = isWalletTransactionStandalone(raw);
    title = `${txType || 'tx'} (${docId})`;
    subtitle = `${String(raw.storeName || raw.sellerUid || '')}${raw.orderNumber ? ` • ${String(raw.orderNumber)}` : ''}`;
    amount = Number(raw.amount || 0);
  } else if (collectionName === 'commissionTransactions') {
    title = `${String(raw.entryType || 'commission')} • ${String(raw.orderNumber || docId)}`;
    subtitle = String(raw.storeName || sellerUid);
    amount = Number(raw.commissionAmount || 0);
  } else if (collectionName === 'cashInRequests') {
    isStandaloneFinancial = true;
    title = String(raw.referenceNumber || docId);
    subtitle = `${String(raw.status || '')} • ${String(raw.storeName || sellerUid)}`;
    amount = Number(raw.requestedAmount || 0);
  } else if (collectionName === 'withdrawalRequests') {
    isStandaloneFinancial = true;
    title = `${String(raw.storeName || sellerUid)} (${String(raw.status || '')})`;
    subtitle = `${String(raw.withdrawalMethod || '')} • ${String(raw.accountNumber || '')}`;
    amount = Number(raw.requestedAmount || 0);
  } else if (collectionName === 'featuredMenuPayments' || collectionName === 'featuredDishSubscriptions') {
    isStandaloneFinancial = true;
    title = String(raw.dishName || docId);
    subtitle = `${String(raw.storeName || '')} • Plan ${String(raw.planKey || '')}`;
    amount = Number(raw.amount ?? raw.amountPaid ?? 0);
  } else if (collectionName === 'storeReviews') {
    title = `★${Number(raw.rating || 0)} • ${String(raw.customerName || customerId)}`;
    subtitle = String(raw.comment || '').slice(0, 80) || storeId;
  } else if (collectionName === 'promoRedemptions') {
    title = `${String(raw.promoCode || docId)} • ${String(raw.orderNumber || relatedOrderId)}`;
    subtitle = `Discount ₱${Number(raw.totalDiscount || raw.discountAmount || 0).toFixed(2)}`;
    amount = Number(raw.totalDiscount || raw.discountAmount || 0);
  } else if (
    collectionName === 'NOTIFICATIONS' ||
    collectionName === 'notifications' ||
    collectionName === 'rider_notifications' ||
    collectionName === 'admin_notifications'
  ) {
    title = String(raw.title || raw.type || docId);
    subtitle = String(raw.message || '').slice(0, 80);
  } else if (
    collectionName === 'CONVERSATIONS' ||
    collectionName === 'conversations' ||
    collectionName === 'seller_admin_conversations'
  ) {
    title = String(raw.customerName || raw.storeName || raw.sellerName || docId);
    subtitle = String(raw.lastMessage || '').slice(0, 80);
  } else if (
    collectionName === 'CUSTOMER_MESSAGES' ||
    collectionName === 'messages' ||
    collectionName === 'storeMessages' ||
    collectionName === 'seller_admin_messages'
  ) {
    title = `${String(raw.senderRole || 'msg')} • ${String(raw.senderName || raw.customerName || docId)}`;
    subtitle = String(raw.messageText || '').slice(0, 80);
  }

  return {
    key: `${collectionName}:${docId}`,
    collectionName,
    docId,
    scope,
    title,
    subtitle,
    relatedOrderId: relatedOrderId || undefined,
    storeId: storeId || undefined,
    sellerUid: sellerUid || undefined,
    customerId: customerId || undefined,
    riderDocId: riderDocId || undefined,
    amount,
    createdAtIso: createdAtIso || undefined,
    isStandaloneFinancial,
    data: sanitizeFirestoreValueForJson(raw) as Record<string, unknown>,
  };
}

export const CLEANUP_COLLECTION_REGISTRY: Array<{
  collectionName: string;
  label: string;
  scope: CleanupScopeKey;
  readOp?: 'list' | 'orders_doc';
}> = [
  { collectionName: 'orders', label: 'Orders', scope: 'orders_dispatch' },
  { collectionName: 'deliveryDispatches', label: 'Open Rider Dispatches', scope: 'orders_dispatch' },
  { collectionName: 'dispatchEvents', label: 'Dispatch Event Logs', scope: 'orders_dispatch' },
  { collectionName: 'receipts', label: 'Order Receipts', scope: 'orders_dispatch' },
  { collectionName: 'rider_cod_collections', label: 'Rider COD Collections', scope: 'orders_dispatch' },
  { collectionName: 'rider_delivery_fee_transactions', label: 'Rider Delivery Fee Ledger', scope: 'orders_dispatch' },
  { collectionName: 'liveTracking', label: 'Firestore Live GPS Tracking', scope: 'orders_dispatch' },
  { collectionName: 'NOTIFICATIONS', label: 'Customer Notifications', scope: 'notifications' },
  { collectionName: 'notifications', label: 'Seller & Store Notifications', scope: 'notifications' },
  { collectionName: 'rider_notifications', label: 'Rider Notifications', scope: 'notifications' },
  { collectionName: 'admin_notifications', label: 'Admin Notifications', scope: 'notifications' },
  { collectionName: 'CONVERSATIONS', label: 'Customer Support Conversations', scope: 'messages_chats' },
  { collectionName: 'CUSTOMER_MESSAGES', label: 'Customer Support Messages', scope: 'messages_chats' },
  { collectionName: 'conversations', label: 'Customer–Seller Conversations', scope: 'messages_chats' },
  { collectionName: 'messages', label: 'Customer–Seller Messages', scope: 'messages_chats' },
  { collectionName: 'messageParticipants', label: 'Chat Participant Counters', scope: 'messages_chats' },
  { collectionName: 'storeMessages', label: 'Legacy Store Messages', scope: 'messages_chats' },
  { collectionName: 'seller_admin_conversations', label: 'Seller–Admin Conversations', scope: 'messages_chats' },
  { collectionName: 'seller_admin_messages', label: 'Seller–Admin Messages', scope: 'messages_chats' },
  { collectionName: 'walletTransactions', label: 'Seller Wallet Transactions', scope: 'financial_order_linked' },
  { collectionName: 'commissionTransactions', label: 'Commission Transactions', scope: 'financial_order_linked' },
  { collectionName: 'promoRedemptions', label: 'Promo Redemptions', scope: 'financial_order_linked' },
  { collectionName: 'promoCustomerUsage', label: 'Per-Customer Promo Usage', scope: 'financial_order_linked' },
  { collectionName: 'walletAuditLogs', label: 'Wallet Admin Audit Logs', scope: 'financial_order_linked' },
  { collectionName: 'walletReconciliationReports', label: 'Wallet Reconciliation Reports', scope: 'financial_order_linked' },
  { collectionName: 'cashInRequests', label: 'Seller Cash-In Requests', scope: 'financial_wallet_requests' },
  { collectionName: 'withdrawalRequests', label: 'Seller Withdrawal Requests', scope: 'financial_wallet_requests' },
  { collectionName: 'featuredDishSubscriptions', label: 'Paid Featured Subscriptions', scope: 'financial_wallet_requests' },
  { collectionName: 'featuredMenuPayments', label: 'Featured Menu Payments', scope: 'financial_wallet_requests' },
  { collectionName: 'storeReviews', label: 'Store Reviews & Ratings', scope: 'reviews_ratings' },
];

export const PRESERVED_COLLECTION_REGISTRY: Array<{
  collectionName: string;
  label: string;
  note: string;
}> = [
  { collectionName: 'admins', label: 'Admin Accounts', note: 'Admin roles & bootstrapped admin preserved' },
  { collectionName: 'users', label: 'Customer & Seller Accounts', note: 'Profiles + saved addresses preserved' },
  { collectionName: 'stores', label: 'Registered Stores', note: 'Storefront profiles, locations, permits preserved' },
  { collectionName: 'storeApplications', label: 'Store Applications', note: 'Merchant onboarding applications preserved' },
  { collectionName: 'products', label: 'Vendor Products', note: 'Merchant menu catalog preserved' },
  { collectionName: 'categories', label: 'Vendor Categories', note: 'Merchant categories preserved' },
  { collectionName: 'menuItems', label: 'Core Menu Items', note: 'Catalog items preserved' },
  { collectionName: 'menuCategories', label: 'Menu Categories', note: 'Global categories preserved' },
  { collectionName: 'featuredDishes', label: 'Featured Menu Slots', note: 'Store featured dish slots preserved' },
  { collectionName: 'featuredMenuSettings', label: 'Featured Menu Settings', note: 'Pricing & slot settings preserved' },
  { collectionName: 'riders', label: 'Rider Accounts', note: 'Rider profiles kept (only stale activeDispatchId cleared)' },
  { collectionName: 'riderApplications', label: 'Rider Applications', note: 'Rider onboarding history preserved' },
  { collectionName: 'deliveryAreas', label: 'Bailen Delivery Areas', note: 'Barangay coverage & fees preserved' },
  { collectionName: 'promoCodes', label: 'Promo Code Definitions', note: 'Promo configurations preserved' },
  { collectionName: 'sellerWallets', label: 'Seller Wallets', note: 'Wallet accounts preserved (balances controlled by strategy)' },
  { collectionName: 'sellerPayoutAccounts', label: 'Seller KYC & Payout Accounts', note: 'Verified KYC docs & GCash/bank details preserved' },
  { collectionName: 'walletSettings', label: 'Wallet Settings', note: 'Commission & withdrawal limits preserved' },
  { collectionName: 'sellerCommissionSettings', label: 'Per-Seller Commission Rates', note: 'Custom commission configs preserved' },
  { collectionName: 'rider_commission_settings', label: 'Rider Commission Settings', note: 'Rider fee share settings preserved' },
  { collectionName: 'gcashPaymentSettings', label: 'Official GCash Settings', note: 'Admin GCash cash-in details preserved' },
  { collectionName: 'platformSettings', label: 'Platform & Delivery Settings', note: 'Launch mode & distance pricing preserved' },
  { collectionName: 'dispatchSettings', label: 'Dispatch Settings', note: 'Dispatch thresholds preserved' },
  { collectionName: 'adSlides', label: 'Homepage Ad Slides', note: 'Banners & promos preserved' },
  { collectionName: 'PROMOTIONS', label: 'Promotional Campaigns', note: 'Marketing campaigns preserved' },
  { collectionName: 'ANNOUNCEMENTS', label: 'Store Announcements', note: 'Customer announcements preserved' },
  { collectionName: 'appReleases', label: 'Android APK Releases', note: 'App update metadata preserved' },
];

async function fetchAllCollectionDocs(
  collectionName: string
): Promise<Array<{ id: string; raw: Record<string, unknown> }>> {
  const results: Array<{ id: string; raw: Record<string, unknown> }> = [];
  let cursor: QueryDocumentSnapshot<DocumentData> | null = null;
  const pageSize = 400;

  try {
    while (true) {
      const q: Query<DocumentData> = cursor
        ? query(collection(db, collectionName), orderBy(documentId()), startAfter(cursor), limit(pageSize))
        : query(collection(db, collectionName), orderBy(documentId()), limit(pageSize));
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      for (const d of snap.docs) {
        results.push({ id: d.id, raw: d.data() as Record<string, unknown> });
      }
      if (snap.docs.length < pageSize) {
        break;
      }
      cursor = snap.docs[snap.docs.length - 1];
    }
    return results;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, collectionName);
  }
}

export function buildRelationshipAnalysis(params: {
  collectionsByName: Record<string, AuditedDocumentSummary[]>;
  riders: Array<{ id: string; data: Record<string, unknown> }>;
  stores: Array<{ id: string; data: Record<string, unknown> }>;
  promoCodes: Array<{ id: string; data: Record<string, unknown> }>;
}): RelationshipAnalysis {
  const getDocsBy = (name: string) => params.collectionsByName[name] || [];
  const orders = getDocsBy('orders');
  const orderIds = new Set(orders.map((o) => o.docId));

  const dispatches = getDocsBy('deliveryDispatches');
  const dispatchEvents = getDocsBy('dispatchEvents');
  const receipts = getDocsBy('receipts');
  const codCollections = getDocsBy('rider_cod_collections');
  const riderFeeTx = getDocsBy('rider_delivery_fee_transactions');
  const walletTx = getDocsBy('walletTransactions');
  const commissionTx = getDocsBy('commissionTransactions');
  const promoRedemptions = getDocsBy('promoRedemptions');
  const liveTracking = getDocsBy('liveTracking');
  const allNotifications = [
    ...getDocsBy('NOTIFICATIONS'),
    ...getDocsBy('notifications'),
    ...getDocsBy('rider_notifications'),
    ...getDocsBy('admin_notifications'),
  ];
  const allMessages = [
    ...getDocsBy('CUSTOMER_MESSAGES'),
    ...getDocsBy('messages'),
    ...getDocsBy('storeMessages'),
    ...getDocsBy('seller_admin_messages'),
  ];

  const liveTrackingSet = new Set(liveTracking.map((d) => d.docId));
  const nodeMap = new Map<string, OrderRelationshipNode>();

  for (const o of orders) {
    nodeMap.set(o.docId, {
      orderId: o.docId,
      orderNumber: String(o.data.orderNumber || o.docId),
      status: String(o.data.status || 'unknown'),
      totalAmount: Number(o.data.totalAmount || 0),
      customerId: String(o.data.customerId || ''),
      customerName: String(o.data.customerName || 'Customer'),
      storeId: String(o.data.storeId || ''),
      storeName: String(o.data.storeName || 'Store'),
      riderDocId: String(o.data.riderId || o.data.assignedRiderId || ''),
      linkedDispatches: [],
      linkedDispatchEvents: [],
      linkedReceipts: [],
      linkedCodCollections: [],
      linkedRiderFeeTx: [],
      linkedWalletTx: [],
      linkedCommissionTx: [],
      linkedPromoRedemptions: [],
      linkedNotifications: [],
      linkedMessages: [],
      linkedLiveTracking: liveTrackingSet.has(o.docId),
    });
  }

  let dispatchesWithoutOrder = 0;
  for (const d of dispatches) {
    const oid = String(d.data.orderId || d.docId);
    const node = nodeMap.get(oid);
    if (node) node.linkedDispatches.push(d.docId);
    else dispatchesWithoutOrder += 1;
  }

  for (const ev of dispatchEvents) {
    const oid = String(ev.data.orderId || ev.data.dispatchId || '');
    const node = nodeMap.get(oid);
    if (node) node.linkedDispatchEvents.push(ev.docId);
  }

  let receiptsWithoutOrder = 0;
  for (const r of receipts) {
    const oid = String(r.data.orderId || r.docId);
    const node = nodeMap.get(oid);
    if (node) node.linkedReceipts.push(r.docId);
    else receiptsWithoutOrder += 1;
  }

  let codCollectionsWithoutOrder = 0;
  for (const c of codCollections) {
    const oid = String(c.data.orderId || c.docId);
    const node = nodeMap.get(oid);
    if (node) node.linkedCodCollections.push(c.docId);
    else codCollectionsWithoutOrder += 1;
  }

  let riderFeesWithoutOrder = 0;
  for (const rf of riderFeeTx) {
    const oid = String(rf.data.orderId || '');
    const node = nodeMap.get(oid);
    if (node) node.linkedRiderFeeTx.push(rf.docId);
    else riderFeesWithoutOrder += 1;
  }

  let walletTxLinkedToMissingOrder = 0;
  for (const wt of walletTx) {
    const oid = String(wt.data.orderId || '').trim();
    if (!oid) continue;
    const node = nodeMap.get(oid);
    if (node) node.linkedWalletTx.push(wt.docId);
    else walletTxLinkedToMissingOrder += 1;
  }

  let commissionTxWithoutOrder = 0;
  for (const ct of commissionTx) {
    const oid = String(ct.data.orderId || '').trim();
    const node = nodeMap.get(oid);
    if (node) node.linkedCommissionTx.push(ct.docId);
    else commissionTxWithoutOrder += 1;
  }

  let promoRedemptionsWithoutOrder = 0;
  for (const pr of promoRedemptions) {
    const oid = String(pr.data.orderId || '').trim();
    const node = nodeMap.get(oid);
    if (node) node.linkedPromoRedemptions.push(pr.docId);
    else promoRedemptionsWithoutOrder += 1;
  }

  let notificationsLinkedToMissingOrder = 0;
  for (const n of allNotifications) {
    const oid = String(n.data.relatedOrderId || n.data.orderId || '').trim();
    if (!oid) continue;
    const node = nodeMap.get(oid);
    if (node) node.linkedNotifications.push(n.key);
    else notificationsLinkedToMissingOrder += 1;
  }

  for (const m of allMessages) {
    const oid = String(m.data.relatedOrderId || '').trim();
    if (!oid) continue;
    const node = nodeMap.get(oid);
    if (node) node.linkedMessages.push(m.key);
  }

  const liveTrackingWithoutOrder = liveTracking.filter((lt) => !orderIds.has(lt.docId)).length;

  const staleRidersWithActiveDispatch = params.riders
    .filter((r) => String(r.data.activeDispatchId || '').trim() !== '')
    .map((r) => ({
      riderId: r.id,
      fullName: String(r.data.fullName || r.id),
      activeDispatchId: String(r.data.activeDispatchId || ''),
    }));

  const storesWithReviewsCount = params.stores.filter(
    (s) => Number(s.data.ratingCount || 0) > 0 || Number(s.data.ratingAverage || 0) > 0
  ).length;

  const promoCodesWithUsageCount = params.promoCodes.filter(
    (p) =>
      Number(p.data.usedCount || 0) > 0 ||
      Number(p.data.totalDiscountGranted || 0) > 0 ||
      Number(p.data.totalShippingDiscountGranted || 0) > 0
  ).length;

  return {
    orderNodes: Array.from(nodeMap.values()),
    orphanedCounts: {
      dispatchesWithoutOrder,
      receiptsWithoutOrder,
      codCollectionsWithoutOrder,
      riderFeesWithoutOrder,
      walletTxLinkedToMissingOrder,
      commissionTxWithoutOrder,
      promoRedemptionsWithoutOrder,
      notificationsLinkedToMissingOrder,
      liveTrackingWithoutOrder,
    },
    staleRidersWithActiveDispatch,
    storesWithReviewsCount,
    promoCodesWithUsageCount,
  };
}

export function isDocSelectedForCleanup(
  docItem: AuditedDocumentSummary,
  selection: CleanupSelectionConfig
): boolean {
  if (!selection.scopes[docItem.scope]) return false;
  if (selection.excludedKeys.includes(docItem.key)) return false;

  // Special safety boundary: inside 'financial_order_linked', NEVER auto-include
  // standalone manual cash-in / top-up / withdrawal / adjustment walletTransactions
  // unless 'financial_wallet_requests' is ALSO explicitly enabled!
  if (docItem.collectionName === 'walletTransactions' && docItem.isStandaloneFinancial) {
    return selection.scopes.financial_wallet_requests;
  }

  return true;
}

export function computeSellerWalletReconciliation(params: {
  sellerWallets: Array<{ id: string; data: Record<string, unknown> }>;
  walletTransactions: AuditedDocumentSummary[];
  withdrawalRequests: AuditedDocumentSummary[];
  selection: CleanupSelectionConfig;
}): SellerWalletReconciliationPreview[] {
  const walletTxBySeller = new Map<string, AuditedDocumentSummary[]>();
  for (const tx of params.walletTransactions) {
    const uid = String(tx.sellerUid || tx.data.sellerUid || '').trim();
    if (!uid) continue;
    const list = walletTxBySeller.get(uid) || [];
    list.push(tx);
    walletTxBySeller.set(uid, list);
  }

  const pendingWithdrawalsBySeller = new Map<string, number>();
  for (const w of params.withdrawalRequests) {
    const willDelete = isDocSelectedForCleanup(w, params.selection);
    if (willDelete) continue;
    const status = String(w.data.status || '');
    if (status !== 'pending' && status !== 'processing') continue;
    const uid = String(w.sellerUid || w.data.sellerUid || '').trim();
    if (!uid) continue;
    pendingWithdrawalsBySeller.set(
      uid,
      roundPeso2((pendingWithdrawalsBySeller.get(uid) || 0) + Number(w.data.requestedAmount || 0))
    );
  }

  return params.sellerWallets.map((w) => {
    const sellerUid = String(w.data.sellerUid || w.id);
    const txs = walletTxBySeller.get(sellerUid) || [];
    let availableBalance = 0;
    let topUpBalance = 0;
    let reservedPromoBalance = 0;
    let totalEarnings = 0;
    let totalWithdrawals = 0;
    let totalCommissionPaid = 0;
    let totalTopUps = 0;
    let totalPromoSpent = 0;
    let totalPromoShippingSpent = 0;
    let preservedTxCount = 0;
    let deletedTxCount = 0;
    let standaloneCashInTotal = 0;

    for (const tx of txs) {
      const willDelete = isDocSelectedForCleanup(tx, params.selection);
      if (willDelete) {
        deletedTxCount += 1;
        continue;
      }
      preservedTxCount += 1;
      const type = String(tx.data.type || '');
      const bucket = String(tx.data.walletBucket || 'earning');
      const amt = Number(tx.data.amount || 0);
      const gross = Number(tx.data.grossAmount || 0);
      const comm = Number(tx.data.commissionDeduction || 0);

      if (type === 'order_earnings') {
        availableBalance += amt;
        totalEarnings += amt;
      } else if (type === 'commission_deduction') {
        totalCommissionPaid += Math.max(0, comm || Math.abs(amt));
      } else if (type === 'commission_refund') {
        availableBalance += amt;
        totalCommissionPaid = Math.max(0, totalCommissionPaid - Math.max(0, amt));
      } else if (type === 'withdrawal_reservation') {
        availableBalance += amt; // negative
      } else if (type === 'withdrawal_refund') {
        availableBalance += amt;
      } else if (type === 'withdrawal_payment') {
        totalWithdrawals += Math.max(0, gross || Math.abs(amt));
      } else if (type === 'cash_in_credit') {
        topUpBalance += Math.max(0, amt);
        totalTopUps += Math.max(0, amt);
        standaloneCashInTotal += Math.max(0, amt);
      } else if (type === 'earning_to_topup_out') {
        availableBalance += amt; // negative
      } else if (type === 'earning_to_topup_in') {
        topUpBalance += Math.max(0, amt);
      } else if (type === 'topup_adjustment') {
        topUpBalance += amt;
      } else if (type === 'featured_menu_fee') {
        topUpBalance += amt; // negative
        totalPromoSpent += Math.max(0, Math.abs(amt));
      } else if (type === 'admin_adjustment') {
        if (bucket === 'topup') topUpBalance += amt;
        else availableBalance += amt;
      } else if (type === 'promo_shipping_reserve') {
        availableBalance += amt; // negative
        reservedPromoBalance += Math.max(0, Math.abs(amt));
      } else if (type === 'promo_shipping_refund') {
        availableBalance += amt;
        reservedPromoBalance = Math.max(0, reservedPromoBalance - Math.max(0, amt));
      } else if (type === 'promo_shipping_settled') {
        const settledAmt = Math.max(0, gross || Math.abs(amt));
        reservedPromoBalance = Math.max(0, reservedPromoBalance - settledAmt);
        totalPromoShippingSpent += settledAmt;
      }
    }

    const pendingBalance = pendingWithdrawalsBySeller.get(sellerUid) || 0;

    return {
      sellerUid,
      storeId: String(w.data.storeId || ''),
      storeName: String(w.data.storeName || 'Store'),
      sellerName: String(w.data.sellerName || 'Seller'),
      before: {
        availableBalance: Math.max(0, roundPeso2(Number(w.data.availableBalance || 0))),
        topUpBalance: Math.max(0, roundPeso2(Number(w.data.topUpBalance || 0))),
        pendingBalance: Math.max(0, roundPeso2(Number(w.data.pendingBalance || 0))),
        reservedPromoBalance: Math.max(0, roundPeso2(Number(w.data.reservedPromoBalance || 0))),
        totalEarnings: Math.max(0, roundPeso2(Number(w.data.totalEarnings || 0))),
        totalWithdrawals: Math.max(0, roundPeso2(Number(w.data.totalWithdrawals || 0))),
        totalCommissionPaid: Math.max(0, roundPeso2(Number(w.data.totalCommissionPaid || 0))),
        totalTopUps: Math.max(0, roundPeso2(Number(w.data.totalTopUps || 0))),
        totalPromoSpent: Math.max(0, roundPeso2(Number(w.data.totalPromoSpent || 0))),
        totalPromoShippingSpent: Math.max(0, roundPeso2(Number(w.data.totalPromoShippingSpent || 0))),
      },
      afterRecalculated: {
        availableBalance: Math.max(0, roundPeso2(availableBalance)),
        topUpBalance: Math.max(0, roundPeso2(topUpBalance)),
        pendingBalance: Math.max(0, roundPeso2(pendingBalance)),
        reservedPromoBalance: Math.max(0, roundPeso2(reservedPromoBalance)),
        totalEarnings: Math.max(0, roundPeso2(totalEarnings)),
        totalWithdrawals: Math.max(0, roundPeso2(totalWithdrawals)),
        totalCommissionPaid: Math.max(0, roundPeso2(totalCommissionPaid)),
        totalTopUps: Math.max(0, roundPeso2(totalTopUps)),
        totalPromoSpent: Math.max(0, roundPeso2(totalPromoSpent)),
        totalPromoShippingSpent: Math.max(0, roundPeso2(totalPromoShippingSpent)),
      },
      preservedTxCount,
      deletedTxCount,
      standaloneCashInTotal: roundPeso2(standaloneCashInTotal),
    };
  });
}

async function auditRtdbTracking(): Promise<RtdbTrackingAudit> {
  if (!rtdb) {
    return {
      reachable: false,
      liveTrackingKeys: [],
      trackingAccessKeys: [],
      liveTrackingData: {},
      trackingAccessData: {},
    };
  }
  const reachable = await checkRtdbReachable();
  if (!reachable) {
    return {
      reachable: false,
      liveTrackingKeys: [],
      trackingAccessKeys: [],
      liveTrackingData: {},
      trackingAccessData: {},
    };
  }

  try {
    const [ltSnap, taSnap] = await Promise.all([
      get(rtdbRef(rtdb, 'liveTracking')),
      get(rtdbRef(rtdb, 'trackingAccess')),
    ]);
    const liveTrackingData = (ltSnap.exists() && ltSnap.val() ? ltSnap.val() : {}) as Record<
      string,
      unknown
    >;
    const trackingAccessData = (taSnap.exists() && taSnap.val() ? taSnap.val() : {}) as Record<
      string,
      unknown
    >;
    return {
      reachable: true,
      liveTrackingKeys: Object.keys(liveTrackingData),
      trackingAccessKeys: Object.keys(trackingAccessData),
      liveTrackingData,
      trackingAccessData,
    };
  } catch (err) {
    console.warn('RTDB pre-launch audit note:', err);
    return {
      reachable: false,
      liveTrackingKeys: [],
      trackingAccessKeys: [],
      liveTrackingData: {},
      trackingAccessData: {},
    };
  }
}

export async function runPreLaunchDatabaseAudit(
  auditedByEmail: string
): Promise<PreLaunchAuditReport> {
  const launchSettings = await fetchLaunchSettingsOnce();

  const cleanupCollections: AuditedCollectionStat[] = [];
  const collectionsByName: Record<string, AuditedDocumentSummary[]> = {};

  for (const reg of CLEANUP_COLLECTION_REGISTRY) {
    const docs = await fetchAllCollectionDocs(reg.collectionName);
    const summarized = docs.map((d) => summarizeDoc(reg.collectionName, d.id, reg.scope, d.raw));
    collectionsByName[reg.collectionName] = summarized;
    cleanupCollections.push({
      collectionName: reg.collectionName,
      label: reg.label,
      scope: reg.scope,
      totalCount: summarized.length,
      documents: summarized,
    });
  }

  // Receipt counter check (single known doc 'orders')
  let receiptCounterOrders: Record<string, unknown> | null = null;
  try {
    const rcSnap = await getDoc(doc(db, 'receipt_counters', 'orders'));
    if (rcSnap.exists()) {
      receiptCounterOrders = sanitizeFirestoreValueForJson(rcSnap.data()) as Record<string, unknown>;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'receipt_counters/orders');
  }

  const preservedCollections: PreservedCollectionStat[] = [];
  const ridersSnapshot: Array<{ id: string; data: Record<string, unknown> }> = [];
  const storesSnapshot: Array<{ id: string; data: Record<string, unknown> }> = [];
  const promoCodesSnapshot: Array<{ id: string; data: Record<string, unknown> }> = [];
  const sellerWalletsSnapshot: Array<{ id: string; data: Record<string, unknown> }> = [];
  const sellerPayoutAccountsSnapshot: Array<{ id: string; data: Record<string, unknown> }> = [];

  for (const reg of PRESERVED_COLLECTION_REGISTRY) {
    const docs = await fetchAllCollectionDocs(reg.collectionName);
    preservedCollections.push({
      collectionName: reg.collectionName,
      label: reg.label,
      totalCount: docs.length,
      note: reg.note,
    });

    const sanitizedList = docs.map((d) => ({
      id: d.id,
      data: sanitizeFirestoreValueForJson(d.raw) as Record<string, unknown>,
    }));
    if (reg.collectionName === 'riders') ridersSnapshot.push(...sanitizedList);
    else if (reg.collectionName === 'stores') storesSnapshot.push(...sanitizedList);
    else if (reg.collectionName === 'promoCodes') promoCodesSnapshot.push(...sanitizedList);
    else if (reg.collectionName === 'sellerWallets') sellerWalletsSnapshot.push(...sanitizedList);
    else if (reg.collectionName === 'sellerPayoutAccounts')
      sellerPayoutAccountsSnapshot.push(...sanitizedList);
  }

  const rtdbTracking = await auditRtdbTracking();
  const relationships = buildRelationshipAnalysis({
    collectionsByName,
    riders: ridersSnapshot,
    stores: storesSnapshot,
    promoCodes: promoCodesSnapshot,
  });

  const totalCleanupCandidateDocs = cleanupCollections.reduce((acc, c) => acc + c.totalCount, 0);
  const totalPreservedDocs = preservedCollections.reduce((acc, c) => acc + c.totalCount, 0);

  return {
    auditedAtIso: new Date().toISOString(),
    auditedByEmail,
    projectId: firebaseConfig.projectId,
    firestoreDatabaseId: firebaseConfig.firestoreDatabaseId,
    launchMode: launchSettings.mode,
    cleanupCollections,
    preservedCollections,
    preservedSnapshots: {
      riders: ridersSnapshot,
      stores: storesSnapshot,
      promoCodes: promoCodesSnapshot,
      sellerWallets: sellerWalletsSnapshot,
      sellerPayoutAccounts: sellerPayoutAccountsSnapshot,
      receiptCounterOrders,
    },
    rtdbTracking,
    relationships,
    totalCleanupCandidateDocs,
    totalPreservedDocs,
    receiptCounterExists: receiptCounterOrders !== null,
    receiptCounterSequence: Number(receiptCounterOrders?.lastSequence || 0),
  };
}

export function buildPreLaunchBackupPayload(
  audit: PreLaunchAuditReport,
  selection: CleanupSelectionConfig
): Record<string, unknown> {
  const cleanupDataByCollection: Record<string, Array<{ id: string; willDelete: boolean; data: Record<string, unknown> }>> = {};
  for (const col of audit.cleanupCollections) {
    cleanupDataByCollection[col.collectionName] = col.documents.map((d) => ({
      id: d.docId,
      willDelete: isDocSelectedForCleanup(d, selection),
      data: d.data,
    }));
  }

  return {
    backupVersion: '1.0.0',
    platform: 'Bailen Food Hub',
    exportedAtIso: new Date().toISOString(),
    exportedByEmail: audit.auditedByEmail,
    firebaseProjectId: audit.projectId,
    firestoreDatabaseId: audit.firestoreDatabaseId,
    launchModeAtExport: audit.launchMode,
    approvedSelectionConfig: selection,
    summaryCounts: {
      totalCleanupCandidateDocs: audit.totalCleanupCandidateDocs,
      totalPreservedDocs: audit.totalPreservedDocs,
      rtdbLiveTrackingCount: audit.rtdbTracking.liveTrackingKeys.length,
      rtdbTrackingAccessCount: audit.rtdbTracking.trackingAccessKeys.length,
    },
    relationships: audit.relationships,
    cleanupCollectionsData: cleanupDataByCollection,
    rtdbTrackingData: {
      liveTracking: audit.rtdbTracking.liveTrackingData,
      trackingAccess: audit.rtdbTracking.trackingAccessData,
    },
    preservedCriticalSnapshots: audit.preservedSnapshots,
  };
}

export function triggerTextFileDownload(filename: string, content: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function commitBatchedDeletes(
  targets: Array<{ collectionName: string; docId: string }>,
  onProgress?: (label: string, completed: number, total: number) => void
): Promise<Record<string, number>> {
  const deletedByCollection: Record<string, number> = {};
  const chunkSize = 350;

  for (let i = 0; i < targets.length; i += chunkSize) {
    const chunk = targets.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.delete(doc(db, item.collectionName, item.docId));
    }
    try {
      await batch.commit();
    } catch (err) {
      const samplePath = chunk[0] ? `${chunk[0].collectionName}/${chunk[0].docId}` : 'batch';
      handleFirestoreError(err, OperationType.DELETE, samplePath);
    }
    for (const item of chunk) {
      deletedByCollection[item.collectionName] = (deletedByCollection[item.collectionName] || 0) + 1;
    }
    onProgress?.(
      `Deleted ${Math.min(i + chunk.length, targets.length)} of ${targets.length} test records`,
      Math.min(i + chunk.length, targets.length),
      Math.max(1, targets.length)
    );
  }

  return deletedByCollection;
}

export async function executePreLaunchCleanup(params: {
  audit: PreLaunchAuditReport;
  selection: CleanupSelectionConfig;
  adminEmail: string;
  backupDownloaded: boolean;
  onProgress?: (label: string, completed: number, total: number) => void;
}): Promise<PreLaunchCleanupExecutionResult> {
  if (!params.backupDownloaded) {
    throw new Error('Safety lock: You must download the JSON backup before executing any cleanup.');
  }

  const liveLaunch = await fetchLaunchSettingsOnce();
  if (liveLaunch.mode === 'official_launch') {
    throw new Error(
      'Cleanup is blocked while Official Launch Mode is active. Switch Platform Mode to Pre-Launch Mode first so Firestore security rules permit cleanup.'
    );
  }

  const deleteTargets: Array<{ collectionName: string; docId: string }> = [];
  for (const col of params.audit.cleanupCollections) {
    for (const d of col.documents) {
      if (isDocSelectedForCleanup(d, params.selection)) {
        deleteTargets.push({ collectionName: d.collectionName, docId: d.docId });
      }
    }
  }

  const warnings: string[] = [];
  const deletedByCollection = await commitBatchedDeletes(deleteTargets, params.onProgress);

  let receiptCounterDeleted = false;
  if (
    params.selection.scopes.orders_dispatch &&
    params.selection.resetReceiptCounter &&
    params.audit.receiptCounterExists
  ) {
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'receipt_counters', 'orders'));
      await batch.commit();
      receiptCounterDeleted = true;
      deletedByCollection.receipt_counters = 1;
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, 'receipt_counters/orders');
    }
  }

  // Clear stale activeDispatchId on preserved rider profiles when orders/dispatch cleaned
  let ridersClearedCount = 0;
  if (
    params.selection.scopes.orders_dispatch &&
    params.selection.clearRiderActiveDispatch &&
    params.audit.relationships.staleRidersWithActiveDispatch.length > 0
  ) {
    const stale = params.audit.relationships.staleRidersWithActiveDispatch;
    for (let i = 0; i < stale.length; i += 350) {
      const chunk = stale.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const rider of chunk) {
        batch.update(doc(db, 'riders', rider.riderId), {
          activeDispatchId: '',
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
        ridersClearedCount += chunk.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `riders/${chunk[0].riderId}`);
      }
    }
  }

  // Recalculate preserved seller wallet balances strictly from remaining transactions if requested
  let walletsUpdatedCount = 0;
  if (params.selection.walletStrategy === 'recalculate_from_preserved_transactions') {
    const walletTxDocs =
      params.audit.cleanupCollections.find((c) => c.collectionName === 'walletTransactions')
        ?.documents || [];
    const withdrawalDocs =
      params.audit.cleanupCollections.find((c) => c.collectionName === 'withdrawalRequests')
        ?.documents || [];

    const previews = computeSellerWalletReconciliation({
      sellerWallets: params.audit.preservedSnapshots.sellerWallets,
      walletTransactions: walletTxDocs,
      withdrawalRequests: withdrawalDocs,
      selection: params.selection,
    });

    const changedWallets = previews.filter((p) => {
      const a = p.afterRecalculated;
      const b = p.before;
      return (
        a.availableBalance !== b.availableBalance ||
        a.topUpBalance !== b.topUpBalance ||
        a.pendingBalance !== b.pendingBalance ||
        a.reservedPromoBalance !== b.reservedPromoBalance ||
        a.totalEarnings !== b.totalEarnings ||
        a.totalWithdrawals !== b.totalWithdrawals ||
        a.totalCommissionPaid !== b.totalCommissionPaid ||
        a.totalTopUps !== b.totalTopUps ||
        a.totalPromoSpent !== b.totalPromoSpent ||
        a.totalPromoShippingSpent !== b.totalPromoShippingSpent
      );
    });

    for (let i = 0; i < changedWallets.length; i += 350) {
      const chunk = changedWallets.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const item of chunk) {
        const a = item.afterRecalculated;
        batch.update(doc(db, 'sellerWallets', item.sellerUid), {
          availableBalance: a.availableBalance,
          topUpBalance: a.topUpBalance,
          pendingBalance: a.pendingBalance,
          reservedPromoBalance: a.reservedPromoBalance,
          totalEarnings: a.totalEarnings,
          totalWithdrawals: a.totalWithdrawals,
          totalCommissionPaid: a.totalCommissionPaid,
          totalTopUps: a.totalTopUps,
          totalPromoSpent: a.totalPromoSpent,
          totalPromoShippingSpent: a.totalPromoShippingSpent,
          lastTransactionId: '',
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
        walletsUpdatedCount += chunk.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `sellerWallets/${chunk[0].sellerUid}`);
      }
    }
  }

  // Optional store ratings reset ONLY when storeReviews scope enabled
  let storesRatingResetCount = 0;
  if (params.selection.scopes.reviews_ratings && params.selection.resetStoreRatings) {
    const storesToReset = params.audit.preservedSnapshots.stores.filter((s) => {
      const hasRating =
        Number(s.data.ratingCount || 0) > 0 || Number(s.data.ratingAverage || 0) > 0;
      if (!hasRating) return false;
      const canAdminUpdate =
        (s.data.approvalStatus === 'APPROVED' && s.data.isActive === true) ||
        (s.data.isFeatured === false && s.data.featuredActive === false);
      if (!canAdminUpdate) {
        warnings.push(
          `Skipped rating reset on inactive featured store "${String(s.data.name || s.id)}" due to store rule constraints.`
        );
      }
      return canAdminUpdate;
    });

    for (let i = 0; i < storesToReset.length; i += 350) {
      const chunk = storesToReset.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const s of chunk) {
        batch.update(doc(db, 'stores', s.id), {
          ratingAverage: 0,
          ratingCount: 0,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
        storesRatingResetCount += chunk.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `stores/${chunk[0].id}`);
      }
    }
  }

  // Optional promo code usage counters reset ONLY when promoRedemptions cleaned
  let promosResetCount = 0;
  if (params.selection.scopes.financial_order_linked && params.selection.resetPromoCounters) {
    const promosToReset = params.audit.preservedSnapshots.promoCodes.filter(
      (p) =>
        Number(p.data.usedCount || 0) > 0 ||
        Number(p.data.totalDiscountGranted || 0) > 0 ||
        Number(p.data.totalShippingDiscountGranted || 0) > 0
    );
    for (let i = 0; i < promosToReset.length; i += 350) {
      const chunk = promosToReset.slice(i, i + 350);
      const batch = writeBatch(db);
      for (const p of chunk) {
        batch.update(doc(db, 'promoCodes', p.id), {
          usedCount: 0,
          totalDiscountGranted: 0,
          totalShippingDiscountGranted: 0,
          updatedAt: serverTimestamp(),
        });
      }
      try {
        await batch.commit();
        promosResetCount += chunk.length;
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `promoCodes/${chunk[0].id}`);
      }
    }
  }

  // Clear RTDB liveTracking & trackingAccess paths
  const rtdbClearedPaths: string[] = [];
  if (params.selection.scopes.orders_dispatch && params.selection.clearRtdbTracking && rtdb) {
    const reachable = await checkRtdbReachable();
    if (reachable) {
      try {
        if (params.audit.rtdbTracking.liveTrackingKeys.length > 0) {
          await rtdbRemove(rtdbRef(rtdb, 'liveTracking'));
          rtdbClearedPaths.push('liveTracking');
        }
        if (params.audit.rtdbTracking.trackingAccessKeys.length > 0) {
          await rtdbRemove(rtdbRef(rtdb, 'trackingAccess'));
          rtdbClearedPaths.push('trackingAccess');
        }
      } catch (err) {
        warnings.push(
          `RTDB live tracking cleanup warning: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    } else if (
      params.audit.rtdbTracking.liveTrackingKeys.length > 0 ||
      params.audit.rtdbTracking.trackingAccessKeys.length > 0
    ) {
      warnings.push('Realtime Database endpoint was unreachable during cleanup.');
    }
  }

  const totalDeletedFirestoreDocs = Object.values(deletedByCollection).reduce(
    (sum, count) => sum + count,
    0
  );

  return {
    executedAtIso: new Date().toISOString(),
    executedByEmail: params.adminEmail,
    deletedByCollection,
    totalDeletedFirestoreDocs,
    rtdbClearedPaths,
    ridersClearedCount,
    walletsUpdatedCount,
    storesRatingResetCount,
    promosResetCount,
    receiptCounterDeleted,
    walletStrategyUsed: params.selection.walletStrategy,
    excludedCount: params.selection.excludedKeys.length,
    warnings,
  };
}

export function buildTenPointVerificationChecks(params: {
  beforeAudit: PreLaunchAuditReport;
  afterAudit: PreLaunchAuditReport;
  selection: CleanupSelectionConfig;
}): PreLaunchVerificationResult {
  const afterByCol = new Map<string, number>();
  for (const col of params.afterAudit.cleanupCollections) {
    afterByCol.set(col.collectionName, col.totalCount);
  }
  const preservedAfterByCol = new Map<string, number>();
  for (const col of params.afterAudit.preservedCollections) {
    preservedAfterByCol.set(col.collectionName, col.totalCount);
  }
  const preservedBeforeByCol = new Map<string, number>();
  for (const col of params.beforeAudit.preservedCollections) {
    preservedBeforeByCol.set(col.collectionName, col.totalCount);
  }

  const count = (name: string) => afterByCol.get(name) || 0;
  const preservedDiffOk = (name: string) =>
    (preservedAfterByCol.get(name) || 0) >= (preservedBeforeByCol.get(name) || 0);

  const checks: VerificationCheckItem[] = [
    {
      id: 'orders_empty',
      label: '1. Customer, Seller & Admin Order Queues Clean',
      passed: count('orders') === 0 || !params.selection.scopes.orders_dispatch,
      detail: `${count('orders')} orders remaining`,
    },
    {
      id: 'dispatch_tracking_clean',
      label: '2. Open Rider Dispatch, History & Live GPS Tracking Clean',
      passed:
        !params.selection.scopes.orders_dispatch ||
        (count('deliveryDispatches') === 0 &&
          count('dispatchEvents') === 0 &&
          count('liveTracking') === 0 &&
          params.afterAudit.rtdbTracking.liveTrackingKeys.length === 0),
      detail: `Dispatches=${count('deliveryDispatches')}, Events=${count('dispatchEvents')}, FS Tracking=${count('liveTracking')}, RTDB=${params.afterAudit.rtdbTracking.liveTrackingKeys.length}`,
    },
    {
      id: 'receipts_cod_clean',
      label: '3. Test Receipts, COD Collections & Rider Fee Ledgers Clean',
      passed:
        !params.selection.scopes.orders_dispatch ||
        (count('receipts') === 0 &&
          count('rider_cod_collections') === 0 &&
          count('rider_delivery_fee_transactions') === 0),
      detail: `Receipts=${count('receipts')}, COD=${count('rider_cod_collections')}, RiderFees=${count('rider_delivery_fee_transactions')}`,
    },
    {
      id: 'notifications_clean',
      label: '4. Customer, Seller, Rider & Admin Notifications Clean',
      passed:
        !params.selection.scopes.notifications ||
        (count('NOTIFICATIONS') === 0 &&
          count('notifications') === 0 &&
          count('rider_notifications') === 0 &&
          count('admin_notifications') === 0),
      detail: `Cust=${count('NOTIFICATIONS')}, Seller=${count('notifications')}, Rider=${count('rider_notifications')}, Admin=${count('admin_notifications')}`,
    },
    {
      id: 'messages_clean',
      label: '5. Test Conversations & Messages Clean',
      passed:
        !params.selection.scopes.messages_chats ||
        (count('CONVERSATIONS') === 0 &&
          count('CUSTOMER_MESSAGES') === 0 &&
          count('conversations') === 0 &&
          count('messages') === 0 &&
          count('seller_admin_conversations') === 0 &&
          count('seller_admin_messages') === 0),
      detail: `Support=${count('CUSTOMER_MESSAGES')}, StoreChats=${count('messages')}, SellerAdmin=${count('seller_admin_messages')}`,
    },
    {
      id: 'rider_locks_cleared',
      label: '6. Rider Accounts Preserved & Stale Active Dispatches Cleared',
      passed:
        preservedDiffOk('riders') &&
        (!params.selection.scopes.orders_dispatch ||
          !params.selection.clearRiderActiveDispatch ||
          params.afterAudit.relationships.staleRidersWithActiveDispatch.length === 0),
      detail: `Riders=${preservedAfterByCol.get('riders') || 0}, StaleLocks=${params.afterAudit.relationships.staleRidersWithActiveDispatch.length}`,
    },
    {
      id: 'accounts_intact',
      label: '7. Admin, Customer & User Accounts 100% Preserved',
      passed: preservedDiffOk('admins') && preservedDiffOk('users'),
      detail: `Admins=${preservedAfterByCol.get('admins') || 0}, Users=${preservedAfterByCol.get('users') || 0}`,
    },
    {
      id: 'stores_catalog_intact',
      label: '8. Stores, Products, Categories & Delivery Areas 100% Preserved',
      passed:
        preservedDiffOk('stores') &&
        preservedDiffOk('products') &&
        preservedDiffOk('categories') &&
        preservedDiffOk('menuItems') &&
        preservedDiffOk('deliveryAreas'),
      detail: `Stores=${preservedAfterByCol.get('stores') || 0}, Products=${preservedAfterByCol.get('products') || 0}, Areas=${preservedAfterByCol.get('deliveryAreas') || 0}`,
    },
    {
      id: 'settings_kyc_intact',
      label: '9. Platform Settings, Promos, KYC & Payout Accounts Preserved',
      passed:
        preservedDiffOk('platformSettings') &&
        preservedDiffOk('walletSettings') &&
        preservedDiffOk('sellerPayoutAccounts') &&
        preservedDiffOk('promoCodes'),
      detail: `Platform=${preservedAfterByCol.get('platformSettings') || 0}, KYC=${preservedAfterByCol.get('sellerPayoutAccounts') || 0}, Promos=${preservedAfterByCol.get('promoCodes') || 0}`,
    },
    {
      id: 'wallet_integrity',
      label: '10. Seller Wallet Integrity Verified (No Negative Balances)',
      passed:
        preservedDiffOk('sellerWallets') &&
        params.afterAudit.preservedSnapshots.sellerWallets.every(
          (w) =>
            Number(w.data.availableBalance || 0) >= 0 &&
            Number(w.data.topUpBalance || 0) >= 0 &&
            Number(w.data.pendingBalance || 0) >= 0
        ),
      detail: `Wallets=${preservedAfterByCol.get('sellerWallets') || 0}`,
    },
  ];

  const remainingCounts: Record<string, number> = {};
  for (const [k, v] of afterByCol.entries()) remainingCounts[k] = v;
  const preservedCounts: Record<string, number> = {};
  for (const [k, v] of preservedAfterByCol.entries()) preservedCounts[k] = v;

  return {
    verifiedAtIso: new Date().toISOString(),
    allPassed: checks.every((c) => c.passed),
    checks,
    remainingCounts,
    preservedCounts,
  };
}

export async function verifyPreLaunchCleanupState(params: {
  beforeAudit: PreLaunchAuditReport;
  selection: CleanupSelectionConfig;
  adminEmail: string;
}): Promise<{
  afterAudit: PreLaunchAuditReport;
  verification: PreLaunchVerificationResult;
}> {
  const afterAudit = await runPreLaunchDatabaseAudit(params.adminEmail);
  const verification = buildTenPointVerificationChecks({
    beforeAudit: params.beforeAudit,
    afterAudit,
    selection: params.selection,
  });
  return { afterAudit, verification };
}

export function buildPreLaunchMarkdownReport(params: {
  beforeAudit: PreLaunchAuditReport;
  selection: CleanupSelectionConfig;
  execution: PreLaunchCleanupExecutionResult;
  verification: PreLaunchVerificationResult;
}): string {
  const lines: string[] = [
    '# Bailen Food Hub — Pre-Launch Database Cleanup Report',
    '',
    `- **Project ID:** ${params.beforeAudit.projectId}`,
    `- **Firestore Database ID:** ${params.beforeAudit.firestoreDatabaseId}`,
    `- **Executed By:** ${params.execution.executedByEmail}`,
    `- **Executed At:** ${params.execution.executedAtIso}`,
    `- **Launch Mode During Cleanup:** ${params.beforeAudit.launchMode}`,
    `- **Wallet Balance Strategy:** ${params.execution.walletStrategyUsed}`,
    `- **Total Deleted Firestore Documents:** ${params.execution.totalDeletedFirestoreDocs}`,
    `- **Explicitly Preserved / Excluded Docs:** ${params.execution.excludedCount}`,
    `- **Rider Stale Dispatch Locks Cleared:** ${params.execution.ridersClearedCount}`,
    `- **Seller Wallets Recalculated:** ${params.execution.walletsUpdatedCount}`,
    `- **RTDB Paths Cleared:** ${params.execution.rtdbClearedPaths.join(', ') || 'None'}`,
    '',
    '## Deleted Test Records By Collection',
    '',
  ];

  for (const [col, cnt] of Object.entries(params.execution.deletedByCollection)) {
    const remaining = params.verification.remainingCounts[col] ?? 0;
    lines.push(`- **${col}**: deleted ${cnt} (remaining: ${remaining})`);
  }

  lines.push('', '## Strictly Preserved Production Data', '');
  for (const col of params.beforeAudit.preservedCollections) {
    const afterCount = params.verification.preservedCounts[col.collectionName] ?? col.totalCount;
    lines.push(`- **${col.label} (${col.collectionName})**: ${col.totalCount} -> ${afterCount} (${col.note})`);
  }

  lines.push('', '## 10-Point Post-Cleanup Verification', '');
  for (const check of params.verification.checks) {
    lines.push(`- [${check.passed ? 'PASS' : 'WARN'}] ${check.label} — ${check.detail}`);
  }

  if (params.execution.warnings.length > 0) {
    lines.push('', '## Warnings', '');
    for (const w of params.execution.warnings) {
      lines.push(`- ${w}`);
    }
  }

  lines.push(
    '',
    '## Recommended Next Launch Step',
    'Once satisfied with this verification report, switch Platform Launch Mode in Admin Portal to **Official Launch Mode** to unlock live customer ordering and automatically re-lock Firestore delete protections.',
    ''
  );

  return lines.join('\n');
}
