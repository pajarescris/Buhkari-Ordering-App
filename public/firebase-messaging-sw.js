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
        relatedOrderId: data.relatedOrderId || data.orderId || '',
        relatedPromotionId: data.relatedPromotionId || '',
        customerId: data.customerId || '',
        notificationId: data.notificationId || '',
        conversationId: data.conversationId || '',
        storeId: data.storeId || '',
        portal: data.portal || '',
      },
    })
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const data = event.notification.data || {};
  const tab = data.actionTarget || data.tab || 'notifications';
  const orderId = data.relatedOrderId || data.orderId || '';
  const promotionId = data.relatedPromotionId || '';
  const customerId = data.customerId || '';
  const notificationId = data.notificationId || '';
  const conversationId = data.conversationId || '';
  const storeId = data.storeId || '';
  const portal = data.portal || (tab === 'seller' || tab === 'seller_messages' ? 'seller' : 'customer');

  const params = new URLSearchParams();
  if (tab === 'seller_messages') {
    params.set('tab', 'messages');
  } else if (tab === 'customer_messages') {
    params.set('tab', 'messages');
  } else if (tab) {
    params.set('tab', tab);
  }
  if (orderId) params.set('orderId', orderId);
  if (promotionId) params.set('promotionId', promotionId);
  if (customerId) params.set('customerId', customerId);
  if (conversationId) params.set('conversationId', conversationId);
  if (storeId) params.set('storeId', storeId);

  const basePath = portal === 'seller' ? '/seller' : '/';
  const targetUrl = params.toString() ? `${basePath}?${params.toString()}` : basePath;

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ('focus' in client) {
          client.postMessage({
            type: 'BUHKARI_NOTIFICATION_NAVIGATE',
            tab,
            orderId: orderId || undefined,
            promotionId: promotionId || undefined,
            customerId: customerId || undefined,
            notificationId: notificationId || undefined,
            conversationId: conversationId || undefined,
            storeId: storeId || undefined,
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
