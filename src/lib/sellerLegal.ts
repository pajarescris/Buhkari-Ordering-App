import { Capacitor } from '@capacitor/core';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  LegalAcceptancePlatform,
  MarketplaceStore,
  SellerPackagingChecklistPayload,
  SellerTermsAcceptance,
  SellerTermsSectionItem,
  SellerTermsVersion,
  SellerTermsVersionStatus,
  TimestampLike,
} from '../types';
import { generateSafeId, getTimestampMs, sanitizeStr } from './catalog';
import { db, handleFirestoreError, OperationType } from './firebase';

export const SELLER_TERMS_VERSIONS_COLLECTION = 'sellerTermsVersions';
export const SELLER_TERMS_ACCEPTANCES_COLLECTION = 'sellerTermsAcceptances';

export const DEFAULT_SELLER_TERMS_VERSION_ID = 'v1_0';
export const DEFAULT_SELLER_TERMS_VERSION = '1.0';
export const DEFAULT_SELLER_TERMS_EFFECTIVE_DATE = 'December 27, 2026';

export const SELLER_TERMS_HEADER_TITLE = 'BAILEN FOOD HUB – SELLER TERMS AND CONDITIONS';

export const SELLER_TERMS_CHECKBOX_LABEL =
  'I have read, understood, and agree to the Bailen Food Hub Seller Terms and Conditions, including its wallet policies, non-withdrawable Top-Up Balance, service commissions, manual cash-in and cash-out procedures, refund policy, paid promotional features, distance-based delivery fees, three-strike suspension policy, food packaging requirements, and service area limitations.';

export const SELLER_TERMS_INTRO: string[] = [
  'Welcome to Bailen Food Hub! By applying for, creating, or operating a Seller Account on the Bailen Food Hub platform, you agree to comply with and be legally bound by these Seller Terms and Conditions.',
  'Please read all terms carefully before creating your Seller Account.',
];

/**
 * Verbatim Bailen Food Hub Seller Terms and Conditions (Sections 1 to 18).
 */
