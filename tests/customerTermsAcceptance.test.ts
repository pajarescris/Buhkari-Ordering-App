import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildCustomerLegalAcceptanceId,
  canSubmitCustomerRegistration,
  CURRENT_CUSTOMER_PRIVACY_EFFECTIVE_DATE,
  CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
  CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE,
  CURRENT_CUSTOMER_TERMS_VERSION,
  CUSTOMER_PRIVACY_INTRO,
  CUSTOMER_PRIVACY_SECTIONS,
  CUSTOMER_SIGNUP_AGREEMENT_FULL_TEXT,
  CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE,
  CUSTOMER_SIGNUP_PRIVACY_LINK_TEXT,
  CUSTOMER_SIGNUP_TERMS_LINK_TEXT,
  CUSTOMER_TERMS_ACKNOWLEDGMENT,
  CUSTOMER_TERMS_AGREE_BUTTON_LABEL,
  CUSTOMER_TERMS_CHECKBOX_LABEL,
  CUSTOMER_TERMS_DECLINE_BUTTON_LABEL,
  CUSTOMER_TERMS_INTRO,
  CUSTOMER_TERMS_SECTIONS,
  CUSTOMER_TERMS_TAGLINE_SUBTITLE,
  CUSTOMER_TERMS_TAGLINE_TITLE,
  CUSTOMER_TERMS_TITLE,
  hasAcceptedCurrentCustomerLegal,
  isScrollAtLegalBottom,
  normalizeLegalVersionSegment,
  shouldRequireCustomerLegalGate,
} from '../src/lib/customerLegal';
import type { CustomerLegalAcceptance } from '../src/types';

test('Customer Terms & Conditions verbatim metadata, inline agreement copy, and tagline match spec', () => {
  assert.equal(CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE, 'December 27, 2026');
  assert.equal(CURRENT_CUSTOMER_PRIVACY_EFFECTIVE_DATE, 'December 27, 2026');
  assert.equal(CUSTOMER_TERMS_TITLE, 'CUSTOMER TERMS AND CONDITIONS');
  assert.equal(
    CUSTOMER_SIGNUP_AGREEMENT_FULL_TEXT,
    'I have read and agree to the Terms and Conditions and Privacy Policy.'
  );
  assert.equal(CUSTOMER_SIGNUP_TERMS_LINK_TEXT, 'Terms and Conditions');
  assert.equal(CUSTOMER_SIGNUP_PRIVACY_LINK_TEXT, 'Privacy Policy');
  assert.ok(CUSTOMER_SIGNUP_AGREEMENT_REQUIRED_MESSAGE.length > 0);
  assert.equal(
    CUSTOMER_TERMS_CHECKBOX_LABEL,
    'I have read, understood, and agree to the Bailen Food Hub Customer Terms and Conditions and Privacy Policy.'
  );
  assert.equal(CUSTOMER_TERMS_AGREE_BUTTON_LABEL, 'I AGREE & CONTINUE');
  assert.equal(CUSTOMER_TERMS_DECLINE_BUTTON_LABEL, 'DECLINE');
  assert.equal(CUSTOMER_TERMS_TAGLINE_TITLE, 'BAILEN FOOD HUB');
  assert.equal(
    CUSTOMER_TERMS_TAGLINE_SUBTITLE,
    'Your Local Marketplace. Your Community. Your Convenience.'
  );
  assert.equal(
    CUSTOMER_TERMS_ACKNOWLEDGMENT,
    'By registering or using Bailen Food Hub, you acknowledge that you have read, understood, and agreed to these Customer Terms and Conditions.'
  );
  assert.deepEqual(CUSTOMER_TERMS_INTRO, [
    'Welcome to Bailen Food Hub! By accessing, registering, or using the Bailen Food Hub mobile application, website, or services, you agree to comply with the following Terms and Conditions.',
    'Please read these terms carefully before using our platform.',
  ]);
});

