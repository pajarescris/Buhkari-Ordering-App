import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { app } from './firebase';
import { apiRequest } from './api';

export interface ForegroundPushPayload {
  title: string;
  body: string;
  dedupeKey: string;
  actionTarget: 'orders' | 'messages' | 'promotions' | 'account' | 'menu';
  notificationType: 'order' | 'message' | 'promotion' | 'account';
  relatedOrderId?: string;
  relatedPromotionId?: string;
}

export interface PushSetupResult {
  status: 'enabled' | 'denied' | 'unsupported' | 'vapid_missing' | 'error';
  token?: string;
  platform: 'web' | 'android';
  message: string;
}

// Client-side deduplication cache so foreground & Firestore listeners never double-alert
const seenAlertKeys = new Set<string>();
const MAX_SEEN_KEYS = 200;

export function markAlertSeen(key: string): boolean {
  if (!key) return false;
  if (seenAlertKeys.has(key)) return true;
  seenAlertKeys.add(key);
  if (seenAlertKeys.size > MAX_SEEN_KEYS) {
    const first = seenAlertKeys.values().next().value;
    if (first) seenAlertKeys.delete(first);
  }
  return false;
}

interface CapacitorPushPlugin {
  requestPermissions: () => Promise<{ receive: string }>;
  register: () => Promise<void>;
  addListener: (
    event: string,
    cb: (payload: Record<string, unknown>) => void
  ) => Promise<{ remove: () => Promise<void> }>;
}

function getCapacitorPushPlugin(): CapacitorPushPlugin | null {
  const win = window as unknown as {
    Capacitor?: {
      isNativePlatform?: () => boolean;
      Plugins?: { PushNotifications?: CapacitorPushPlugin };
    };
  };
  if (win.Capacitor?.isNativePlatform?.() && win.Capacitor.Plugins?.PushNotifications) {
    return win.Capacitor.Plugins.PushNotifications;
  }
  return null;
}

export function getNotificationPermissionState(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (getCapacitorPushPlugin()) return 'default';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function registerDeviceForPush(
  role: 'customer' | 'admin' | 'rider'
): Promise<PushSetupResult> {
  // 1. Native Android Capacitor PushNotifications bridge
  const capPush = getCapacitorPushPlugin();
  if (capPush) {
    try {
      const perm = await capPush.requestPermissions();
      if (perm.receive !== 'granted') {
        return {
          status: 'denied',
          platform: 'android',
          message: 'Android notification permission was declined. Enable it in App Settings anytime.',
        };
      }

      const tokenPromise = new Promise<string>((resolve, reject) => {
        const timeout = window.setTimeout(
          () => reject(new Error('Timed out waiting for Android FCM registration token.')),
          12000
        );
        void capPush.addListener('registration', (data) => {
          window.clearTimeout(timeout);
          resolve(String(data.value || ''));
        });
        void capPush.addListener('registrationError', (err) => {
          window.clearTimeout(timeout);
          reject(new Error(String(err.error || 'Android push registration failed')));
        });
      });

      await capPush.register();
      const token = await tokenPromise;
      if (token) {
        await apiRequest('/api/push/token', {
          method: 'POST',
          requireAuth: true,
          body: { token, role, platform: 'android' },
        });
        return {
          status: 'enabled',
          token,
          platform: 'android',
          message: 'Android push notifications are active on this device.',
        };
      }
      return {
        status: 'error',
        platform: 'android',
        message: 'Could not retrieve Android push token.',
      };
    } catch (err) {
      return {
        status: 'error',
        platform: 'android',
        message: err instanceof Error ? err.message : 'Android push setup failed.',
      };
    }
  }

  // 2. Web / Android Chrome PWA Push via Firebase Cloud Messaging
  if (typeof window === 'undefined' || !('Notification' in window) || !('serviceWorker' in navigator)) {
    return {
      status: 'unsupported',
      platform: 'web',
      message: 'This browser does not support background push notifications. In-app real-time alerts remain active.',
    };
  }

  const supported = await isSupported().catch(() => false);
  if (!supported) {
    return {
      status: 'unsupported',
      platform: 'web',
      message: 'Background push messaging is unavailable in this browser context. In-app real-time alerts remain active.',
    };
  }

  try {
    const permission =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();

    if (permission !== 'granted') {
      return {
        status: 'denied',
        platform: 'web',
        message: 'Browser notification permission is blocked. You can still see all alerts inside the app.',
      };
    }

    const swRegistration = await navigator.serviceWorker.register('/firebase-messaging-sw.js');
    const vapidKey = (import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined)?.trim();

    if (!vapidKey) {
      return {
        status: 'vapid_missing',
        platform: 'web',
        message:
          'Permission granted for in-app alerts. Add VITE_FIREBASE_VAPID_KEY to enable background web push tokens.',
      };
    }

    const messaging = getMessaging(app);
    const token = await getToken(messaging, {
      vapidKey,
      serviceWorkerRegistration: swRegistration,
    });

    if (!token) {
      return {
        status: 'error',
        platform: 'web',
        message: 'Unable to obtain an FCM token from this browser.',
      };
    }

    await apiRequest('/api/push/token', {
      method: 'POST',
      requireAuth: true,
      body: { token, role, platform: 'web' },
    });

    return {
      status: 'enabled',
      token,
      platform: 'web',
      message: 'Push notifications are enabled on this device.',
    };
  } catch (err) {
    return {
      status: 'error',
      platform: 'web',
      message: err instanceof Error ? err.message : 'Could not enable push notifications.',
    };
  }
}

export function subscribeToForegroundPush(
  onReceive: (payload: ForegroundPushPayload) => void,
  onNavigate?: (target: { tab: string; orderId?: string; promotionId?: string }) => void
): () => void {
  let unsubFcm: (() => void) | null = null;
  let active = true;

  // Listen to Service Worker click navigation messages
  const handleSwMessage = (event: MessageEvent) => {
    const data = event.data as
      | { type?: string; tab?: string; orderId?: string; promotionId?: string }
      | undefined;
    if (data?.type === 'BUHKARI_NOTIFICATION_NAVIGATE' && data.tab && onNavigate) {
      onNavigate({
        tab: data.tab,
        orderId: data.orderId,
        promotionId: data.promotionId,
      });
    }
  };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
  }

  // Subscribe to Firebase Messaging foreground messages
  void isSupported()
    .then((supported) => {
      if (!supported || !active) return;
      const messaging = getMessaging(app);
      unsubFcm = onMessage(messaging, (msg) => {
        const data = msg.data || {};
        const dedupeKey = data.dedupeKey || `fcm_${Date.now()}`;
        if (markAlertSeen(dedupeKey)) return;

        const title = msg.notification?.title || data.title || 'BUHKARI HOUSE';
        const body = msg.notification?.body || data.body || '';
        const actionTarget = (data.actionTarget || 'notifications') as ForegroundPushPayload['actionTarget'];
        const notificationType = (data.notificationType || 'account') as ForegroundPushPayload['notificationType'];

        onReceive({
          title,
          body,
          dedupeKey,
          actionTarget,
          notificationType,
          relatedOrderId: data.relatedOrderId || undefined,
          relatedPromotionId: data.relatedPromotionId || undefined,
        });
      });
    })
    .catch(() => {
      // Unsupported context — real-time Firestore listeners still drive foreground alerts
    });

  return () => {
    active = false;
    if (unsubFcm) unsubFcm();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    }
  };
}
