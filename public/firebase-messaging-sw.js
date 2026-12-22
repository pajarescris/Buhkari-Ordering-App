/* eslint-disable no-undef */
// Bailen Food Hub Firebase Cloud Messaging Background Service Worker
// Handles background push notifications when the customer app or browser tab is backgrounded.

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('push', (event) => {
  if (!event.data) return;

  let payload = {};
  try {
    payload = event.data.json();
  } catch {
    payload = { notification: { title: 'Bailen Food Hub', body: event.data.text() } };
  }

  const notification = payload.notification || {};
  const data = payload.data || {};
  const title = notification.title || data.title || 'Bailen Food Hub';
  const body = notification.body || data.body || 'You have a new update from Bailen Food Hub.';
  const tag = data.dedupeKey || notification.tag || `bfh_${Date.now()}`;

  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag,
      renotify: true,
      requireInteraction: false,
      vibrate: [200, 100, 200],
      data: {
        actionTarget: data.actionTarget || data.tab || 'notifications',
        tab: data.tab || data.actionTarget || 'notifications',
        subTab: data.subTab || '',
        category: data.category || '',
        relatedOrderId: data.relatedOrderId || data.orderId || '',
        relatedPromotionId: data.relatedPromotionId || '',
        customerId: data.customerId || '',
        notificationId: data.notificationId || '',
        conversationId: data.conversationId || '',
        storeId: data.storeId || '',
        applicationId: data.applicationId || '',
        requestId: data.requestId || '',
        referenceNumber: data.referenceNumber || '',
        sellerUid: data.sellerUid || '',
        portal: data.portal || '',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const actionTarget = data.actionTarget || '';
  const tab = data.tab || actionTarget || 'notifications';
  const subTab = data.subTab || '';
  const category = data.category || '';
  const orderId = data.relatedOrderId || data.orderId || '';
  const promotionId = data.relatedPromotionId || '';
  const customerId = data.customerId || '';
  const notificationId = data.notificationId || '';
  const conversationId = data.conversationId || '';
  const storeId = data.storeId || '';
  const applicationId = data.applicationId || '';
  const requestId = data.requestId || '';
  const referenceNumber = data.referenceNumber || '';
  const sellerUid = data.sellerUid || '';
  const portal =
    data.portal ||
    (actionTarget === 'store_registration' ||
    actionTarget === 'withdrawal_request' ||
    actionTarget === 'cash_in_verification' ||
    actionTarget === 'seller_conversation' ||
    actionTarget === 'customer_conversation' ||
    actionTarget === 'dispatch'
      ? 'admin'
      : actionTarget === 'rider_dispatch'
        ? 'rider'
        : tab === 'seller' || tab === 'seller_messages'
          ? 'seller'
          : 'customer');

  const params = new URLSearchParams();
  if (portal === 'admin') {
    const resolvedAdminTab =
      actionTarget === 'store_registration'
        ? 'stores'
        : actionTarget === 'withdrawal_request'
          ? 'withdrawals'
          : actionTarget === 'cash_in_verification'
            ? 'cashin'
            : actionTarget === 'seller_conversation' || actionTarget === 'customer_conversation'
              ? 'messages'
              : actionTarget === 'dispatch'
                ? 'dispatch'
                : tab;
    if (resolvedAdminTab) params.set('tab', resolvedAdminTab);
    if (subTab) {
      params.set('subTab', subTab);
    } else if (actionTarget === 'seller_conversation') {
      params.set('subTab', 'seller_messages');
    } else if (actionTarget === 'customer_conversation') {
      params.set('subTab', 'support');
    }
  } else if (tab === 'seller_messages' || tab === 'customer_messages') {
    params.set('tab', 'messages');
  } else if (tab) {
    params.set('tab', tab);
  }
  if (subTab && !params.has('subTab')) params.set('subTab', subTab);
  if (category) params.set('category', category);
  if (orderId) params.set('orderId', orderId);
  if (promotionId) params.set('promotionId', promotionId);
  if (customerId) params.set('customerId', customerId);
  if (conversationId) params.set('conversationId', conversationId);
  if (storeId) params.set('storeId', storeId);
  if (applicationId) params.set('applicationId', applicationId);
  if (requestId) params.set('requestId', requestId);
  if (referenceNumber) params.set('referenceNumber', referenceNumber);
  if (sellerUid) params.set('sellerUid', sellerUid);
  if (notificationId) params.set('notificationId', notificationId);

  const basePath =
    portal === 'admin'
      ? '/admin'
      : portal === 'rider'
        ? '/rider'
        : portal === 'seller'
          ? '/seller'
          : '/';
  const targetUrl = params.toString() ? `${basePath}?${params.toString()}` : basePath;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'BUHKARI_NOTIFICATION_NAVIGATE',
            tab: actionTarget || tab,
            subTab: subTab || undefined,
            category: category || undefined,
            orderId: orderId || undefined,
            promotionId: promotionId || undefined,
            customerId: customerId || undefined,
            notificationId: notificationId || undefined,
            conversationId: conversationId || undefined,
            storeId: storeId || undefined,
            applicationId: applicationId || undefined,
            requestId: requestId || undefined,
            referenceNumber: referenceNumber || undefined,
            sellerUid: sellerUid || undefined,
            portal: portal || undefined,
          });
          return client.focus();
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow(targetUrl);
      }
      return undefined;
    })
  );
});