test('Customer Terms & Conditions includes all 17 verbatim numbered headings in exact order', () => {
  const expectedHeadings = [
    '1. ABOUT BAILEN FOOD HUB',
    '2. CUSTOMER ACCOUNT REGISTRATION',
    '3. ORDER PLACEMENT',
    '4. ORDER CANCELLATION',
    '5. DELIVERY POLICY',
    '6. PAYMENT POLICY',
    '7. PRODUCT AVAILABILITY AND QUALITY',
    '8. REFUNDS AND ORDER COMPLAINTS',
    '9. CUSTOMER RESPONSIBILITIES',
    '10. PROMOTIONS AND DISCOUNT CODES',
    '11. LIVE RIDER TRACKING',
    '12. PRIVACY AND PERSONAL INFORMATION',
    '13. PLATFORM AVAILABILITY',
    '14. LIMITATION OF RESPONSIBILITY',
    '15. CHANGES TO THESE TERMS',
    '16. GOVERNING LAW',
    '17. CUSTOMER SUPPORT',
  ];

  assert.equal(CUSTOMER_TERMS_SECTIONS.length, 17);
  assert.deepEqual(
    CUSTOMER_TERMS_SECTIONS.map((s) => s.heading),
    expectedHeadings
  );
  for (let i = 0; i < CUSTOMER_TERMS_SECTIONS.length; i += 1) {
    const section = CUSTOMER_TERMS_SECTIONS[i];
    assert.equal(section.number, i + 1);
    assert.ok(section.blocks.length > 0, `Section ${section.heading} must have content blocks`);
  }
});

test('Dedicated RA 10173 Privacy Policy is distinct and complete', () => {
  assert.equal(CUSTOMER_PRIVACY_INTRO.length, 2);
  assert.ok(CUSTOMER_PRIVACY_INTRO.join(' ').includes('Republic Act No. 10173'));
  assert.equal(CUSTOMER_PRIVACY_SECTIONS.length, 8);
  for (const section of CUSTOMER_PRIVACY_SECTIONS) {
    assert.ok(section.blocks.length > 0, `Privacy section ${section.heading} must be non-empty`);
  }
  const combinedPrivacyText = JSON.stringify(CUSTOMER_PRIVACY_SECTIONS);
  assert.ok(combinedPrivacyText.includes('privacy@bailenfoodhub.ph'));
  assert.notEqual(
    JSON.stringify(CUSTOMER_PRIVACY_SECTIONS),
    JSON.stringify(CUSTOMER_TERMS_SECTIONS)
  );
});

test('canSubmitCustomerRegistration requires checked agreement and prevents double submission', () => {
  assert.equal(
    canSubmitCustomerRegistration({ termsAccepted: false, isSubmitting: false }),
    false
  );
  assert.equal(
    canSubmitCustomerRegistration({ termsAccepted: true, isSubmitting: false }),
    true
  );
  assert.equal(
    canSubmitCustomerRegistration({ termsAccepted: false, isSubmitting: true }),
    false
  );
  assert.equal(
    canSubmitCustomerRegistration({ termsAccepted: true, isSubmitting: true }),
    false
  );
});

test('buildCustomerLegalAcceptanceId generates deterministic version-scoped IDs matching Firestore prefix rules', () => {
  assert.equal(normalizeLegalVersionSegment('1.0'), '1_0');
  assert.equal(normalizeLegalVersionSegment('2.1-beta'), '2_1_beta');

  const idV1 = buildCustomerLegalAcceptanceId('custUid123', '1.0', '1.0');
  assert.equal(idV1, 'legal_custUid123_t1_0_p1_0');
  assert.ok(idV1.startsWith('legal_custUid123_t'));

  const idV2 = buildCustomerLegalAcceptanceId('custUid123', '2.0', '1.0');
  assert.equal(idV2, 'legal_custUid123_t2_0_p1_0');
  assert.notEqual(idV1, idV2);
});

