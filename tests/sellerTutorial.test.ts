import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  SELLER_TUTORIAL_COMPLETION,
  SELLER_TUTORIAL_STEPS,
  SELLER_TUTORIAL_VERSION,
  SELLER_TUTORIAL_WELCOME,
  buildTutorialProgressUpdatePayload,
  clampTutorialStepIndex,
  clampTutorialStepNumber,
  getResumeStepIndex,
  getTutorialTargetSelector,
  shouldAutoStartSellerTutorial,
} from '../src/lib/sellerTutorial';
import { normalizeFirestoreStore } from '../src/lib/marketplace';

test('First Login Welcome Screen copy and CTA match exact specification', () => {
  assert.equal(SELLER_TUTORIAL_WELCOME.title, 'Welcome to Bailen Food Hub!');
  assert.equal(
    SELLER_TUTORIAL_WELCOME.message,
    "Congratulations! Your store is now approved. Let's take a quick tour of your Seller Dashboard so you can start managing your business."
  );
  assert.equal(SELLER_TUTORIAL_WELCOME.ctaLabel, 'START SELLER TUTORIAL');
});

test('Completion Screen title, message, required checkbox, and CTA match exact specification', () => {
  assert.equal(SELLER_TUTORIAL_COMPLETION.title, "You're Ready to Manage Your Store!");
  assert.equal(
    SELLER_TUTORIAL_COMPLETION.message,
    'You have successfully completed the Bailen Food Hub Seller Dashboard Tutorial. Start managing your store, accepting orders, and growing your business!'
  );
  assert.equal(
    SELLER_TUTORIAL_COMPLETION.checkboxLabel,
    'I have read and understood the Seller Dashboard Tutorial.'
  );
  assert.equal(SELLER_TUTORIAL_COMPLETION.ctaLabel, 'COMPLETE TUTORIAL');
});

test('All 9 Seller Dashboard tutorial steps match required titles, order, and descriptions', () => {
  assert.equal(SELLER_TUTORIAL_STEPS.length, 9);

  const expected = [
    {
      stepNumber: 1,
      id: 'orders',
      title: 'ORDERS',
      description:
        'View and manage all incoming customer orders. Confirm orders, prepare products, and update order status.',
    },
    {
      stepNumber: 2,
      id: 'menu',
      title: 'FOOD MENU',
      description:
        'Add, edit, delete, and manage the products you want to sell in the customer application. Upload product photos, descriptions, and prices.',
    },
    {
      stepNumber: 3,
      id: 'featured',
      title: 'FEATURED MENU',
      description:
        'Promote your selected dishes so customers can easily discover them. Every eligible seller receives one free featured dish. Additional featured dishes may require Top-up Balance.',
    },
    {
      stepNumber: 4,
      id: 'promotions',
      title: 'PROMOTIONS',
      description:
        'Create discounts, special offers, and free shipping promotions for your store.',
    },
    {
      stepNumber: 5,
      id: 'messages',
      title: 'MESSAGE',
      description: 'Receive and respond to customer questions and inquiries.',
    },
    {
      stepNumber: 6,
      id: 'wallet',
      title: 'WALLET',
      description:
        'View your store earnings, available withdrawal balance, pending COD, and Top-up Balance. Request withdrawals and use eligible top-up funds for paid features.',
    },
    {
      stepNumber: 7,
      id: 'sales',
      title: 'SALES',
      description: 'Monitor your daily, weekly, and monthly sales reports.',
    },
    {
      stepNumber: 8,
      id: 'store',
      title: 'STORE PROFILE',
      description:
        'Customize your store by updating your logo, cover photo, store name, description, and other store information.',
    },
    {
      stepNumber: 9,
      id: 'inbox',
      title: 'ALERTS',
      description:
        'Receive notifications about incoming orders, order status changes, rider updates, and other important store activities.',
    },
  ];

  for (let i = 0; i < expected.length; i += 1) {
    assert.equal(SELLER_TUTORIAL_STEPS[i].stepNumber, expected[i].stepNumber);
    assert.equal(SELLER_TUTORIAL_STEPS[i].id, expected[i].id);
    assert.equal(SELLER_TUTORIAL_STEPS[i].title, expected[i].title);
    assert.equal(SELLER_TUTORIAL_STEPS[i].description, expected[i].description);
    assert.ok(SELLER_TUTORIAL_STEPS[i].tagalogTip.length > 10);
  }
});

test('Auto-start runs only for approved active stores that have not completed tutorial and were not skipped in session', () => {
  assert.equal(
    shouldAutoStartSellerTutorial(
      { approvalStatus: 'APPROVED', isActive: true, tutorialCompleted: false },
      false
    ),
    true
  );
  assert.equal(
    shouldAutoStartSellerTutorial(
      { approvalStatus: 'APPROVED', isActive: true, tutorialCompleted: undefined },
      false
    ),
    true
  );
  // Already completed -> never auto-shows again
  assert.equal(
    shouldAutoStartSellerTutorial(
      { approvalStatus: 'APPROVED', isActive: true, tutorialCompleted: true },
      false
    ),
    false
  );
  // Skipped in current session -> does not nag repeatedly
  assert.equal(
    shouldAutoStartSellerTutorial(
      { approvalStatus: 'APPROVED', isActive: true, tutorialCompleted: false },
      true
    ),
    false
  );
  // Pending / Suspended / Inactive / Null stores -> never auto-shows
  assert.equal(
    shouldAutoStartSellerTutorial(
      { approvalStatus: 'PENDING', isActive: false, tutorialCompleted: false },
      false
    ),
    false
  );
  assert.equal(
    shouldAutoStartSellerTutorial(
      { approvalStatus: 'APPROVED', isActive: false, tutorialCompleted: false },
      false
    ),
    false
  );
  assert.equal(shouldAutoStartSellerTutorial(null, false), false);
});

