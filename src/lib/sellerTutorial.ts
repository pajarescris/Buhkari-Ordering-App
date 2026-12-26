import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import type { MarketplaceStore } from '../types';

export const SELLER_TUTORIAL_VERSION = '1.0';

export type SellerTutorialTabKey =
  | 'orders'
  | 'menu'
  | 'featured'
  | 'promotions'
  | 'messages'
  | 'wallet'
  | 'sales'
  | 'store'
  | 'inbox';

export type SellerTutorialPhase = 'welcome' | 'tour' | 'completed';

export interface SellerTutorialStep {
  stepNumber: number;
  id: SellerTutorialTabKey;
  title: string;
  description: string;
  tagalogTip: string;
}

export const SELLER_TUTORIAL_WELCOME = {
  title: 'Welcome to Bailen Food Hub!',
  message:
    "Congratulations! Your store is now approved. Let's take a quick tour of your Seller Dashboard so you can start managing your business.",
  ctaLabel: 'START SELLER TUTORIAL',
} as const;

export const SELLER_TUTORIAL_COMPLETION = {
  title: "You're Ready to Manage Your Store!",
  message:
    'You have successfully completed the Bailen Food Hub Seller Dashboard Tutorial. Start managing your store, accepting orders, and growing your business!',
  checkboxLabel: 'I have read and understood the Seller Dashboard Tutorial.',
  ctaLabel: 'COMPLETE TUTORIAL',
} as const;

export const SELLER_TUTORIAL_STEPS: readonly SellerTutorialStep[] = [
  {
    stepNumber: 1,
    id: 'orders',
    title: 'ORDERS',
    description:
      'View and manage all incoming customer orders. Confirm orders, prepare products, and update order status.',
    tagalogTip:
      'Gabay: Dito makikita ang bagong orders. I-confirm, i-prepare, at i-mark bilang Ready to Pickup kapag handa na para sa rider.',
  },
  {
    stepNumber: 2,
    id: 'menu',
    title: 'FOOD MENU',
    description:
      'Add, edit, delete, and manage the products you want to sell in the customer application. Upload product photos, descriptions, and prices.',
    tagalogTip:
      'Gabay: Dito ka magdadagdag at mag-e-edit ng mga ulam o paninda, presyo, litrato, at Sold Out status.',
  },
  {
    stepNumber: 3,
    id: 'featured',
    title: 'FEATURED MENU',
    description:
      'Promote your selected dishes so customers can easily discover them. Every eligible seller receives one free featured dish. Additional featured dishes may require Top-up Balance.',
    tagalogTip:
      'Gabay: I-highlight ang best-seller dishes mo para mas mabilis makita ng mga customer (may 1 free featured dish bawat eligible store).',
  },
  {
    stepNumber: 4,
    id: 'promotions',
    title: 'PROMOTIONS',
    description:
      'Create discounts, special offers, and free shipping promotions for your store.',
    tagalogTip:
      'Gabay: Gumawa ng store promos o free delivery offers para mas maraming umorder sa tindahan mo.',
  },
  {
    stepNumber: 5,
    id: 'messages',
    title: 'MESSAGE',
    description: 'Receive and respond to customer questions and inquiries.',
    tagalogTip:
      'Gabay: Dito makakausap ang mga customer tungkol sa kanilang order o tanong, pati direct messages mula sa Admin.',
  },
  {
    stepNumber: 6,
    id: 'wallet',
    title: 'WALLET',
    description:
      'View your store earnings, available withdrawal balance, pending COD, and Top-up Balance. Request withdrawals and use eligible top-up funds for paid features.',
    tagalogTip:
      'Gabay: Tingnan ang kita ng store, pending COD, Top-up Balance, at mag-request ng payout/withdrawal.',
  },
  {
    stepNumber: 7,
    id: 'sales',
    title: 'SALES',
    description: 'Monitor your daily, weekly, and monthly sales reports.',
    tagalogTip:
      'Gabay: Subaybayan ang arawang, lingguhang, at buwanang benta at pinakamabentang pagkain ng store mo.',
  },
  {
    stepNumber: 8,
    id: 'store',
    title: 'STORE PROFILE',
    description:
      'Customize your store by updating your logo, cover photo, store name, description, and other store information.',
    tagalogTip:
      'Gabay: I-update dito ang logo, cover photo, oras ng tindahan, Open/Closed schedule, at iba pang detalye.',
  },
  {
    stepNumber: 9,
    id: 'inbox',
    title: 'ALERTS',
    description:
      'Receive notifications about incoming orders, order status changes, rider updates, and other important store activities.',
    tagalogTip:
      'Gabay: Huwag palampasin ang real-time alerts tungkol sa bagong orders, status updates, at rider announcements.',
  },
] as const;

