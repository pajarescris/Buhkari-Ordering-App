import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SELLER_TERMS_DOC,
  DEFAULT_SELLER_TERMS_EFFECTIVE_DATE,
  DEFAULT_SELLER_TERMS_SECTIONS,
  EMPTY_PACKAGING_CHECKLIST,
  PACKAGING_CHECKLIST_ITEMS,
  SELLER_TERMS_CHECKBOX_LABEL,
  SELLER_TERMS_HEADER_TITLE,
  buildSellerTermsAcceptanceId,
  buildSellerTermsAcceptanceRecordPayload,
  canSubmitSellerRegistration,
  createEmptyPackagingChecklist,
  hasSellerAcceptedLatestTerms,
  isPackagingChecklistComplete,
} from '../src/lib/sellerLegal';
import {
  computeOrderSellerAllocations,
  resolveSellerEffectiveCommissionRate,
} from '../src/lib/sellerWallet';
import {
  DEFAULT_FEATURED_STORE_PLANS,
  FEATURED_STORE_PLAN_KEYS,
  isFeaturedStoreSubscriptionExpired,
  normalizeFeaturedStoreSettings,
} from '../src/lib/featuredStore';
import {
  VIOLATION_EXCLUSION_RULES,
  calculateNextStrikeAction,
  isStoreSuspensionExpired,
} from '../src/lib/sellerGovernance';
import {
  isStoreCurrentlyAcceptingOrders,
  isStoreEligibleForMarketplace,
  isStoreFeaturedOnHomepage,
} from '../src/lib/marketplace';
import type {
  MarketplaceStore,
  SellerCommissionConfig,
  SellerPackagingChecklistPayload,
  SellerTermsAcceptance,
} from '../src/types';

