import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPreLaunchBackupPayload,
  buildRelationshipAnalysis,
  buildTenPointVerificationChecks,
  computeSellerWalletReconciliation,
  DEFAULT_CLEANUP_SELECTION,
  isDocSelectedForCleanup,
  isWalletTransactionStandalone,
  sanitizeFirestoreValueForJson,
  type AuditedDocumentSummary,
  type PreLaunchAuditReport,
} from '../src/lib/preLaunchCleanup';

function makeDocSummary(
  overrides: Partial<AuditedDocumentSummary> & {
    collectionName: string;
    docId: string;
    scope: AuditedDocumentSummary['scope'];
  }
): AuditedDocumentSummary {
  const { collectionName, docId, scope, ...rest } = overrides;
  return {
    key: `${collectionName}:${docId}`,
    collectionName,
    docId,
    scope,
    title: docId,
    subtitle: collectionName,
    data: {},
    ...rest,
  };
}

test('isWalletTransactionStandalone separates order-linked ledger entries from manual cash-ins', () => {
  assert.equal(isWalletTransactionStandalone({ type: 'order_earnings', orderId: 'ord_1' }), false);
  assert.equal(isWalletTransactionStandalone({ type: 'commission_deduction', orderId: 'ord_1' }), false);
  assert.equal(isWalletTransactionStandalone({ type: 'promo_shipping_reserve', orderId: 'ord_1' }), false);
  assert.equal(isWalletTransactionStandalone({ type: 'cash_in_credit', cashInRequestId: 'cin_1' }), true);
  assert.equal(isWalletTransactionStandalone({ type: 'featured_menu_fee' }), true);
  assert.equal(isWalletTransactionStandalone({ type: 'withdrawal_payment' }), true);
});

test('isDocSelectedForCleanup protects standalone cash-ins and respects excludedKeys', () => {
  const orderEarn = makeDocSummary({
    collectionName: 'walletTransactions',
    docId: 'earn_ord_1_s1',
    scope: 'financial_order_linked',
    isStandaloneFinancial: false,
    data: { type: 'order_earnings', orderId: 'ord_1', amount: 450 },
  });
  const manualCashIn = makeDocSummary({
    collectionName: 'walletTransactions',
    docId: 'cin_tx_1',
    scope: 'financial_order_linked',
    isStandaloneFinancial: true,
    data: { type: 'cash_in_credit', amount: 1000 },
  });

  // With default selection: order-linked cleaned, standalone cash-in preserved
  assert.equal(isDocSelectedForCleanup(orderEarn, DEFAULT_CLEANUP_SELECTION), true);
  assert.equal(isDocSelectedForCleanup(manualCashIn, DEFAULT_CLEANUP_SELECTION), false);

  // Explicit exclusion overrides scope selection
  const withExcluded = {
    ...DEFAULT_CLEANUP_SELECTION,
    excludedKeys: ['walletTransactions:earn_ord_1_s1'],
  };
  assert.equal(isDocSelectedForCleanup(orderEarn, withExcluded), false);

  // Standalone cash-in only selected if borderline scope is explicitly enabled
  const withBorderline = {
    ...DEFAULT_CLEANUP_SELECTION,
    scopes: { ...DEFAULT_CLEANUP_SELECTION.scopes, financial_wallet_requests: true },
  };
  assert.equal(isDocSelectedForCleanup(manualCashIn, withBorderline), true);
});

test('computeSellerWalletReconciliation removes test order earnings while preserving legitimate cash-in balances', () => {
  const sellerWallets = [
    {
      id: 'seller_1',
      data: {
        sellerUid: 'seller_1',
        storeId: 'store_1',
        storeName: 'Bailen Grill',
        sellerName: 'Juan Dela Cruz',
        availableBalance: 900,
        topUpBalance: 500,
        pendingBalance: 0,
        reservedPromoBalance: 0,
        totalEarnings: 900,
        totalWithdrawals: 0,
        totalCommissionPaid: 100,
        totalTopUps: 500,
        totalPromoSpent: 0,
        totalPromoShippingSpent: 0,
      },
    },
  ];

  const walletTransactions: AuditedDocumentSummary[] = [
    makeDocSummary({
      collectionName: 'walletTransactions',
      docId: 'earn_ord_1_seller_1',
      scope: 'financial_order_linked',
      sellerUid: 'seller_1',
      isStandaloneFinancial: false,
      data: { type: 'order_earnings', sellerUid: 'seller_1', orderId: 'ord_1', amount: 900, grossAmount: 1000, commissionDeduction: 100 },
    }),
    makeDocSummary({
      collectionName: 'walletTransactions',
      docId: 'comm_ord_1_seller_1',
      scope: 'financial_order_linked',
      sellerUid: 'seller_1',
      isStandaloneFinancial: false,
      data: { type: 'commission_deduction', sellerUid: 'seller_1', orderId: 'ord_1', amount: -100, grossAmount: 1000, commissionDeduction: 100 },
    }),
    makeDocSummary({
      collectionName: 'walletTransactions',
      docId: 'cin_real_1',
      scope: 'financial_order_linked',
      sellerUid: 'seller_1',
      isStandaloneFinancial: true,
      data: { type: 'cash_in_credit', sellerUid: 'seller_1', amount: 500, walletBucket: 'topup' },
    }),
  ];

  const previews = computeSellerWalletReconciliation({
    sellerWallets,
    walletTransactions,
    withdrawalRequests: [],
    selection: DEFAULT_CLEANUP_SELECTION,
  });

  assert.equal(previews.length, 1);
  assert.equal(previews[0].deletedTxCount, 2);
  assert.equal(previews[0].preservedTxCount, 1);
  assert.equal(previews[0].afterRecalculated.availableBalance, 0);
  assert.equal(previews[0].afterRecalculated.totalEarnings, 0);
  assert.equal(previews[0].afterRecalculated.totalCommissionPaid, 0);
  assert.equal(previews[0].afterRecalculated.topUpBalance, 500);
  assert.equal(previews[0].afterRecalculated.totalTopUps, 500);
});