export const DEFAULT_SELLER_TERMS_SECTIONS: SellerTermsSectionItem[] = [
  {
    number: 1,
    title: 'ABOUT BAILEN FOOD HUB',
    heading: '1. ABOUT BAILEN FOOD HUB',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub is an online marketplace and delivery platform that connects local food establishments, restaurants, grocery stores, meat and fish vendors, and local sellers with customers within General Emilio Aguinaldo (Bailen), Cavite.',
      },
      {
        type: 'paragraph',
        text: 'Bailen Food Hub acts as a technology platform and delivery facilitator between Sellers, Customers, and Delivery Riders.',
      },
    ],
  },
  {
    number: 2,
    title: 'SELLER ACCOUNT REGISTRATION AND VERIFICATION',
    heading: '2. SELLER ACCOUNT REGISTRATION AND VERIFICATION',
    blocks: [
      {
        type: 'paragraph',
        text: 'To become an approved Seller, you must:',
      },
      {
        type: 'bullets',
        items: [
          'Review and accept these Seller Terms and Conditions before completing account creation.',
          'Provide accurate, complete, and truthful business, owner, contact, and location information.',
          'Submit required KYC, identity, business, and payout details for verification.',
          'Wait for Admin review and approval before activating your store.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Bailen Food Hub reserves the right to approve, reject, request additional verification documents, or suspend accounts containing false, misleading, or incomplete information.',
      },
    ],
  },
  {
    number: 3,
    title: 'SELLER INDEPENDENCE AND LEGAL COMPLIANCE',
    heading: '3. SELLER INDEPENDENCE AND LEGAL COMPLIANCE',
    blocks: [
      {
        type: 'paragraph',
        text: 'Sellers operate as independent businesses and are not employees, agents, partners, or representatives of Bailen Food Hub.',
      },
      {
        type: 'paragraph',
        text: 'Sellers are solely responsible for:',
      },
      {
        type: 'bullets',
        items: [
          'Quality, safety, sanitation, freshness, and lawful sale of all products.',
          'Compliance with local permits, food safety standards, and tax obligations.',
          'Accurate product descriptions, prices, serving sizes, and allergen or ingredient information.',
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'SERVICE AREA LIMITATIONS',
    heading: '4. SERVICE AREA LIMITATIONS',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub currently operates exclusively within General Emilio Aguinaldo (Bailen), Cavite, covering its fourteen (14) official barangays.',
      },
      {
        type: 'paragraph',
        text: 'Stores must operate within the approved service area and pin an accurate pickup location inside General Emilio Aguinaldo (Bailen), Cavite.',
      },
    ],
  },
  {
    number: 5,
    title: 'ORDER ACCEPTANCE, PREPARATION, AND FULFILLMENT',
    heading: '5. ORDER ACCEPTANCE, PREPARATION, AND FULFILLMENT',
    blocks: [
      {
        type: 'paragraph',
        text: 'Sellers agree to:',
      },
      {
        type: 'bullets',
        items: [
          'Keep menu availability, stock status, operating hours, and Open/Closed status accurate at all times.',
          'Respond promptly to incoming customer orders.',
          'Prepare confirmed orders accurately, hygienically, and within reasonable preparation times.',
          'Verify all items and quantities before handing orders over to delivery riders.',
        ],
      },
    ],
  },
  {
    number: 6,
    title: 'THREE-STRIKE ORDER FULFILLMENT POLICY',
    heading: '6. THREE-STRIKE ORDER FULFILLMENT POLICY',
    blocks: [
      {
        type: 'paragraph',
        text: 'To protect customer trust and platform reliability, Bailen Food Hub enforces a fair Three-Strike Policy for verified Seller-caused order fulfillment violations.',
      },
      {
        type: 'paragraph',
        text: 'Verified violations may include:',
      },
      {
        type: 'bullets',
        items: [
          'Repeatedly failing to fulfill or respond to valid incoming orders during open hours.',
          'Unjustified cancellation of already confirmed orders without valid reason.',
          'Failure to prepare accepted orders.',
          'Repeatedly missing items, wrong orders, or improper food packaging causing spills or spoilage.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Strike Consequences:',
      },
      {
        type: 'bullets',
        items: [
          '1st Strike: Formal Warning Notice.',
          '2nd Strike: Final Warning Notice.',
          '3rd Strike: Temporary Store Suspension or Account Restriction.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Exclusions and Seller Protection:',
      },
      {
        type: 'paragraph',
        text: 'No strike shall be issued for issues caused by:',
      },
      {
        type: 'bullets',
        items: [
          'Customer cancellations or customer unavailability.',
          'Rider delays or rider-caused issues.',
          'Technical or platform system issues.',
          'Force majeure, power interruptions, severe weather, or verified emergencies.',
          'Any valid reason reviewed and approved by Admin.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Sellers have the right to view recorded violations and submit explanations or appeals for Admin review.',
      },
    ],
  },
  {
    number: 7,
    title: 'FOOD SAFETY AND PROPER PACKAGING REQUIREMENTS',
    heading: '7. FOOD SAFETY AND PROPER PACKAGING REQUIREMENTS',
    blocks: [
      {
        type: 'paragraph',
        text: 'Sellers must pack all orders securely before marking any order "Ready for Pickup":',
      },
      {
        type: 'bullets',
        items: [
          'Use clean, food-safe, sturdy containers appropriate for the dish.',
          'Secure all lids, seals, and tamper-evident closures.',
          'Use spill-resistant and leak-proof containers for soups, sauces, gravies, and beverages.',
          'Pack hot and cold items appropriately.',
          'Arrange containers securely to prevent tipping or spilling during motorcycle delivery.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Sellers must complete the Ready-for-Pickup Packaging Confirmation Checklist before handing orders to delivery riders.',
      },
    ],
  },
  {
    number: 8,
    title: 'DUAL SELLER WALLET SYSTEM',
    heading: '8. DUAL SELLER WALLET SYSTEM',
    blocks: [
      {
        type: 'paragraph',
        text: 'Each approved Seller has two separate wallet balances:',
      },
      {
        type: 'paragraph',
        text: 'A. Earning Balance',
      },
      {
        type: 'bullets',
        items: [
          'Contains net Seller earnings from successfully delivered and paid customer orders after applicable platform commissions and authorized adjustments.',
          'May be withdrawn via approved payout methods subject to KYC verification and minimum withdrawal rules.',
          'May optionally be transferred to Top-Up Balance if supported by the application.',
        ],
      },
      {
        type: 'paragraph',
        text: 'B. Top-Up Balance',
      },
      {
        type: 'bullets',
        items: [
          'Contains funds added through Admin-verified manual GCash Cash-In or transferred from Earning Balance.',
          'Used exclusively within the platform for paid promotional features, paid featured dish placements, paid featured store advertisements, and eligible seller-funded promotions.',
          'Top-Up Balance is STRICTLY NON-WITHDRAWABLE and cannot be converted back into cash or withdrawn to GCash or bank accounts.',
        ],
      },
    ],
  },
  {
    number: 9,
    title: 'MANUAL CASH-IN AND VERIFICATION POLICY',
    heading: '9. MANUAL CASH-IN AND VERIFICATION POLICY',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Cash-In requests require payment to the official Admin GCash account displayed in the Seller Dashboard.',
          'Sellers must upload authentic proof of payment and accurate GCash reference details.',
          'Top-Up Balance will be credited only after Admin verifies the payment.',
          'Fraudulent, edited, duplicate, or fake payment proofs may result in rejection and account suspension.',
        ],
      },
    ],
  },
  {
    number: 10,
    title: 'SERVICE COMMISSIONS AND FEES',
    heading: '10. SERVICE COMMISSIONS AND FEES',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Bailen Food Hub may charge a service commission on completed food orders based on Admin-configured commission settings.',
          'Platform commission is calculated only on the food/product subtotal and does not deduct commission from customer delivery fees.',
          'When an order is cancelled before fulfillment or properly refunded after verification, deducted commissions for that cancelled/refunded order may be reversed in accordance with platform records.',
          'Delivery fees are calculated dynamically based on road distance between the store and customer delivery location.',
          'Bailen Food Hub reserves the right to update commission rates with prior notice inside the Seller Dashboard or updated Seller Terms.',
        ],
      },
    ],
  },
  {
    number: 11,
    title: 'MANUAL PAYOUT AND WITHDRAWAL RULES',
    heading: '11. MANUAL PAYOUT AND WITHDRAWAL RULES',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Only legitimate Earning Balance is eligible for withdrawal.',
          'Top-Up Balance is strictly non-withdrawable.',
          'Sellers must complete KYC verification and register valid GCash or bank payout details.',
          'Withdrawals are subject to Admin review, payout verification, minimum/maximum withdrawal thresholds, and normal processing schedules.',
          'Payouts are processed manually by Admin after verification.',
          'Processing may be delayed if bank/GCash details are inaccurate, KYC verification is incomplete, or an active dispute or security review exists.',
        ],
      },
    ],
  },
  {
    number: 12,
    title: 'SELLER PROMOTIONS AND PAID FEATURED PLACEMENTS',
    heading: '12. SELLER PROMOTIONS AND PAID FEATURED PLACEMENTS',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Eligible approved sellers receive one (1) free permanent featured dish slot, subject to Admin moderation and active store status.',
          'Additional Featured Menu dishes and Paid Featured Store / Seller Advertisements require active Top-Up Balance and are subject to Admin-configured rates, duration plans, and availability.',
          'Featured placements expire automatically at the end of the selected duration (e.g., 1 Day, 1 Week, 1 Month, or other Admin-configured plans).',
          'Paid promotional fees deducted from Top-Up Balance are non-refundable once activated, except in cases of proven platform technical failure verified by Admin.',
          'Sellers who create store discount codes, product discounts, or free-shipping promotions agree to honor and fund those promotional discounts unless otherwise stated in an official platform campaign.',
        ],
      },
    ],
  },
  {
    number: 13,
    title: 'REFUND, DISPUTE, AND ADJUSTMENT POLICY',
    heading: '13. REFUND, DISPUTE, AND ADJUSTMENT POLICY',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Verified customer refund claims caused by Seller error (such as missing items, spoiled food, wrong order, or improper packaging) will be reviewed by Admin.',
          'Only after verification may an authorized refund or wallet adjustment be applied to settle the verified claim.',
          'Sellers may submit supporting evidence during dispute review.',
          'Bailen Food Hub will maintain transparent transaction and audit logs for all adjustments.',
        ],
      },
    ],
  },
  {
    number: 14,
    title: 'SUSPENDED ACCOUNTS AND BALANCE PROTECTION',
    heading: '14. SUSPENDED ACCOUNTS AND BALANCE PROTECTION',
    blocks: [
      {
        type: 'paragraph',
        text: 'If a Seller Account is suspended or deactivated:',
      },
      {
        type: 'bullets',
        items: [
          'The store will be temporarily hidden from customer ordering and active featured placements.',
          "Legitimate verified Earning Balance and existing transaction records remain protected unless directly involved in unresolved fraud, chargebacks, or legal holds.",
          'Verified legitimate funds will not be forfeited or deleted.',
          'Sellers remain entitled to review violation notices, settle any verified customer claims, and request payout of verified legitimate balances upon compliance with KYC and Admin verification.',
        ],
      },
    ],
  },
  {
    number: 15,
    title: 'PROHIBITED CONDUCT',
    heading: '15. PROHIBITED CONDUCT',
    blocks: [
      {
        type: 'paragraph',
        text: 'Sellers must NOT:',
      },
      {
        type: 'bullets',
        items: [
          'Sell illegal, expired, unsafe, stolen, or prohibited items.',
          'Upload misleading photos, fake business information, or manipulated payment proofs.',
          'Engage in fake orders, self-dealing, fee evasion, or system manipulation.',
          'Harass, threaten, or abuse customers, riders, or platform staff.',
          'Circumvent platform ordering or payment rules for transactions initiated through Bailen Food Hub.',
        ],
      },
    ],
  },
  {
    number: 16,
    title: 'DATA PRIVACY',
    heading: '16. DATA PRIVACY',
    blocks: [
      {
        type: 'paragraph',
        text: 'Sellers agree to handle customer names, contact details, and order information strictly for order preparation and fulfillment, in compliance with the Data Privacy Act of 2012 (Republic Act No. 10173).',
      },
    ],
  },
  {
    number: 17,
    title: 'AMENDMENTS TO SELLER TERMS',
    heading: '17. AMENDMENTS TO SELLER TERMS',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub may update these Seller Terms and Conditions when needed to reflect operational, legal, or platform updates. Continued use of the Seller Dashboard after notification and acceptance constitutes agreement to the updated Terms.',
      },
    ],
  },
  {
    number: 18,
    title: 'ACCEPTANCE AND ELECTRONIC CONSENT',
    heading: '18. ACCEPTANCE AND ELECTRONIC CONSENT',
    blocks: [
      {
        type: 'paragraph',
        text: 'By checking the acceptance box and submitting your Seller registration, you confirm that you have read, understood, and agreed to all provisions of the Bailen Food Hub Seller Terms and Conditions, and that your electronic acceptance constitutes a legally valid and binding agreement.',
      },
    ],
  },
];

