import { Capacitor } from '@capacitor/core';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  type Unsubscribe,
} from 'firebase/firestore';
import type { CustomerLegalAcceptance, LegalAcceptancePlatform } from '../types';
import { db, handleFirestoreError, OperationType } from './firebase';

export const CUSTOMER_LEGAL_COLLECTION = 'customerLegalAcceptances';

export const CURRENT_CUSTOMER_TERMS_VERSION = '1.0';
export const CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE = 'December 27, 2026';

export const CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION = '1.0';
export const CURRENT_CUSTOMER_PRIVACY_EFFECTIVE_DATE = 'December 27, 2026';

export const CUSTOMER_TERMS_TITLE = 'CUSTOMER TERMS AND CONDITIONS';
export const CUSTOMER_TERMS_CHECKBOX_LABEL =
  'I have read, understood, and agree to the Bailen Food Hub Customer Terms and Conditions and Privacy Policy.';
export const CUSTOMER_TERMS_AGREE_BUTTON_LABEL = 'I AGREE & CONTINUE';
export const CUSTOMER_TERMS_DECLINE_BUTTON_LABEL = 'DECLINE';
export const CUSTOMER_TERMS_TAGLINE_TITLE = 'BAILEN FOOD HUB';
export const CUSTOMER_TERMS_TAGLINE_SUBTITLE =
  'Your Local Marketplace. Your Community. Your Convenience.';
export const CUSTOMER_TERMS_ACKNOWLEDGMENT =
  'By registering or using Bailen Food Hub, you acknowledge that you have read, understood, and agreed to these Customer Terms and Conditions.';

export const CUSTOMER_SIGNUP_AGREEMENT_PREFIX = 'I have read and agree to the ';
export const CUSTOMER_SIGNUP_TERMS_LINK_TEXT = 'Terms and Conditions';
export const CUSTOMER_SIGNUP_AGREEMENT_MIDDLE = ' and ';
export const CUSTOMER_SIGNUP_PRIVACY_LINK_TEXT = 'Privacy Policy';
export const CUSTOMER_SIGNUP_AGREEMENT_SUFFIX = '.';
export const CUSTOMER_SIGNUP_AGREEMENT_FULL_TEXT =
  'I have read and agree to the Terms and Conditions and Privacy Policy.';
export const CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE =
  'Please read and agree to the Terms and Conditions and Privacy Policy before creating your account.';

export type LegalDocumentBlock =
  | { type: 'paragraph'; text: string }
  | { type: 'bullets'; items: readonly string[] };

export interface LegalDocumentSection {
  number: number;
  title: string;
  heading: string;
  blocks: readonly LegalDocumentBlock[];
}

export const CUSTOMER_TERMS_INTRO: readonly string[] = [
  'Welcome to Bailen Food Hub! By accessing, registering, or using the Bailen Food Hub mobile application, website, or services, you agree to comply with the following Terms and Conditions.',
  'Please read these terms carefully before using our platform.',
];

/**
 * Verbatim Bailen Food Hub Customer Terms and Conditions (Sections 1 to 17).
 */