function makeStore(overrides: Partial<MarketplaceStore> = {}): MarketplaceStore {
  return {
    storeId: 'store_abc',
    ownerUid: 'seller_uid_1',
    ownerName: 'Juan Dela Cruz',
    ownerEmail: 'juan@bailen.ph',
    ownerPhone: '09171234567',
    name: 'Kainan sa Bailen',
    description: 'Authentic Cavite home-cooked meals.',
    category: 'Filipino Cuisine',
    specialties: 'Adobo, Sinigang',
    province: 'Cavite',
    city: 'General Emilio Aguinaldo (Bailen)',
    barangay: 'Poblacion 1',
    streetAddress: 'Rizal St.',
    completeAddress: 'Rizal St., Brgy. Poblacion 1, General Emilio Aguinaldo (Bailen), Cavite',
    latitude: 14.184,
    longitude: 120.795,
    mapAddress: 'Poblacion 1, Bailen, Cavite',
    logoUrl: 'https://example.com/logo.png',
    coverPhotoUrl: 'https://example.com/cover.png',
    businessPermitUrl: 'https://example.com/permit.png',
    operatingHours: '8:00 AM - 8:00 PM',
    pickupInstructions: 'Counter 1',
    approvalStatus: 'APPROVED',
    isActive: true,
    isOpen: true,
    temporaryClosure: false,
    temporaryClosureReason: '',
    isFeatured: false,
    featuredActive: false,
    featuredPriority: 10,
    ratingAverage: 4.8,
    ratingCount: 12,
    rejectionReason: '',
    additionalDocsNote: '',
    approvedAt: null,
    approvedByAdminUid: 'admin_1',
    termsAccepted: true,
    acceptedTermsVersion: '1.0',
    acceptedTermsVersionId: 'v1_0',
    strikeCount: 0,
    activeSuspensionUntilMs: null,
    suspensionReason: '',
    featuredStoreAdExpiresAtMs: null,
    featuredStoreAdPlanKey: '',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

test('1. Seller Terms & Conditions includes all 18 sections, exact checkbox copy, and registration gating', () => {
  assert.equal(SELLER_TERMS_HEADER_TITLE, 'BAILEN FOOD HUB – SELLER TERMS AND CONDITIONS');
  assert.equal(DEFAULT_SELLER_TERMS_EFFECTIVE_DATE, 'December 27, 2026');
  assert.equal(DEFAULT_SELLER_TERMS_DOC.status, 'published');
  assert.equal(
    SELLER_TERMS_CHECKBOX_LABEL,
    'I have read, understood, and agree to the Bailen Food Hub Seller Terms and Conditions, including its wallet policies, non-withdrawable Top-Up Balance, service commissions, manual cash-in and cash-out procedures, refund policy, paid promotional features, distance-based delivery fees, three-strike suspension policy, food packaging requirements, and service area limitations.'
  );

  assert.equal(DEFAULT_SELLER_TERMS_SECTIONS.length, 18);
  const expectedHeadings = [
    '1. ABOUT BAILEN FOOD HUB',
    '2. SELLER ACCOUNT REGISTRATION AND VERIFICATION',
    '3. SELLER INDEPENDENCE AND LEGAL COMPLIANCE',
    '4. SERVICE AREA LIMITATIONS',
    '5. ORDER ACCEPTANCE, PREPARATION, AND FULFILLMENT',
    '6. THREE-STRIKE ORDER FULFILLMENT POLICY',
    '7. FOOD SAFETY AND PROPER PACKAGING REQUIREMENTS',
    '8. DUAL SELLER WALLET SYSTEM',
    '9. MANUAL CASH-IN AND VERIFICATION POLICY',
    '10. SERVICE COMMISSIONS AND FEES',
    '11. MANUAL PAYOUT AND WITHDRAWAL RULES',
    '12. SELLER PROMOTIONS AND PAID FEATURED PLACEMENTS',
    '13. REFUND, DISPUTE, AND ADJUSTMENT POLICY',
    '14. SUSPENDED ACCOUNTS AND BALANCE PROTECTION',
    '15. PROHIBITED CONDUCT',
    '16. DATA PRIVACY',
    '17. AMENDMENTS TO SELLER TERMS',
    '18. ACCEPTANCE AND ELECTRONIC CONSENT',
  ];
  assert.deepEqual(
    DEFAULT_SELLER_TERMS_SECTIONS.map((s) => s.heading),
    expectedHeadings
  );
  DEFAULT_SELLER_TERMS_SECTIONS.forEach((sec, idx) => {
    assert.equal(sec.number, idx + 1);
    assert.ok(sec.blocks.length > 0);
  });

  // Registration submission gating
  assert.equal(
    canSubmitSellerRegistration({ termsAccepted: false, submitting: false, uploading: false }),
    false
  );
  assert.equal(
    canSubmitSellerRegistration({ termsAccepted: true, submitting: true, uploading: false }),
    false
  );
  assert.equal(
    canSubmitSellerRegistration({ termsAccepted: true, submitting: false, uploading: true }),
    false
  );
  assert.equal(
    canSubmitSellerRegistration({ termsAccepted: true, submitting: false, uploading: false }),
    true
  );
});

test('2. Seller Terms acceptance payload & version-bump re-acceptance detection', () => {
  const fixedNow = 1798416000000;
  const acceptanceId = buildSellerTermsAcceptanceId('seller_uid_1', 'v1_0', 'store_abc');
  assert.equal(acceptanceId, 'sterm_seller_uid_1_v1_0_store_abc');

  const payload = buildSellerTermsAcceptanceRecordPayload({
    acceptanceId,
    sellerUid: 'seller_uid_1',
    storeId: 'store_abc',
    applicationId: 'app_xyz',
    storeName: 'Kainan sa Bailen',
    sellerName: 'Juan Dela Cruz',
    sellerEmail: 'juan@bailen.ph',
    termsVersion: '1.0',
    termsVersionId: 'v1_0',
    acceptanceContext: 'registration',
    platform: 'Web',
    nowMs: fixedNow,
  });

  assert.equal(payload.acceptanceId, acceptanceId);
  assert.equal(payload.acceptanceStatus, 'accepted');
  assert.equal(payload.termsVersion, '1.0');
  assert.equal(payload.termsVersionId, 'v1_0');
  assert.equal(payload.termsDocRef, 'sellerTermsVersions/v1_0');
  assert.equal(payload.acceptedTermsCheckboxText, SELLER_TERMS_CHECKBOX_LABEL);
  assert.equal(payload.platform, 'Web');
  assert.equal(payload.source, 'registration');
  assert.equal(payload.acceptedAtMs, fixedNow);
  assert.equal(payload.registrationDate, new Date(fixedNow).toISOString());

  const acceptanceRecord: SellerTermsAcceptance = {
    acceptanceId: payload.acceptanceId,
    sellerUid: payload.sellerUid,
    storeId: payload.storeId,
    applicationId: payload.applicationId,
    storeName: payload.storeName,
    sellerName: payload.sellerName,
    sellerEmail: payload.sellerEmail,
    termsVersion: '1.0',
    termsVersionId: 'v1_0',
    termsDocRef: payload.termsDocRef,
    acceptanceStatus: 'accepted',
    acceptedTermsCheckboxText: SELLER_TERMS_CHECKBOX_LABEL,
    platform: 'Web',
    source: 'registration',
    registrationDate: payload.registrationDate,
    acceptedAt: fixedNow,
    acceptedAtMs: fixedNow,
  };

  const storeV1 = makeStore({ acceptedTermsVersion: '1.0', acceptedTermsVersionId: 'v1_0' });

  // Matching v1_0 passes
  assert.equal(
    hasSellerAcceptedLatestTerms({
      store: storeV1,
      acceptances: [acceptanceRecord],
      publishedTerms: { versionId: 'v1_0', version: '1.0' },
    }),
    true
  );

  // Admin publishes v2_0 => seller MUST re-accept
  assert.equal(
    hasSellerAcceptedLatestTerms({
      store: storeV1,
      acceptances: [acceptanceRecord],
      publishedTerms: { versionId: 'v2_0', version: '2.0' },
    }),
    false
  );

  // Re-accepting v2_0 clears the gate
  assert.equal(
    hasSellerAcceptedLatestTerms({
      store: storeV1,
      acceptances: [
        acceptanceRecord,
        {
          ...acceptanceRecord,
          acceptanceId: 'sterm_seller_uid_1_v2_0_store_abc',
          termsVersion: '2.0',
          termsVersionId: 'v2_0',
          source: 'reacceptance',
        },
      ],
      publishedTerms: { versionId: 'v2_0', version: '2.0' },
    }),
    true
  );
});

test('3. Pure commission calculation excludes delivery fee & dual wallet separates Earning vs Top-Up balances', () => {
  const order = {
    id: 'ord_100',
    storeId: 'store_abc',
    storeOwnerUid: 'seller_uid_1',
    storeName: 'Kainan sa Bailen',
    subtotal: 500,
    deliveryFee: 45,
    totalAmount: 545,
    items: [
      {
        menuItemId: 'prod_1',
        name: 'Chicken Adobo',
        quantity: 2,
        unitPrice: 250,
        lineTotal: 500,
        storeId: 'store_abc',
        ownerUid: 'seller_uid_1',
        storeName: 'Kainan sa Bailen',
      },
    ],
  };

  // Default 10% commission on food subtotal (₱500), NEVER on ₱45 delivery fee
  const defaultAllocs = computeOrderSellerAllocations(order as any, 10);
  assert.equal(defaultAllocs.length, 1);
  assert.equal(defaultAllocs[0].grossSubtotal, 500);
  assert.equal(defaultAllocs[0].commissionRatePercent, 10);
  assert.equal(defaultAllocs[0].commissionAmount, 50);
  assert.equal(defaultAllocs[0].netEarnings, 450);

  // Custom per-seller 5% override
  const customCfg: SellerCommissionConfig = {
    sellerUid: 'seller_uid_1',
    storeId: 'store_abc',
    storeName: 'Kainan sa Bailen',
    sellerName: 'Juan Dela Cruz',
    commissionEnabled: true,
    useDefaultRate: false,
    customCommissionRatePercent: 5,
    notes: 'Launch partner rate',
    updatedByAdminUid: 'admin_1',
    createdAt: null,
    updatedAt: null,
  };
  const customMap = new Map<string, SellerCommissionConfig>([['seller_uid_1', customCfg]]);
  const customAllocs = computeOrderSellerAllocations(order as any, 10, undefined, customMap);
  assert.equal(customAllocs[0].commissionAmount, 25);
  assert.equal(customAllocs[0].netEarnings, 475);

  // Commission disabled => 0%
  const disabledRes = resolveSellerEffectiveCommissionRate(10, {
    ...customCfg,
    commissionEnabled: false,
  });
  assert.equal(disabledRes.effectiveRatePercent, 0);

  // Static structural audit of dual wallet separation in firestore.rules & sellerWallet/featuredStore
  const root = process.cwd();
  const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const featuredStoreSrc = fs.readFileSync(path.join(root, 'src/lib/featuredStore.ts'), 'utf8');
  const walletSrc = fs.readFileSync(path.join(root, 'src/lib/sellerWallet.ts'), 'utf8');

  // Withdrawals strictly validate `w.availableBalance >= req.requestedAmount` (Earning Balance only)
  assert.ok(rulesSrc.includes('w.availableBalance >= req.requestedAmount'));
  // Paid promotions strictly debit `topUpBalance` and preserve `w.availableBalance == p.availableBalance`
  assert.ok(rulesSrc.includes('w.availableBalance == p.availableBalance'));
  assert.ok(rulesSrc.includes("ch.hasOnly(['topUpBalance', 'totalPromoSpent', 'lastTransactionId', 'updatedAt'])"));
  assert.ok(featuredStoreSrc.includes('available Top-Up Balance'));
  assert.ok(walletSrc.includes('availableBalance: nextAvail'));
});

test('4. Paid Featured Store Ads plans (1d ₱50, 7d ₱250, 30d ₱800), expiration, and homepage visibility', () => {
  assert.deepEqual(FEATURED_STORE_PLAN_KEYS, ['1d', '7d', '30d']);
  assert.equal(DEFAULT_FEATURED_STORE_PLANS['1d'].durationDays, 1);
  assert.equal(DEFAULT_FEATURED_STORE_PLANS['1d'].price, 50);
  assert.equal(DEFAULT_FEATURED_STORE_PLANS['7d'].durationDays, 7);
  assert.equal(DEFAULT_FEATURED_STORE_PLANS['7d'].price, 250);
  assert.equal(DEFAULT_FEATURED_STORE_PLANS['30d'].durationDays, 30);
  assert.equal(DEFAULT_FEATURED_STORE_PLANS['30d'].price, 800);

  const normalized = normalizeFeaturedStoreSettings(null);
  assert.equal(normalized.enabled, true);
  assert.equal(normalized.plans['7d'].price, 250);

  const nowMs = 1798500000000;
  assert.equal(
    isFeaturedStoreSubscriptionExpired(
      { status: 'active', expiresAt: nowMs + 60_000, expiresAtMs: nowMs + 60_000 },
      nowMs
    ),
    false
  );
  assert.equal(
    isFeaturedStoreSubscriptionExpired(
      { status: 'active', expiresAt: nowMs - 1_000, expiresAtMs: nowMs - 1_000 },
      nowMs
    ),
    true
  );
  assert.equal(
    isFeaturedStoreSubscriptionExpired(
      { status: 'expired', expiresAt: nowMs + 60_000, expiresAtMs: nowMs + 60_000 },
      nowMs
    ),
    true
  );

  // Active featured store shows on homepage
  const activeFeaturedStore = makeStore({
    isFeatured: true,
    featuredActive: true,
    featuredStoreAdExpiresAtMs: nowMs + 86_400_000,
    featuredStoreAdPlanKey: '1d',
  });
  assert.equal(isStoreFeaturedOnHomepage(activeFeaturedStore, nowMs), true);

  // Expired featured ad is hidden from homepage even before flags clear
  const expiredFeaturedStore = makeStore({
    isFeatured: true,
    featuredActive: true,
    featuredStoreAdExpiresAtMs: nowMs - 1,
    featuredStoreAdPlanKey: '1d',
  });
  assert.equal(isStoreFeaturedOnHomepage(expiredFeaturedStore, nowMs), false);

  // Suspended store is strictly hidden from homepage featured ads
  const suspendedFeaturedStore = makeStore({
    approvalStatus: 'SUSPENDED',
    isActive: false,
    isFeatured: true,
    featuredActive: true,
    featuredStoreAdExpiresAtMs: nowMs + 86_400_000,
  });
  assert.equal(isStoreFeaturedOnHomepage(suspendedFeaturedStore, nowMs), false);
});

test('5. Three-Strike calculation increments 1->warning, 2->final_warning, 3->temporary_suspension & respects exemptions', () => {
  assert.ok(VIOLATION_EXCLUSION_RULES.length >= 4);

  assert.deepEqual(calculateNextStrikeAction({ currentStrikeCount: 0 }), {
    nextStrikeCount: 1,
    strikeNumber: 1,
    actionTaken: 'warning',
    shouldSuspend: false,
  });
  assert.deepEqual(calculateNextStrikeAction({ currentStrikeCount: 1 }), {
    nextStrikeCount: 2,
    strikeNumber: 2,
    actionTaken: 'final_warning',
    shouldSuspend: false,
  });
  assert.deepEqual(calculateNextStrikeAction({ currentStrikeCount: 2 }), {
    nextStrikeCount: 3,
    strikeNumber: 3,
    actionTaken: 'temporary_suspension',
    shouldSuspend: true,
  });

  // Valid reason exemption adds 0 strikes and never triggers suspension
  assert.deepEqual(
    calculateNextStrikeAction({ currentStrikeCount: 2, exemptedByValidReason: true }),
    {
      nextStrikeCount: 2,
      strikeNumber: 0,
      actionTaken: 'exempted',
      shouldSuspend: false,
    }
  );

  const nowMs = 1798500000000;
  assert.equal(
    isStoreSuspensionExpired(
      { approvalStatus: 'SUSPENDED', activeSuspensionUntilMs: nowMs - 1000 },
      nowMs
    ),
    true
  );
  assert.equal(
    isStoreSuspensionExpired(
      { approvalStatus: 'SUSPENDED', activeSuspensionUntilMs: nowMs + 60_000 },
      nowMs
    ),
    false
  );
});

test('6. Mandatory 5-item Ready-for-Pickup packaging checklist rejects any unchecked item', () => {
  assert.equal(PACKAGING_CHECKLIST_ITEMS.length, 5);
  assert.equal(isPackagingChecklistComplete(null), false);
  assert.equal(isPackagingChecklistComplete(undefined), false);
  assert.equal(isPackagingChecklistComplete(EMPTY_PACKAGING_CHECKLIST), false);

  const complete: SellerPackagingChecklistPayload = {
    cleanAppropriateContainers: true,
    lidsAndSealsSecured: true,
    liquidsLeakResistant: true,
    securedAgainstTippingSpilling: true,
    properlyPackedReadyForPickup: true,
  };
  assert.equal(isPackagingChecklistComplete(complete), true);

  // Removing any single checkbox fails validation
  for (const item of PACKAGING_CHECKLIST_ITEMS) {
    const partial = { ...complete, [item.key]: false };
    assert.equal(
      isPackagingChecklistComplete(partial),
      false,
      `Checklist must reject when "${item.key}" is false`
    );
  }
  assert.deepEqual(createEmptyPackagingChecklist(), EMPTY_PACKAGING_CHECKLIST);

  // Firestore security rules must require allConfirmed == true before ready_for_delivery transition
  const rulesSrc = fs.readFileSync(path.join(process.cwd(), 'firestore.rules'), 'utf8');
  assert.ok(
    rulesSrc.includes(
      'getAfter(/databases/$(database)/documents/sellerPackagingConfirmations/$(orderId)).data.allConfirmed == true'
    )
  );
});

test('7. Suspended Seller Protection restricts new marketplace orders while preserving KYC, payouts, orders & appeals', () => {
  const suspendedStore = makeStore({
    approvalStatus: 'SUSPENDED',
    isActive: false,
    isOpen: false,
    strikeCount: 3,
    suspensionReason: '3-Strike Policy Suspension',
  });

  // Marketplace & customer ordering visibility must be blocked
  assert.equal(isStoreEligibleForMarketplace(suspendedStore), false);
  assert.equal(isStoreCurrentlyAcceptingOrders(suspendedStore), false);
  assert.equal(isStoreFeaturedOnHomepage(suspendedStore), false);

  // Rules & wallet protections preserve KYC, payouts, existing orders, and appeals for suspended stores
  const root = process.cwd();
  const rulesSrc = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');
  const governanceSrc = fs.readFileSync(path.join(root, 'src/lib/sellerGovernance.ts'), 'utf8');
  const walletSrc = fs.readFileSync(path.join(root, 'src/lib/sellerWallet.ts'), 'utf8');

  assert.ok(rulesSrc.includes("storeData.get('approvalStatus', '') in ['APPROVED', 'SUSPENDED']"));
  assert.ok(rulesSrc.includes('isApprovedOrSuspendedStoreForOwner(req.storeId, sellerUid)'));
  assert.ok(rulesSrc.includes('isApprovedOrSuspendedStoreForOwner(existing().storeId, request.auth.uid)'));
  assert.ok(rulesSrc.includes('isApprovedOrSuspendedStoreOwner(incoming().storeId)'));

  // Seller violations do NOT freeze wallet on strike suspension; balance remains protected
  assert.ok(walletSrc.includes("if (nextStatus === 'SUSPENDED')"));
  assert.ok(governanceSrc.includes('DO NOT freeze sellerWallets on strike suspension'));
});