test('isScrollAtLegalBottom accurately gates scroll-to-bottom completion', () => {
  assert.equal(
    isScrollAtLegalBottom({ scrollTop: 0, clientHeight: 400, scrollHeight: 1600 }),
    false
  );
  assert.equal(
    isScrollAtLegalBottom({ scrollTop: 1100, clientHeight: 400, scrollHeight: 1600 }),
    false
  );
  assert.equal(
    isScrollAtLegalBottom({ scrollTop: 1176, clientHeight: 400, scrollHeight: 1600 }),
    true
  );
  assert.equal(
    isScrollAtLegalBottom({ scrollTop: 1200, clientHeight: 400, scrollHeight: 1600 }),
    true
  );
  assert.equal(
    isScrollAtLegalBottom({ scrollTop: 0, clientHeight: 600, scrollHeight: 600 }),
    true
  );
  assert.equal(
    isScrollAtLegalBottom({ scrollTop: 0, clientHeight: 0, scrollHeight: 0 }),
    false
  );
});

test('hasAcceptedCurrentCustomerLegal and shouldRequireCustomerLegalGate enforce customer-only version updates without double prompting', () => {
  const validRecord: CustomerLegalAcceptance = {
    acceptanceId: 'legal_cust1_t1_0_p1_0',
    customerUid: 'cust1',
    termsAccepted: true,
    termsVersion: CURRENT_CUSTOMER_TERMS_VERSION,
    termsAcceptedAt: '2026-12-27T00:00:00.000Z',
    privacyPolicyAccepted: true,
    privacyPolicyVersion: CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
    privacyPolicyAcceptedAt: '2026-12-27T00:00:00.000Z',
    platform: 'Web',
    acceptanceStatus: 'accepted',
  };

  assert.equal(hasAcceptedCurrentCustomerLegal(validRecord), true);
  assert.equal(hasAcceptedCurrentCustomerLegal(null), false);
  assert.equal(hasAcceptedCurrentCustomerLegal({ ...validRecord, termsAccepted: false }), false);
  assert.equal(
    hasAcceptedCurrentCustomerLegal({ ...validRecord, privacyPolicyAccepted: false }),
    false
  );
  // New major version requires review & re-acceptance
  assert.equal(hasAcceptedCurrentCustomerLegal(validRecord, '2.0', '1.0'), false);
  assert.equal(hasAcceptedCurrentCustomerLegal(validRecord, '1.0', '2.0'), false);

  // Guest / unauthenticated: no blocking legal gate
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: null,
      isAdmin: false,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: false,
      currentAcceptance: null,
    }),
    false
  );

  // Admin & Rider are NEVER gated by customer terms gate
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'admin1',
      isAdmin: true,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: false,
      currentAcceptance: null,
    }),
    false
  );
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'rider1',
      isAdmin: false,
      isRider: true,
      authModalOpen: false,
      acceptanceLoading: false,
      currentAcceptance: null,
    }),
    false
  );

  // Existing signed-in customer without acceptance record IS prompted to review & accept
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'cust1',
      isAdmin: false,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: false,
      currentAcceptance: null,
    }),
    true
  );

  // Deferred while CustomerAuthModal is open or acceptance doc is still loading
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'cust1',
      isAdmin: false,
      isRider: false,
      authModalOpen: true,
      acceptanceLoading: false,
      currentAcceptance: null,
    }),
    false
  );
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'cust1',
      isAdmin: false,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: true,
      currentAcceptance: null,
    }),
    false
  );

  // Optimistic key prevents double-prompt race immediately after registration
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'cust1',
      isAdmin: false,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: true,
      currentAcceptance: null,
      optimisticAcceptedKey: 'legal_cust1_t1_0_p1_0',
    }),
    false
  );

  // Accepted current version clears the gate; bumped version re-triggers it
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'cust1',
      isAdmin: false,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: false,
      currentAcceptance: validRecord,
    }),
    false
  );
  assert.equal(
    shouldRequireCustomerLegalGate({
      uid: 'cust1',
      isAdmin: false,
      isRider: false,
      authModalOpen: false,
      acceptanceLoading: false,
      currentAcceptance: validRecord,
      requiredTermsVersion: '2.0',
    }),
    true
  );
});

