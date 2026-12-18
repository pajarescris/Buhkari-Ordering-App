/**
 * Phase 0 Security Test Specification for BUHKARI HOUSE Firestore Rules.
 * Covers all Dirty Dozen attack payloads across messaging, notifications,
 * promotions, notification settings, and existing ordering collections.
 */
export interface SecurityTestCase {
  id: string;
  title: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  actor: {
    uid: string;
    email: string;
    email_verified: boolean;
  };
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'DD-01',
    title: 'Cross-customer conversation read',
    collection: 'CONVERSATIONS/customer_b',
    operation: 'get',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-02',
    title: 'Unscoped CUSTOMER_MESSAGES list query by customer',
    collection: 'CUSTOMER_MESSAGES',
    operation: 'list',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-03',
    title: 'Customer spoofing senderRole admin in CUSTOMER_MESSAGES',
    collection: 'CUSTOMER_MESSAGES/msg_spoof_1',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      conversationId: 'customer_a',
      customerId: 'customer_a',
      adminId: 'customer_a',
      messageId: 'msg_spoof_1',
      senderRole: 'admin',
      messageText: 'Fake admin message',
      messageCategory: 'general',
      relatedOrderId: '',
      readStatus: 'unread',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-04',
    title: 'Orphaned message without parent CONVERSATIONS doc',
    collection: 'CUSTOMER_MESSAGES/msg_orphan_1',
    operation: 'create',
    actor: { uid: 'customer_no_thread', email: 'c@example.com', email_verified: true },
    payload: {
      conversationId: 'customer_no_thread',
      customerId: 'customer_no_thread',
      adminId: '',
      messageId: 'msg_orphan_1',
      senderRole: 'customer',
      messageText: 'Orphan message',
      messageCategory: 'general',
      relatedOrderId: '',
      readStatus: 'unread',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-05',
    title: 'Message text tampering during read receipt update',
    collection: 'CUSTOMER_MESSAGES/msg_existing',
    operation: 'update',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: { messageText: 'Altered history', readStatus: 'read' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-06',
    title: 'Customer marking own outbound message as read',
    collection: 'CUSTOMER_MESSAGES/msg_from_customer_a',
    operation: 'update',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: { readStatus: 'read' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-07',
    title: 'Customer forging a promotional notification',
    collection: 'NOTIFICATIONS/promo_forged',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      notificationId: 'promo_forged',
      customerId: 'customer_b',
      title: 'Free Biryani',
      message: 'Spoofed offer',
      notificationType: 'promotion',
      relatedOrderId: '',
      relatedPromotionId: 'p1',
      actionTarget: 'promotions',
      isRead: false,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-08',
    title: 'Cross-customer notification deletion',
    collection: 'NOTIFICATIONS/notif_owned_by_b',
    operation: 'delete',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-09',
    title: 'Non-admin creating a promotion',
    collection: 'PROMOTIONS/promo_unauth',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      promotionId: 'promo_unauth',
      title: 'Unauthorized Promo',
      description: 'Should be rejected',
      imageUrl: '',
      startDate: '2026-01-01',
      expirationDate: '2026-12-31',
      scheduledAt: '',
      targetAudience: 'all',
      targetCustomerIds: [],
      isActive: true,
      sentCount: 0,
      lastSentAtMs: 0,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-10',
    title: 'Shadow field injection on CUSTOMER_NOTIFICATION_SETTINGS',
    collection: 'CUSTOMER_NOTIFICATION_SETTINGS/customer_a',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      customerId: 'customer_a',
      orderNotifications: true,
      messageNotifications: true,
      promotionalNotifications: false,
      generalAnnouncements: true,
      isAdmin: true,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-11',
    title: 'Unverified admin email spoofing CONVERSATIONS list',
    collection: 'CONVERSATIONS',
    operation: 'list',
    actor: { uid: 'attacker_uid', email: 'pajareschristopher@gmail.com', email_verified: false },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'DD-12',
    title: 'Promotion targetCustomerIds overflow (>100 items)',
    collection: 'PROMOTIONS/promo_overflow',
    operation: 'create',
    actor: { uid: 'admin_uid', email: 'pajareschristopher@gmail.com', email_verified: true },
    payload: {
      promotionId: 'promo_overflow',
      targetCustomerIds: Array.from({ length: 105 }, (_, i) => `cust_${i}`),
    },
    expected: 'PERMISSION_DENIED',
  },
];

export const CUSTOMER_SELLER_MESSAGING_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'MSG-01',
    title: 'Cross-store seller reading another store conversation',
    collection: 'conversations/conv_storeB_custA',
    operation: 'get',
    actor: { uid: 'seller_a', email: 'seller-a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'MSG-02',
    title: 'Cross-customer message snooping on messages list',
    collection: 'messages',
    operation: 'list',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'MSG-03',
    title: 'Customer starting conversation with PENDING or SUSPENDED store',
    collection: 'conversations/conv_pendingStore_custA',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      conversationId: 'conv_pendingStore_custA',
      storeId: 'pendingStore',
      storeOwnerUid: 'seller_pending',
      customerId: 'customer_a',
      status: 'open',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'MSG-04',
    title: 'Customer spoofing seller senderUid in messages',
    collection: 'messages/msg_spoof_sender',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      messageId: 'msg_spoof_sender',
      conversationId: 'conv_storeA_custA',
      storeId: 'storeA',
      storeOwnerUid: 'seller_a',
      customerId: 'customer_a',
      senderUid: 'seller_a',
      recipientUid: 'customer_a',
      senderRole: 'seller',
      content: 'Spoofed reply',
      isRead: false,
      deliveryStatus: 'sent',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'MSG-05',
    title: 'Tampering with message content while marking as read',
    collection: 'messages/msg_existing_1',
    operation: 'update',
    actor: { uid: 'seller_a', email: 'seller-a@example.com', email_verified: true },
    payload: {
      content: 'Edited text',
      isRead: true,
      deliveryStatus: 'read',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'MSG-06',
    title: 'Sender marking own message as read',
    collection: 'messages/msg_from_custA',
    operation: 'update',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      isRead: true,
      deliveryStatus: 'read',
    },
    expected: 'PERMISSION_DENIED',
  },
];

export const PRELAUNCH_MODE_SECURITY_TESTS: SecurityTestCase[] = [
  {
    id: 'PRE-01',
    title: 'Non-admin attempting to switch platformSettings/launch to official_launch',
    collection: 'platformSettings/launch',
    operation: 'update',
    actor: { uid: 'seller_a', email: 'seller-a@example.com', email_verified: true },
    payload: {
      settingId: 'launch',
      mode: 'official_launch',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'PRE-02',
    title: 'Customer attempting to create order while platform is in Pre-Launch Mode',
    collection: 'orders/ord_prelaunch_bypass',
    operation: 'create',
    actor: { uid: 'customer_a', email: 'a@example.com', email_verified: true },
    payload: {
      id: 'ord_prelaunch_bypass',
      customerId: 'customer_a',
      status: 'placed',
      paymentStatus: 'pending_collection',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'PRE-03',
    title: 'Seller attempting to submit withdrawal during Pre-Launch Mode',
    collection: 'withdrawalRequests/wdr_prelaunch_bypass',
    operation: 'create',
    actor: { uid: 'seller_a', email: 'seller-a@example.com', email_verified: true },
    payload: {
      requestId: 'wdr_prelaunch_bypass',
      sellerUid: 'seller_a',
      requestedAmount: 500,
      status: 'pending',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 'PRE-04',
    title: 'Applicant attempting to self-approve rider application',
    collection: 'riderApplications/riderapp_self_approve',
    operation: 'create',
    actor: { uid: 'applicant_a', email: 'rider@example.com', email_verified: true },
    payload: {
      applicationId: 'riderapp_self_approve',
      applicantUid: 'applicant_a',
      status: 'APPROVED',
      assignedRiderId: 'RDR-999',
    },
    expected: 'PERMISSION_DENIED',
  },
];