export const DEFAULT_SELLER_TERMS_DOC: SellerTermsVersion = {
  versionId: DEFAULT_SELLER_TERMS_VERSION_ID,
  version: DEFAULT_SELLER_TERMS_VERSION,
  effectiveDate: DEFAULT_SELLER_TERMS_EFFECTIVE_DATE,
  title: SELLER_TERMS_HEADER_TITLE,
  summaryOfChanges: 'Initial published Bailen Food Hub Seller Terms and Conditions.',
  introParagraphs: SELLER_TERMS_INTRO,
  sections: DEFAULT_SELLER_TERMS_SECTIONS,
  status: 'published',
  createdByAdminUid: 'system',
  publishedByAdminUid: 'system',
  publishedAt: null,
  publishedAtMs: 0,
  createdAt: null,
  updatedAt: null,
};

export interface PackagingChecklistItemDefinition {
  key: keyof SellerPackagingChecklistPayload;
  label: string;
}

export const PACKAGING_CHECKLIST_ITEMS: readonly PackagingChecklistItemDefinition[] = [
  {
    key: 'cleanAppropriateContainers',
    label: 'Food is placed in clean and appropriate containers.',
  },
  {
    key: 'lidsAndSealsSecured',
    label: 'Lids and seals are properly secured.',
  },
  {
    key: 'liquidsLeakResistant',
    label: 'Liquids and beverages are in leak-resistant containers.',
  },
  {
    key: 'securedAgainstTippingSpilling',
    label: 'Containers are secured against tipping and spilling.',
  },
  {
    key: 'properlyPackedReadyForPickup',
    label: 'The entire order is properly packed and ready for pickup.',
  },
] as const;