export const CUSTOMER_TERMS_SECTIONS: readonly LegalDocumentSection[] = [
  {
    number: 1,
    title: 'ABOUT BAILEN FOOD HUB',
    heading: '1. ABOUT BAILEN FOOD HUB',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub is an online marketplace and delivery platform that connects customers with registered food establishments, restaurants, grocery stores, and other local sellers within General Emilio Aguinaldo (Bailen), Cavite.',
      },
      {
        type: 'paragraph',
        text: 'Our platform allows customers to:',
      },
      {
        type: 'bullets',
        items: [
          'Browse available restaurants, food products, groceries, meat, fish, and other merchandise.',
          'Place orders through the application.',
          'Choose available payment methods.',
          'Track delivery orders and rider locations when tracking is available.',
          'Receive notifications about orders, promotions, and announcements.',
          'Communicate with sellers and customer support.',
        ],
      },
    ],
  },
  {
    number: 2,
    title: 'CUSTOMER ACCOUNT REGISTRATION',
    heading: '2. CUSTOMER ACCOUNT REGISTRATION',
    blocks: [
      {
        type: 'paragraph',
        text: 'By creating an account, you agree that:',
      },
      {
        type: 'bullets',
        items: [
          'You will provide accurate and complete personal information.',
          'You will maintain the confidentiality of your login credentials.',
          "You will not use another person's account without permission.",
          'You will keep your contact number and delivery information updated.',
          'You are responsible for activities performed through your account.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Bailen Food Hub reserves the right to restrict or suspend accounts involved in fraudulent, abusive, or suspicious activities, subject to applicable laws and due process.',
      },
    ],
  },
  {
    number: 3,
    title: 'ORDER PLACEMENT',
    heading: '3. ORDER PLACEMENT',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Customers must carefully review their orders before submitting them.',
          'Orders are subject to seller confirmation and product availability.',
          'Prices displayed in the application are the prices provided by the respective sellers.',
          'Special instructions and food customization requests are subject to seller availability and approval.',
          'Customers must ensure that their selected items, quantities, and delivery details are correct.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Submitting an order does not automatically guarantee acceptance by the seller.',
      },
    ],
  },
  {
    number: 4,
    title: 'ORDER CANCELLATION',
    heading: '4. ORDER CANCELLATION',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Customers may request cancellation while the order is still awaiting seller confirmation.',
          'Once the seller confirms and begins preparing or processing the order, cancellation may no longer be available.',
          'Any cancellation request after confirmation will be subject to review by the seller and Bailen Food Hub.',
          'Customers must not abuse the cancellation feature.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Applicable consumer rights and legally required remedies will remain protected.',
      },
    ],
  },
  {
    number: 5,
    title: 'DELIVERY POLICY',
    heading: '5. DELIVERY POLICY',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Deliveries are limited to the serviceable areas within General Emilio Aguinaldo (Bailen), Cavite.',
          'Customers must provide an accurate delivery address and map pin location.',
          "Delivery fees may vary depending on the distance between the seller and the customer's delivery location.",
          'Customers should provide clear landmarks or additional instructions to help riders locate the delivery address.',
          'Customers must keep their mobile phones reachable while waiting for their orders.',
          'Delivery estimates may change due to weather, road conditions, traffic, seller preparation time, or other circumstances.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Bailen Food Hub is not responsible for delays caused by circumstances beyond its reasonable control, without prejudice to applicable consumer protections.',
      },
    ],
  },
  {
    number: 6,
    title: 'PAYMENT POLICY',
    heading: '6. PAYMENT POLICY',
    blocks: [
      {
        type: 'paragraph',
        text: 'Customers may use the payment methods currently supported and displayed in the application.',
      },
      {
        type: 'paragraph',
        text: 'These may include:',
      },
      {
        type: 'bullets',
        items: [
          'Cash on Delivery (COD).',
          'GCash or other electronic payment options, when available.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Customers must ensure that payments are made using the correct payment instructions.',
      },
      {
        type: 'paragraph',
        text: 'For electronic payments, customers should keep their transaction receipts or proof of payment until the order is completed.',
      },
      {
        type: 'paragraph',
        text: 'Customers must not submit fake payment receipts or fraudulent payment confirmations.',
      },
    ],
  },
  {
    number: 7,
    title: 'PRODUCT AVAILABILITY AND QUALITY',
    heading: '7. PRODUCT AVAILABILITY AND QUALITY',
    blocks: [
      {
        type: 'bullets',
        items: [
          'Products and menu items are managed by their respective sellers.',
          'Product availability, descriptions, prices, and images are provided by sellers.',
          'Some products may become unavailable after being displayed.',
          'Customers should review product descriptions before purchasing.',
          'Food preparation, packaging, product quality, and compliance with applicable food safety requirements are the responsibility of the respective seller.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Customers may report incorrect, damaged, incomplete, or unsatisfactory orders through the available customer support channels.',
      },
    ],
  },
  {
    number: 8,
    title: 'REFUNDS AND ORDER COMPLAINTS',
    heading: '8. REFUNDS AND ORDER COMPLAINTS',
    blocks: [
      {
        type: 'paragraph',
        text: 'Customers may contact Bailen Food Hub regarding:',
      },
      {
        type: 'bullets',
        items: [
          'Missing items.',
          'Incorrect orders.',
          'Damaged products.',
          'Orders marked as delivered but not received.',
          'Duplicate or incorrect payments.',
          'Other legitimate order-related concerns.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Customers may be asked to provide order details, photographs, receipts, or other reasonable supporting evidence.',
      },
      {
        type: 'paragraph',
        text: 'Each complaint will be reviewed based on the circumstances and applicable consumer protection laws.',
      },
      {
        type: 'paragraph',
        text: 'Refunds, replacements, or other appropriate remedies will be determined based on the nature of the complaint and applicable policies and laws.',
      },
    ],
  },
  {
    number: 9,
    title: 'CUSTOMER RESPONSIBILITIES',
    heading: '9. CUSTOMER RESPONSIBILITIES',
    blocks: [
      {
        type: 'paragraph',
        text: 'Customers agree to:',
      },
      {
        type: 'bullets',
        items: [
          'Treat sellers, riders, administrators, and other users respectfully.',
          'Provide truthful account and delivery information.',
          'Avoid placing fake or malicious orders.',
          'Avoid intentionally refusing legitimate orders without a valid reason.',
          'Avoid fraudulent payment activities.',
          'Avoid harassing, threatening, or abusing sellers and delivery riders.',
          'Use the application only for lawful purposes.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Repeated abuse of the platform may result in account restrictions or suspension, subject to applicable laws.',
      },
    ],
  },
  {
    number: 10,
    title: 'PROMOTIONS AND DISCOUNT CODES',
    heading: '10. PROMOTIONS AND DISCOUNT CODES',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub may offer promotional campaigns, vouchers, promo codes, discounts, and special offers.',
      },
      {
        type: 'bullets',
        items: [
          'Each promotion may have its own mechanics and expiration date.',
          'Some promotions may have minimum purchase requirements.',
          'Promo codes may have usage limits.',
          'Fraudulent use of promotional offers is prohibited.',
          'Promotions cannot be exchanged for cash unless expressly stated.',
        ],
      },
    ],
  },
  {
    number: 11,
    title: 'LIVE RIDER TRACKING',
    heading: '11. LIVE RIDER TRACKING',
    blocks: [
      {
        type: 'paragraph',
        text: 'When available, Bailen Food Hub may provide live rider tracking to help customers monitor their deliveries.',
      },
      {
        type: 'bullets',
        items: [
          'Tracking information is intended for delivery coordination.',
          'Location updates may occasionally be delayed or temporarily unavailable.',
          'Customers must not misuse rider location information.',
          "Rider location data will be handled in accordance with applicable privacy laws and the platform's Privacy Policy.",
        ],
      },
    ],
  },
  {
    number: 12,
    title: 'PRIVACY AND PERSONAL INFORMATION',
    heading: '12. PRIVACY AND PERSONAL INFORMATION',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub respects the privacy of its customers.',
      },
      {
        type: 'paragraph',
        text: 'Personal information such as names, contact numbers, delivery addresses, order details, and location information may be collected and processed when necessary to:',
      },
      {
        type: 'bullets',
        items: [
          'Create and manage customer accounts.',
          'Process and deliver orders.',
          'Coordinate with sellers and delivery riders.',
          'Provide customer support.',
          'Send important order notifications and service announcements.',
          'Prevent fraudulent activities and maintain platform security.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Personal information will be handled in accordance with the Data Privacy Act of 2012 (Republic Act No. 10173) and the Bailen Food Hub Privacy Policy.',
      },
    ],
  },
  {
    number: 13,
    title: 'PLATFORM AVAILABILITY',
    heading: '13. PLATFORM AVAILABILITY',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub aims to maintain reliable and accessible services. However, temporary interruptions may occur due to maintenance, technical problems, internet connectivity, or circumstances beyond our control.',
      },
      {
        type: 'paragraph',
        text: 'We reserve the right to update, improve, modify, or temporarily suspend certain features when necessary.',
      },
    ],
  },
  {
    number: 14,
    title: 'LIMITATION OF RESPONSIBILITY',
    heading: '14. LIMITATION OF RESPONSIBILITY',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub serves as an intermediary platform connecting customers with independent sellers and delivery services.',
      },
      {
        type: 'paragraph',
        text: 'Each seller is responsible for the products, food preparation, pricing, and order fulfillment under its control.',
      },
      {
        type: 'paragraph',
        text: 'Bailen Food Hub will make reasonable efforts to assist customers in resolving order-related concerns.',
      },
      {
        type: 'paragraph',
        text: 'Nothing in these Terms and Conditions shall exclude or limit any consumer rights or legal responsibilities that cannot lawfully be excluded under Philippine law.',
      },
    ],
  },
  {
    number: 15,
    title: 'CHANGES TO THESE TERMS',
    heading: '15. CHANGES TO THESE TERMS',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub reserves the right to update or revise these Terms and Conditions when necessary.',
      },
      {
        type: 'paragraph',
        text: 'Customers will be notified of significant changes through the application or other available communication channels.',
      },
      {
        type: 'paragraph',
        text: 'Continued use of the platform after the updated terms take effect will constitute acceptance where permitted by applicable law.',
      },
    ],
  },
  {
    number: 16,
    title: 'GOVERNING LAW',
    heading: '16. GOVERNING LAW',
    blocks: [
      {
        type: 'paragraph',
        text: 'These Terms and Conditions shall be governed by the laws of the Republic of the Philippines, including applicable consumer protection and data privacy laws.',
      },
    ],
  },
  {
    number: 17,
    title: 'CUSTOMER SUPPORT',
    heading: '17. CUSTOMER SUPPORT',
    blocks: [
      {
        type: 'paragraph',
        text: 'For questions, complaints, order concerns, or assistance, customers may contact the official Bailen Food Hub customer support channels available in the application.',
      },
    ],
  },
];