test('Step clamping and skip/resume progress calculations stay within valid 1..9 bounds', () => {
  assert.equal(clampTutorialStepIndex(-5), 0);
  assert.equal(clampTutorialStepIndex(0), 0);
  assert.equal(clampTutorialStepIndex(8), 8);
  assert.equal(clampTutorialStepIndex(99), 8);

  assert.equal(clampTutorialStepNumber(-2), 0);
  assert.equal(clampTutorialStepNumber(5), 5);
  assert.equal(clampTutorialStepNumber(42), 9);

  assert.equal(getResumeStepIndex({ tutorialCompleted: false, tutorialLastStep: 0 }), 0);
  assert.equal(getResumeStepIndex({ tutorialCompleted: false, tutorialLastStep: 4 }), 3);
  assert.equal(getResumeStepIndex({ tutorialCompleted: true, tutorialLastStep: 4 }), 0);
});

test('buildTutorialProgressUpdatePayload persists version, step, completion timestamp, and prevents regression', () => {
  const fixedTs = { seconds: 1700000000, nanoseconds: 0 };

  const inProgressPayload = buildTutorialProgressUpdatePayload({
    store: { tutorialCompleted: false },
    lastStepNumber: 3,
    completed: false,
    timestampValue: fixedTs,
  });
  assert.equal(inProgressPayload.tutorialCompleted, false);
  assert.equal(inProgressPayload.tutorialLastStep, 3);
  assert.equal(inProgressPayload.tutorialVersion, SELLER_TUTORIAL_VERSION);
  assert.equal(inProgressPayload.updatedAt, fixedTs);
  assert.equal('tutorialCompletedAt' in inProgressPayload, false);

  const completionPayload = buildTutorialProgressUpdatePayload({
    store: { tutorialCompleted: false },
    lastStepNumber: 9,
    completed: true,
    timestampValue: fixedTs,
  });
  assert.equal(completionPayload.tutorialCompleted, true);
  assert.equal(completionPayload.tutorialCompletedAt, fixedTs);
  assert.equal(completionPayload.tutorialLastStep, 9);
  assert.equal(completionPayload.tutorialVersion, SELLER_TUTORIAL_VERSION);

  // Replay after already completed never resets tutorialCompleted back to false or overwrites original completion timestamp
  const replayPayload = buildTutorialProgressUpdatePayload({
    store: { tutorialCompleted: true },
    lastStepNumber: 2,
    completed: false,
    timestampValue: fixedTs,
  });
  assert.equal(replayPayload.tutorialCompleted, true);
  assert.equal('tutorialCompletedAt' in replayPayload, false);
});

test('normalizeFirestoreStore handles legacy stores without tutorial fields and completed stores cleanly', () => {
  const legacyStore = normalizeFirestoreStore('store_legacy', {
    ownerUid: 'seller_1',
    name: 'Legacy Carinderia',
    approvalStatus: 'APPROVED',
    isActive: true,
  });
  assert.equal(legacyStore.tutorialCompleted, false);
  assert.equal(legacyStore.tutorialCompletedAt, null);
  assert.equal(legacyStore.tutorialVersion, '');
  assert.equal(legacyStore.tutorialLastStep, 0);

  const completedStore = normalizeFirestoreStore('store_new', {
    ownerUid: 'seller_2',
    name: 'Bailen Grill',
    approvalStatus: 'APPROVED',
    isActive: true,
    tutorialCompleted: true,
    tutorialVersion: '1.0',
    tutorialLastStep: 9,
  });
  assert.equal(completedStore.tutorialCompleted, true);
  assert.equal(completedStore.tutorialVersion, '1.0');
  assert.equal(completedStore.tutorialLastStep, 9);
});

test('SellerDashboard attaches data-tutorial-target attributes to all 9 tabs and provides Seller Tutorial Help triggers', () => {
  const dashboardSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/SellerDashboard.tsx'),
    'utf8'
  );

  assert.ok(dashboardSrc.includes('data-tutorial-target={`seller-tab-${key}`}'));
  assert.ok(dashboardSrc.includes('Seller Tutorial'));
  assert.ok(dashboardSrc.includes('<SellerOnboardingTutorial'));

  for (const step of SELLER_TUTORIAL_STEPS) {
    assert.equal(getTutorialTargetSelector(step.id), `[data-tutorial-target="seller-tab-${step.id}"]`);
  }
});

test('Firestore rules and blueprint strictly guard seller tutorial progress updates for store owners only', () => {
  const rulesSrc = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const blueprintSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'firebase-blueprint.json'),
    'utf8'
  );

  assert.ok(rulesSrc.includes("'tutorialCompleted', 'tutorialCompletedAt', 'tutorialVersion', 'tutorialLastStep'"));
  assert.ok(rulesSrc.includes("existing().ownerUid == request.auth.uid"));
  assert.ok(rulesSrc.includes("!existing().get('tutorialCompleted', false)"));
  assert.ok(blueprintSrc.includes('"tutorialCompleted"'));
  assert.ok(blueprintSrc.includes('"tutorialCompletedAt"'));
  assert.ok(blueprintSrc.includes('"tutorialVersion"'));
  assert.ok(blueprintSrc.includes('"tutorialLastStep"'));
});