export function createEmptyPackagingChecklist(): SellerPackagingChecklistPayload {
  return {
    cleanAppropriateContainers: false,
    lidsAndSealsSecured: false,
    liquidsLeakResistant: false,
    securedAgainstTippingSpilling: false,
    properlyPackedReadyForPickup: false,
  };
}

export const EMPTY_PACKAGING_CHECKLIST: SellerPackagingChecklistPayload = createEmptyPackagingChecklist();

export function isPackagingChecklistComplete(
  payload: Partial<SellerPackagingChecklistPayload> | null | undefined
): payload is SellerPackagingChecklistPayload {
  if (!payload) return false;
  return (
    payload.cleanAppropriateContainers === true &&
    payload.lidsAndSealsSecured === true &&
    payload.liquidsLeakResistant === true &&
    payload.securedAgainstTippingSpilling === true &&
    payload.properlyPackedReadyForPickup === true
  );
}

export function detectSellerLegalPlatform(): LegalAcceptancePlatform {
  try {
    return Capacitor.isNativePlatform() ? 'Android' : 'Web';
  } catch {
    return 'Web';
  }
}

export function normalizeSellerLegalPlatform(
  platform?: LegalAcceptancePlatform | 'android' | 'web' | null
): LegalAcceptancePlatform {
  if (platform === 'Android' || platform === 'android') return 'Android';
  if (platform === 'Web' || platform === 'web') return 'Web';
  return detectSellerLegalPlatform();
}