export const CUSTOMER_PRIVACY_INTRO: readonly string[] = [
  'Bailen Food Hub values your trust and is committed to protecting your personal data in strict compliance with the Philippine Data Privacy Act of 2012 (Republic Act No. 10173), its Implementing Rules and Regulations (IRR), and issuances of the National Privacy Commission (NPC).',
  'This Privacy Policy explains what personal information we collect from customers, why we collect it, how it is shared to fulfill your deliveries in General Emilio Aguinaldo (Bailen), Cavite, how long we keep it, how we protect it, and the privacy rights available to you.',
];

export const CUSTOMER_PRIVACY_SECTIONS: readonly LegalDocumentSection[] = [
  {
    number: 1,
    title: 'PERSONAL INFORMATION WE COLLECT',
    heading: '1. PERSONAL INFORMATION WE COLLECT',
    blocks: [
      {
        type: 'paragraph',
        text: 'When you register, browse, place an order, or contact support on Bailen Food Hub, we collect only the information needed to operate our marketplace and delivery service:',
      },
      {
        type: 'bullets',
        items: [
          'Account & Identity Details: Full name, email address, mobile phone number, and authentication profile identifiers provided through Email & Password registration or Google Sign-In.',
          'Delivery Address & Location Data: Barangay, street/sitio/purok, house number, delivery landmarks, delivery instructions, and map pin GPS coordinates within General Emilio Aguinaldo (Bailen), Cavite.',
          'Order & Transaction Records: Ordered items, seller details, customization instructions, subtotal, road-distance delivery fees, applied promo codes, order status history, and Cash on Delivery (COD) or supported payment verification records.',
          'Customer Support & Communications: In-app messages exchanged with partner stores, support ticket inquiries, refund/complaint descriptions, and supporting photos you voluntarily submit.',
          'Device & Notification Tokens: Technical session state managed by Firebase Authentication and optional device push notification tokens (FCM) when you enable alerts.',
        ],
      },
      {
        type: 'paragraph',
        text: 'Passwords are encrypted and handled exclusively by Firebase Authentication. Bailen Food Hub never stores your password in Firestore, localStorage, or plain-text files.',
      },
    ],
  },
  {
    number: 2,
    title: 'PURPOSES OF PROCESSING',
    heading: '2. PURPOSES OF PROCESSING',
    blocks: [
      {
        type: 'paragraph',
        text: 'We process your personal information strictly for legitimate, declared, and lawful marketplace purposes:',
      },
      {
        type: 'bullets',
        items: [
          'Creating, authenticating, and securing your customer account.',
          'Calculating distance-based delivery fees and confirming delivery coverage in Bailen, Cavite.',
          'Transmitting order details to your chosen seller and coordinating pickup and drop-off with your assigned delivery rider.',
          'Sending real-time order updates, delivery tracking status, and important service announcements.',
          'Reviewing order complaints, missing or damaged item reports, cancellations, and refund requests.',
          'Preventing fake orders, promo abuse, unauthorized access, and fraudulent activity.',
          'Maintaining immutable legal acceptance records for compliance and audit verification.',
        ],
      },
    ],
  },
  {
    number: 3,
    title: 'DATA PRIVACY ACT OF 2012 (RA 10173) PRINCIPLES',
    heading: '3. DATA PRIVACY ACT OF 2012 (RA 10173) COMPLIANCE',
    blocks: [
      {
        type: 'paragraph',
        text: 'All personal data processing on Bailen Food Hub adheres to the three core principles of Republic Act No. 10173:',
      },
      {
        type: 'bullets',
        items: [
          'Transparency: You are informed clearly before registration about the nature, purpose, and extent of personal data processing.',
          'Legitimate Purpose: Personal data is processed solely to provide food and marketplace ordering, delivery logistics, customer care, and security.',
          'Proportionality: We collect only data that is adequate, relevant, and not excessive for fulfilling your orders and maintaining your account.',
        ],
      },
    ],
  },
  {
    number: 4,
    title: 'HOW WE SHARE YOUR INFORMATION',
    heading: '4. SHARING WITH SELLERS, RIDERS & SERVICE PROVIDERS',
    blocks: [
      {
        type: 'paragraph',
        text: 'Bailen Food Hub does not sell, rent, or trade your personal information to third-party advertisers. Your data is shared only when necessary to complete your service:',
      },
      {
        type: 'bullets',
        items: [
          'Partner Sellers: Receive your order items, customer name, and necessary delivery coordination details so they can prepare and pack your food.',
          'Assigned Delivery Riders: Receive your delivery name, reachable phone number, delivery address, landmarks, and confirmed map pin solely while fulfilling your active delivery.',
          'Cloud & Mapping Infrastructure: Trusted providers such as Google Firebase (Authentication, Cloud Firestore, Cloud Messaging) and Google Maps / routing services process data under strict security and confidentiality controls.',
          'Legal & Regulatory Disclosures: Information may be disclosed when required by Philippine law, court order, or lawful government directive.',
        ],
      },
    ],
  },
  {
    number: 5,
    title: 'DATA RETENTION & SECURITY MEASURES',
    heading: '5. DATA RETENTION & SECURITY MEASURES',
    blocks: [
      {
        type: 'paragraph',
        text: 'We implement organizational, physical, and technical safeguards designed to protect personal data against unauthorized access, alteration, disclosure, or destruction:',
      },
      {
        type: 'bullets',
        items: [
          'Encrypted HTTPS/TLS data transmission between your device and Firebase servers.',
          'Strict role-based Firestore Security Rules isolating customer accounts, delivery addresses, private chats, and notifications from unauthorized users.',
          'Immutable legal acceptance audit logs (`customerLegalAcceptances`) preserving the exact Terms and Privacy Policy versions and server timestamps you agreed to.',
          'Retention Limits: Personal data is retained only while your account remains active or as reasonably required for order history, financial reconciliation, dispute resolution, and Philippine statutory requirements.',
        ],
      },
    ],
  },
  {
    number: 6,
    title: 'SESSION PERSISTENCE ("REMEMBER ME")',
    heading: '6. SESSION PERSISTENCE & DEVICE PREFERENCES',
    blocks: [
      {
        type: 'paragraph',
        text: 'When you choose "Yes, Stay Signed In" or enable "Remember Me", Firebase Authentication stores encrypted session tokens locally on your device so you remain signed in across app restarts. Choosing "No, Not Now" limits authentication persistence to your current session. You may sign out anytime from your Account tab.',
      },
    ],
  },
  {
    number: 7,
    title: 'YOUR RIGHTS AS A DATA SUBJECT',
    heading: '7. YOUR RIGHTS UNDER RA 10173',
    blocks: [
      {
        type: 'paragraph',
        text: 'Under the Data Privacy Act of 2012, you are entitled to the following rights regarding your personal information:',
      },
      {
        type: 'bullets',
        items: [
          'Right to Be Informed: Know how your personal data is collected, processed, and shared.',
          'Right to Access: Request access to the personal information Bailen Food Hub holds about your account.',
          'Right to Rectification: Update or correct inaccurate contact details and delivery addresses directly in your Account tab or through support.',
          'Right to Object or Withdraw Consent: Object to non-essential promotional communications or withdraw consent where applicable.',
          'Right to Erasure or Blocking: Request deletion or blocking of personal data no longer necessary for lawful platform or regulatory purposes.',
          'Right to Data Portability & Redress: Obtain a copy of eligible electronic data or lodge a privacy concern with our Data Privacy Officer or the National Privacy Commission (NPC).',
        ],
      },
    ],
  },
  {
    number: 8,
    title: 'PRIVACY CONTACT & DATA PRIVACY OFFICER',
    heading: '8. DATA PRIVACY OFFICER & CONTACT INFORMATION',
    blocks: [
      {
        type: 'paragraph',
        text: 'If you have questions about this Privacy Policy, wish to exercise your data privacy rights, or want to report a privacy or security concern, please reach out to our Data Privacy Desk:',
      },
      {
        type: 'bullets',
        items: [
          'Platform: Bailen Food Hub — General Emilio Aguinaldo (Bailen), Cavite, Philippines',
          'In-App Support: Open the Support / Help channel inside the Bailen Food Hub customer application.',
          'Data Privacy Officer Email: privacy@bailenfoodhub.ph',
          'Support Operations Email: support@bailenfoodhub.ph',
        ],
      },
      {
        type: 'paragraph',
        text: 'We may update this Privacy Policy from time to time to reflect service improvements or legal requirements. Significant updates will require your review and explicit acceptance before continuing to use customer features.',
      },
    ],
  },
];