test('buildRelationshipAnalysis maps order dependencies, orphans, and stale rider dispatch locks', () => {
  const analysis = buildRelationshipAnalysis({
    collectionsByName: {
      orders: [
        makeDocSummary({
          collectionName: 'orders',
          docId: 'ord_1',
          scope: 'orders_dispatch',
          data: { orderNumber: 'BH-001', status: 'delivered', totalAmount: 320, storeId: 's1', storeName: 'Store A', customerId: 'c1', customerName: 'Ana', riderId: 'r1' },
        }),
      ],
      deliveryDispatches: [
        makeDocSummary({ collectionName: 'deliveryDispatches', docId: 'ord_1', scope: 'orders_dispatch', data: { orderId: 'ord_1' } }),
        makeDocSummary({ collectionName: 'deliveryDispatches', docId: 'ord_missing', scope: 'orders_dispatch', data: { orderId: 'ord_missing' } }),
      ],
      dispatchEvents: [
        makeDocSummary({ collectionName: 'dispatchEvents', docId: 'ev_1', scope: 'orders_dispatch', data: { orderId: 'ord_1' } }),
      ],
      receipts: [
        makeDocSummary({ collectionName: 'receipts', docId: 'ord_1', scope: 'orders_dispatch', data: { orderId: 'ord_1' } }),
      ],
      liveTracking: [
        makeDocSummary({ collectionName: 'liveTracking', docId: 'ord_1', scope: 'orders_dispatch', data: {} }),
        makeDocSummary({ collectionName: 'liveTracking', docId: 'ord_orphan', scope: 'orders_dispatch', data: {} }),
      ],
    },
    riders: [
      { id: 'rider_a', data: { fullName: 'Rider A', activeDispatchId: 'ord_1' } },
      { id: 'rider_b', data: { fullName: 'Rider B', activeDispatchId: '' } },
    ],
    stores: [{ id: 's1', data: { ratingCount: 3, ratingAverage: 4.7 } }],
    promoCodes: [{ id: 'PROMO10', data: { usedCount: 2 } }],
  });

  assert.equal(analysis.orderNodes.length, 1);
  assert.equal(analysis.orderNodes[0].linkedDispatches.length, 1);
  assert.equal(analysis.orderNodes[0].linkedReceipts.length, 1);
  assert.equal(analysis.orderNodes[0].linkedLiveTracking, true);
  assert.equal(analysis.orphanedCounts.dispatchesWithoutOrder, 1);
  assert.equal(analysis.orphanedCounts.liveTrackingWithoutOrder, 1);
  assert.equal(analysis.staleRidersWithActiveDispatch.length, 1);
  assert.equal(analysis.staleRidersWithActiveDispatch[0].riderId, 'rider_a');
  assert.equal(analysis.storesWithReviewsCount, 1);
  assert.equal(analysis.promoCodesWithUsageCount, 1);
});