export function buildSellerTermsAcceptanceId(
  sellerUid: string,
  versionId: string,
  storeId?: string
): string {
  const safeUid = sanitizeStr(sellerUid, 60).replace(/[^a-zA-Z0-9_-]/g, '');
  const safeVer = sanitizeStr(versionId || DEFAULT_SELLER_TERMS_VERSION_ID, 24).replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  const safeStore = storeId
    ? `_${sanitizeStr(storeId, 32).replace(/[^a-zA-Z0-9_-]/g, '')}`
    : '';
  return `sterm_${safeUid}_${safeVer}${safeStore}`.slice(0, 128);
}

export function canSubmitSellerRegistration(params: {
  termsAccepted: boolean;
  submitting: boolean;
  uploading: boolean;
}): boolean {
  return params.termsAccepted === true && !params.submitting && !params.uploading;
}

export function hasSellerAcceptedLatestTerms(params: {
  store: Pick<MarketplaceStore, 'acceptedTermsVersion' | 'acceptedTermsVersionId' | 'termsAccepted'> | null;
  acceptances: SellerTermsAcceptance[];
  publishedTerms: Pick<SellerTermsVersion, 'versionId' | 'version'> | null;
}): boolean {
  const { store, acceptances, publishedTerms } = params;
  if (!store || !publishedTerms) return true;

  const targetVersion = String(publishedTerms.version || '').trim();
  const targetVersionId = String(publishedTerms.versionId || '').trim();
  if (!targetVersion && !targetVersionId) return true;

  // Check if latest immutable acceptance doc matches published version
  if (
    acceptances.some(
      (a) =>
        a.acceptanceStatus === 'accepted' &&
        ((targetVersionId && a.termsVersionId === targetVersionId) ||
          (targetVersion && a.termsVersion === targetVersion))
    )
  ) {
    return true;
  }

  // Backward compatibility: if store was created before versioned terms (no version field recorded yet)
  // require re-acceptance ONLY when published version is newer than initial 1.0 OR explicit re-acceptance is needed
  if (
    store.termsAccepted === true &&
    ((targetVersionId && store.acceptedTermsVersionId === targetVersionId) ||
      (targetVersion && store.acceptedTermsVersion === targetVersion))
  ) {
    return true;
  }

  // Legacy stores created before Dec 27 2026 terms tracking remain unaffected for v1.0,
  // but must accept any newer version published by Admin (> 1.0).
  if (!store.acceptedTermsVersion && !store.termsAccepted && targetVersion === DEFAULT_SELLER_TERMS_VERSION) {
    return true;
  }

  return false;
}

function normalizeSellerTermsSections(raw: unknown): SellerTermsSectionItem[] {
  if (!Array.isArray(raw) || raw.length === 0) return DEFAULT_SELLER_TERMS_SECTIONS;
  const list: SellerTermsSectionItem[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i] as Record<string, unknown>;
    if (!item || typeof item !== 'object') continue;
    const number = Math.max(1, Math.trunc(Number(item.number ?? i + 1)));
    const title = sanitizeStr(String(item.title || `Section ${number}`), 160);
    const heading = sanitizeStr(String(item.heading || `${number}. ${title}`), 180);
    const blocks: SellerTermsSectionItem['blocks'] = [];
    if (Array.isArray(item.blocks)) {
      for (const b of item.blocks) {
        if (!b || typeof b !== 'object') continue;
        const bObj = b as Record<string, unknown>;
        if (bObj.type === 'bullets' && Array.isArray(bObj.items)) {
          const cleanItems = bObj.items
            .map((x) => sanitizeStr(String(x || ''), 400))
            .filter(Boolean);
          if (cleanItems.length > 0) blocks.push({ type: 'bullets', items: cleanItems });
        } else if (bObj.type === 'paragraph' && typeof bObj.text === 'string') {
          const cleanText = sanitizeStr(bObj.text, 1200);
          if (cleanText) blocks.push({ type: 'paragraph', text: cleanText });
        }
      }
    }
    if (blocks.length > 0) {
      list.push({ number, title, heading, blocks });
    }
  }
  return list.length > 0 ? list : DEFAULT_SELLER_TERMS_SECTIONS;
}