export function normalizeLegalVersionSegment(version: string): string {
  return String(version || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '') || '1_0';
}

/**
 * Deterministic-per-version document ID so updating Terms/Privacy versions
 * creates a new immutable acceptance audit record while preserving prior versions.
 */
export function buildCustomerLegalAcceptanceId(
  uid: string,
  termsVersion: string = CURRENT_CUSTOMER_TERMS_VERSION,
  privacyPolicyVersion: string = CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION
): string {
  const cleanUid = String(uid || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
  const tSeg = normalizeLegalVersionSegment(termsVersion).slice(0, 16);
  const pSeg = normalizeLegalVersionSegment(privacyPolicyVersion).slice(0, 16);
  return `legal_${cleanUid}_t${tSeg}_p${pSeg}`;
}

export function detectLegalAcceptancePlatform(): LegalAcceptancePlatform {
  try {
    if (typeof window !== 'undefined' && Capacitor.isNativePlatform()) {
      const capPlatform = Capacitor.getPlatform();
      if (capPlatform === 'android') {
        return 'Android';
      }
    }
  } catch {
    // Fallback cleanly in SSR / Node test runtimes
  }
  if (
    typeof navigator !== 'undefined' &&
    typeof window !== 'undefined' &&
    window.location?.hostname?.toLowerCase() === 'localhost' &&
    /android/i.test(navigator.userAgent || '')
  ) {
    return 'Android';
  }
  return 'Web';
}

export function hasAcceptedCurrentCustomerLegal(
  record: CustomerLegalAcceptance | null | undefined,
  requiredTermsVersion: string = CURRENT_CUSTOMER_TERMS_VERSION,
  requiredPrivacyVersion: string = CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION
): boolean {
  if (!record) return false;
  return (
    record.termsAccepted === true &&
    record.privacyPolicyAccepted === true &&
    record.acceptanceStatus === 'accepted' &&
    record.termsVersion === requiredTermsVersion &&
    record.privacyPolicyVersion === requiredPrivacyVersion
  );
}

export function shouldRequireCustomerLegalGate(params: {
  uid: string | null | undefined;
  isAdmin: boolean;
  isRider: boolean;
  authModalOpen: boolean;
  acceptanceLoading: boolean;
  currentAcceptance: CustomerLegalAcceptance | null | undefined;
  optimisticAcceptedKey?: string | null;
  requiredTermsVersion?: string;
  requiredPrivacyVersion?: string;
}): boolean {
  const uid = String(params.uid || '').trim();
  if (!uid) return false;
  if (params.isAdmin || params.isRider) return false;
  if (params.authModalOpen) return false;

  const tVer = params.requiredTermsVersion || CURRENT_CUSTOMER_TERMS_VERSION;
  const pVer = params.requiredPrivacyVersion || CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION;
  const expectedKey = buildCustomerLegalAcceptanceId(uid, tVer, pVer);
  if (params.optimisticAcceptedKey && params.optimisticAcceptedKey === expectedKey) {
    return false;
  }

  if (params.acceptanceLoading) return false;
  return !hasAcceptedCurrentCustomerLegal(params.currentAcceptance, tVer, pVer);
}

export function isScrollAtLegalBottom(metrics: {
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  thresholdPx?: number;
}): boolean {
  const threshold = typeof metrics.thresholdPx === 'number' ? metrics.thresholdPx : 24;
  if (metrics.scrollHeight <= 0 || metrics.clientHeight <= 0) return false;
  return metrics.scrollTop + metrics.clientHeight >= metrics.scrollHeight - threshold;
}

export function canSubmitCustomerRegistration(params: {
  termsAccepted: boolean;
  isSubmitting?: boolean;
}): boolean {
  return params.termsAccepted === true && !params.isSubmitting;
}

export async function saveCustomerLegalAcceptance(params: {
  uid: string;
  termsVersion?: string;
  privacyPolicyVersion?: string;
  platform?: LegalAcceptancePlatform;
}): Promise<CustomerLegalAcceptance> {
  const uid = String(params.uid || '').trim();
  if (!uid) {
    throw new Error('Customer authentication is required before recording legal acceptance.');
  }
  const termsVersion = params.termsVersion || CURRENT_CUSTOMER_TERMS_VERSION;
  const privacyPolicyVersion =
    params.privacyPolicyVersion || CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION;
  const platform = params.platform || detectLegalAcceptancePlatform();
  const acceptanceId = buildCustomerLegalAcceptanceId(
    uid,
    termsVersion,
    privacyPolicyVersion
  );
  const path = `${CUSTOMER_LEGAL_COLLECTION}/${acceptanceId}`;

  const payload = {
    acceptanceId,
    customerUid: uid,
    termsAccepted: true,
    termsVersion,
    termsAcceptedAt: serverTimestamp(),
    privacyPolicyAccepted: true,
    privacyPolicyVersion,
    privacyPolicyAcceptedAt: serverTimestamp(),
    platform,
    acceptanceStatus: 'accepted' as const,
  };

  try {
    // Check if an identical version record already exists (records are immutable once created).
    const docRef = doc(db, CUSTOMER_LEGAL_COLLECTION, acceptanceId);
    const existingSnap = await getDoc(docRef).catch(() => null);
    if (existingSnap && existingSnap.exists()) {
      const existingData = existingSnap.data() as CustomerLegalAcceptance;
      if (hasAcceptedCurrentCustomerLegal(existingData, termsVersion, privacyPolicyVersion)) {
        return existingData;
      }
    }

    await setDoc(docRef, payload);
    const nowIso = new Date().toISOString();
    return {
      ...payload,
      termsAcceptedAt: nowIso,
      privacyPolicyAcceptedAt: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeToCustomerLegalAcceptance(
  uid: string,
  termsVersion: string = CURRENT_CUSTOMER_TERMS_VERSION,
  privacyPolicyVersion: string = CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
  onData: (record: CustomerLegalAcceptance | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const acceptanceId = buildCustomerLegalAcceptanceId(
    uid,
    termsVersion,
    privacyPolicyVersion
  );
  const path = `${CUSTOMER_LEGAL_COLLECTION}/${acceptanceId}`;
  const docRef = doc(db, CUSTOMER_LEGAL_COLLECTION, acceptanceId);

  return onSnapshot(
    docRef,
    (snap) => {
      if (!snap.exists()) {
        onData(null);
        return;
      }
      onData(snap.data() as CustomerLegalAcceptance);
    },
    (err) => {
      if (onError) {
        onError(err);
      } else {
        console.warn(`Failed to watch ${path}:`, err);
      }
    }
  );
}
