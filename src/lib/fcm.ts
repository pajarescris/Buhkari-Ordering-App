import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { PushNotifications } from '@capacitor/push-notifications';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported, onMessage } from 'firebase/messaging';
import { apiRequest, isNativeBundledApp } from './api';
import { app, auth, db, emailToId } from './firebase';
import { saveAdminFcmTokenToFirestore } from './adminNotifications';

export const ANDROID_NOTIFICATION_CHANNEL_ID = 'buhkari_updates';
export const ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID = 'buhkari_admin_notifications';

export interface ForegroundPushPayload {
  title: string;
  body: string;
  dedupeKey: string;
  actionTarget:
    | 'orders'
    | 'messages'
    | 'promotions'
    | 'account'
    | 'menu'
    | 'notifications'
    | 'seller'
    | 'seller_messages'
    | 'store_registration'
    | 'withdrawal_request'
    | 'cash_in_verification'
    | 'customer_conversation'
    | 'seller_conversation'
    | 'dispatch'
    | 'rider_dispatch';
  notificationType: 'order' | 'message' | 'promotion' | 'account' | 'customer_message' | 'seller_message';
  category?: string;
  subTab?: string;
  relatedOrderId?: string;
  relatedPromotionId?: string;
  customerId?: string;
  notificationId?: string;
  conversationId?: string;
  storeId?: string;
  applicationId?: string;
  requestId?: string;
  referenceNumber?: string;
  sellerUid?: string;
  portal?: 'customer' | 'seller' | 'admin' | 'rider';
}

export interface PushSetupResult {
  status: 'enabled' | 'denied' | 'unsupported' | 'vapid_missing' | 'error';
  token?: string;
  platform: 'web' | 'android';
  message: string;
}