export function normalizeSellerTermsVersion(
  id: string,
  raw: Record<string, unknown>
): SellerTermsVersion {
  const statusRaw = String(raw.status || 'draft');
  const status: SellerTermsVersionStatus =
    statusRaw === 'published' || statusRaw === 'archived' ? statusRaw : 'draft';
  return {
    versionId: String(raw.versionId || id),
    version: sanitizeStr(String(raw.version || DEFAULT_SELLER_TERMS_VERSION), 24),
    effectiveDate: sanitizeStr(String(raw.effectiveDate || DEFAULT_SELLER_TERMS_EFFECTIVE_DATE), 60),
    title: sanitizeStr(String(raw.title || SELLER_TERMS_HEADER_TITLE), 160),
    summaryOfChanges: sanitizeStr(String(raw.summaryOfChanges || ''), 400),
    introParagraphs: Array.isArray(raw.introParagraphs)
      ? raw.introParagraphs.map((x) => sanitizeStr(String(x || ''), 600)).filter(Boolean)
      : SELLER_TERMS_INTRO,
    sections: normalizeSellerTermsSections(raw.sections),
    status,
    createdByAdminUid: String(raw.createdByAdminUid || ''),
    publishedByAdminUid: String(raw.publishedByAdminUid || ''),
    publishedAt: (raw.publishedAt as SellerTermsVersion['publishedAt']) ?? null,
    publishedAtMs: Number(raw.publishedAtMs || getTimestampMs(raw.publishedAt as TimestampLike) || 0),
    createdAt: (raw.createdAt as SellerTermsVersion['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as SellerTermsVersion['updatedAt']) ?? null,
  };
}

export function normalizeSellerTermsAcceptance(
  id: string,
  raw: Record<string, unknown>
): SellerTermsAcceptance {
  return {
    acceptanceId: String(raw.acceptanceId || id),
    sellerUid: String(raw.sellerUid || ''),
    storeId: String(raw.storeId || ''),
    applicationId: String(raw.applicationId || ''),
    storeName: String(raw.storeName || ''),
    sellerName: String(raw.sellerName || ''),
    sellerEmail: String(raw.sellerEmail || ''),
    termsVersion: String(raw.termsVersion || DEFAULT_SELLER_TERMS_VERSION),
    termsVersionId: String(raw.termsVersionId || DEFAULT_SELLER_TERMS_VERSION_ID),
    termsDocRef: String(raw.termsDocRef || `${SELLER_TERMS_VERSIONS_COLLECTION}/${DEFAULT_SELLER_TERMS_VERSION_ID}`),
    acceptanceStatus: 'accepted',
    acceptedTermsCheckboxText: String(raw.acceptedTermsCheckboxText || SELLER_TERMS_CHECKBOX_LABEL),
    platform: raw.platform === 'Android' ? 'Android' : 'Web',
    source: raw.source === 'reacceptance' ? 'reacceptance' : 'registration',
    registrationDate: String(raw.registrationDate || ''),
    acceptedAt: (raw.acceptedAt as SellerTermsAcceptance['acceptedAt']) ?? null,
    acceptedAtMs: Number(raw.acceptedAtMs || getTimestampMs(raw.acceptedAt as TimestampLike) || 0),
  };
}

export function subscribeToPublishedSellerTerms(
  onTerms: (terms: SellerTermsVersion) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, SELLER_TERMS_VERSIONS_COLLECTION),
    where('status', '==', 'published'),
    limit(10)
  );
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onTerms(DEFAULT_SELLER_TERMS_DOC);
        return;
      }
      const list = snap.docs
        .map((d) => normalizeSellerTermsVersion(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.publishedAtMs || 0) - (a.publishedAtMs || 0));
      onTerms(list[0] || DEFAULT_SELLER_TERMS_DOC);
    },
    (err) => {
      console.warn('Published seller terms listener fallback:', err);
      onTerms(DEFAULT_SELLER_TERMS_DOC);
      onError?.(err);
    }
  );
}