export function getTutorialTargetSelector(tab: SellerTutorialTabKey): string {
  return `[data-tutorial-target="seller-tab-${tab}"]`;
}

export function clampTutorialStepIndex(stepIndex: number): number {
  if (!Number.isFinite(stepIndex)) return 0;
  return Math.max(0, Math.min(SELLER_TUTORIAL_STEPS.length - 1, Math.trunc(stepIndex)));
}

export function clampTutorialStepNumber(stepNumber: number): number {
  if (!Number.isFinite(stepNumber)) return 0;
  return Math.max(0, Math.min(SELLER_TUTORIAL_STEPS.length, Math.trunc(stepNumber)));
}

export function shouldAutoStartSellerTutorial(
  store: Pick<MarketplaceStore, 'approvalStatus' | 'isActive' | 'tutorialCompleted'> | null | undefined,
  skippedForSession: boolean
): boolean {
  if (!store) return false;
  if (store.approvalStatus !== 'APPROVED' || !store.isActive) return false;
  if (store.tutorialCompleted === true) return false;
  if (skippedForSession) return false;
  return true;
}

export function getResumeStepIndex(
  store: Pick<MarketplaceStore, 'tutorialCompleted' | 'tutorialLastStep'> | null | undefined
): number {
  if (!store || store.tutorialCompleted === true) return 0;
  const lastStep = clampTutorialStepNumber(store.tutorialLastStep ?? 0);
  if (lastStep <= 0) return 0;
  return clampTutorialStepIndex(lastStep - 1);
}

export function buildTutorialProgressUpdatePayload(params: {
  store: Pick<MarketplaceStore, 'tutorialCompleted'>;
  lastStepNumber: number;
  completed?: boolean;
  timestampValue?: unknown;
}): Record<string, unknown> {
  const alreadyCompleted = params.store.tutorialCompleted === true;
  const nextCompleted = alreadyCompleted || params.completed === true;
  const ts = params.timestampValue ?? serverTimestamp();

  const payload: Record<string, unknown> = {
    tutorialLastStep: clampTutorialStepNumber(params.lastStepNumber),
    tutorialVersion: SELLER_TUTORIAL_VERSION,
    updatedAt: ts,
  };

  if (nextCompleted) {
    payload.tutorialCompleted = true;
    if (!alreadyCompleted) {
      payload.tutorialCompletedAt = ts;
    }
  } else {
    payload.tutorialCompleted = false;
  }

  return payload;
}

export async function saveSellerTutorialProgress(params: {
  store: MarketplaceStore;
  lastStepNumber: number;
}): Promise<void> {
  const { store, lastStepNumber } = params;
  if (!store.storeId) return;

  const payload = buildTutorialProgressUpdatePayload({
    store,
    lastStepNumber,
    completed: false,
  });

  try {
    await updateDoc(doc(db, 'stores', store.storeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }
}

export async function completeSellerTutorial(store: MarketplaceStore): Promise<void> {
  if (!store.storeId) {
    throw new Error('Store record is missing. Please reload your Seller Dashboard.');
  }

  const payload = buildTutorialProgressUpdatePayload({
    store,
    lastStepNumber: SELLER_TUTORIAL_STEPS.length,
    completed: true,
  });

  try {
    await updateDoc(doc(db, 'stores', store.storeId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }
}