test('Registration flow shows form immediately with inline unchecked agreement links, disabled button gating, clickable viewers, and immutable Firestore rules', () => {
  const root = process.cwd();
  const authModalSource = fs.readFileSync(
    path.join(root, 'src/components/CustomerAuthModal.tsx'),
    'utf8'
  );
  const termsModalSource = fs.readFileSync(
    path.join(root, 'src/components/CustomerTermsAcceptanceModal.tsx'),
    'utf8'
  );
  const privacyModalSource = fs.readFileSync(
    path.join(root, 'src/components/CustomerPrivacyPolicyModal.tsx'),
    'utf8'
  );
  const customerPortalSource = fs.readFileSync(
    path.join(root, 'src/components/CustomerPortal.tsx'),
    'utf8'
  );
  const rulesSource = fs.readFileSync(path.join(root, 'firestore.rules'), 'utf8');

  // 1. Opening Create Account immediately shows the registration form — NO forced Terms-first screen
  assert.equal(authModalSource.includes('isShowingTermsFirst'), false);
  assert.equal(authModalSource.includes('CustomerTermsDocumentPanel'), false);
  assert.ok(authModalSource.includes('id="signup-fullname-input"'));
  assert.ok(authModalSource.includes('id="signup-mobile-input"'));
  assert.ok(authModalSource.includes('id="signup-email-input"'));
  assert.ok(authModalSource.includes('id="signup-password-input"'));
  assert.ok(authModalSource.includes('id="signup-confirm-password-input"'));

  // 2. Agreement checkbox starts unchecked inside the registration form immediately before Create Account button
  assert.ok(authModalSource.includes('const [signupTermsAccepted, setSignupTermsAccepted] = useState(false);'));
  assert.ok(authModalSource.includes('id="signup-terms-checkbox"'));
  const checkboxIdx = authModalSource.indexOf('id="signup-terms-checkbox"');
  const submitBtnIdx = authModalSource.indexOf('<span>Create Account</span>');
  assert.ok(checkboxIdx > -1 && submitBtnIdx > checkboxIdx, 'Checkbox must appear inside form immediately before Create Account button');

  // 3. Clickable Terms and Conditions & Privacy Policy links open viewers without modifying checkbox state
  assert.ok(authModalSource.includes('setShowTermsModal(true)'));
  assert.ok(authModalSource.includes('setShowPrivacyModal(true)'));
  assert.ok(authModalSource.includes('<CustomerTermsAcceptanceModal'));
  assert.ok(authModalSource.includes('mode="readonly"'));
  assert.ok(authModalSource.includes('closeLabel="Back to Registration"'));
  assert.ok(authModalSource.includes('<CustomerPrivacyPolicyModal'));
  assert.ok(termsModalSource.includes('{closeLabel}'));
  assert.ok(privacyModalSource.includes('{closeLabel}'));

  // 4. Create Account button is disabled unless checkbox is checked; bypass attempts and double clicks are blocked
  assert.ok(authModalSource.includes('disabled={submitting || signingInGoogle || !signupTermsAccepted}'));
  assert.ok(authModalSource.includes('canSubmitCustomerRegistration({ termsAccepted: signupTermsAccepted'));
  assert.ok(authModalSource.includes("if (mode === 'signup' && !signupTermsAccepted) {"));
  assert.ok(authModalSource.includes('signupSubmittingRef.current'));
  assert.ok(authModalSource.includes('googleSubmittingRef.current'));

  // 5. Account tab & portal legal links + version-update gate preserved cleanly
  assert.ok(customerPortalSource.includes('showCustomerLegalGate'));
  assert.ok(customerPortalSource.includes('subscribeToCustomerLegalAcceptance'));

  // 6. Immutable Firestore rules for customerLegalAcceptances
  assert.ok(rulesSource.includes('match /customerLegalAcceptances/{acceptanceId}'));
  assert.ok(rulesSource.includes('allow update, delete: if false;'));
  assert.ok(rulesSource.includes("incoming().acceptanceStatus == 'accepted'"));
});