export interface NativeDeviceNotificationInput {
  title: string;
  body: string;
  dedupeKey?: string;
  actionTarget?:
    | 'orders'
    | 'messages'
    | 'promotions'
    | 'account'
    | 'menu'
    | 'notifications'
    | 'seller'
    | 'seller_messages'
    | 'store_registration'
    | 'withdrawal_request'
    | 'cash_in_verification'
    | 'customer_conversation'
    | 'seller_conversation'
    | 'dispatch'
    | 'rider_dispatch';
  subTab?: string;
  category?: string;
  relatedOrderId?: string;
  relatedPromotionId?: string;
  customerId?: string;
  notificationId?: string;
  conversationId?: string;
  storeId?: string;
  applicationId?: string;
  requestId?: string;
  referenceNumber?: string;
  sellerUid?: string;
  portal?: 'customer' | 'seller' | 'admin' | 'rider';
  channelId?: string;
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

let androidChannelReady = false;
let adminAndroidChannelReady = false;
let nativeNotificationSeq = Math.floor(Date.now() % 100000);

function isNativeAndroidApp(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function isAndroidFcmBundled(): boolean {
  return String(import.meta.env.VITE_ANDROID_FCM_ENABLED || '').toLowerCase() === 'true';
}

async function ensureAndroidNotificationChannel(isAdminChannel = false): Promise<void> {
  if (!isNativeAndroidApp()) return;
  if (isAdminChannel && adminAndroidChannelReady) return;
  if (!isAdminChannel && androidChannelReady) return;
  try {
    if (isAdminChannel) {
      await LocalNotifications.createChannel({
        id: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
        name: 'Bailen Food Hub Admin Notifications',
        description:
          'Real-time alerts for new orders, order status updates, rider delivery progress, and customer messages',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
      });
      adminAndroidChannelReady = true;
    } else {
      await LocalNotifications.createChannel({
        id: ANDROID_NOTIFICATION_CHANNEL_ID,
        name: 'Bailen Food Hub Alerts',
        description: 'Live delivery order updates, restaurant messages, and promotions',
        importance: 5,
        visibility: 1,
        vibration: true,
        lights: true,
      });
      androidChannelReady = true;
    }
  } catch {
    // Channel creation is Android 8+ only and safe to ignore on unsupported devices
  }
}

function hashFcmTokenShort(token: string): string {
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function getCustomerDeviceLabel(platform: 'android' | 'web'): string {
  if (typeof navigator === 'undefined') {
    return platform === 'android' ? 'Customer Android App' : 'Customer Web Browser';
  }
  const ua = navigator.userAgent || '';
  if (platform === 'android') {
    const match = ua.match(/Android\s[\d.]+;\s*([^;)]+)/i);
    const model = match?.[1]?.trim();
    return (model ? `Android (${model})` : 'Customer Android App').slice(0, 120);
  }
  return (ua.includes('Mobile') ? 'Mobile Web Browser' : 'Desktop Web Browser').slice(0, 120);
}

export async function saveCustomerFcmTokenToFirestore(params: {
  token: string;
  platform: 'android' | 'web';
  appPackage?: string;
}): Promise<boolean> {
  const uid = auth.currentUser?.uid;
  const cleanToken = String(params.token || '').trim().slice(0, 512);
  if (!uid || cleanToken.length < 20) return false;

  const safeUid = uid.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const tokenId = `cust_${safeUid}_${params.platform}_${hashFcmTokenShort(cleanToken)}`.slice(0, 128);
  const ref = doc(db, 'customer_fcm_tokens', tokenId);
  const appPackage = String(
    params.appPackage || (params.platform === 'android' ? 'com.buhkarihouse.delivery' : 'web')
  )
    .trim()
    .slice(0, 120);
  const deviceLabel = getCustomerDeviceLabel(params.platform);

  try {
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) {
      await updateDoc(ref, {
        token: cleanToken,
        platform: params.platform,
        deviceLabel,
        appPackage,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        tokenId,
        customerId: uid,
        token: cleanToken,
        platform: params.platform,
        deviceLabel,
        appPackage,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    console.warn('Customer FCM token save note:', err);
    return false;
  }
}

export async function saveRiderFcmTokenToFirestore(params: {
  token: string;
  platform: 'android' | 'web';
  appPackage?: string;
}): Promise<boolean> {
  const currentUser = auth.currentUser;
  const cleanToken = String(params.token || '').trim().slice(0, 512);
  if (!currentUser?.uid || !currentUser.email || cleanToken.length < 20) return false;

  const riderDocId = emailToId(currentUser.email);
  const safeRiderId = riderDocId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 64);
  const tokenId = `rdr_${safeRiderId}_${params.platform}_${hashFcmTokenShort(cleanToken)}`.slice(0, 128);
  const ref = doc(db, 'rider_fcm_tokens', tokenId);
  const appPackage = String(
    params.appPackage || (params.platform === 'android' ? 'com.buhkarihouse.rider' : 'web')
  )
    .trim()
    .slice(0, 120);
  const deviceLabel = getCustomerDeviceLabel(params.platform).replace('Customer', 'Rider');

  try {
    const snap = await getDoc(ref).catch(() => null);
    if (snap?.exists()) {
      await updateDoc(ref, {
        token: cleanToken,
        platform: params.platform,
        deviceLabel,
        appPackage,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        tokenId,
        riderDocId,
        riderAuthUid: currentUser.uid,
        token: cleanToken,
        platform: params.platform,
        deviceLabel,
        appPackage,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return true;
  } catch (err) {
    console.warn('Rider FCM token save note:', err);
    return false;
  }
}

async function persistPushRegistrationToFirestore(params: {
  platform: 'android' | 'web';
  token?: string;
  pushEnabled: boolean;
}): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    const ref = doc(db, 'CUSTOMER_NOTIFICATION_SETTINGS', uid);
    const snap = await getDoc(ref).catch(() => null);
    const existing = snap?.exists() ? (snap.data() as Record<string, unknown>) : {};
    const payload: Record<string, unknown> = {
      customerId: uid,
      orderNotifications: existing.orderNotifications !== false,
      messageNotifications: existing.messageNotifications !== false,
      promotionalNotifications: existing.promotionalNotifications !== false,
      generalAnnouncements: existing.generalAnnouncements !== false,
      pushEnabled: params.pushEnabled,
      pushPlatform: params.platform,
      updatedAt: serverTimestamp(),
    };
    const effectiveToken =
      params.token || (typeof existing.fcmToken === 'string' ? existing.fcmToken : '');
    if (effectiveToken) {
      payload.fcmToken = effectiveToken.slice(0, 512);
    }
    await setDoc(ref, payload);
  } catch (err) {
    console.warn('Customer push settings save note:', err);
  }
}

export function getNotificationPermissionState(): 'granted' | 'denied' | 'default' | 'unsupported' {
  if (isNativeAndroidApp()) return 'default';
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function checkNativeNotificationPermission(): Promise<
  'granted' | 'denied' | 'default' | 'unsupported'
> {
  if (!isNativeAndroidApp()) {
    return getNotificationPermissionState();
  }
  try {
    const status = await LocalNotifications.checkPermissions();
    if (status.display === 'granted') return 'granted';
    if (isAndroidFcmBundled()) {
      const pushStatus = await PushNotifications.checkPermissions().catch(() => null);
      if (pushStatus?.receive === 'granted') return 'granted';
    }
    if (status.display === 'denied') return 'denied';
    return 'default';
  } catch {
    return 'default';
  }
}

/**
 * Posts a real Android system tray / heads-up notification when running inside the
 * Capacitor Android APK and notification permission has been granted.
 */
export async function showNativeDeviceNotification(
  input: NativeDeviceNotificationInput
): Promise<void> {
  if (!isNativeAndroidApp()) return;
  try {
    const perm = await LocalNotifications.checkPermissions();
    if (perm.display !== 'granted') return;
    const targetChannelId = input.channelId || ANDROID_NOTIFICATION_CHANNEL_ID;
    await ensureAndroidNotificationChannel(targetChannelId === ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID);

    nativeNotificationSeq = (nativeNotificationSeq + 1) % 2147480000;
    const id = Math.max(1, nativeNotificationSeq);

    await LocalNotifications.schedule({
      notifications: [
        {
          id,
          title: (input.title || 'Bailen Food Hub').slice(0, 120),
          body: (input.body || '').slice(0, 300),
          channelId: targetChannelId,
          smallIcon: 'ic_launcher',
          extra: {
            tab: input.actionTarget || 'notifications',
            actionTarget: input.actionTarget || 'notifications',
            subTab: input.subTab || '',
            category: input.category || '',
            orderId: input.relatedOrderId || '',
            promotionId: input.relatedPromotionId || '',
            customerId: input.customerId || '',
            notificationId: input.notificationId || '',
            conversationId: input.conversationId || '',
            storeId: input.storeId || '',
            applicationId: input.applicationId || '',
            requestId: input.requestId || '',
            referenceNumber: input.referenceNumber || '',
            sellerUid: input.sellerUid || '',
            portal: input.portal || '',
          },
        },
      ],
    });
  } catch {
    // Non-fatal: in-app toast already displays the live update
  }
}

async function tryRegisterNativeFcmToken(): Promise<string | null> {
  if (!isAndroidFcmBundled()) {
    return null;
  }
  const handles: PluginListenerHandle[] = [];
  try {
    const pushPerm = await PushNotifications.checkPermissions();
    const finalStatus =
      pushPerm.receive === 'granted'
        ? 'granted'
        : (await PushNotifications.requestPermissions()).receive;
    if (finalStatus !== 'granted') return null;

    const tokenPromise = new Promise<string | null>((resolve) => {
      const timeout = window.setTimeout(() => resolve(null), 8000);
      void PushNotifications.addListener('registration', (token) => {
        window.clearTimeout(timeout);
        resolve(token?.value ? String(token.value) : null);
      }).then((h) => {
        handles.push(h);
      });
      void PushNotifications.addListener('registrationError', () => {
        window.clearTimeout(timeout);
        resolve(null);
      }).then((h) => {
        handles.push(h);
      });
    });

    await PushNotifications.register();
    return await tokenPromise;
  } catch {
    // If google-services.json was not bundled in this APK build, FCM registration
    // gracefully falls back to native LocalNotifications alerts without erroring.
    return null;
  } finally {
    for (const handle of handles) {
      try {
        await handle.remove();
      } catch {
        // Ignore listener cleanup errors
      }
    }
  }
}

export async function registerDeviceForPush(
  role: 'customer' | 'admin' | 'rider' | 'seller'
): Promise<PushSetupResult> {
  // 1. Native Android Capacitor App (LocalNotifications + optional FCM PushNotifications)
  if (isNativeAndroidApp()) {
    try {
      await ensureAndroidNotificationChannel(role === 'admin');

      const currentPerm = await LocalNotifications.checkPermissions();
      const granted =
        currentPerm.display === 'granted'
          ? 'granted'
          : (await LocalNotifications.requestPermissions()).display;

      if (granted !== 'granted') {
        return {
          status: 'denied',
          platform: 'android',
          message:
            'Android notification permission was declined. Enable notifications for Bailen Food Hub in Android App Settings.',
        };
      }

      // Attempt background FCM token registration (succeeds automatically when google-services.json is bundled)
      const fcmToken = await tryRegisterNativeFcmToken();

      if (role === 'admin' && fcmToken) {
        await saveAdminFcmTokenToFirestore({
          token: fcmToken,
          platform: 'android',
          appPackage: 'com.buhkarihouse.admin',
        });
      } else if (role === 'rider' && fcmToken) {
        await saveRiderFcmTokenToFirestore({
          token: fcmToken,
          platform: 'android',
          appPackage: 'com.buhkarihouse.rider',
        });
      } else if ((role === 'customer' || role === 'seller') && fcmToken) {
        await saveCustomerFcmTokenToFirestore({
          token: fcmToken,
          platform: 'android',
          appPackage: 'com.buhkarihouse.delivery',
        });
      }

      await persistPushRegistrationToFirestore({
        platform: 'android',
        token: fcmToken || undefined,
        pushEnabled: true,
      });

      if (fcmToken && !isNativeBundledApp()) {
        try {
          await apiRequest('/api/push/token', {
            method: 'POST',
            requireAuth: true,
            body: { token: fcmToken, role, platform: 'android' },
          });
        } catch {
          // Token is already saved in Firestore; ignore backend mirror failures
        }
      }

      if (fcmToken) {
        return {
          status: 'enabled',
          token: fcmToken,
          platform: 'android',
          message:
            role === 'admin'
              ? 'Admin Android FCM push notifications are active on this device.'
              : 'Android background push notifications are active on this device (works even when the app is closed).',
        };
      }

      return {
        status: 'enabled',
        platform: 'android',
        message:
          role === 'admin'
            ? 'Admin device notifications are enabled! For closed-app FCM push, bundle google-services.json for com.buhkarihouse.admin.'
            : 'In-app Android notifications are enabled. For closed-app push notifications, rebuild the Customer APK with google-services.json (com.buhkarihouse.delivery) and deploy Firebase Cloud Functions.',
      };
    } catch (err) {
      return {
        status: 'error',
        platform: 'android',
        message:
          err instanceof Error
            ? err.message
            : 'Could not enable Android notifications. Please check App Settings.',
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

    if (role === 'admin') {
      await saveAdminFcmTokenToFirestore({
        token,
        platform: 'web',
        appPackage: 'web',
      });
    } else if (role === 'rider') {
      await saveRiderFcmTokenToFirestore({
        token,
        platform: 'web',
        appPackage: 'web',
      });
    } else if (role === 'customer' || role === 'seller') {
      await saveCustomerFcmTokenToFirestore({
        token,
        platform: 'web',
        appPackage: 'web',
      });
    }

    if (role !== 'rider') {
      await persistPushRegistrationToFirestore({
        platform: 'web',
        token,
        pushEnabled: true,
      });
    }

    if (!isNativeBundledApp()) {
      try {
        await apiRequest('/api/push/token', {
          method: 'POST',
          requireAuth: true,
          body: { token, role, platform: 'web' },
        });
      } catch {
        // Token is already saved in Firestore; ignore transient backend mirror failures
      }
    }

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

/**
 * Keeps the admin device's Android FCM token refreshed in /admin_fcm_tokens whenever
 * Firebase rotates the registration token on Android.
 */
export function subscribeToAdminPushTokenRefresh(): () => void {
  if (!isNativeAndroidApp() || !isAndroidFcmBundled()) {
    return () => {};
  }
  let active = true;
  let handle: PluginListenerHandle | null = null;

  void PushNotifications.addListener('registration', (token) => {
    if (!active || !token?.value) return;
    void saveAdminFcmTokenToFirestore({
      token: String(token.value),
      platform: 'android',
      appPackage: 'com.buhkarihouse.admin',
    });
  })
    .then((h) => {
      if (active) handle = h;
      else void h.remove();
    })
    .catch(() => {});

  return () => {
    active = false;
    if (handle) {
      void handle.remove().catch(() => {});
    }
  };
}

/**
 * Keeps the customer's Android FCM token refreshed in /customer_fcm_tokens and
 * /CUSTOMER_NOTIFICATION_SETTINGS whenever Firebase rotates the registration token.
 */
export function subscribeToCustomerPushTokenRefresh(): () => void {
  if (!isNativeAndroidApp() || !isAndroidFcmBundled()) {
    return () => {};
  }
  let active = true;
  let handle: PluginListenerHandle | null = null;

  void PushNotifications.addListener('registration', (token) => {
    if (!active || !token?.value) return;
    const tokenValue = String(token.value);
    void saveCustomerFcmTokenToFirestore({
      token: tokenValue,
      platform: 'android',
      appPackage: 'com.buhkarihouse.delivery',
    });
    void persistPushRegistrationToFirestore({
      platform: 'android',
      token: tokenValue,
      pushEnabled: true,
    });
  })
    .then((h) => {
      if (active) handle = h;
      else void h.remove();
    })
    .catch(() => {});

  return () => {
    active = false;
    if (handle) {
      void handle.remove().catch(() => {});
    }
  };
}

export function subscribeToRiderPushTokenRefresh(): () => void {
  if (!isNativeAndroidApp() || !isAndroidFcmBundled()) {
    return () => {};
  }
  let active = true;
  let handle: PluginListenerHandle | null = null;

  void PushNotifications.addListener('registration', (token) => {
    if (!active || !token?.value) return;
    void saveRiderFcmTokenToFirestore({
      token: String(token.value),
      platform: 'android',
      appPackage: 'com.buhkarihouse.rider',
    });
  })
    .then((h) => {
      if (active) handle = h;
      else void h.remove();
    })
    .catch(() => {});

  return () => {
    active = false;
    if (handle) {
      void handle.remove().catch(() => {});
    }
  };
}

export function subscribeToForegroundPush(
  onReceive: (payload: ForegroundPushPayload) => void,
  onNavigate?: (target: {
    tab: string;
    subTab?: string;
    category?: string;
    orderId?: string;
    promotionId?: string;
    customerId?: string;
    notificationId?: string;
    conversationId?: string;
    storeId?: string;
    applicationId?: string;
    requestId?: string;
    referenceNumber?: string;
    sellerUid?: string;
    portal?: 'customer' | 'seller' | 'admin';
  }) => void
): () => void {
  let unsubFcm: (() => void) | null = null;
  const nativeHandles: PluginListenerHandle[] = [];
  let active = true;

  // 1. Native Android Capacitor PushNotifications & LocalNotifications listeners
  if (isNativeAndroidApp()) {
    void LocalNotifications.addListener('localNotificationActionPerformed', (event) => {
      if (!active || !onNavigate) return;
      const extra = (event.notification?.extra || {}) as Record<string, string | undefined>;
      onNavigate({
        tab: extra.actionTarget || extra.tab || 'notifications',
        subTab: extra.subTab || undefined,
        category: extra.category || undefined,
        orderId: extra.orderId || undefined,
        promotionId: extra.promotionId || undefined,
        customerId: extra.customerId || undefined,
        notificationId: extra.notificationId || undefined,
        conversationId: extra.conversationId || undefined,
        storeId: extra.storeId || undefined,
        applicationId: extra.applicationId || undefined,
        requestId: extra.requestId || undefined,
        referenceNumber: extra.referenceNumber || undefined,
        sellerUid: extra.sellerUid || undefined,
        portal: (extra.portal as 'customer' | 'seller' | 'admin' | undefined) || undefined,
      });
    })
      .then((h) => {
        if (active) nativeHandles.push(h);
        else void h.remove();
      })
      .catch(() => {});

    if (isAndroidFcmBundled()) {
      void PushNotifications.addListener('pushNotificationReceived', (notification) => {
        if (!active) return;
        const data = (notification.data || {}) as Record<string, string | undefined>;
        const dedupeKey = data.dedupeKey || notification.id || `native_fcm_${Date.now()}`;
        if (markAlertSeen(dedupeKey)) return;

        const title = notification.title || data.title || 'Bailen Food Hub';
        const body = notification.body || data.body || '';
        const actionTarget = (data.actionTarget || data.tab || 'notifications') as ForegroundPushPayload['actionTarget'];
        const notificationType = (data.notificationType || 'account') as ForegroundPushPayload['notificationType'];

        onReceive({
          title,
          body,
          dedupeKey,
          actionTarget,
          notificationType,
          category: data.category || undefined,
          subTab: data.subTab || undefined,
          relatedOrderId: data.relatedOrderId || data.orderId || undefined,
          relatedPromotionId: data.relatedPromotionId || undefined,
          customerId: data.customerId || undefined,
          notificationId: data.notificationId || undefined,
          conversationId: data.conversationId || undefined,
          storeId: data.storeId || undefined,
          applicationId: data.applicationId || undefined,
          requestId: data.requestId || undefined,
          referenceNumber: data.referenceNumber || undefined,
          sellerUid: data.sellerUid || undefined,
          portal: (data.portal as 'customer' | 'seller' | 'admin' | undefined) || undefined,
        });
      })
        .then((h) => {
          if (active) nativeHandles.push(h);
          else void h.remove();
        })
        .catch(() => {});

      void PushNotifications.addListener('pushNotificationActionPerformed', (event) => {
        if (!active || !onNavigate) return;
        const data = (event.notification?.data || {}) as Record<string, string | undefined>;
        onNavigate({
          tab: data.actionTarget || data.tab || 'notifications',
          subTab: data.subTab || undefined,
          category: data.category || undefined,
          orderId: data.relatedOrderId || data.orderId || undefined,
          promotionId: data.relatedPromotionId || data.promotionId || undefined,
          customerId: data.customerId || undefined,
          notificationId: data.notificationId || undefined,
          conversationId: data.conversationId || undefined,
          storeId: data.storeId || undefined,
          applicationId: data.applicationId || undefined,
          requestId: data.requestId || undefined,
          referenceNumber: data.referenceNumber || undefined,
          sellerUid: data.sellerUid || undefined,
          portal: (data.portal as 'customer' | 'seller' | 'admin' | undefined) || undefined,
        });
      })
        .then((h) => {
          if (active) nativeHandles.push(h);
          else void h.remove();
        })
        .catch(() => {});
    }
  }

  // 2. Web Service Worker click navigation messages
  const handleSwMessage = (event: MessageEvent) => {
    const data = event.data as
      | {
          type?: string;
          tab?: string;
          subTab?: string;
          category?: string;
          orderId?: string;
          promotionId?: string;
          customerId?: string;
          notificationId?: string;
          conversationId?: string;
          storeId?: string;
          applicationId?: string;
          requestId?: string;
          referenceNumber?: string;
          sellerUid?: string;
          portal?: 'customer' | 'seller' | 'admin';
        }
      | undefined;
    if (data?.type === 'BUHKARI_NOTIFICATION_NAVIGATE' && data.tab && onNavigate) {
      onNavigate({
        tab: data.tab,
        subTab: data.subTab,
        category: data.category,
        orderId: data.orderId,
        promotionId: data.promotionId,
        customerId: data.customerId,
        notificationId: data.notificationId,
        conversationId: data.conversationId,
        storeId: data.storeId,
        applicationId: data.applicationId,
        requestId: data.requestId,
        referenceNumber: data.referenceNumber,
        sellerUid: data.sellerUid,
        portal: data.portal,
      });
    }
  };
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', handleSwMessage);
  }

  // 3. Web Firebase Messaging foreground messages
  if (!isNativeAndroidApp()) {
    void isSupported()
      .then((supported) => {
        if (!supported || !active) return;
        const messaging = getMessaging(app);
        unsubFcm = onMessage(messaging, (msg) => {
          const data = msg.data || {};
          const dedupeKey = data.dedupeKey || `fcm_${Date.now()}`;
          if (markAlertSeen(dedupeKey)) return;

          const title = msg.notification?.title || data.title || 'Bailen Food Hub';
          const body = msg.notification?.body || data.body || '';
          const actionTarget = (data.actionTarget || data.tab || 'notifications') as ForegroundPushPayload['actionTarget'];
          const notificationType = (data.notificationType || 'account') as ForegroundPushPayload['notificationType'];

          onReceive({
            title,
            body,
            dedupeKey,
            actionTarget,
            notificationType,
            category: data.category || undefined,
            subTab: data.subTab || undefined,
            relatedOrderId: data.relatedOrderId || data.orderId || undefined,
            relatedPromotionId: data.relatedPromotionId || undefined,
            customerId: data.customerId || undefined,
            notificationId: data.notificationId || undefined,
            conversationId: data.conversationId || undefined,
            storeId: data.storeId || undefined,
            applicationId: data.applicationId || undefined,
            requestId: data.requestId || undefined,
            referenceNumber: data.referenceNumber || undefined,
            sellerUid: data.sellerUid || undefined,
            portal: (data.portal as 'customer' | 'seller' | 'admin' | undefined) || undefined,
          });
        });
      })
      .catch(() => {
        // Unsupported context — real-time Firestore listeners still drive foreground alerts
      });
  }

  return () => {
    active = false;
    if (unsubFcm) unsubFcm();
    for (const handle of nativeHandles) {
      void handle.remove().catch(() => {});
    }
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', handleSwMessage);
    }
  };
}