export function subscribeToAllSellerTermsVersions(
  onVersions: (versions: SellerTermsVersion[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, SELLER_TERMS_VERSIONS_COLLECTION), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerTermsVersion(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.publishedAtMs || getTimestampMs(b.updatedAt) || getTimestampMs(b.createdAt)) -
            (a.publishedAtMs || getTimestampMs(a.updatedAt) || getTimestampMs(a.createdAt))
        );
      onVersions(list);
    },
    (err) => {
      console.warn('All seller terms versions listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerTermsAcceptances(
  sellerUid: string,
  onAcceptances: (list: SellerTermsAcceptance[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, SELLER_TERMS_ACCEPTANCES_COLLECTION),
    where('sellerUid', '==', sellerUid),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerTermsAcceptance(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.acceptedAtMs - a.acceptedAtMs);
      onAcceptances(list);
    },
    (err) => {
      console.warn('Seller terms acceptances listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllSellerTermsAcceptancesAdmin(
  onAcceptances: (list: SellerTermsAcceptance[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, SELLER_TERMS_ACCEPTANCES_COLLECTION), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerTermsAcceptance(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.acceptedAtMs - a.acceptedAtMs);
      onAcceptances(list);
    },
    (err) => {
      console.warn('Admin seller terms acceptances listener note:', err);
      onError?.(err);
    }
  );
}

export async function adminSaveSellerTermsDraft(params: {
  adminUid: string;
  existingVersionId?: string;
  version: string;
  effectiveDate: string;
  title?: string;
  summaryOfChanges: string;
  introParagraphs?: string[];
  sections?: SellerTermsSectionItem[];
}): Promise<string> {
  const cleanVersion = sanitizeStr(params.version, 24);
  const cleanEffectiveDate = sanitizeStr(params.effectiveDate, 60);
  const cleanSummary = sanitizeStr(params.summaryOfChanges, 400);
  if (!cleanVersion) throw new Error('Please enter a Seller Terms version number (e.g., 1.1).');
  if (!cleanEffectiveDate) throw new Error('Please enter the effective date.');

  const versionId =
    params.existingVersionId ||
    `sterm_${cleanVersion.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`.slice(
      0,
      64
    );

  const ref = doc(db, SELLER_TERMS_VERSIONS_COLLECTION, versionId);
  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      const payload = {
        versionId,
        version: cleanVersion,
        effectiveDate: cleanEffectiveDate,
        title: sanitizeStr(params.title || SELLER_TERMS_HEADER_TITLE, 160),
        summaryOfChanges: cleanSummary || `Seller Terms v${cleanVersion}`,
        introParagraphs:
          params.introParagraphs && params.introParagraphs.length > 0
            ? params.introParagraphs.map((x) => sanitizeStr(x, 600)).filter(Boolean)
            : SELLER_TERMS_INTRO,
        sections:
          params.sections && params.sections.length > 0
            ? params.sections
            : DEFAULT_SELLER_TERMS_SECTIONS,
        status: 'draft' as const,
        createdByAdminUid: sanitizeStr(params.adminUid, 128),
        publishedByAdminUid: '',
        publishedAt: null,
        publishedAtMs: 0,
        updatedAt: serverTimestamp(),
      };
      if (!snap.exists()) {
        tx.set(ref, {
          ...payload,
          createdAt: serverTimestamp(),
        });
      } else {
        if (snap.data().status === 'published' || snap.data().status === 'archived') {
          throw new Error(
            'Published or archived versions are immutable. Create a new version draft to make updates.'
          );
        }
        tx.update(ref, payload);
      }
    });
    return versionId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${SELLER_TERMS_VERSIONS_COLLECTION}/${versionId}`);
  }
}

export async function adminPublishSellerTermsVersion(params: {
  adminUid: string;
  versionId: string;
  currentPublishedVersionId?: string | null;
}): Promise<void> {
  const { adminUid, versionId, currentPublishedVersionId } = params;
  const targetRef = doc(db, SELLER_TERMS_VERSIONS_COLLECTION, versionId);
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const targetSnap = await tx.get(targetRef);
      if (!targetSnap.exists()) {
        throw new Error('Seller Terms draft version not found.');
      }
      if (targetSnap.data().status === 'published') {
        throw new Error('This Seller Terms version is already published.');
      }
      if (currentPublishedVersionId && currentPublishedVersionId !== versionId) {
        const prevRef = doc(db, SELLER_TERMS_VERSIONS_COLLECTION, currentPublishedVersionId);
        const prevSnap = await tx.get(prevRef);
        if (prevSnap.exists() && prevSnap.data().status === 'published') {
          tx.update(prevRef, {
            status: 'archived',
            updatedAt: serverTimestamp(),
          });
        }
      }
      tx.update(targetRef, {
        status: 'published',
        publishedByAdminUid: sanitizeStr(adminUid, 128),
        publishedAt: serverTimestamp(),
        publishedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `${SELLER_TERMS_VERSIONS_COLLECTION}/${versionId}`);
  }
}

export async function adminBootstrapInitialSellerTerms(adminUid: string): Promise<void> {
  const ref = doc(db, SELLER_TERMS_VERSIONS_COLLECTION, DEFAULT_SELLER_TERMS_VERSION_ID);
  const nowMs = Date.now();
  try {
    await setDoc(ref, {
      versionId: DEFAULT_SELLER_TERMS_VERSION_ID,
      version: DEFAULT_SELLER_TERMS_VERSION,
      effectiveDate: DEFAULT_SELLER_TERMS_EFFECTIVE_DATE,
      title: SELLER_TERMS_HEADER_TITLE,
      summaryOfChanges: 'Initial published Bailen Food Hub Seller Terms and Conditions.',
      introParagraphs: SELLER_TERMS_INTRO,
      sections: DEFAULT_SELLER_TERMS_SECTIONS,
      status: 'published',
      createdByAdminUid: sanitizeStr(adminUid, 128),
      publishedByAdminUid: sanitizeStr(adminUid, 128),
      publishedAt: serverTimestamp(),
      publishedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.CREATE,
      `${SELLER_TERMS_VERSIONS_COLLECTION}/${DEFAULT_SELLER_TERMS_VERSION_ID}`
    );
  }
}

export async function recordSellerTermsReacceptance(params: {
  sellerUid?: string;
  store: MarketplaceStore;
  terms: SellerTermsVersion;
  platform?: LegalAcceptancePlatform | 'android' | 'web';
}): Promise<string> {
  const { store, terms } = params;
  const sellerUid = params.sellerUid || store.ownerUid;
  const acceptanceId = buildSellerTermsAcceptanceId(sellerUid, terms.versionId, store.storeId);
  const nowMs = Date.now();
  const regDateIso = new Date(nowMs).toISOString();
  const acceptanceRef = doc(db, SELLER_TERMS_ACCEPTANCES_COLLECTION, acceptanceId);
  const storeRef = doc(db, 'stores', store.storeId);

  try {
    await runTransaction(db, async (tx) => {
      const [accSnap, storeSnap] = await Promise.all([tx.get(acceptanceRef), tx.get(storeRef)]);
      if (!storeSnap.exists()) throw new Error('Store record not found.');

      if (!accSnap.exists()) {
        tx.set(acceptanceRef, {
          acceptanceId,
          sellerUid,
          storeId: store.storeId,
          applicationId: '',
          storeName: sanitizeStr(store.name, 100),
          sellerName: sanitizeStr(store.ownerName, 100),
          sellerEmail: sanitizeStr(store.ownerEmail, 160),
          termsVersion: terms.version,
          termsVersionId: terms.versionId,
          termsDocRef: `${SELLER_TERMS_VERSIONS_COLLECTION}/${terms.versionId}`,
          acceptanceStatus: 'accepted',
          acceptedTermsCheckboxText: SELLER_TERMS_CHECKBOX_LABEL,
          platform: normalizeSellerLegalPlatform(params.platform),
          source: 'reacceptance',
          registrationDate: regDateIso,
          acceptedAt: serverTimestamp(),
          acceptedAtMs: nowMs,
        });
      }

      tx.update(storeRef, {
        termsAccepted: true,
        acceptedTermsVersion: terms.version,
        acceptedTermsVersionId: terms.versionId,
        acceptedTermsAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    });
    return acceptanceId;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `${SELLER_TERMS_ACCEPTANCES_COLLECTION}/${acceptanceId}`);
  }
}

export function buildSellerTermsAcceptanceRecordPayload(params: {
  acceptanceId?: string;
  sellerUid: string;
  storeId: string;
  applicationId: string;
  storeName: string;
  sellerName: string;
  sellerEmail: string;
  termsVersion: string;
  termsVersionId: string;
  acceptanceContext?: 'registration' | 'reacceptance';
  platform?: LegalAcceptancePlatform | 'android' | 'web';
  nowMs?: number;
}) {
  const nowMs = params.nowMs ?? Date.now();
  const resolvedAcceptanceId =
    params.acceptanceId ||
    buildSellerTermsAcceptanceId(
      params.sellerUid,
      params.termsVersionId || DEFAULT_SELLER_TERMS_VERSION_ID
    );
  return {
    acceptanceId: resolvedAcceptanceId,
    sellerUid: params.sellerUid,
    storeId: params.storeId,
    applicationId: params.applicationId,
    storeName: sanitizeStr(params.storeName, 100),
    sellerName: sanitizeStr(params.sellerName, 100),
    sellerEmail: sanitizeStr(params.sellerEmail, 160),
    termsVersion: sanitizeStr(params.termsVersion || DEFAULT_SELLER_TERMS_VERSION, 24),
    termsVersionId: sanitizeStr(params.termsVersionId || DEFAULT_SELLER_TERMS_VERSION_ID, 64),
    termsDocRef: `${SELLER_TERMS_VERSIONS_COLLECTION}/${sanitizeStr(
      params.termsVersionId || DEFAULT_SELLER_TERMS_VERSION_ID,
      64
    )}`,
    acceptanceStatus: 'accepted' as const,
    acceptedTermsCheckboxText: SELLER_TERMS_CHECKBOX_LABEL,
    platform: normalizeSellerLegalPlatform(params.platform),
    source: (params.acceptanceContext || 'registration') as 'registration' | 'reacceptance',
    registrationDate: new Date(nowMs).toISOString(),
    acceptedAt: serverTimestamp(),
    acceptedAtMs: nowMs,
  };
}

export function generateSellerGovernanceId(prefix: string): string {
  return generateSafeId(prefix);
}