test('sanitizeFirestoreValueForJson and buildPreLaunchBackupPayload serialize Firestore Timestamps safely', () => {
  const fakeTimestamp = { toDate: () => new Date('2026-12-20T10:00:00.000Z') };
  const serialized = sanitizeFirestoreValueForJson({ createdAt: fakeTimestamp, nested: [{ seconds: 1700000000, nanoseconds: 0 }] }) as Record<string, unknown>;
  assert.equal(serialized.createdAt, '2026-12-20T10:00:00.000Z');
  assert.deepEqual(serialized.nested, ['2023-11-14T22:13:20.000Z']);

  const mockAudit: PreLaunchAuditReport = {
    auditedAtIso: '2026-12-23T00:00:00.000Z',
    auditedByEmail: 'pajareschristopher@gmail.com',
    projectId: 'dogwood-incline-dxjsq',
    firestoreDatabaseId: 'ai-studio-3f1c6657-3b11-47d0-884b-dd92d8e8554c',
    launchMode: 'pre_launch',
    cleanupCollections: [
      {
        collectionName: 'orders',
        label: 'Orders',
        scope: 'orders_dispatch',
        totalCount: 1,
        documents: [makeDocSummary({ collectionName: 'orders', docId: 'ord_1', scope: 'orders_dispatch', data: { orderNumber: 'BH-1' } })],
      },
    ],
    preservedCollections: [{ collectionName: 'users', label: 'Users', totalCount: 5, note: 'Kept' }],
    preservedSnapshots: { riders: [], stores: [], promoCodes: [], sellerWallets: [], sellerPayoutAccounts: [], receiptCounterOrders: null },
    rtdbTracking: { reachable: true, liveTrackingKeys: [], trackingAccessKeys: [], liveTrackingData: {}, trackingAccessData: {} },
    relationships: {
      orderNodes: [],
      orphanedCounts: {
        dispatchesWithoutOrder: 0,
        receiptsWithoutOrder: 0,
        codCollectionsWithoutOrder: 0,
        riderFeesWithoutOrder: 0,
        walletTxLinkedToMissingOrder: 0,
        commissionTxWithoutOrder: 0,
        promoRedemptionsWithoutOrder: 0,
        notificationsLinkedToMissingOrder: 0,
        liveTrackingWithoutOrder: 0,
      },
      staleRidersWithActiveDispatch: [],
      storesWithReviewsCount: 0,
      promoCodesWithUsageCount: 0,
    },
    totalCleanupCandidateDocs: 1,
    totalPreservedDocs: 5,
    receiptCounterExists: false,
    receiptCounterSequence: 0,
  };

  const backup = buildPreLaunchBackupPayload(mockAudit, DEFAULT_CLEANUP_SELECTION);
  assert.equal(backup.platform, 'Bailen Food Hub');
  const cleanupData = backup.cleanupCollectionsData as Record<string, Array<{ id: string; willDelete: boolean }>>;
  assert.equal(cleanupData.orders[0].willDelete, true);

  // Verification check fails when orders still remain and passes when cleaned to 0
  const beforeChecks = buildTenPointVerificationChecks({
    beforeAudit: mockAudit,
    afterAudit: mockAudit,
    selection: DEFAULT_CLEANUP_SELECTION,
  });
  assert.equal(beforeChecks.allPassed, false);

  const cleanAfterAudit: PreLaunchAuditReport = {
    ...mockAudit,
    cleanupCollections: [
      { collectionName: 'orders', label: 'Orders', scope: 'orders_dispatch', totalCount: 0, documents: [] },
    ],
    totalCleanupCandidateDocs: 0,
  };
  const afterChecks = buildTenPointVerificationChecks({
    beforeAudit: mockAudit,
    afterAudit: cleanAfterAudit,
    selection: DEFAULT_CLEANUP_SELECTION,
  });
  assert.equal(afterChecks.allPassed, true);
});

test('firestore.rules enforces !isOfficialLaunchMode() lock on isPreLaunchCleanupAdmin()', () => {
  const rulesText = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  assert.match(rulesText, /function isPreLaunchCleanupAdmin\(\)\s*\{\s*return isBootstrappedAdmin\(\) && !isOfficialLaunchMode\(\);/);
  for (const col of [
    'orders',
    'deliveryDispatches',
    'dispatchEvents',
    'receipts',
    'receipt_counters',
    'walletTransactions',
    'commissionTransactions',
    'promoRedemptions',
    'conversations',
    'messages',
    'liveTracking',
  ]) {
    assert.ok(rulesText.includes(`match /${col}/`), `Missing match block for ${col}`);
  }
  assert.ok(rulesText.includes('allow delete: if isPreLaunchCleanupAdmin();'));
});

test('reconcileCustomerPlacedOrdersToFirestore and CustomerPortal skip reconciliation cleanly in Pre-Launch Mode', () => {
  const ordersSyncText = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/ordersSync.ts'), 'utf8');
  const customerPortalText = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/CustomerPortal.tsx'),
    'utf8'
  );

  assert.ok(
    ordersSyncText.includes('const isOfficialLaunch = await isOfficialLaunchModeClient();') &&
      ordersSyncText.includes('if (!isOfficialLaunch) {\n    return { syncedIds, failedIds };\n  }'),
    'reconcileCustomerPlacedOrdersToFirestore must short-circuit cleanly during Pre-Launch Mode'
  );
  assert.ok(
    customerPortalText.includes('if (isPreLaunchMode) {\n      setOrderSyncWarning(null);\n      return;\n    }'),
    'CustomerPortal runCustomerOrderReconcile must skip reconciliation during Pre-Launch Mode'
  );
});
