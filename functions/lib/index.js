"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.scheduledUnassignedDispatchMonitor = exports.adminResolveDispatchRelease = exports.requestDeliveryRelease = exports.acceptDeliveryDispatch = exports.onDeliveryDispatchWrittenNotifyRiders = exports.scheduledWalletBalanceReconciliation = exports.runWalletBalanceReconciliation = exports.adminUpdateGcashPaymentSettings = exports.transferEarningToTopUp = exports.adminRejectCashInRequest = exports.adminApproveCashInRequest = exports.submitSellerCashInRequest = exports.onStoreUpdatedSyncFeaturedDishes = exports.onProductDeletedRemoveFeaturedDishes = exports.onProductUpdatedSyncFeaturedDishes = exports.processFeaturedDishSubscriptions = exports.adminUpdateFeaturedMenuSettings = exports.renewFeaturedDishSlot = exports.purchaseFeaturedDishSlot = exports.adminUpdateSellerCommissionSetting = exports.onOrderCancelledReverseCommission = exports.adminAdjustSellerWallet = exports.adminProcessWithdrawal = exports.submitSellerWithdrawal = exports.onRiderCollectionVerifiedCreditWallet = exports.onStoreApprovedSyncWallet = exports.onSellerAdminMessageNotifyAdmins = exports.onCashInRequestUpdatedSync = exports.onCashInRequestNotifyAdmins = exports.onWithdrawalRequestUpdatedSync = exports.onWithdrawalRequestNotifyAdmins = exports.onStoreApplicationReviewedSync = exports.onStoreApplicationNotifyAdmins = exports.onSellerNotificationSendPush = exports.onCustomerNotificationSendPush = exports.onCustomerMessageNotifyAdmins = exports.onOrderUpdatedNotifyAdmins = exports.onNewOrderNotifyAdmins = void 0;
const app_1 = require("firebase-admin/app");
const firestore_1 = require("firebase-admin/firestore");
const messaging_1 = require("firebase-admin/messaging");
const firestore_2 = require("firebase-functions/v2/firestore");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const logger = __importStar(require("firebase-functions/logger"));
// Existing BUHKARI HOUSE named Cloud Firestore database (project: dogwood-incline-dxjsq)
const FIRESTORE_DATABASE_ID = 'ai-studio-3f1c6657-3b11-47d0-884b-dd92d8e8554c';
const BOOTSTRAPPED_ADMIN_EMAIL = 'pajareschristopher@gmail.com';
const ADMIN_NOTIFICATION_CHANNEL_ID = 'buhkari_admin_notifications';
const CUSTOMER_NOTIFICATION_CHANNEL_ID = 'buhkari_updates';
const RIDER_NOTIFICATION_CHANNEL_ID = 'buhkari_rider_dispatch';
const adminApp = (0, app_1.getApps)().length > 0 ? (0, app_1.getApps)()[0] : (0, app_1.initializeApp)();
const db = (0, firestore_1.getFirestore)(adminApp, FIRESTORE_DATABASE_ID);
const messaging = (0, messaging_1.getMessaging)(adminApp);
async function getPlatformLaunchModeServer() {
    try {
        const snap = await db.collection('platformSettings').doc('launch').get();
        if (!snap.exists)
            return 'pre_launch';
        return snap.data()?.mode === 'official_launch' ? 'official_launch' : 'pre_launch';
    }
    catch (err) {
        logger.warn('Launch mode lookup failed closed to pre_launch:', err);
        return 'pre_launch';
    }
}
async function assertOfficialLaunchModeCallable(actionLabel) {
    const mode = await getPlatformLaunchModeServer();
    if (mode === 'official_launch')
        return;
    throw new https_1.HttpsError('failed-precondition', `Coming Soon – Official Launch in January 2027. ${actionLabel} are disabled while Bailen Food Hub is in Pre-Launch Mode.`);
}
const ORDER_STATUS_LABELS = {
    placed: 'Order Placed',
    pending: 'Pending Confirmation',
    confirmed: 'Order Confirmed',
    preparing: 'Preparing',
    ready_for_pickup: 'Ready for Pickup',
    ready_for_delivery: 'Ready for Pickup',
    rider_assigned: 'Rider Assigned',
    picked_up: 'Order Picked Up',
    out_for_delivery: 'Out for Delivery',
    delivered: 'Delivered',
    cancelled: 'Order Cancelled',
    rejected: 'Order Rejected',
    delivery_failed: 'Delivery Failed',
};
const DELIVERY_ISSUE_LABELS = {
    customer_unavailable: 'Customer unavailable',
    incorrect_address: 'Incorrect address',
    reschedule_requested: 'Reschedule requested',
    other: 'Delivery issue reported',
};
function sanitizeDocId(raw) {
    const cleaned = String(raw || '')
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/_+/g, '_')
        .slice(0, 120);
    return cleaned || `adm_${Date.now()}`;
}
function clampString(value, maxLen) {
    return String(value ?? '').trim().slice(0, maxLen);
}
function formatPhpAmount(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num) || num < 0)
        return '0.00';
    return num.toLocaleString('en-PH', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}
function formatStatusLabel(status) {
    const key = String(status || '').trim().toLowerCase();
    return ORDER_STATUS_LABELS[key] || (key ? key.replace(/_/g, ' ') : 'Updated');
}
function getOrderCustomerName(order) {
    const deliveryAddr = (order.deliveryAddress || {});
    const name = clampString(order.customerName, 100) ||
        clampString(deliveryAddr.fullName, 100) ||
        clampString(order.customerEmail, 100);
    return name || 'Customer';
}
function getOrderNumber(order, orderId) {
    const num = clampString(order.orderNumber, 40);
    return num || orderId.slice(0, 12).toUpperCase();
}
function getOrderStatus(order) {
    return clampString(order.status || order.orderStatus || '', 60).toLowerCase();
}
function getOrderRiderId(order) {
    return clampString(order.riderId || order.assignedRiderId || '', 128);
}
function getOrderRiderName(order) {
    return clampString(order.riderName, 100) || 'Assigned Rider';
}
function formatIsoTimestamp(value) {
    if (value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function') {
        return value.toDate().toISOString();
    }
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return new Date(value).toISOString();
    }
    if (typeof value === 'string' && value.trim()) {
        return value.trim();
    }
    return new Date().toISOString();
}
function resolveAdminDeepLinkRoute(actionTarget) {
    switch (actionTarget) {
        case 'dispatch':
            return { tab: 'dispatch', subTab: '' };
        case 'store_registration':
            return { tab: 'stores', subTab: 'pending' };
        case 'withdrawal_request':
            return { tab: 'withdrawals', subTab: 'requests' };
        case 'cash_in_verification':
            return { tab: 'cashin', subTab: 'cashin' };
        case 'seller_conversation':
            return { tab: 'messages', subTab: 'seller_messages' };
        case 'customer_conversation':
        case 'conversation':
            return { tab: 'messages', subTab: 'support' };
        case 'order':
        default:
            return { tab: 'orders', subTab: '' };
    }
}
function toTimestampMs(value) {
    if (value &&
        typeof value === 'object' &&
        'toMillis' in value &&
        typeof value.toMillis === 'function') {
        return value.toMillis();
    }
    if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
        return value;
    }
    return Date.now();
}
/**
 * Updates an existing Admin notification record status when Admin reviews a store
 * application, withdrawal request, or cash-in verification without issuing a new push.
 */
async function syncAdminNotificationRecordStatus(params) {
    const cleanId = sanitizeDocId(params.notificationId);
    const notifRef = db.collection('admin_notifications').doc(cleanId);
    const snap = await notifRef.get();
    if (!snap.exists)
        return;
    const nextRecordStatus = clampString(params.recordStatus, 60);
    const nextNewStatus = clampString(params.newStatus ?? params.recordStatus, 60);
    await notifRef.update({
        recordStatus: nextRecordStatus,
        newStatus: nextNewStatus,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
}
/**
 * Atomically records a deduplicated admin notification in /admin_notifications/{notificationId},
 * verifies authorized admin device tokens, broadcasts a high-priority FCM push notification,
 * and records an admin notification delivery log in /admin_notification_logs.
 */
async function dispatchAdminNotification(input) {
    const notificationId = sanitizeDocId(input.notificationId);
    const notifRef = db.collection('admin_notifications').doc(notificationId);
    const eventTimestampMs = typeof input.eventTimestampMs === 'number' && Number.isFinite(input.eventTimestampMs) && input.eventTimestampMs > 0
        ? Math.floor(input.eventTimestampMs)
        : Date.now();
    const shouldSend = await db.runTransaction(async (tx) => {
        const existingSnap = await tx.get(notifRef);
        if (existingSnap.exists) {
            return false;
        }
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.set(notifRef, {
            notificationId,
            dedupeKey: clampString(input.dedupeKey || notificationId, 160),
            category: input.category,
            title: clampString(input.title, 140),
            message: clampString(input.message, 600),
            customerName: clampString(input.customerName, 100),
            customerId: clampString(input.customerId, 128),
            orderId: clampString(input.orderId, 128),
            orderNumber: clampString(input.orderNumber, 40),
            riderName: clampString(input.riderName, 100),
            previousStatus: clampString(input.previousStatus, 60),
            newStatus: clampString(input.newStatus, 60),
            totalAmount: typeof input.totalAmount === 'number' && Number.isFinite(input.totalAmount) && input.totalAmount >= 0
                ? Number(input.totalAmount.toFixed(2))
                : 0,
            storeId: clampString(input.storeId, 128),
            storeName: clampString(input.storeName, 100),
            sellerName: clampString(input.sellerName, 100),
            sellerUid: clampString(input.sellerUid, 128),
            applicationId: clampString(input.applicationId, 128),
            requestId: clampString(input.requestId, 128),
            referenceNumber: clampString(input.referenceNumber, 80),
            conversationId: clampString(input.conversationId, 128),
            paymentMethod: clampString(input.paymentMethod, 40),
            messagePreview: clampString(input.messagePreview, 240),
            recordStatus: clampString(input.recordStatus || input.newStatus || '', 60),
            eventTimestampMs,
            actionTarget: input.actionTarget,
            isRead: false,
            source: 'cloud_function',
            createdAt: now,
            updatedAt: now,
        });
        return true;
    });
    if (!shouldSend) {
        logger.info('Skipped duplicate admin notification', { notificationId });
        return;
    }
    const tokensSnap = await db
        .collection('admin_fcm_tokens')
        .where('isActive', '==', true)
        .get();
    const logId = sanitizeDocId(`admlog_${notificationId}`);
    if (tokensSnap.empty) {
        await db.collection('admin_notification_logs').doc(logId).set({
            logId,
            notificationId,
            dedupeKey: clampString(input.dedupeKey || notificationId, 160),
            category: input.category,
            actionTarget: input.actionTarget,
            recipientCount: 0,
            successCount: 0,
            failureCount: 0,
            staleTokensRemoved: 0,
            channel: 'in_app_only',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: Date.now(),
        });
        logger.info('Admin notification saved; no active admin FCM tokens registered yet', {
            notificationId,
            category: input.category,
        });
        return;
    }
    // Verify every token belongs to an authorized Admin before broadcasting
    const verifiedAdminCache = new Map();
    const tokenDocs = [];
    const seenTokens = new Set();
    for (const docSnap of tokensSnap.docs) {
        const data = docSnap.data() || {};
        const adminUid = clampString(data.adminUid, 128);
        const adminEmail = clampString(data.adminEmail, 160).toLowerCase();
        const token = clampString(data.token, 512);
        if (!token || token.length < 20 || seenTokens.has(token))
            continue;
        let isAuthorized = adminEmail === BOOTSTRAPPED_ADMIN_EMAIL;
        if (!isAuthorized && adminUid) {
            if (verifiedAdminCache.has(adminUid)) {
                isAuthorized = verifiedAdminCache.get(adminUid) === true;
            }
            else {
                try {
                    const adminDoc = await db.collection('admins').doc(adminUid).get();
                    isAuthorized = adminDoc.exists;
                }
                catch {
                    isAuthorized = false;
                }
                verifiedAdminCache.set(adminUid, isAuthorized);
            }
        }
        if (!isAuthorized) {
            logger.warn('Blocked unverified token from receiving admin push', { docId: docSnap.id, adminUid });
            continue;
        }
        seenTokens.add(token);
        tokenDocs.push({ docId: docSnap.id, token });
    }
    if (tokenDocs.length === 0) {
        await db.collection('admin_notification_logs').doc(logId).set({
            logId,
            notificationId,
            dedupeKey: clampString(input.dedupeKey || notificationId, 160),
            category: input.category,
            actionTarget: input.actionTarget,
            recipientCount: 0,
            successCount: 0,
            failureCount: 0,
            staleTokensRemoved: 0,
            channel: 'in_app_only',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: Date.now(),
        });
        return;
    }
    const route = resolveAdminDeepLinkRoute(input.actionTarget);
    const payloadData = {
        portal: 'admin',
        notificationId,
        dedupeKey: clampString(input.dedupeKey || notificationId, 160),
        category: input.category,
        notificationType: input.category === 'customer_message'
            ? 'customer_message'
            : input.category === 'seller_message'
                ? 'seller_message'
                : 'order',
        actionTarget: input.actionTarget,
        tab: route.tab,
        subTab: route.subTab,
        title: clampString(input.title, 140),
        body: clampString(input.message, 600),
        customerName: clampString(input.customerName, 100),
        customerId: clampString(input.customerId, 128),
        orderId: clampString(input.orderId, 128),
        relatedOrderId: clampString(input.orderId, 128),
        orderNumber: clampString(input.orderNumber, 40),
        riderName: clampString(input.riderName, 100),
        previousStatus: clampString(input.previousStatus, 60),
        newStatus: clampString(input.newStatus, 60),
        storeId: clampString(input.storeId, 128),
        storeName: clampString(input.storeName, 100),
        sellerName: clampString(input.sellerName, 100),
        sellerUid: clampString(input.sellerUid, 128),
        applicationId: clampString(input.applicationId, 128),
        requestId: clampString(input.requestId, 128),
        referenceNumber: clampString(input.referenceNumber, 80),
        conversationId: clampString(input.conversationId, 128),
        paymentMethod: clampString(input.paymentMethod, 40),
        messagePreview: clampString(input.messagePreview, 240),
        recordStatus: clampString(input.recordStatus || input.newStatus || '', 60),
        totalAmount: typeof input.totalAmount === 'number' && Number.isFinite(input.totalAmount)
            ? String(input.totalAmount)
            : '0',
        orderDate: clampString(input.orderDate || new Date(eventTimestampMs).toISOString(), 64),
    };
    // FCM multicast accepts up to 500 tokens per batch
    const invalidDocIds = [];
    let totalSuccess = 0;
    let totalFailure = 0;
    for (let i = 0; i < tokenDocs.length; i += 500) {
        const chunk = tokenDocs.slice(i, i + 500);
        const multicast = {
            tokens: chunk.map((entry) => entry.token),
            notification: {
                title: clampString(input.title, 140),
                body: clampString(input.message, 600),
            },
            data: payloadData,
            android: {
                priority: 'high',
                notification: {
                    channelId: ADMIN_NOTIFICATION_CHANNEL_ID,
                    sound: 'default',
                    defaultVibrateTimings: true,
                    priority: 'max',
                    visibility: 'public',
                    tag: notificationId,
                },
            },
            webpush: {
                headers: {
                    Urgency: 'high',
                },
                notification: {
                    title: clampString(input.title, 140),
                    body: clampString(input.message, 600),
                    icon: '/pwa-192x192.png',
                    badge: '/pwa-192x192.png',
                    tag: notificationId,
                    requireInteraction: true,
                },
            },
        };
        const response = await messaging.sendEachForMulticast(multicast);
        totalSuccess += response.successCount;
        totalFailure += response.failureCount;
        logger.info('Dispatched admin FCM multicast', {
            notificationId,
            category: input.category,
            successCount: response.successCount,
            failureCount: response.failureCount,
        });
        response.responses.forEach((res, idx) => {
            if (!res.success) {
                const code = res.error?.code || '';
                if (code === 'messaging/registration-token-not-registered' ||
                    code === 'messaging/invalid-registration-token' ||
                    code === 'messaging/mismatched-credential') {
                    invalidDocIds.push(chunk[idx].docId);
                }
                else {
                    logger.warn('FCM send warning for admin device', {
                        docId: chunk[idx].docId,
                        code,
                        message: res.error?.message,
                    });
                }
            }
        });
    }
    // Clean up expired or unregistered admin device tokens
    if (invalidDocIds.length > 0) {
        const batch = db.batch();
        for (const docId of invalidDocIds) {
            batch.delete(db.collection('admin_fcm_tokens').doc(docId));
        }
        await batch.commit();
        logger.info('Removed stale admin FCM tokens', { count: invalidDocIds.length });
    }
    try {
        await db.collection('admin_notification_logs').doc(logId).set({
            logId,
            notificationId,
            dedupeKey: clampString(input.dedupeKey || notificationId, 160),
            category: input.category,
            actionTarget: input.actionTarget,
            recipientCount: tokenDocs.length,
            successCount: totalSuccess,
            failureCount: totalFailure,
            staleTokensRemoved: invalidDocIds.length,
            channel: 'fcm',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: Date.now(),
        });
    }
    catch (logErr) {
        logger.warn('Failed to write admin notification delivery log', {
            notificationId,
            error: String(logErr),
        });
    }
}
/**
 * Automatically allocates one permanent unique receipt number (BH-RCP-000001, ...)
 * for every newly created customer order using an atomic Firestore transaction.
 */
async function ensureOrderReceiptInCloudFunction(orderId, order) {
    const receiptRef = db.collection('receipts').doc(orderId);
    const counterRef = db.collection('receipt_counters').doc('orders');
    const items = Array.isArray(order.items) ? order.items : [];
    let rawAddOnCharges = 0;
    for (const item of items) {
        const qty = Math.max(1, Number(item.quantity || 1));
        const unitPrice = Number(item.customizedUnitPrice ?? item.unitPrice ?? 0);
        const basePrice = Number(item.basePrice ?? unitPrice);
        const addOnUnit = typeof item.addOnTotal === 'number' && item.addOnTotal >= 0
            ? item.addOnTotal
            : Math.max(0, unitPrice - basePrice);
        rawAddOnCharges += addOnUnit * qty;
    }
    const subtotal = Number(Math.max(0, Number(order.subtotal || 0)).toFixed(2));
    const addOnCharges = Number(Math.min(subtotal, Math.max(0, rawAddOnCharges)).toFixed(2));
    const deliveryFee = Number(Math.max(0, Number(order.deliveryFee || 0)).toFixed(2));
    const totalAmount = Number(Math.max(0, Number(order.totalAmount || 0)).toFixed(2));
    const delta = Number((totalAmount - (subtotal + deliveryFee)).toFixed(2));
    const discountAmount = delta < -0.005 ? Number(Math.abs(delta).toFixed(2)) : 0;
    const otherCharges = delta > 0.005 ? Number(delta.toFixed(2)) : 0;
    const deliveryAddr = (order.deliveryAddress || {});
    const addrParts = [
        clampString(deliveryAddr.houseNumber, 60),
        clampString(deliveryAddr.streetAddress, 160),
        clampString(deliveryAddr.barangay, 80),
        clampString(deliveryAddr.city, 80),
        clampString(deliveryAddr.province, 80),
    ].filter(Boolean);
    const deliveryAddressSummary = clampString(addrParts.join(', '), 320);
    const mapAddress = clampString(order.mapAddress || deliveryAddr.mapAddress, 220);
    const lat = typeof order.latitude === 'number' ? order.latitude : null;
    const lng = typeof order.longitude === 'number' ? order.longitude : null;
    const deliveryLocationText = mapAddress && lat !== null && lng !== null
        ? clampString(`${mapAddress} (${lat.toFixed(5)}, ${lng.toFixed(5)})`, 320)
        : mapAddress || (lat !== null && lng !== null ? `GPS: ${lat.toFixed(5)}, ${lng.toFixed(5)}` : '');
    await db.runTransaction(async (tx) => {
        const existing = await tx.get(receiptRef);
        if (existing.exists)
            return;
        const counterSnap = await tx.get(counterRef);
        const prevSeq = counterSnap.exists ? Number(counterSnap.data()?.lastSequence || 0) : 0;
        const nextSeq = Math.max(1, Math.floor(prevSeq) + 1);
        const receiptNumber = `BH-RCP-${String(nextSeq).padStart(6, '0')}`;
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.set(counterRef, {
            counterId: 'orders',
            lastSequence: nextSeq,
            updatedAt: now,
        }, { merge: true });
        tx.set(receiptRef, {
            receiptId: orderId,
            orderId,
            receiptNumber,
            sequenceNumber: nextSeq,
            orderNumber: getOrderNumber(order, orderId),
            customerId: clampString(order.customerId, 128),
            customerName: getOrderCustomerName(order),
            customerPhone: clampString(order.customerPhone || deliveryAddr.mobileNumber, 30),
            customerEmail: clampString(order.customerEmail, 160),
            deliveryAddressSummary,
            deliveryLocationText,
            paymentMethod: 'COD',
            paymentStatus: clampString(order.paymentStatus, 30) === 'collected' ? 'collected' : 'pending_collection',
            orderStatus: getOrderStatus(order) || 'placed',
            subtotal,
            addOnCharges,
            deliveryFee,
            discountAmount,
            otherCharges,
            totalAmount,
            orderCreatedAtMs: Date.now(),
            printCount: 0,
            lastPrintedAtMs: 0,
            issuedByAdminUid: 'system_auto',
            createdAt: now,
            updatedAt: now,
        });
    });
}
/**
 * 1. NEW CUSTOMER ORDER NOTIFICATIONS + AUTOMATIC RECEIPT NUMBERING
 * Fires immediately when a customer creates a new document in /orders/{orderId}.
 */
exports.onNewOrderNotifyAdmins = (0, firestore_2.onDocumentCreated)({
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const order = event.data?.data();
    if (!order)
        return;
    const orderId = event.params.orderId;
    try {
        await ensureOrderReceiptInCloudFunction(orderId, order);
    }
    catch (receiptErr) {
        logger.warn('Auto receipt issuance warning (admin UI can still issue atomically)', {
            orderId,
            error: String(receiptErr),
        });
    }
    const customerName = getOrderCustomerName(order);
    const customerId = clampString(order.customerId, 128);
    const orderNumber = getOrderNumber(order, orderId);
    const totalAmount = Number(order.totalAmount || 0);
    const orderDate = formatIsoTimestamp(order.createdAt);
    await dispatchAdminNotification({
        notificationId: `adm_new_order_${orderId}`,
        dedupeKey: `adm_new_order_${orderId}`,
        category: 'new_order',
        title: 'NEW ORDER RECEIVED!',
        message: `New order from ${customerName} – Order #${orderNumber} – ₱${formatPhpAmount(totalAmount)}.`,
        customerName,
        customerId,
        orderId,
        orderNumber,
        riderName: getOrderRiderName(order),
        previousStatus: '',
        newStatus: getOrderStatus(order) || 'placed',
        totalAmount: Number.isFinite(totalAmount) ? totalAmount : 0,
        orderDate,
        actionTarget: 'order',
    });
});
/**
 * 2 & 3. ORDER STATUS CHANGE & RIDER DELIVERY UPDATE NOTIFICATIONS
 * Monitors /orders/{orderId} updates. Never triggers if no order status or rider activity changed.
 */
exports.onOrderUpdatedNotifyAdmins = (0, firestore_2.onDocumentUpdated)({
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    const orderId = event.params.orderId;
    const customerName = getOrderCustomerName(after);
    const customerId = clampString(after.customerId, 128);
    const orderNumber = getOrderNumber(after, orderId);
    const totalAmount = Number(after.totalAmount || 0);
    const orderDate = formatIsoTimestamp(after.updatedAt);
    const prevStatus = getOrderStatus(before);
    const nextStatus = getOrderStatus(after);
    const statusChanged = Boolean(nextStatus) && prevStatus !== nextStatus;
    const prevRiderId = getOrderRiderId(before);
    const nextRiderId = getOrderRiderId(after);
    const riderName = getOrderRiderName(after);
    const riderAssignedChanged = Boolean(nextRiderId) && nextRiderId !== prevRiderId;
    const riderAcceptedNow = before.riderAcknowledged !== true && after.riderAcknowledged === true;
    const prevIssueReason = clampString(before.deliveryIssueReason, 60).toLowerCase();
    const nextIssueReason = clampString(after.deliveryIssueReason, 60).toLowerCase();
    const prevIssueTs = Number(before.deliveryIssueReportedAtMs || 0);
    const nextIssueTs = Number(after.deliveryIssueReportedAtMs || 0);
    const deliveryIssueReported = Boolean(nextIssueReason) &&
        (nextIssueReason !== prevIssueReason || nextIssueTs !== prevIssueTs);
    const prevRiderStage = clampString(before.riderDeliveryStage, 60).toLowerCase();
    const nextRiderStage = clampString(after.riderDeliveryStage, 60).toLowerCase();
    const riderStageChanged = Boolean(nextRiderStage) && nextRiderStage !== prevRiderStage;
    // Strictly do nothing if neither status nor rider delivery activity changed
    if (!statusChanged &&
        !riderAssignedChanged &&
        !riderAcceptedNow &&
        !deliveryIssueReported &&
        !riderStageChanged) {
        return;
    }
    // Guarantee customer order-status notification document exists so closed-app customer FCM push
    // always fires even if the status update came from an offline-bundled Admin/Rider APK.
    if (statusChanged && customerId) {
        try {
            await ensureCustomerOrderNotificationInCloudFunction(orderId, after, nextStatus);
        }
        catch (custNotifErr) {
            logger.warn('Customer order notification sync warning', {
                orderId,
                nextStatus,
                error: String(custNotifErr),
            });
        }
    }
    // A. Rider Accepted Order
    if (riderAcceptedNow) {
        await dispatchAdminNotification({
            notificationId: `adm_rider_accepted_${orderId}_${nextRiderId || 'rider'}`,
            dedupeKey: `adm_rider_accepted_${orderId}_${nextRiderId || 'rider'}`,
            category: 'rider_update',
            title: 'RIDER ACCEPTED ORDER',
            message: `Rider ${riderName} accepted Order #${orderNumber}.`,
            customerName,
            customerId,
            orderId,
            orderNumber,
            riderName,
            previousStatus: prevStatus,
            newStatus: nextStatus,
            totalAmount,
            orderDate,
            actionTarget: 'order',
        });
    }
    // B. Rider Reported Delivery Failed / Customer Unavailable
    if (deliveryIssueReported) {
        const issueLabel = DELIVERY_ISSUE_LABELS[nextIssueReason] || nextIssueReason.replace(/_/g, ' ');
        const issueNote = clampString(after.deliveryIssueNote, 180);
        const reasonSuffix = issueNote ? `${issueLabel} (${issueNote})` : issueLabel;
        const issueKey = `adm_rider_issue_${orderId}_${nextIssueReason}_${nextIssueTs || Date.now()}`;
        await dispatchAdminNotification({
            notificationId: issueKey,
            dedupeKey: issueKey,
            category: 'rider_update',
            title: 'DELIVERY FAILED',
            message: `Delivery failed for Order #${orderNumber}. Reason: ${reasonSuffix}.`,
            customerName,
            customerId,
            orderId,
            orderNumber,
            riderName,
            previousStatus: prevStatus,
            newStatus: nextIssueReason === 'customer_unavailable' ? 'customer_unavailable' : 'delivery_failed',
            totalAmount,
            orderDate,
            actionTarget: 'order',
        });
    }
    // C. Optional granular rider stage updates (Going to Restaurant / Arrived at Restaurant / Arrived at Customer)
    if (riderStageChanged) {
        let stageTitle = '';
        let stageMessage = '';
        if (nextRiderStage === 'going_to_restaurant') {
            stageTitle = 'RIDER GOING TO RESTAURANT';
            stageMessage = `Rider ${riderName} is heading to the restaurant for Order #${orderNumber}.`;
        }
        else if (nextRiderStage === 'arrived_at_store' || nextRiderStage === 'arrived_at_restaurant') {
            stageTitle = 'RIDER ARRIVED AT STORE';
            stageMessage = `Rider ${riderName} has arrived at the store for Order #${orderNumber}.`;
        }
        else if (nextRiderStage === 'picked_up') {
            stageTitle = 'ORDER PICKED UP';
            stageMessage = `Rider ${riderName} has picked up Order #${orderNumber}.`;
        }
        else if (nextRiderStage === 'on_the_way') {
            stageTitle = 'RIDER ON THE WAY';
            stageMessage = `Rider ${riderName} is on the way to the customer. Order #${orderNumber}.`;
        }
        else if (nextRiderStage === 'arrived_at_customer') {
            stageTitle = 'RIDER ARRIVED';
            stageMessage = `Rider ${riderName} has arrived at the customer's location. Order #${orderNumber}.`;
        }
        if (stageTitle) {
            const stageKey = `adm_rider_stage_${orderId}_${nextRiderStage}`;
            await dispatchAdminNotification({
                notificationId: stageKey,
                dedupeKey: stageKey,
                category: 'rider_update',
                title: stageTitle,
                message: stageMessage,
                customerName,
                customerId,
                orderId,
                orderNumber,
                riderName,
                previousStatus: prevRiderStage || prevStatus,
                newStatus: nextRiderStage,
                totalAmount,
                orderDate,
                actionTarget: 'order',
            });
        }
    }
    // D. Rider Assigned (without a separate status change or alongside rider_assigned)
    if (riderAssignedChanged && nextStatus !== 'out_for_delivery' && nextStatus !== 'delivered') {
        const assignKey = `adm_rider_assigned_${orderId}_${nextRiderId}`;
        await dispatchAdminNotification({
            notificationId: assignKey,
            dedupeKey: assignKey,
            category: 'rider_update',
            title: 'RIDER ASSIGNED',
            message: `Rider ${riderName} was assigned to Order #${orderNumber}.`,
            customerName,
            customerId,
            orderId,
            orderNumber,
            riderName,
            previousStatus: prevStatus,
            newStatus: nextStatus || 'rider_assigned',
            totalAmount,
            orderDate,
            actionTarget: 'order',
        });
        // Avoid emitting a second redundant ORDER STATUS UPDATED notification when status changed only to rider_assigned
        if (nextStatus === 'rider_assigned') {
            return;
        }
    }
    // F. Open Rider Dispatch auto-publish & completion/cancellation sync
    if (nextStatus === 'ready_for_delivery' && !nextRiderId) {
        try {
            await ensureDispatchForReadyOrderServer(orderId, after);
        }
        catch (dispatchPubErr) {
            logger.warn('Auto dispatch publish warning', {
                orderId,
                error: String(dispatchPubErr),
            });
        }
    }
    else if (statusChanged && (nextStatus === 'delivered' || nextStatus === 'cancelled')) {
        try {
            await finalizeDispatchAndReleaseRiderServer(orderId, nextStatus === 'delivered' ? 'completed' : 'cancelled', nextRiderId || prevRiderId);
        }
        catch (dispatchFinErr) {
            logger.warn('Dispatch finalize warning', {
                orderId,
                nextStatus,
                error: String(dispatchFinErr),
            });
        }
    }
    // G. Order Status Transitions (mapped cleanly to rider delivery milestones or general status updates)
    if (statusChanged) {
        if (nextStatus === 'picked_up') {
            const key = `adm_rider_pickup_${orderId}`;
            await dispatchAdminNotification({
                notificationId: key,
                dedupeKey: key,
                category: 'rider_update',
                title: 'ORDER PICKED UP',
                message: `Rider ${riderName} has picked up Order #${orderNumber}.`,
                customerName,
                customerId,
                orderId,
                orderNumber,
                riderName,
                previousStatus: prevStatus,
                newStatus: nextStatus,
                totalAmount,
                orderDate,
                actionTarget: 'order',
            });
            return;
        }
        if (nextStatus === 'out_for_delivery') {
            const pickedUpNow = !before.pickedUpAt && Boolean(after.pickedUpAt);
            const key = `adm_status_${orderId}_out_for_delivery`;
            await dispatchAdminNotification({
                notificationId: key,
                dedupeKey: key,
                category: 'rider_update',
                title: pickedUpNow ? 'ORDER PICKED UP' : 'RIDER ON THE WAY',
                message: pickedUpNow
                    ? `Rider ${riderName} has picked up Order #${orderNumber} and is on the way to the customer.`
                    : `Rider ${riderName} is on the way to the customer. Order #${orderNumber}.`,
                customerName,
                customerId,
                orderId,
                orderNumber,
                riderName,
                previousStatus: prevStatus,
                newStatus: nextStatus,
                totalAmount,
                orderDate,
                actionTarget: 'order',
            });
            return;
        }
        if (nextStatus === 'delivered') {
            // Increment real completed-order counts on partner store products for Popular Food ranking
            const orderStoreId = clampString(after.storeId, 128);
            const orderItems = Array.isArray(after.items) ? after.items : [];
            if (orderStoreId && orderStoreId !== 'buhkari_house' && orderItems.length > 0) {
                const qtyByProductId = new Map();
                for (const rawItem of orderItems) {
                    if (!rawItem || typeof rawItem !== 'object')
                        continue;
                    const itemObj = rawItem;
                    const prodId = clampString(itemObj.menuItemId || itemObj.productId, 128);
                    const qty = Math.max(1, Math.min(50, Math.floor(Number(itemObj.quantity) || 1)));
                    if (prodId) {
                        qtyByProductId.set(prodId, (qtyByProductId.get(prodId) || 0) + qty);
                    }
                }
                await Promise.allSettled(Array.from(qtyByProductId.entries()).map(([prodId, qty]) => db
                    .collection('products')
                    .doc(prodId)
                    .update({
                    orderCount: firestore_1.FieldValue.increment(qty),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                })));
            }
            const key = `adm_status_${orderId}_delivered`;
            await dispatchAdminNotification({
                notificationId: key,
                dedupeKey: key,
                category: 'rider_update',
                title: 'DELIVERY COMPLETED',
                message: nextRiderId
                    ? `Order #${orderNumber} has been delivered by Rider ${riderName}.`
                    : `Order #${orderNumber} is now Delivered.`,
                customerName,
                customerId,
                orderId,
                orderNumber,
                riderName,
                previousStatus: prevStatus,
                newStatus: nextStatus,
                totalAmount,
                orderDate,
                actionTarget: 'order',
            });
            return;
        }
        if (nextStatus === 'delivery_failed') {
            const reason = clampString(after.deliveryIssueNote || after.cancelReason, 160) || 'Delivery failed';
            const key = `adm_status_${orderId}_delivery_failed`;
            await dispatchAdminNotification({
                notificationId: key,
                dedupeKey: key,
                category: 'rider_update',
                title: 'DELIVERY FAILED',
                message: `Delivery failed for Order #${orderNumber}. Reason: ${reason}.`,
                customerName,
                customerId,
                orderId,
                orderNumber,
                riderName,
                previousStatus: prevStatus,
                newStatus: nextStatus,
                totalAmount,
                orderDate,
                actionTarget: 'order',
            });
            return;
        }
        const statusLabel = formatStatusLabel(nextStatus);
        const statusKey = `adm_status_${orderId}_${nextStatus}`;
        await dispatchAdminNotification({
            notificationId: statusKey,
            dedupeKey: statusKey,
            category: 'order_status',
            title: 'ORDER STATUS UPDATED',
            message: `Order #${orderNumber} is now ${statusLabel}.`,
            customerName,
            customerId,
            orderId,
            orderNumber,
            riderName: nextRiderId ? riderName : '',
            previousStatus: prevStatus,
            newStatus: nextStatus,
            totalAmount,
            orderDate,
            actionTarget: 'order',
        });
    }
});
/**
 * 4. CUSTOMER MESSAGE NOTIFICATIONS
 * Fires ONLY when a customer sends a message in /CUSTOMER_MESSAGES/{messageId}.
 * Strictly ignores admin-sent messages so admins never receive self-notifications.
 */
exports.onCustomerMessageNotifyAdmins = (0, firestore_2.onDocumentCreated)({
    document: 'CUSTOMER_MESSAGES/{messageId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const msg = event.data?.data();
    if (!msg)
        return;
    // Never notify admins for messages sent by an admin
    if (String(msg.senderRole || '').toLowerCase() !== 'customer') {
        return;
    }
    const messageId = event.params.messageId;
    const customerId = clampString(msg.customerId || msg.conversationId, 128);
    if (!customerId)
        return;
    const rawText = clampString(msg.messageText, 400);
    const preview = rawText.length > 140 ? `${rawText.slice(0, 137)}...` : rawText || 'Sent a new message';
    const relatedOrderId = clampString(msg.relatedOrderId, 128);
    // Resolve customer name from existing CONVERSATIONS or users document
    let customerName = clampString(msg.senderName, 100) || 'Customer';
    try {
        const convSnap = await db.collection('CONVERSATIONS').doc(customerId).get();
        if (convSnap.exists) {
            const convName = clampString(convSnap.data()?.customerName, 100);
            if (convName)
                customerName = convName;
        }
        else {
            const userSnap = await db.collection('users').doc(customerId).get();
            if (userSnap.exists) {
                const userName = clampString(userSnap.data()?.displayName, 100);
                if (userName)
                    customerName = userName;
            }
        }
    }
    catch {
        // Non-fatal fallback
    }
    const msgKey = `adm_msg_${messageId}`;
    await dispatchAdminNotification({
        notificationId: msgKey,
        dedupeKey: msgKey,
        category: 'customer_message',
        title: 'New Customer Message!',
        message: 'You have received a new message from a customer.',
        customerName,
        customerId,
        conversationId: customerId,
        messagePreview: preview,
        orderId: relatedOrderId,
        orderNumber: '',
        riderName: '',
        previousStatus: '',
        newStatus: 'unread',
        recordStatus: 'unread',
        totalAmount: 0,
        orderDate: formatIsoTimestamp(msg.timestamp),
        eventTimestampMs: toTimestampMs(msg.timestamp),
        actionTarget: 'customer_conversation',
    });
});
function isCustomerRegistrationAlert(entry) {
    const idText = String(entry.notificationId || '').toLowerCase();
    if (/\b(new_customer|customer_register|customer_registered|customer_registration|customer_signup|user_registered)\b/.test(idText)) {
        return true;
    }
    const combined = `${entry.title || ''} ${entry.message || ''}`.toLowerCase();
    return (combined.includes('new customer registered') ||
        combined.includes('new customer signed up') ||
        combined.includes('customer registration alert'));
}
function normalizeCustomerOrderNotifStatus(rawStatus) {
    const s = String(rawStatus || '').trim().toLowerCase();
    if (s === 'ready_for_pickup' || s === 'ready') {
        return 'ready_for_delivery';
    }
    if (s === 'picked_up')
        return 'out_for_delivery';
    return s;
}
function buildCustomerOrderNotifCopy(status) {
    switch (status) {
        case 'placed':
            return {
                title: 'Order Received!',
                message: 'Your Bailen Food Hub order has been successfully placed. Please wait for confirmation.',
            };
        case 'confirmed':
            return {
                title: 'Order Confirmed!',
                message: 'Good news! Your order has been confirmed and queued for preparation.',
            };
        case 'preparing':
            return {
                title: 'Your Order Is Being Prepared!',
                message: 'The store is now preparing your order.',
            };
        case 'ready_for_delivery':
            return {
                title: 'Your Order Is Ready!',
                message: 'Your order is ready for pickup and published to available riders.',
            };
        case 'rider_assigned':
            return {
                title: 'Rider Assigned to Your Order',
                message: 'A rider has accepted your delivery and is heading to the store for pickup.',
            };
        case 'out_for_delivery':
            return {
                title: 'Your Order Is On Its Way!',
                message: 'Your order is now out for delivery. Please get ready to receive it.',
            };
        case 'delivered':
            return {
                title: 'Order Successfully Delivered!',
                message: 'Your order has been delivered. Thank you for choosing Bailen Food Hub!',
            };
        case 'cancelled':
            return {
                title: 'Order Cancelled',
                message: 'Your order has been cancelled. Please check your order details for more information.',
            };
        default:
            return null;
    }
}
async function ensureCustomerOrderNotificationInCloudFunction(orderId, order, rawStatus) {
    const customerId = clampString(order.customerId, 128);
    if (!customerId)
        return;
    const canonicalStatus = normalizeCustomerOrderNotifStatus(rawStatus);
    const copy = buildCustomerOrderNotifCopy(canonicalStatus);
    if (!copy)
        return;
    const notifId = sanitizeDocId(`ord_${orderId}_${canonicalStatus}`);
    const notifRef = db.collection('NOTIFICATIONS').doc(notifId);
    await db.runTransaction(async (tx) => {
        const existing = await tx.get(notifRef);
        if (existing.exists)
            return;
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.set(notifRef, {
            notificationId: notifId,
            customerId: sanitizeDocId(customerId),
            orderId: clampString(orderId, 128),
            title: clampString(copy.title, 140),
            message: clampString(copy.message, 600),
            type: 'order',
            notificationType: 'order',
            orderStatus: canonicalStatus,
            relatedOrderId: clampString(orderId, 128),
            relatedPromotionId: '',
            actionTarget: 'orders',
            isRead: false,
            createdAt: now,
            updatedAt: now,
        });
    });
}
/**
 * 5. CUSTOMER CLOSED-APP BACKGROUND PUSH NOTIFICATIONS
 * Fires whenever any document is created in /NOTIFICATIONS/{notificationId}
 * (order updates, admin replies, promotions, announcements) and dispatches a high-priority
 * FCM push to all registered devices for that customer so alerts arrive even when the app is closed.
 */
exports.onCustomerNotificationSendPush = (0, firestore_2.onDocumentCreated)({
    document: 'NOTIFICATIONS/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const notif = event.data?.data();
    if (!notif)
        return;
    const notificationId = event.params.notificationId;
    const customerId = clampString(notif.customerId, 128);
    if (!customerId)
        return;
    const title = clampString(notif.title, 140) || 'BUHKARI HOUSE';
    const message = clampString(notif.message, 600);
    if (!message)
        return;
    if (isCustomerRegistrationAlert({ notificationId, title, message })) {
        logger.info('Skipped disabled customer registration push notification', { notificationId });
        return;
    }
    const notificationType = clampString(notif.notificationType || notif.type || 'order', 40).toLowerCase();
    const actionTarget = clampString(notif.actionTarget || 'notifications', 40).toLowerCase();
    const relatedOrderId = clampString(notif.relatedOrderId || notif.orderId, 128);
    const relatedPromotionId = clampString(notif.relatedPromotionId, 128);
    // 1. Respect customer's notification preferences & read any legacy fcmToken fallback
    let legacyToken = '';
    try {
        const settingsSnap = await db.collection('CUSTOMER_NOTIFICATION_SETTINGS').doc(customerId).get();
        if (settingsSnap.exists) {
            const prefs = settingsSnap.data() || {};
            if (notificationType === 'order' && prefs.orderNotifications === false)
                return;
            if (notificationType === 'message' && prefs.messageNotifications === false)
                return;
            if (notificationType === 'promotion' && prefs.promotionalNotifications === false)
                return;
            if (notificationType === 'account' && prefs.generalAnnouncements === false)
                return;
            legacyToken = clampString(prefs.fcmToken, 512);
        }
    }
    catch (prefErr) {
        logger.warn('Customer notification preference lookup warning', {
            customerId,
            error: String(prefErr),
        });
    }
    // 2. Gather all active multi-device tokens for this customer
    const tokenEntries = [];
    const seenTokens = new Set();
    try {
        const tokensSnap = await db
            .collection('customer_fcm_tokens')
            .where('customerId', '==', customerId)
            .where('isActive', '==', true)
            .get();
        for (const docSnap of tokensSnap.docs) {
            const token = clampString(docSnap.data()?.token, 512);
            if (!token || token.length < 20 || seenTokens.has(token))
                continue;
            seenTokens.add(token);
            tokenEntries.push({ docId: docSnap.id, token });
        }
    }
    catch (tokenErr) {
        logger.warn('Customer FCM token query warning', {
            customerId,
            error: String(tokenErr),
        });
    }
    if (legacyToken && legacyToken.length >= 20 && !seenTokens.has(legacyToken)) {
        seenTokens.add(legacyToken);
        tokenEntries.push({ docId: null, token: legacyToken });
    }
    if (tokenEntries.length === 0) {
        logger.info('No active customer FCM tokens registered yet', {
            customerId,
            notificationId,
        });
        return;
    }
    const payloadData = {
        notificationId,
        dedupeKey: notificationId,
        notificationType,
        actionTarget,
        tab: actionTarget,
        title,
        body: message,
        orderId: relatedOrderId,
        relatedOrderId,
        relatedPromotionId,
        customerId,
    };
    const invalidTokenDocIds = [];
    let clearLegacyToken = false;
    for (let i = 0; i < tokenEntries.length; i += 500) {
        const chunk = tokenEntries.slice(i, i + 500);
        const multicast = {
            tokens: chunk.map((entry) => entry.token),
            notification: {
                title,
                body: message,
            },
            data: payloadData,
            android: {
                priority: 'high',
                notification: {
                    channelId: CUSTOMER_NOTIFICATION_CHANNEL_ID,
                    sound: 'default',
                    defaultVibrateTimings: true,
                    priority: 'max',
                    visibility: 'public',
                    tag: notificationId,
                },
            },
            webpush: {
                headers: {
                    Urgency: 'high',
                },
                notification: {
                    title,
                    body: message,
                    icon: '/pwa-192x192.png',
                    badge: '/pwa-192x192.png',
                    tag: notificationId,
                },
            },
        };
        const response = await messaging.sendEachForMulticast(multicast);
        logger.info('Dispatched customer background FCM push', {
            customerId,
            notificationId,
            notificationType,
            successCount: response.successCount,
            failureCount: response.failureCount,
        });
        response.responses.forEach((res, idx) => {
            if (!res.success) {
                const code = res.error?.code || '';
                if (code === 'messaging/registration-token-not-registered' ||
                    code === 'messaging/invalid-registration-token' ||
                    code === 'messaging/mismatched-credential') {
                    const entry = chunk[idx];
                    if (entry.docId) {
                        invalidTokenDocIds.push(entry.docId);
                    }
                    else {
                        clearLegacyToken = true;
                    }
                }
                else {
                    logger.warn('FCM send warning for customer device', {
                        customerId,
                        docId: chunk[idx].docId || 'legacy_settings',
                        code,
                        message: res.error?.message,
                    });
                }
            }
        });
    }
    if (invalidTokenDocIds.length > 0) {
        const batch = db.batch();
        for (const docId of invalidTokenDocIds) {
            batch.delete(db.collection('customer_fcm_tokens').doc(docId));
        }
        await batch.commit();
        logger.info('Cleaned up stale customer FCM tokens', {
            customerId,
            count: invalidTokenDocIds.length,
        });
    }
    if (clearLegacyToken) {
        try {
            await db.collection('CUSTOMER_NOTIFICATION_SETTINGS').doc(customerId).set({
                fcmToken: '',
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            }, { merge: true });
        }
        catch {
            // Non-fatal cleanup
        }
    }
});
/**
 * 6. MARKETPLACE MESSAGING & SELLER CLOSED-APP BACKGROUND PUSH NOTIFICATIONS
 * Fires whenever a document is created in /notifications/{notificationId}
 * (customer-to-seller messages, seller replies to customers, new store orders,
 * cancellations, store approval/status, admin announcements) and delivers a
 * high-priority FCM push with conversation deep-link metadata.
 */
exports.onSellerNotificationSendPush = (0, firestore_2.onDocumentCreated)({
    document: 'notifications/{notificationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const notif = event.data?.data();
    if (!notif)
        return;
    const notificationId = event.params.notificationId;
    const recipientUid = clampString(notif.recipientUid, 128);
    if (!recipientUid)
        return;
    const notifType = clampString(notif.type || 'new_order', 40);
    const senderRole = clampString(notif.senderRole, 20).toLowerCase();
    const storeId = clampString(notif.storeId, 128);
    const storeName = clampString(notif.storeName, 100);
    const relatedOrderId = clampString(notif.relatedOrderId, 128);
    const conversationId = clampString(notif.conversationId, 128);
    const senderName = clampString(notif.senderName, 100);
    const isAdminReplyToSeller = notifType === 'seller_message' && senderRole === 'admin';
    const isSellerReplyToCustomer = notifType === 'seller_message' && !isAdminReplyToSeller;
    const isCustomerMsgToSeller = notifType === 'customer_message';
    const title = clampString(notif.title, 140) ||
        (isAdminReplyToSeller
            ? 'Reply from Bailen Food Hub Admin'
            : isSellerReplyToCustomer
                ? `Reply from ${storeName || 'Partner Store'}`
                : isCustomerMsgToSeller
                    ? `New message from ${senderName || 'Customer'}`
                    : 'BUHKARI HOUSE Seller Alert');
    const message = clampString(notif.message, 600);
    if (!message)
        return;
    // Respect customer message notification preference & check legacy token fallback
    let legacyToken = '';
    try {
        const settingsSnap = await db
            .collection('CUSTOMER_NOTIFICATION_SETTINGS')
            .doc(recipientUid)
            .get();
        if (settingsSnap.exists) {
            const prefs = settingsSnap.data() || {};
            if (isSellerReplyToCustomer && prefs.messageNotifications === false) {
                logger.info('Skipped seller reply push due to customer preference', {
                    recipientUid,
                    notificationId,
                });
                return;
            }
            legacyToken = clampString(prefs.fcmToken, 512);
        }
    }
    catch (prefErr) {
        logger.warn('Recipient notification preference lookup warning', {
            recipientUid,
            error: String(prefErr),
        });
    }
    const tokenEntries = [];
    const seenTokens = new Set();
    try {
        const tokensSnap = await db
            .collection('customer_fcm_tokens')
            .where('customerId', '==', recipientUid)
            .where('isActive', '==', true)
            .get();
        for (const docSnap of tokensSnap.docs) {
            const token = clampString(docSnap.data()?.token, 512);
            if (!token || token.length < 20 || seenTokens.has(token))
                continue;
            seenTokens.add(token);
            tokenEntries.push({ docId: docSnap.id, token });
        }
    }
    catch (err) {
        logger.warn('Recipient FCM token lookup warning', { recipientUid, error: String(err) });
        return;
    }
    if (legacyToken && legacyToken.length >= 20 && !seenTokens.has(legacyToken)) {
        seenTokens.add(legacyToken);
        tokenEntries.push({ docId: null, token: legacyToken });
    }
    if (tokenEntries.length === 0)
        return;
    const isWalletNotif = [
        'wallet_earnings',
        'withdrawal_submitted',
        'withdrawal_approved',
        'withdrawal_rejected',
        'withdrawal_paid',
        'wallet_suspended',
        'cashin_submitted',
        'cashin_approved',
        'cashin_rejected',
        'wallet_transfer_completed',
        'insufficient_topup',
    ].includes(notifType);
    const isFeaturedNotif = [
        'featured_activated',
        'featured_expiring_24h',
        'featured_expiring_1h',
        'featured_expired',
        'featured_renewed',
    ].includes(notifType);
    const portal = isSellerReplyToCustomer ? 'customer' : 'seller';
    const actionTarget = isSellerReplyToCustomer
        ? 'messages'
        : isCustomerMsgToSeller || isAdminReplyToSeller
            ? 'seller_messages'
            : isFeaturedNotif
                ? 'featured_menu'
                : isWalletNotif
                    ? 'wallet'
                    : 'seller';
    const tab = isSellerReplyToCustomer || isCustomerMsgToSeller || isAdminReplyToSeller
        ? 'messages'
        : isFeaturedNotif
            ? 'featured'
            : isWalletNotif
                ? 'wallet'
                : 'inbox';
    const invalidTokenDocIds = [];
    for (let i = 0; i < tokenEntries.length; i += 500) {
        const chunk = tokenEntries.slice(i, i + 500);
        const multicast = {
            tokens: chunk.map((e) => e.token),
            notification: { title, body: message },
            data: {
                notificationId,
                dedupeKey: notificationId,
                notificationType: notifType,
                actionTarget,
                tab,
                portal,
                conversationId,
                storeId,
                storeName,
                senderName,
                orderId: relatedOrderId,
                title,
                body: message,
            },
            android: {
                priority: 'high',
                notification: {
                    channelId: CUSTOMER_NOTIFICATION_CHANNEL_ID,
                    sound: 'default',
                    defaultVibrateTimings: true,
                    priority: 'max',
                    visibility: 'public',
                    tag: conversationId || notificationId,
                },
            },
            webpush: {
                headers: { Urgency: 'high' },
                notification: {
                    title,
                    body: message,
                    icon: '/pwa-192x192.png',
                    badge: '/pwa-192x192.png',
                    tag: conversationId || notificationId,
                },
            },
        };
        const response = await messaging.sendEachForMulticast(multicast);
        logger.info('Dispatched marketplace messaging/seller FCM push', {
            recipientUid,
            notificationId,
            notifType,
            conversationId,
            successCount: response.successCount,
            failureCount: response.failureCount,
        });
        response.responses.forEach((res, idx) => {
            if (!res.success) {
                const code = res.error?.code || '';
                if (code === 'messaging/registration-token-not-registered' ||
                    code === 'messaging/invalid-registration-token' ||
                    code === 'messaging/mismatched-credential') {
                    const entry = chunk[idx];
                    if (entry.docId)
                        invalidTokenDocIds.push(entry.docId);
                }
            }
        });
    }
    if (invalidTokenDocIds.length > 0) {
        const batch = db.batch();
        for (const docId of invalidTokenDocIds) {
            batch.delete(db.collection('customer_fcm_tokens').doc(docId));
        }
        await batch.commit();
    }
});
/**
 * 7. NEW STORE REGISTRATION APPLICATION ALERT & REVIEW STATUS SYNC FOR ADMINS
 * Fires when a Bailen food store submits a store registration in /storeApplications/{applicationId}.
 */
exports.onStoreApplicationNotifyAdmins = (0, firestore_2.onDocumentCreated)({
    document: 'storeApplications/{applicationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const appData = event.data?.data();
    if (!appData)
        return;
    const applicationId = event.params.applicationId;
    const status = clampString(appData.status, 40).toUpperCase() || 'PENDING';
    if (status !== 'PENDING')
        return;
    const storeId = clampString(appData.storeId, 128);
    const storeName = clampString(appData.storeName, 100) || 'New Store';
    const ownerName = clampString(appData.ownerName, 100) || 'Store Owner';
    const ownerUid = clampString(appData.ownerUid, 128);
    const key = `adm_store_app_${applicationId}`;
    await dispatchAdminNotification({
        notificationId: key,
        dedupeKey: key,
        category: 'store_registration',
        title: 'New Store Registration!',
        message: 'A new store has registered and is waiting for your approval.',
        customerName: ownerName,
        customerId: ownerUid,
        storeId,
        storeName,
        sellerName: ownerName,
        sellerUid: ownerUid,
        applicationId,
        recordStatus: status,
        orderId: '',
        orderNumber: '',
        riderName: '',
        previousStatus: '',
        newStatus: status,
        totalAmount: 0,
        orderDate: formatIsoTimestamp(appData.createdAt),
        eventTimestampMs: toTimestampMs(appData.createdAt),
        actionTarget: 'store_registration',
    });
});
exports.onStoreApplicationReviewedSync = (0, firestore_2.onDocumentUpdated)({
    document: 'storeApplications/{applicationId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const before = (event.data?.before?.data() || {});
    const after = (event.data?.after?.data() || {});
    const prevStatus = clampString(before.status, 40).toUpperCase();
    const nextStatus = clampString(after.status, 40).toUpperCase();
    if (!nextStatus || prevStatus === nextStatus)
        return;
    await syncAdminNotificationRecordStatus({
        notificationId: `adm_store_app_${event.params.applicationId}`,
        recordStatus: nextStatus,
        newStatus: nextStatus,
    });
});
/**
 * 7B. SELLER WITHDRAWAL REQUEST ALERT & STATUS SYNC FOR ADMINS
 * Fires ONLY on valid pending withdrawal requests from /withdrawalRequests/{requestId}.
 */
exports.onWithdrawalRequestNotifyAdmins = (0, firestore_2.onDocumentCreated)({
    document: 'withdrawalRequests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const reqData = event.data?.data();
    if (!reqData)
        return;
    const requestId = event.params.requestId;
    const status = clampString(reqData.status, 40).toLowerCase();
    const requestedAmount = roundMoney(Number(reqData.requestedAmount) || 0);
    const sellerUid = clampString(reqData.sellerUid, 128);
    const storeId = clampString(reqData.storeId, 128);
    if (status !== 'pending' || requestedAmount <= 0 || !sellerUid || !storeId) {
        logger.info('Skipped invalid or non-pending withdrawal admin notification', {
            requestId,
            status,
            requestedAmount,
        });
        return;
    }
    const storeName = clampString(reqData.storeName, 100) || 'Partner Store';
    const sellerName = clampString(reqData.sellerName, 100) || 'Partner Seller';
    const methodLabel = reqData.withdrawalMethod === 'bank_transfer' ? 'Bank Transfer' : 'GCash';
    const key = `adm_withdrawal_${requestId}`;
    await dispatchAdminNotification({
        notificationId: key,
        dedupeKey: key,
        category: 'withdrawal_request',
        title: 'New Seller Withdrawal Request!',
        message: 'A seller has submitted a withdrawal request. Please review and process it.',
        customerName: sellerName,
        customerId: sellerUid,
        storeId,
        storeName,
        sellerName,
        sellerUid,
        requestId,
        referenceNumber: requestId,
        paymentMethod: methodLabel,
        recordStatus: status,
        orderId: '',
        orderNumber: requestId,
        riderName: '',
        previousStatus: '',
        newStatus: status,
        totalAmount: requestedAmount,
        orderDate: formatIsoTimestamp(reqData.createdAt || reqData.requestedAtMs),
        eventTimestampMs: toTimestampMs(reqData.requestedAtMs || reqData.createdAt),
        actionTarget: 'withdrawal_request',
    });
});
exports.onWithdrawalRequestUpdatedSync = (0, firestore_2.onDocumentUpdated)({
    document: 'withdrawalRequests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const before = (event.data?.before?.data() || {});
    const after = (event.data?.after?.data() || {});
    const prevStatus = clampString(before.status, 40).toLowerCase();
    const nextStatus = clampString(after.status, 40).toLowerCase();
    if (!nextStatus || prevStatus === nextStatus)
        return;
    await syncAdminNotificationRecordStatus({
        notificationId: `adm_withdrawal_${event.params.requestId}`,
        recordStatus: nextStatus,
        newStatus: nextStatus,
    });
});
/**
 * 7C. SELLER CASH-IN VERIFICATION ALERT & STATUS SYNC FOR ADMINS
 * Fires ONLY on valid pending Cash-In requests with uploaded GCash payment proof.
 */
exports.onCashInRequestNotifyAdmins = (0, firestore_2.onDocumentCreated)({
    document: 'cashInRequests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const reqData = event.data?.data();
    if (!reqData)
        return;
    const requestId = event.params.requestId;
    const status = clampString(reqData.status, 40).toLowerCase();
    const requestedAmount = roundMoney(Number(reqData.requestedAmount) || 0);
    const proofImageUrl = clampString(reqData.proofImageUrl, 1024);
    const sellerUid = clampString(reqData.sellerUid, 128);
    const storeId = clampString(reqData.storeId, 128);
    if (status !== 'pending_verification' ||
        requestedAmount <= 0 ||
        proofImageUrl.length < 4 ||
        !sellerUid ||
        !storeId) {
        logger.info('Skipped invalid cash-in admin notification', {
            requestId,
            status,
            requestedAmount,
            hasProof: proofImageUrl.length >= 4,
        });
        return;
    }
    const storeName = clampString(reqData.storeName, 100) || 'Partner Store';
    const sellerName = clampString(reqData.sellerName, 100) || 'Partner Seller';
    const referenceNumber = clampString(reqData.referenceNumber, 80) || clampString(reqData.gcashReferenceNumber, 80) || requestId;
    const key = `adm_cashin_${requestId}`;
    await dispatchAdminNotification({
        notificationId: key,
        dedupeKey: key,
        category: 'cash_in_verification',
        title: 'Cash-In Verification Required!',
        message: 'A seller has submitted a cash-in payment proof. Please verify the payment.',
        customerName: sellerName,
        customerId: sellerUid,
        storeId,
        storeName,
        sellerName,
        sellerUid,
        requestId,
        referenceNumber,
        paymentMethod: 'GCash',
        recordStatus: status,
        orderId: '',
        orderNumber: referenceNumber,
        riderName: '',
        previousStatus: '',
        newStatus: status,
        totalAmount: requestedAmount,
        orderDate: formatIsoTimestamp(reqData.createdAt || reqData.submittedAtMs),
        eventTimestampMs: toTimestampMs(reqData.submittedAtMs || reqData.createdAt),
        actionTarget: 'cash_in_verification',
    });
});
exports.onCashInRequestUpdatedSync = (0, firestore_2.onDocumentUpdated)({
    document: 'cashInRequests/{requestId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const before = (event.data?.before?.data() || {});
    const after = (event.data?.after?.data() || {});
    const prevStatus = clampString(before.status, 40).toLowerCase();
    const nextStatus = clampString(after.status, 40).toLowerCase();
    if (!nextStatus || prevStatus === nextStatus)
        return;
    await syncAdminNotificationRecordStatus({
        notificationId: `adm_cashin_${event.params.requestId}`,
        recordStatus: nextStatus,
        newStatus: nextStatus,
    });
});
/**
 * 7D. SELLER-TO-ADMIN DIRECT SUPPORT MESSAGE NOTIFICATIONS
 * Fires when a partner store sends a message in /seller_admin_messages/{messageId}.
 * Seller -> Admin notifies Admin & sends FCM push.
 * Admin -> Seller creates Seller notification in /notifications so Seller receives real-time alert & push.
 */
exports.onSellerAdminMessageNotifyAdmins = (0, firestore_2.onDocumentCreated)({
    document: 'seller_admin_messages/{messageId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const msg = event.data?.data();
    if (!msg)
        return;
    const messageId = event.params.messageId;
    const senderRole = clampString(msg.senderRole, 20).toLowerCase();
    const storeId = clampString(msg.storeId, 128);
    const sellerUid = clampString(msg.sellerUid, 128);
    const conversationId = clampString(msg.conversationId, 128) || (storeId ? `conv_seller_${storeId}` : '');
    if (!storeId || !sellerUid || !conversationId)
        return;
    let storeName = clampString(msg.storeName, 100) || 'Partner Store';
    let sellerName = clampString(msg.sellerName, 100) || clampString(msg.senderName, 100) || 'Partner Seller';
    try {
        const storeSnap = await db.collection('stores').doc(storeId).get();
        if (storeSnap.exists) {
            const s = storeSnap.data() || {};
            storeName = clampString(s.name, 100) || storeName;
            sellerName = clampString(s.ownerName, 100) || sellerName;
        }
    }
    catch {
        // Non-fatal fallback
    }
    const rawText = clampString(msg.messageText, 400);
    const preview = rawText.length > 140 ? `${rawText.slice(0, 137)}...` : rawText || 'Sent a new message';
    const createdAtMs = toTimestampMs(msg.createdAtMs || msg.createdAt);
    if (senderRole === 'seller') {
        const key = `adm_seller_msg_${messageId}`;
        await dispatchAdminNotification({
            notificationId: key,
            dedupeKey: key,
            category: 'seller_message',
            title: 'New Seller Message!',
            message: 'You have received a new message from a partner store.',
            customerName: sellerName,
            customerId: sellerUid,
            storeId,
            storeName,
            sellerName,
            sellerUid,
            conversationId,
            messagePreview: preview,
            recordStatus: 'unread',
            orderId: '',
            orderNumber: '',
            riderName: '',
            previousStatus: '',
            newStatus: 'unread',
            totalAmount: 0,
            orderDate: formatIsoTimestamp(msg.createdAt || createdAtMs),
            eventTimestampMs: createdAtMs,
            actionTarget: 'seller_conversation',
        });
        return;
    }
    if (senderRole === 'admin') {
        const sellerNotifId = sanitizeDocId(`sadmsg_${messageId}`);
        const notifRef = db.collection('notifications').doc(sellerNotifId);
        const existing = await notifRef.get();
        if (!existing.exists) {
            await notifRef.set({
                notificationId: sellerNotifId,
                recipientUid: sellerUid,
                storeId,
                storeName,
                type: 'seller_message',
                title: 'Reply from Bailen Food Hub Admin',
                message: preview,
                relatedOrderId: '',
                orderNumber: '',
                conversationId,
                senderUid: clampString(msg.senderUid, 128),
                senderName: clampString(msg.senderName, 100) || 'Bailen Food Hub Admin',
                senderRole: 'admin',
                actionTarget: 'seller_messages',
                isRead: false,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
    }
});
// ============================================================================
// 8. BUHKARI HOUSE — SELLER WALLET & WITHDRAWAL MANAGEMENT CLOUD FUNCTIONS
// ============================================================================
const DEFAULT_WALLET_SETTINGS = {
    commissionRatePercent: 10,
    minWithdrawalAmount: 100,
    maxWithdrawalAmount: 50000,
    requireKycForWithdrawal: true,
};
function roundMoney(value) {
    return Math.round((Number(value) + Number.EPSILON) * 100) / 100;
}
function makeSafeId(prefix, suffix) {
    const clean = `${prefix}_${suffix}`.replace(/[^a-zA-Z0-9_-]/g, '_');
    return clean.slice(0, 128);
}
async function assertVerifiedAdminCallable(authContext) {
    if (!authContext || !authContext.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Authentication is required.');
    }
    const email = String(authContext.token?.email || '').trim().toLowerCase();
    const emailVerified = authContext.token?.email_verified === true;
    if (emailVerified && email === BOOTSTRAPPED_ADMIN_EMAIL) {
        return authContext.uid;
    }
    if (emailVerified) {
        const adminSnap = await db.collection('admins').doc(authContext.uid).get();
        if (adminSnap.exists) {
            return authContext.uid;
        }
    }
    throw new https_1.HttpsError('permission-denied', 'Verified BUHKARI HOUSE Admin privileges required.');
}
async function getPlatformWalletSettings() {
    try {
        const snap = await db.collection('walletSettings').doc('default').get();
        if (!snap.exists)
            return DEFAULT_WALLET_SETTINGS;
        const d = snap.data() || {};
        const commissionRatePercent = Math.max(0, Math.min(50, Number(d.commissionRatePercent ?? DEFAULT_WALLET_SETTINGS.commissionRatePercent)));
        const minWithdrawalAmount = Math.max(1, Number(d.minWithdrawalAmount ?? DEFAULT_WALLET_SETTINGS.minWithdrawalAmount));
        const maxWithdrawalAmount = Math.max(minWithdrawalAmount, Number(d.maxWithdrawalAmount ?? DEFAULT_WALLET_SETTINGS.maxWithdrawalAmount));
        return {
            commissionRatePercent,
            minWithdrawalAmount,
            maxWithdrawalAmount,
            requireKycForWithdrawal: true,
        };
    }
    catch (err) {
        logger.warn('Fallback to default walletSettings', { error: String(err) });
        return DEFAULT_WALLET_SETTINGS;
    }
}
async function emitSellerWalletNotification(params) {
    const targetUid = clampString(params.sellerUid || params.recipientUid || '', 128);
    const rawNotifId = params.notificationId ||
        `${params.type}_${params.orderNumber || params.relatedOrderId || Date.now().toString(36)}`;
    const cleanId = makeSafeId('wnotif', rawNotifId);
    await db.collection('notifications').doc(cleanId).set({
        notificationId: cleanId,
        recipientUid: targetUid,
        storeId: clampString(params.storeId, 128),
        storeName: clampString(params.storeName, 100),
        type: params.type,
        title: clampString(params.title, 140),
        message: clampString(params.message, 600),
        relatedOrderId: clampString(params.relatedOrderId || '', 128),
        orderNumber: clampString(params.orderNumber || '', 40),
        actionTarget: 'wallet',
        isRead: false,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    }, { merge: true });
}
/**
 * 8A. AUTOMATIC SELLER WALLET CREATION & STATUS SYNC
 * Creates a unique zero-balance wallet for every APPROVED active seller and
 * disables withdrawals whenever a store is suspended, deactivated, or rejected.
 */
exports.onStoreApprovedSyncWallet = (0, firestore_2.onDocumentUpdated)({
    document: 'stores/{storeId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!before || !after)
        return;
    const storeId = event.params.storeId;
    const ownerUid = clampString(after.ownerUid, 128);
    if (!ownerUid)
        return;
    const prevStatus = clampString(before.approvalStatus, 30);
    const nextStatus = clampString(after.approvalStatus, 30);
    const prevActive = before.isActive === true;
    const nextActive = after.isActive === true;
    const storeName = clampString(after.name, 100) || 'Partner Store';
    const sellerName = clampString(after.ownerName, 100) || 'Partner Seller';
    const sellerEmail = clampString(after.ownerEmail, 160);
    const walletRef = db.collection('sellerWallets').doc(ownerUid);
    if (nextStatus === 'APPROVED' && nextActive) {
        await db.runTransaction(async (tx) => {
            const snap = await tx.get(walletRef);
            if (!snap.exists) {
                tx.set(walletRef, {
                    sellerUid: ownerUid,
                    storeId,
                    storeName,
                    sellerName,
                    sellerEmail,
                    availableBalance: 0,
                    topUpBalance: 0,
                    pendingBalance: 0,
                    totalEarnings: 0,
                    totalWithdrawals: 0,
                    totalCommissionPaid: 0,
                    totalTopUps: 0,
                    totalPromoSpent: 0,
                    walletStatus: 'active',
                    suspensionReason: '',
                    lastTransactionId: '',
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            else if (prevStatus !== 'APPROVED' || !prevActive) {
                tx.update(walletRef, {
                    storeId,
                    storeName,
                    sellerName,
                    sellerEmail,
                    walletStatus: 'active',
                    suspensionReason: '',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
        });
        return;
    }
    // Store suspended / inactive / rejected -> disable withdrawals if wallet exists
    if (prevStatus === 'APPROVED' || prevActive) {
        const nextWalletStatus = nextStatus === 'SUSPENDED' ? 'suspended' : 'inactive';
        const reason = clampString(after.rejectionReason, 240) ||
            `Store status changed to ${nextStatus || 'INACTIVE'}.`;
        const walletSnap = await walletRef.get();
        if (walletSnap.exists) {
            await walletRef.update({
                walletStatus: nextWalletStatus,
                suspensionReason: reason,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            await emitSellerWalletNotification({
                notificationId: `wsusp_${storeId}_${Date.now().toString(36)}`,
                sellerUid: ownerUid,
                storeId,
                storeName,
                type: 'wallet_suspended',
                title: 'Seller Wallet Temporarily Suspended',
                message: `Withdrawals for "${storeName}" are paused because your store status is ${nextStatus}. ${reason}`,
            });
        }
    }
});
/**
 * Resolves a seller's effective commission percentage (0% if disabled, custom rate if configured, else default).
 */
async function getEffectiveSellerCommissionRate(sellerUid, defaultRatePercent) {
    const safeDefault = Math.max(0, Math.min(50, roundMoney(defaultRatePercent)));
    if (!sellerUid)
        return safeDefault;
    try {
        const snap = await db.collection('sellerCommissionSettings').doc(sellerUid).get();
        if (!snap.exists)
            return safeDefault;
        const data = snap.data() || {};
        if (data.commissionEnabled === false)
            return 0;
        if (data.useDefaultRate === false) {
            const custom = roundMoney(Number(data.customCommissionRatePercent ?? safeDefault));
            return Math.max(0, Math.min(50, Number.isFinite(custom) ? custom : safeDefault));
        }
        return safeDefault;
    }
    catch {
        return safeDefault;
    }
}
/**
 * Credits seller wallet(s) automatically once a rider confirms COD Collected (or Admin reconciles).
 * Applies per-seller commission rates strictly to food subtotal (excluding delivery fees & tips),
 * records immutable `commissionTransactions` entries, and prevents duplicate credits/deductions.
 */
exports.onRiderCollectionVerifiedCreditWallet = (0, firestore_2.onDocumentWritten)({
    document: 'rider_cod_collections/{collectionId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const after = event.data?.after.data();
    if (!after)
        return;
    const collectionStatus = clampString(after.collectionStatus, 40);
    const nextReconcile = clampString(after.reconciliationStatus, 40);
    if (collectionStatus !== 'collected' && nextReconcile !== 'verified')
        return;
    if (after.walletSettled === true)
        return;
    if ((await getPlatformLaunchModeServer()) !== 'official_launch') {
        logger.info('Skipping COD wallet credit trigger while platform is in Pre-Launch Mode.');
        return;
    }
    const collectionId = event.params.collectionId;
    const orderId = clampString(after.orderId, 128) || collectionId;
    const orderSnap = await db.collection('orders').doc(orderId).get();
    if (!orderSnap.exists)
        return;
    const order = orderSnap.data() || {};
    if (order.status !== 'delivered' || order.paymentStatus !== 'collected')
        return;
    const orderNumber = getOrderNumber(order, orderId);
    const deliveryFeeExcluded = Math.max(0, roundMoney(Number(order.deliveryFee ?? after.deliveryFee ?? 0)));
    const authorizedSource = nextReconcile === 'verified' ? 'rider_remittance_reconciliation' : 'rider_cod_collection';
    const actorUid = clampString(after.verifiedByAdminUid, 128) ||
        clampString(after.riderAuthUid, 128) ||
        'system_cod_settlement';
    const settings = await getPlatformWalletSettings();
    // Build per-seller gross food subtotals ONLY (strictly excludes delivery fees & non-seller charges)
    const sellerGrossMap = new Map();
    const items = Array.isArray(order.items) ? order.items : [];
    let mappedItemsTotal = 0;
    for (const item of items) {
        const itemStoreId = clampString(item.storeId || order.storeId, 128);
        const itemOwnerUid = clampString(item.ownerUid || item.storeOwnerUid || order.storeOwnerUid, 128);
        const itemStoreName = clampString(item.storeName || order.storeName, 100) || 'Partner Store';
        if (!itemStoreId || itemStoreId === 'buhkari_house' || !itemOwnerUid)
            continue;
        const rawLine = Number(item.lineTotal ?? Number(item.unitPrice || 0) * Number(item.quantity || 1));
        if (!Number.isFinite(rawLine) || rawLine <= 0)
            continue;
        const lineTotal = roundMoney(rawLine);
        mappedItemsTotal = roundMoney(mappedItemsTotal + lineTotal);
        const existingEntry = sellerGrossMap.get(itemOwnerUid);
        if (existingEntry) {
            existingEntry.grossSubtotal = roundMoney(existingEntry.grossSubtotal + lineTotal);
        }
        else {
            sellerGrossMap.set(itemOwnerUid, {
                sellerUid: itemOwnerUid,
                storeId: itemStoreId,
                storeName: itemStoreName,
                grossSubtotal: lineTotal,
            });
        }
    }
    // Fallback to order-level vendor fields if items lacked per-item store metadata
    if (sellerGrossMap.size === 0) {
        const storeId = clampString(order.storeId || after.storeId, 128);
        const sellerUid = clampString(order.storeOwnerUid || after.sellerUid, 128);
        const storeName = clampString(order.storeName || after.storeName, 100) || 'Partner Store';
        const rawFallback = Number(order.subtotal ||
            after.foodSubtotal ||
            Math.max(0, Number(after.collectedAmount || 0) - Number(after.deliveryFee || 0)));
        const fallbackFoodSubtotal = Number.isFinite(rawFallback) ? roundMoney(rawFallback) : 0;
        if (storeId && storeId !== 'buhkari_house' && sellerUid && fallbackFoodSubtotal > 0) {
            sellerGrossMap.set(sellerUid, {
                sellerUid,
                storeId,
                storeName,
                grossSubtotal: fallbackFoodSubtotal,
            });
        }
    }
    if (sellerGrossMap.size === 0) {
        // Flagship BUHKARI HOUSE order — no partner seller wallet to credit
        await db.collection('rider_cod_collections').doc(collectionId).update({
            walletSettled: true,
            walletSettledAtMs: Date.now(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return;
    }
    const allocations = [];
    let totalCommission = 0;
    let totalNet = 0;
    const nowMs = Date.now();
    for (const entry of sellerGrossMap.values()) {
        if (!Number.isFinite(entry.grossSubtotal) || entry.grossSubtotal <= 0)
            continue;
        const effectiveRate = await getEffectiveSellerCommissionRate(entry.sellerUid, settings.commissionRatePercent);
        const commissionAmount = roundMoney((entry.grossSubtotal * effectiveRate) / 100);
        const netEarnings = roundMoney(Math.max(0, entry.grossSubtotal - commissionAmount));
        const earnTxId = makeSafeId('earn', `${orderId}_${entry.sellerUid}`);
        const commTxId = makeSafeId('comm', `${orderId}_${entry.sellerUid}`);
        const walletRef = db.collection('sellerWallets').doc(entry.sellerUid);
        const earnTxRef = db.collection('walletTransactions').doc(earnTxId);
        const commTxRef = db.collection('walletTransactions').doc(commTxId);
        const commLedgerRef = db.collection('commissionTransactions').doc(commTxId);
        const storeRef = db.collection('stores').doc(entry.storeId);
        let creditedNow = false;
        await db.runTransaction(async (tx) => {
            const existingEarn = await tx.get(earnTxRef);
            if (existingEarn.exists)
                return; // Strict idempotency guard: never deduct/credit twice
            const [walletSnap, storeSnap] = await Promise.all([tx.get(walletRef), tx.get(storeRef)]);
            const storeData = (storeSnap.data() || {});
            const prevBalance = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.availableBalance || 0)) : 0;
            const prevPending = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.pendingBalance || 0)) : 0;
            const prevTotalEarnings = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.totalEarnings || 0)) : 0;
            const prevTotalWithdrawals = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.totalWithdrawals || 0)) : 0;
            const prevCommissionPaid = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.totalCommissionPaid || 0)) : 0;
            const newBalance = roundMoney(prevBalance + netEarnings);
            const resolvedStoreName = clampString(storeData.name || entry.storeName, 100) || entry.storeName;
            const resolvedSellerName = clampString(storeData.ownerName || walletSnap.data()?.sellerName, 100) || 'Partner Seller';
            if (!walletSnap.exists) {
                tx.set(walletRef, {
                    sellerUid: entry.sellerUid,
                    storeId: entry.storeId,
                    storeName: resolvedStoreName,
                    sellerName: resolvedSellerName,
                    sellerEmail: clampString(storeData.ownerEmail, 160),
                    availableBalance: newBalance,
                    pendingBalance: 0,
                    totalEarnings: netEarnings,
                    totalWithdrawals: 0,
                    totalCommissionPaid: commissionAmount,
                    walletStatus: storeData.approvalStatus === 'APPROVED' && storeData.isActive === true ? 'active' : 'inactive',
                    suspensionReason: '',
                    lastTransactionId: earnTxId,
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            else {
                tx.update(walletRef, {
                    availableBalance: newBalance,
                    pendingBalance: prevPending,
                    totalEarnings: roundMoney(prevTotalEarnings + netEarnings),
                    totalWithdrawals: prevTotalWithdrawals,
                    totalCommissionPaid: roundMoney(prevCommissionPaid + commissionAmount),
                    lastTransactionId: earnTxId,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
            const commNote = effectiveRate > 0 ? `${effectiveRate}% commission deducted` : '0% commission';
            tx.set(earnTxRef, {
                transactionId: earnTxId,
                sellerUid: entry.sellerUid,
                storeId: entry.storeId,
                storeName: resolvedStoreName,
                orderId,
                orderNumber,
                withdrawalRequestId: '',
                type: 'order_earnings',
                amount: netEarnings,
                grossAmount: entry.grossSubtotal,
                commissionDeduction: commissionAmount,
                previousBalance: prevBalance,
                newBalance,
                status: 'completed',
                authorizedSource,
                authorizedByUid: actorUid,
                description: authorizedSource === 'rider_cod_collection'
                    ? `COD payment collected by rider for Order #${orderNumber} (${commNote}).`
                    : `Verified remittance earnings for Order #${orderNumber} (${commNote}).`,
                payoutReference: '',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            if (commissionAmount > 0) {
                tx.set(commTxRef, {
                    transactionId: commTxId,
                    sellerUid: entry.sellerUid,
                    storeId: entry.storeId,
                    storeName: resolvedStoreName,
                    orderId,
                    orderNumber,
                    withdrawalRequestId: '',
                    type: 'commission_deduction',
                    amount: -commissionAmount,
                    grossAmount: entry.grossSubtotal,
                    commissionDeduction: commissionAmount,
                    previousBalance: roundMoney(prevBalance + entry.grossSubtotal),
                    newBalance,
                    status: 'completed',
                    authorizedSource,
                    authorizedByUid: actorUid,
                    description: `BUHKARI HOUSE ${effectiveRate}% platform commission on Order #${orderNumber}.`,
                    payoutReference: '',
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                    createdAtMs: nowMs,
                });
                tx.set(commLedgerRef, {
                    commissionId: commTxId,
                    orderId,
                    orderNumber,
                    sellerUid: entry.sellerUid,
                    storeId: entry.storeId,
                    storeName: resolvedStoreName,
                    sellerName: resolvedSellerName,
                    entryType: 'deduction',
                    grossFoodSubtotal: entry.grossSubtotal,
                    deliveryFeeExcluded,
                    commissionRatePercent: effectiveRate,
                    commissionAmount,
                    sellerNetEarnings: netEarnings,
                    status: 'paid',
                    walletTransactionId: commTxId,
                    authorizedSource,
                    authorizedByUid: actorUid,
                    reason: `Automatic ${effectiveRate}% platform commission on food subtotal for Order #${orderNumber} (delivery fee excluded).`,
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                    createdAtMs: nowMs,
                });
            }
            creditedNow = true;
        });
        if (creditedNow) {
            await emitSellerWalletNotification({
                notificationId: `earn_${orderId}_${entry.sellerUid}`,
                sellerUid: entry.sellerUid,
                storeId: entry.storeId,
                storeName: entry.storeName,
                type: 'wallet_earnings',
                title: `COD Credited: ₱${formatPhpAmount(netEarnings)}`,
                message: commissionAmount > 0
                    ? `COD payment confirmed for Order #${orderNumber}. Net earnings ₱${formatPhpAmount(netEarnings)} (after ₱${formatPhpAmount(commissionAmount)} commission at ${effectiveRate}%) moved from Pending COD to your Available Balance.`
                    : `COD payment confirmed for Order #${orderNumber}. Net earnings ₱${formatPhpAmount(netEarnings)} (0% commission) moved from Pending COD to your Available Balance.`,
                relatedOrderId: orderId,
                orderNumber,
            });
        }
        totalCommission = roundMoney(totalCommission + commissionAmount);
        totalNet = roundMoney(totalNet + netEarnings);
        allocations.push({
            sellerUid: entry.sellerUid,
            storeId: entry.storeId,
            storeName: entry.storeName,
            grossSubtotal: entry.grossSubtotal,
            commissionRatePercent: effectiveRate,
            commissionAmount,
            netEarnings,
        });
    }
    await db.collection('rider_cod_collections').doc(collectionId).update({
        walletSettled: true,
        walletSettledAtMs: nowMs,
        commissionRatePercent: allocations.length === 1 ? allocations[0].commissionRatePercent : settings.commissionRatePercent,
        commissionAmount: totalCommission,
        netSellerAmount: totalNet,
        sellerAllocations: allocations.slice(0, 10),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
});
/**
 * 8C. CALLABLE: SELLER SUBMIT WITHDRAWAL REQUEST
 */
exports.submitSellerWithdrawal = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Seller withdrawal requests');
    if (!request.auth?.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Please sign in to submit a withdrawal request.');
    }
    const sellerUid = request.auth.uid;
    const payload = (request.data || {});
    const requestedAmount = roundMoney(Number(payload.requestedAmount || 0));
    const rawMethod = String(payload.withdrawalMethod || '').trim();
    if (rawMethod !== 'gcash' && rawMethod !== 'bank_transfer') {
        throw new https_1.HttpsError('invalid-argument', 'Withdrawal method must be GCash or Bank Transfer.');
    }
    const method = rawMethod;
    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
        throw new https_1.HttpsError('invalid-argument', 'Withdrawal amount must be greater than ₱0.');
    }
    const settings = await getPlatformWalletSettings();
    if (requestedAmount < settings.minWithdrawalAmount) {
        throw new https_1.HttpsError('failed-precondition', `Minimum withdrawal amount is ₱${formatPhpAmount(settings.minWithdrawalAmount)}.`);
    }
    if (requestedAmount > settings.maxWithdrawalAmount) {
        throw new https_1.HttpsError('failed-precondition', `Maximum withdrawal amount per request is ₱${formatPhpAmount(settings.maxWithdrawalAmount)}.`);
    }
    const rawKey = clampString(payload.idempotencyKey, 80).replace(/[^a-zA-Z0-9_-]/g, '');
    const requestId = rawKey
        ? makeSafeId('wdr', rawKey)
        : makeSafeId('wdr', `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
    const nowMs = Date.now();
    let notifMeta = null;
    await db.runTransaction(async (tx) => {
        const walletRef = db.collection('sellerWallets').doc(sellerUid);
        const payoutRef = db.collection('sellerPayoutAccounts').doc(sellerUid);
        const reqRef = db.collection('withdrawalRequests').doc(requestId);
        const existingQuery = db.collection('withdrawalRequests').where('sellerUid', '==', sellerUid);
        const [walletSnap, payoutSnap, existingReqSnap, sellerRequestsSnap] = await Promise.all([
            tx.get(walletRef),
            tx.get(payoutRef),
            tx.get(reqRef),
            tx.get(existingQuery),
        ]);
        if (existingReqSnap.exists) {
            throw new https_1.HttpsError('already-exists', 'This withdrawal request was already submitted. Please check your withdrawal history.');
        }
        if (!payoutSnap.exists) {
            throw new https_1.HttpsError('permission-denied', 'Complete your KYC verification to withdraw your earnings.');
        }
        const payout = payoutSnap.data() || {};
        const kycStatus = clampString(payout.kycStatus, 30) || 'not_submitted';
        if (kycStatus !== 'verified') {
            const kycMsg = kycStatus === 'pending'
                ? 'Your KYC application is under review. Please wait for admin approval.'
                : kycStatus === 'rejected'
                    ? "Your KYC application was rejected. Please review the admin's remarks and resubmit your documents."
                    : 'Complete your KYC verification to withdraw your earnings.';
            throw new https_1.HttpsError('permission-denied', kycMsg);
        }
        if (!walletSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', 'Active seller wallet not found.');
        }
        const wallet = walletSnap.data() || {};
        if (wallet.walletStatus !== 'active') {
            throw new https_1.HttpsError('permission-denied', 'Your seller wallet is currently suspended or inactive. Contact Admin for assistance.');
        }
        const storeId = clampString(wallet.storeId, 128);
        const storeSnap = await tx.get(db.collection('stores').doc(storeId));
        if (!storeSnap.exists ||
            storeSnap.data()?.ownerUid !== sellerUid ||
            storeSnap.data()?.approvalStatus !== 'APPROVED' ||
            storeSnap.data()?.isActive !== true) {
            throw new https_1.HttpsError('permission-denied', 'Only approved and active stores can submit withdrawal requests.');
        }
        let pendingSum = 0;
        for (const d of sellerRequestsSnap.docs) {
            const row = d.data() || {};
            if (row.status === 'pending') {
                const amt = roundMoney(Number(row.requestedAmount || 0));
                pendingSum = roundMoney(pendingSum + amt);
                const atMs = Number(row.requestedAtMs || 0);
                if (amt === requestedAmount &&
                    row.withdrawalMethod === method &&
                    atMs > 0 &&
                    Math.abs(nowMs - atMs) < 15_000) {
                    throw new https_1.HttpsError('already-exists', 'A matching withdrawal request was just submitted. Please wait a moment before trying again.');
                }
            }
        }
        const availableBalance = roundMoney(Number(wallet.availableBalance || 0));
        const withdrawableNow = roundMoney(Math.max(0, availableBalance - pendingSum));
        if (requestedAmount > withdrawableNow) {
            throw new https_1.HttpsError('failed-precondition', pendingSum > 0
                ? `Insufficient Earning Balance after pending withdrawal requests (₱${formatPhpAmount(withdrawableNow)} available).`
                : 'Requested amount exceeds available Earning Balance.');
        }
        const accountNumber = method === 'gcash'
            ? clampString(payout.gcashNumber, 40)
            : clampString(payout.bankAccountNumber, 40);
        const accountHolderName = method === 'gcash'
            ? clampString(payout.gcashAccountName, 100)
            : clampString(payout.bankAccountName, 100);
        const bankName = method === 'gcash' ? 'GCash' : clampString(payout.bankName, 80);
        if ((method === 'gcash' && (accountNumber.length < 7 || accountHolderName.length < 2)) ||
            (method === 'bank_transfer' &&
                (bankName.length < 2 || accountNumber.length < 4 || accountHolderName.length < 2))) {
            throw new https_1.HttpsError('failed-precondition', `Incomplete ${method === 'gcash' ? 'GCash' : 'Bank'} payout details.`);
        }
        const storeName = clampString(wallet.storeName, 100) || 'Partner Store';
        tx.set(reqRef, {
            requestId,
            sellerUid,
            sellerName: clampString(wallet.sellerName, 100) || 'Partner Seller',
            sellerEmail: clampString(wallet.sellerEmail, 160),
            storeId,
            storeName,
            requestedAmount,
            withdrawalMethod: method,
            accountNumber,
            accountHolderName,
            bankName,
            kycStatusSnapshot: 'verified',
            status: 'pending',
            payoutReference: '',
            rejectionReason: '',
            adminNote: '',
            processedByAdminUid: '',
            paidByAdminUid: '',
            requestedAtMs: nowMs,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        notifMeta = { storeId, storeName, bankName, accountNumber };
    });
    const resolvedMeta = notifMeta;
    if (resolvedMeta) {
        await emitSellerWalletNotification({
            notificationId: `sub_${requestId}`,
            sellerUid,
            storeId: resolvedMeta.storeId,
            storeName: resolvedMeta.storeName,
            type: 'withdrawal_submitted',
            title: `Withdrawal Submitted: ₱${formatPhpAmount(requestedAmount)}`,
            message: `Your withdrawal request (${requestId}) for ₱${formatPhpAmount(requestedAmount)} via ${resolvedMeta.bankName} (${resolvedMeta.accountNumber}) is pending Admin review.`,
        });
    }
    return { ok: true, requestId };
});
/**
 * 8D. CALLABLE: ADMIN APPROVE / MARK PAID / REJECT WITHDRAWAL (ATOMIC)
 */
exports.adminProcessWithdrawal = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Withdrawal processing');
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const requestId = clampString(data.requestId, 128);
    const action = clampString(data.action, 20);
    const payoutReference = clampString(data.payoutReference, 120);
    const rejectionReason = clampString(data.rejectionReason, 300);
    const adminNote = clampString(data.adminNote, 300);
    if (!requestId) {
        throw new https_1.HttpsError('invalid-argument', 'Withdrawal requestId is required.');
    }
    if (!['approve', 'mark_paid', 'reject'].includes(action)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid withdrawal action.');
    }
    if (action === 'mark_paid' && payoutReference.length < 3) {
        throw new https_1.HttpsError('invalid-argument', 'Payout reference number is required to mark Paid.');
    }
    if (action === 'reject' && rejectionReason.length < 4) {
        throw new https_1.HttpsError('invalid-argument', 'A clear rejection reason is required.');
    }
    const reqRef = db.collection('withdrawalRequests').doc(requestId);
    const nowMs = Date.now();
    let notifPayload = null;
    await db.runTransaction(async (tx) => {
        const reqSnap = await tx.get(reqRef);
        if (!reqSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Withdrawal request not found.');
        }
        const req = reqSnap.data() || {};
        const status = clampString(req.status, 20);
        const sellerUid = clampString(req.sellerUid, 128);
        const storeId = clampString(req.storeId, 128);
        const storeName = clampString(req.storeName, 100);
        const amount = roundMoney(Number(req.requestedAmount || 0));
        const walletRef = db.collection('sellerWallets').doc(sellerUid);
        const walletSnap = await tx.get(walletRef);
        if (!walletSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', 'Seller wallet does not exist.');
        }
        const wallet = walletSnap.data() || {};
        const prevAvailable = roundMoney(Number(wallet.availableBalance || 0));
        const prevPending = roundMoney(Number(wallet.pendingBalance || 0));
        const prevTotalWithdrawals = roundMoney(Number(wallet.totalWithdrawals || 0));
        if (action === 'approve') {
            if (status !== 'pending') {
                throw new https_1.HttpsError('failed-precondition', 'Only pending withdrawals can be approved.');
            }
            const payoutSnap = await tx.get(db.collection('sellerPayoutAccounts').doc(sellerUid));
            if (!payoutSnap.exists || payoutSnap.data()?.kycStatus !== 'verified') {
                throw new https_1.HttpsError('failed-precondition', 'Cannot approve withdrawal because this seller does not have verified KYC status.');
            }
            if (prevAvailable < amount) {
                throw new https_1.HttpsError('failed-precondition', 'Insufficient available wallet balance to reserve this withdrawal.');
            }
            const nextAvailable = roundMoney(prevAvailable - amount);
            const nextPending = roundMoney(prevPending + amount);
            const txId = makeSafeId('wres', requestId);
            const logId = makeSafeId('log_wapp', requestId);
            tx.update(walletRef, {
                availableBalance: nextAvailable,
                pendingBalance: nextPending,
                lastTransactionId: txId,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.update(reqRef, {
                status: 'processing',
                adminNote,
                processedByAdminUid: adminUid,
                approvedAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.set(db.collection('walletTransactions').doc(txId), {
                transactionId: txId,
                sellerUid,
                storeId,
                storeName,
                orderId: '',
                orderNumber: '',
                withdrawalRequestId: requestId,
                type: 'withdrawal_reservation',
                amount: -amount,
                grossAmount: amount,
                commissionDeduction: 0,
                previousBalance: prevAvailable,
                newBalance: nextAvailable,
                status: 'reserved',
                authorizedSource: 'admin_withdrawal_approval',
                authorizedByUid: adminUid,
                description: `Funds reserved for approved withdrawal ${requestId} (awaiting payout release).`,
                payoutReference: '',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            tx.set(db.collection('walletAuditLogs').doc(logId), {
                logId,
                action: 'withdrawal_approved',
                adminUid,
                sellerUid,
                storeId,
                relatedId: requestId,
                amount,
                previousBalance: prevAvailable,
                newBalance: nextAvailable,
                reason: adminNote || 'Withdrawal approved and reserved for payout processing.',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            notifPayload = {
                notificationId: `wapp_${requestId}`,
                sellerUid,
                storeId,
                storeName,
                type: 'withdrawal_approved',
                title: `Withdrawal Approved: ₱${formatPhpAmount(amount)}`,
                message: `Admin approved your withdrawal request (${requestId}). ₱${formatPhpAmount(amount)} is now reserved and processing for payout.`,
            };
        }
        else if (action === 'mark_paid') {
            if (status !== 'processing') {
                throw new https_1.HttpsError('failed-precondition', 'Withdrawals must be Approved (Processing) before marking Paid.');
            }
            if (prevPending < amount) {
                throw new https_1.HttpsError('failed-precondition', 'Reserved pending balance is insufficient.');
            }
            const nextPending = roundMoney(prevPending - amount);
            const nextTotalWithdrawals = roundMoney(prevTotalWithdrawals + amount);
            const txId = makeSafeId('wpay', requestId);
            const logId = makeSafeId('log_wpay', requestId);
            tx.update(walletRef, {
                pendingBalance: nextPending,
                totalWithdrawals: nextTotalWithdrawals,
                lastTransactionId: txId,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.update(reqRef, {
                status: 'paid',
                payoutReference,
                adminNote: adminNote || clampString(req.adminNote, 300),
                paidByAdminUid: adminUid,
                paidAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.set(db.collection('walletTransactions').doc(txId), {
                transactionId: txId,
                sellerUid,
                storeId,
                storeName,
                orderId: '',
                orderNumber: '',
                withdrawalRequestId: requestId,
                type: 'withdrawal_payment',
                amount: -amount,
                grossAmount: amount,
                commissionDeduction: 0,
                previousBalance: prevAvailable,
                newBalance: prevAvailable,
                status: 'completed',
                authorizedSource: 'admin_withdrawal_payment',
                authorizedByUid: adminUid,
                description: `Withdrawal ${requestId} paid out. Ref: ${payoutReference}.`,
                payoutReference,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            tx.set(db.collection('walletAuditLogs').doc(logId), {
                logId,
                action: 'withdrawal_paid',
                adminUid,
                sellerUid,
                storeId,
                relatedId: requestId,
                amount,
                previousBalance: prevPending,
                newBalance: nextPending,
                reason: `Paid with payout reference ${payoutReference}.`,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            notifPayload = {
                notificationId: `wpay_${requestId}`,
                sellerUid,
                storeId,
                storeName,
                type: 'withdrawal_paid',
                title: `Withdrawal Paid: ₱${formatPhpAmount(amount)}`,
                message: `Your withdrawal (${requestId}) of ₱${formatPhpAmount(amount)} has been sent! Payout Reference: ${payoutReference}.`,
            };
        }
        else if (action === 'reject') {
            if (status !== 'pending' && status !== 'processing') {
                throw new https_1.HttpsError('failed-precondition', 'Only pending or processing withdrawals can be rejected.');
            }
            const wasReserved = status === 'processing';
            const nextAvailable = wasReserved ? roundMoney(prevAvailable + amount) : prevAvailable;
            const nextPending = wasReserved ? roundMoney(Math.max(0, prevPending - amount)) : prevPending;
            const txId = makeSafeId('wref', requestId);
            const logId = makeSafeId('log_wrej', requestId);
            if (wasReserved) {
                tx.update(walletRef, {
                    availableBalance: nextAvailable,
                    pendingBalance: nextPending,
                    lastTransactionId: txId,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                tx.set(db.collection('walletTransactions').doc(txId), {
                    transactionId: txId,
                    sellerUid,
                    storeId,
                    storeName,
                    orderId: '',
                    orderNumber: '',
                    withdrawalRequestId: requestId,
                    type: 'withdrawal_refund',
                    amount,
                    grossAmount: amount,
                    commissionDeduction: 0,
                    previousBalance: prevAvailable,
                    newBalance: nextAvailable,
                    status: 'refunded',
                    authorizedSource: 'admin_withdrawal_rejection',
                    authorizedByUid: adminUid,
                    description: `Reserved funds refunded for rejected withdrawal ${requestId}: ${rejectionReason}`,
                    payoutReference: '',
                    createdAt: firestore_1.FieldValue.serverTimestamp(),
                    createdAtMs: nowMs,
                });
            }
            tx.update(reqRef, {
                status: 'rejected',
                rejectionReason,
                processedByAdminUid: adminUid,
                rejectedAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.set(db.collection('walletAuditLogs').doc(logId), {
                logId,
                action: 'withdrawal_rejected',
                adminUid,
                sellerUid,
                storeId,
                relatedId: requestId,
                amount,
                previousBalance: prevAvailable,
                newBalance: nextAvailable,
                reason: rejectionReason,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            notifPayload = {
                notificationId: `wrej_${requestId}`,
                sellerUid,
                storeId,
                storeName,
                type: 'withdrawal_rejected',
                title: `Withdrawal Rejected: ₱${formatPhpAmount(amount)}`,
                message: `Your withdrawal request (${requestId}) was rejected. Reason: ${rejectionReason}${wasReserved ? ' Reserved funds have been returned to your available balance.' : ''}`,
            };
        }
    });
    if (notifPayload) {
        await emitSellerWalletNotification(notifPayload);
    }
    return { ok: true, requestId, action };
});
/**
 * 8E. CALLABLE: ADMIN MANUAL WALLET ADJUSTMENT (LOGGED & NON-NEGATIVE)
 */
exports.adminAdjustSellerWallet = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Manual wallet adjustments');
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const sellerUid = clampString(data.sellerUid, 128);
    const amount = roundMoney(Number(data.amount || 0));
    const reason = clampString(data.reason, 300);
    if (!sellerUid)
        throw new https_1.HttpsError('invalid-argument', 'sellerUid is required.');
    if (!Number.isFinite(amount) || amount === 0) {
        throw new https_1.HttpsError('invalid-argument', 'Adjustment amount must be non-zero.');
    }
    if (reason.length < 4) {
        throw new https_1.HttpsError('invalid-argument', 'Please provide a clear audit reason (min 4 chars).');
    }
    const walletRef = db.collection('sellerWallets').doc(sellerUid);
    const nowMs = Date.now();
    const txId = makeSafeId('adj', `${sellerUid}_${nowMs.toString(36)}`);
    const logId = makeSafeId('log_adj', `${sellerUid}_${nowMs.toString(36)}`);
    let storeId = '';
    let storeName = '';
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(walletRef);
        if (!snap.exists) {
            throw new https_1.HttpsError('not-found', 'Seller wallet not found.');
        }
        const wallet = snap.data() || {};
        const prevAvailable = roundMoney(Number(wallet.availableBalance || 0));
        const nextAvailable = roundMoney(prevAvailable + amount);
        if (nextAvailable < 0) {
            throw new https_1.HttpsError('failed-precondition', 'Adjustment rejected: wallet available balance cannot become negative.');
        }
        storeId = clampString(wallet.storeId, 128);
        storeName = clampString(wallet.storeName, 100);
        const prevTotalEarnings = roundMoney(Number(wallet.totalEarnings || 0));
        tx.update(walletRef, {
            availableBalance: nextAvailable,
            totalEarnings: amount > 0 ? roundMoney(prevTotalEarnings + amount) : prevTotalEarnings,
            lastTransactionId: txId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('walletTransactions').doc(txId), {
            transactionId: txId,
            sellerUid,
            storeId,
            storeName,
            orderId: '',
            orderNumber: '',
            withdrawalRequestId: '',
            type: 'admin_adjustment',
            amount,
            grossAmount: Math.abs(amount),
            commissionDeduction: 0,
            previousBalance: prevAvailable,
            newBalance: nextAvailable,
            status: 'completed',
            authorizedSource: 'admin_manual_adjustment',
            authorizedByUid: adminUid,
            description: `Admin adjustment (${amount > 0 ? 'Credit' : 'Debit'}): ${reason}`,
            payoutReference: '',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        tx.set(db.collection('walletAuditLogs').doc(logId), {
            logId,
            action: 'manual_adjustment',
            adminUid,
            sellerUid,
            storeId,
            relatedId: txId,
            amount,
            previousBalance: prevAvailable,
            newBalance: nextAvailable,
            reason,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
    });
    if (amount > 0) {
        await emitSellerWalletNotification({
            notificationId: `adj_${txId}`,
            sellerUid,
            storeId,
            storeName,
            type: 'wallet_earnings',
            title: `Wallet Credited: ₱${formatPhpAmount(amount)}`,
            message: `BUHKARI HOUSE Admin applied a wallet credit of ₱${formatPhpAmount(amount)}. Note: ${reason}`,
        });
    }
    return { ok: true, transactionId: txId };
});
/**
 * 8F. TRIGGER: AUTOMATIC IDEMPOTENT COMMISSION REVERSAL ON ORDER CANCELLATION / REFUND
 */
exports.onOrderCancelledReverseCommission = (0, firestore_2.onDocumentUpdated)({
    document: 'orders/{orderId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const before = event.data?.before.data();
    const after = event.data?.after.data();
    if (!after)
        return;
    const prevStatus = clampString(before?.status, 40);
    const nextStatus = clampString(after.status, 40);
    if (nextStatus !== 'cancelled' || prevStatus === 'cancelled')
        return;
    if ((await getPlatformLaunchModeServer()) !== 'official_launch') {
        logger.info('Skipping commission reversal trigger while platform is in Pre-Launch Mode.');
        return;
    }
    const orderId = event.params.orderId;
    const orderNumber = getOrderNumber(after, orderId);
    const deliveryFeeExcluded = Math.max(0, roundMoney(Number(after.deliveryFee || 0)));
    const cancelReason = clampString(after.cancelReason, 240) ||
        `Automatic commission reversal for cancelled Order #${orderNumber}.`;
    const sellerSet = new Map();
    const items = Array.isArray(after.items) ? after.items : [];
    for (const item of items) {
        const storeId = clampString(item.storeId || after.storeId, 128);
        const sellerUid = clampString(item.ownerUid || item.storeOwnerUid || after.storeOwnerUid, 128);
        const storeName = clampString(item.storeName || after.storeName, 100) || 'Partner Store';
        if (storeId && storeId !== 'buhkari_house' && sellerUid) {
            sellerSet.set(sellerUid, { storeId, storeName });
        }
    }
    if (sellerSet.size === 0) {
        const storeId = clampString(after.storeId, 128);
        const sellerUid = clampString(after.storeOwnerUid, 128);
        const storeName = clampString(after.storeName, 100) || 'Partner Store';
        if (storeId && storeId !== 'buhkari_house' && sellerUid) {
            sellerSet.set(sellerUid, { storeId, storeName });
        }
    }
    const nowMs = Date.now();
    for (const [sellerUid, meta] of sellerSet.entries()) {
        const commId = makeSafeId('comm', `${orderId}_${sellerUid}`);
        const revId = makeSafeId('commrev', `${orderId}_${sellerUid}`);
        const origCommRef = db.collection('commissionTransactions').doc(commId);
        const origWalletCommRef = db.collection('walletTransactions').doc(commId);
        const revCommRef = db.collection('commissionTransactions').doc(revId);
        const revWalletTxRef = db.collection('walletTransactions').doc(revId);
        const walletRef = db.collection('sellerWallets').doc(sellerUid);
        let refunded = 0;
        await db.runTransaction(async (tx) => {
            const [revCommSnap, revWalletSnap, origCommSnap, origWalletSnap, walletSnap] = await Promise.all([
                tx.get(revCommRef),
                tx.get(revWalletTxRef),
                tx.get(origCommRef),
                tx.get(origWalletCommRef),
                tx.get(walletRef),
            ]);
            if (revCommSnap.exists || revWalletSnap.exists)
                return; // Strict idempotency
            if (!walletSnap.exists)
                return;
            let commAmount = 0;
            let grossFoodSubtotal = 0;
            let ratePercent = 0;
            let sellerNet = 0;
            let resolvedStoreName = meta.storeName;
            let resolvedSellerName = clampString(walletSnap.data()?.sellerName, 100) || 'Partner Seller';
            if (origCommSnap.exists) {
                const d = origCommSnap.data() || {};
                commAmount = Math.abs(roundMoney(Number(d.commissionAmount || 0)));
                grossFoodSubtotal = Math.max(0, roundMoney(Number(d.grossFoodSubtotal || 0)));
                ratePercent = Math.max(0, Math.min(50, roundMoney(Number(d.commissionRatePercent || 0))));
                sellerNet = Math.max(0, roundMoney(Number(d.sellerNetEarnings || 0)));
                resolvedStoreName = clampString(d.storeName || meta.storeName, 100) || meta.storeName;
                resolvedSellerName = clampString(d.sellerName || resolvedSellerName, 100) || resolvedSellerName;
            }
            else if (origWalletSnap.exists) {
                const d = origWalletSnap.data() || {};
                commAmount = Math.abs(roundMoney(Number(d.commissionDeduction || Math.abs(Number(d.amount || 0)))));
                grossFoodSubtotal = Math.max(0, roundMoney(Number(d.grossAmount || 0)));
                ratePercent =
                    grossFoodSubtotal > 0
                        ? Math.max(0, Math.min(50, roundMoney((commAmount / grossFoodSubtotal) * 100)))
                        : 0;
                sellerNet = roundMoney(Math.max(0, grossFoodSubtotal - commAmount));
            }
            else {
                return; // No commission was ever deducted for this order
            }
            if (commAmount <= 0)
                return;
            const wData = walletSnap.data() || {};
            const prevAvail = roundMoney(Number(wData.availableBalance || 0));
            const nextAvail = roundMoney(prevAvail + commAmount);
            const prevCommPaid = roundMoney(Number(wData.totalCommissionPaid || 0));
            const nextCommPaid = roundMoney(Math.max(0, prevCommPaid - commAmount));
            tx.update(walletRef, {
                availableBalance: nextAvail,
                totalCommissionPaid: nextCommPaid,
                lastTransactionId: revId,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
            tx.set(revWalletTxRef, {
                transactionId: revId,
                sellerUid,
                storeId: meta.storeId,
                storeName: resolvedStoreName,
                orderId,
                orderNumber,
                withdrawalRequestId: '',
                type: 'commission_refund',
                amount: commAmount,
                grossAmount: grossFoodSubtotal,
                commissionDeduction: 0,
                previousBalance: prevAvail,
                newBalance: nextAvail,
                status: 'reversed',
                authorizedSource: 'cloud_function',
                authorizedByUid: 'system_commission_reversal',
                description: `Commission refunded (₱${formatPhpAmount(commAmount)}) for cancelled Order #${orderNumber}.`,
                payoutReference: '',
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            tx.set(revCommRef, {
                commissionId: revId,
                orderId,
                orderNumber,
                sellerUid,
                storeId: meta.storeId,
                storeName: resolvedStoreName,
                sellerName: resolvedSellerName,
                entryType: 'reversal',
                grossFoodSubtotal,
                deliveryFeeExcluded,
                commissionRatePercent: ratePercent,
                commissionAmount: -commAmount,
                sellerNetEarnings: sellerNet,
                status: 'reversed',
                walletTransactionId: revId,
                authorizedSource: 'cloud_function',
                authorizedByUid: 'system_commission_reversal',
                reason: cancelReason,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                createdAtMs: nowMs,
            });
            refunded = commAmount;
        });
        if (refunded > 0) {
            await emitSellerWalletNotification({
                notificationId: `crev_${orderId}_${sellerUid}`,
                sellerUid,
                storeId: meta.storeId,
                storeName: meta.storeName,
                type: 'wallet_earnings',
                title: `Commission Refunded: ₱${formatPhpAmount(refunded)}`,
                message: `₱${formatPhpAmount(refunded)} platform commission was refunded to your wallet for cancelled Order #${orderNumber}.`,
                relatedOrderId: orderId,
                orderNumber,
            });
        }
    }
});
/**
 * 8G. CALLABLE: ADMIN UPDATE SELLER COMMISSION SETTING (SERVER-VALIDATED)
 */
exports.adminUpdateSellerCommissionSetting = (0, https_1.onCall)(async (request) => {
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const sellerUid = clampString(data.sellerUid, 128);
    const storeId = clampString(data.storeId, 128);
    const storeName = clampString(data.storeName, 100) || 'Partner Store';
    const sellerName = clampString(data.sellerName, 100) || 'Partner Seller';
    const commissionEnabled = data.commissionEnabled !== false;
    const useDefaultRate = data.useDefaultRate !== false;
    const customRate = roundMoney(Number(data.customCommissionRatePercent ?? 0));
    const notes = clampString(data.notes, 240);
    if (!sellerUid || !storeId) {
        throw new https_1.HttpsError('invalid-argument', 'sellerUid and storeId are required.');
    }
    if (!Number.isFinite(customRate) || customRate < 0 || customRate > 50) {
        throw new https_1.HttpsError('invalid-argument', 'Commission percentage must be between 0% and 50%.');
    }
    const configRef = db.collection('sellerCommissionSettings').doc(sellerUid);
    const nowMs = Date.now();
    const logId = makeSafeId('log_scfg', `${sellerUid}_${nowMs.toString(36)}`);
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(configRef);
        const prevRate = snap.exists
            ? roundMoney(Number(snap.data()?.customCommissionRatePercent || 0))
            : 0;
        if (!snap.exists) {
            tx.set(configRef, {
                sellerUid,
                storeId,
                storeName,
                sellerName,
                commissionEnabled,
                useDefaultRate,
                customCommissionRatePercent: customRate,
                notes,
                updatedByAdminUid: adminUid,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        else {
            tx.update(configRef, {
                storeId,
                storeName,
                sellerName,
                commissionEnabled,
                useDefaultRate,
                customCommissionRatePercent: customRate,
                notes,
                updatedByAdminUid: adminUid,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        tx.set(db.collection('walletAuditLogs').doc(logId), {
            logId,
            action: 'commission_settings_updated',
            adminUid,
            sellerUid,
            storeId,
            relatedId: sellerUid,
            amount: commissionEnabled && !useDefaultRate ? customRate : 0,
            previousBalance: prevRate,
            newBalance: customRate,
            reason: `Admin updated commission for "${storeName}" (enabled=${commissionEnabled}, useDefault=${useDefaultRate}, custom=${customRate}%).`,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
    });
    return { ok: true, sellerUid };
});
const FEATURED_PLAN_KEYS = ['1d', '3d', '7d', '14d', '15d', '30d'];
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MS_24_HOURS = 24 * 60 * 60 * 1000;
const MS_1_HOUR = 60 * 60 * 1000;
const DEFAULT_FEATURED_PLANS = {
    '1d': { planKey: '1d', durationDays: 1, label: '1 Day', price: 20, enabled: true },
    '3d': { planKey: '3d', durationDays: 3, label: '3 Days', price: 50, enabled: true },
    '7d': { planKey: '7d', durationDays: 7, label: '7 Days', price: 100, enabled: true },
    '14d': { planKey: '14d', durationDays: 14, label: '14 Days', price: 180, enabled: true },
    '15d': { planKey: '15d', durationDays: 15, label: '15 Days', price: 190, enabled: true },
    '30d': { planKey: '30d', durationDays: 30, label: '30 Days (1 Month)', price: 350, enabled: true },
};
const DEFAULT_FEATURED_PAID_SLOT_PRICE = 50;
const DEFAULT_MAX_PAID_FEATURED_PER_SELLER = 5;
function isFeaturedPlanKey(val) {
    return typeof val === 'string' && FEATURED_PLAN_KEYS.includes(val);
}
function normalizeServerFeaturedSettings(raw) {
    const data = raw || {};
    const rawPlans = (data.plans && typeof data.plans === 'object'
        ? data.plans
        : {});
    const plans = {};
    for (const key of FEATURED_PLAN_KEYS) {
        const def = DEFAULT_FEATURED_PLANS[key];
        const incoming = rawPlans[key] || {};
        const priceNum = roundMoney(Number(incoming.price));
        plans[key] = {
            planKey: key,
            durationDays: def.durationDays,
            label: def.label,
            price: Number.isFinite(priceNum) && priceNum > 0 && priceNum <= 100000 ? priceNum : def.price,
            enabled: incoming.enabled !== false,
        };
    }
    const maxPaidRaw = Math.floor(Number(data.maxPaidFeaturedPerSeller));
    const maxFeaturedRaw = Math.floor(Number(data.maxFeaturedPerSeller));
    const maxPaidFeaturedPerSeller = Number.isFinite(maxPaidRaw) && maxPaidRaw >= 0 && maxPaidRaw <= 50
        ? maxPaidRaw
        : Number.isFinite(maxFeaturedRaw) && maxFeaturedRaw >= 1
            ? Math.max(0, Math.min(50, maxFeaturedRaw - 1))
            : DEFAULT_MAX_PAID_FEATURED_PER_SELLER;
    const enabledPrices = FEATURED_PLAN_KEYS.map((k) => plans[k])
        .filter((p) => p.enabled)
        .map((p) => p.price);
    const lowestPrice = enabledPrices.length > 0 ? Math.min(...enabledPrices) : DEFAULT_FEATURED_PAID_SLOT_PRICE;
    return {
        paidSlotsEnabled: data.paidSlotsEnabled !== false,
        paidSlotPrice: roundMoney(Number(data.paidSlotPrice) > 0 ? Number(data.paidSlotPrice) : lowestPrice),
        maxPaidFeaturedPerSeller,
        maxFeaturedPerSeller: Math.min(50, 1 + maxPaidFeaturedPerSeller),
        plans,
    };
}
function formatManilaDateTime(ms) {
    try {
        return new Intl.DateTimeFormat('en-PH', {
            timeZone: 'Asia/Manila',
            month: 'short',
            day: 'numeric',
            year: 'numeric',
            hour: 'numeric',
            minute: '2-digit',
        }).format(new Date(ms));
    }
    catch {
        return new Date(ms).toISOString();
    }
}
function readTimestampMs(value) {
    if (!value)
        return 0;
    if (typeof value === 'number' && Number.isFinite(value))
        return value;
    if (value instanceof firestore_1.Timestamp)
        return value.toMillis();
    if (typeof value === 'object' && value !== null && 'toMillis' in value) {
        const fn = value.toMillis;
        if (typeof fn === 'function')
            return fn();
    }
    return 0;
}
async function emitFeaturedSellerNotification(params) {
    const cleanId = sanitizeDocId(params.notificationId);
    const notifRef = db.collection('notifications').doc(cleanId);
    try {
        await notifRef.create({
            notificationId: cleanId,
            recipientUid: params.sellerUid,
            storeId: clampString(params.storeId, 128),
            storeName: clampString(params.storeName, 100),
            type: params.type,
            title: clampString(params.title, 140),
            message: clampString(params.message, 600),
            relatedOrderId: clampString(params.featuredId, 128),
            orderNumber: '',
            actionTarget: 'featured_menu',
            isRead: false,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
    catch (err) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? err.code : '';
        // code 6 = ALREADY_EXISTS: strict once-only deduplication
        if (code === 6 || String(code).includes('already-exists')) {
            return;
        }
        throw err;
    }
}
/**
 * 9A. CALLABLE: SELLER PURCHASE PAID FEATURED DISH SUBSCRIPTION
 * Server-validates seller identity, store/product ownership, plan configuration,
 * idempotency key (no duplicate deductions), max paid limit, wallet balance, and
 * atomically creates subscription + wallet deduction + payment history + dish listing.
 */
exports.purchaseFeaturedDishSlot = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Paid Featured Dish purchases');
    if (!request.auth?.uid) {
        throw new https_1.HttpsError('unauthenticated', 'You must be signed in to purchase a featured dish plan.');
    }
    const sellerUid = request.auth.uid;
    const data = (request.data || {});
    const storeId = clampString(data.storeId, 128);
    const productId = clampString(data.productId, 128);
    const rawPlanKey = clampString(data.planKey || '3d', 10);
    const idempotencyKey = sanitizeDocId(clampString(data.idempotencyKey, 80) ||
        `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}_${sellerUid.slice(0, 10)}`);
    if (!storeId || !productId) {
        throw new https_1.HttpsError('invalid-argument', 'storeId and productId are required.');
    }
    if (!isFeaturedPlanKey(rawPlanKey)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid featured duration plan selected.');
    }
    const planKey = rawPlanKey;
    const featuredId = sanitizeDocId(`paid_${sellerUid}_${productId}`);
    const freeFeaturedId = sanitizeDocId(`free_${sellerUid}`);
    const paymentId = makeSafeId('fmpay', idempotencyKey);
    const subscriptionId = makeSafeId('fmsub', idempotencyKey);
    const nowMs = Date.now();
    const settingsRef = db.collection('featuredMenuSettings').doc('default');
    const storeRef = db.collection('stores').doc(storeId);
    const productRef = db.collection('products').doc(productId);
    const walletRef = db.collection('sellerWallets').doc(sellerUid);
    const freeRef = db.collection('featuredDishes').doc(freeFeaturedId);
    const paidRef = db.collection('featuredDishes').doc(featuredId);
    const walletTxRef = db.collection('walletTransactions').doc(paymentId);
    const paymentRef = db.collection('featuredMenuPayments').doc(paymentId);
    const subRef = db.collection('featuredDishSubscriptions').doc(subscriptionId);
    const sellerFeaturedQuery = db.collection('featuredDishes').where('sellerUid', '==', sellerUid);
    const result = await db.runTransaction(async (tx) => {
        const [existingPaySnap, settingsSnap, storeSnap, productSnap, walletSnap, freeSnap, paidSnap, existingListSnap,] = await Promise.all([
            tx.get(paymentRef),
            tx.get(settingsRef),
            tx.get(storeRef),
            tx.get(productRef),
            tx.get(walletRef),
            tx.get(freeRef),
            tx.get(paidRef),
            tx.get(sellerFeaturedQuery),
        ]);
        // Strict idempotency: if this paymentId already completed, return the receipt without charging again
        if (existingPaySnap.exists) {
            const existingPay = existingPaySnap.data() || {};
            return {
                featuredId: String(existingPay.featuredId || featuredId),
                subscriptionId: String(existingPay.subscriptionId || subscriptionId),
                paymentId,
                planKey: (existingPay.planKey || planKey),
                durationDays: Number(existingPay.durationDays) || DEFAULT_FEATURED_PLANS[planKey].durationDays,
                feePaid: roundMoney(Number(existingPay.amount) || 0),
                previousBalance: roundMoney(Number(existingPay.previousBalance) || 0),
                newBalance: roundMoney(Number(existingPay.newBalance) || 0),
                expiresAtMs: Number(existingPay.expiresAtMs) || nowMs,
                storeName: String(existingPay.storeName || 'Partner Store'),
                dishName: String(existingPay.dishName || 'Featured Dish'),
                deduplicated: true,
            };
        }
        if (!storeSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Store not found.');
        }
        const store = storeSnap.data() || {};
        if (store.ownerUid !== sellerUid || store.approvalStatus !== 'APPROVED' || store.isActive !== true) {
            throw new https_1.HttpsError('permission-denied', 'Only approved and active partner store owners can purchase Featured Menu plans.');
        }
        if (!productSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Selected dish does not exist in your Food Menu.');
        }
        const product = productSnap.data() || {};
        if (product.ownerUid !== sellerUid || product.storeId !== storeId) {
            throw new https_1.HttpsError('permission-denied', 'You can only feature dishes that belong to your store.');
        }
        const settings = normalizeServerFeaturedSettings(settingsSnap.exists ? settingsSnap.data() : null);
        const plan = settings.plans[planKey];
        if (!settings.paidSlotsEnabled) {
            throw new https_1.HttpsError('failed-precondition', 'Paid featured dish plans are currently disabled by Admin.');
        }
        if (!plan || !plan.enabled) {
            throw new https_1.HttpsError('failed-precondition', `The ${DEFAULT_FEATURED_PLANS[planKey].label} duration plan is currently disabled by Admin.`);
        }
        if (freeSnap.exists && freeSnap.data()?.productId === productId) {
            throw new https_1.HttpsError('already-exists', 'This dish is already in your permanent FREE Featured slot.');
        }
        if (paidSnap.exists) {
            const existingPaid = paidSnap.data() || {};
            const existingExpMs = readTimestampMs(existingPaid.expiresAt) || Number(existingPaid.expiresAtMs) || 0;
            const isCurrentlyExpired = existingPaid.subscriptionStatus === 'expired' || (existingExpMs > 0 && existingExpMs <= nowMs);
            if (!isCurrentlyExpired) {
                throw new https_1.HttpsError('already-exists', 'This dish already has an active paid featured subscription. Use Renew to extend it.');
            }
            throw new https_1.HttpsError('already-exists', 'This dish already has a featured slot record. Please use the Renew button to reactivate it.');
        }
        // Count active non-expired paid featured dishes against maxPaidFeaturedPerSeller
        const activePaidCount = existingListSnap.docs.filter((d) => {
            const item = d.data() || {};
            if (item.slotType !== 'paid' || item.status === 'removed')
                return false;
            const expMs = readTimestampMs(item.expiresAt) || Number(item.expiresAtMs) || 0;
            if (item.subscriptionStatus === 'expired')
                return false;
            if (expMs > 0 && expMs <= nowMs)
                return false;
            return true;
        }).length;
        if (activePaidCount + 1 > settings.maxPaidFeaturedPerSeller) {
            throw new https_1.HttpsError('failed-precondition', `You have reached the maximum of ${settings.maxPaidFeaturedPerSeller} active paid featured dishes per store.`);
        }
        if (!walletSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', `Insufficient Top-Up Balance. Required: ₱${formatPhpAmount(plan.price)}. Please Cash In first.`);
        }
        const wallet = walletSnap.data() || {};
        if (wallet.walletStatus !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your Seller Wallet is not active. Please contact Admin.');
        }
        const fee = roundMoney(plan.price);
        const prevTopUp = roundMoney(Number(wallet.topUpBalance) || 0);
        const prevPromoSpent = roundMoney(Number(wallet.totalPromoSpent) || 0);
        if (prevTopUp < fee) {
            throw new https_1.HttpsError('failed-precondition', `Insufficient Top-Up Balance. Available Top-Up: ₱${formatPhpAmount(prevTopUp)}, required: ₱${formatPhpAmount(fee)}. Please Cash In or transfer from your Earning Balance.`);
        }
        const nextTopUp = roundMoney(prevTopUp - fee);
        const nextPromoSpent = roundMoney(prevPromoSpent + fee);
        const dishName = clampString(product.name, 120) || 'Featured Dish';
        const storeName = clampString(store.name, 100) || 'Partner Store';
        const sellerName = clampString(store.ownerName || wallet.sellerName, 100) || 'Partner Seller';
        const expiresAtMs = nowMs + plan.durationDays * MS_PER_DAY;
        const expiresAtTs = firestore_1.Timestamp.fromMillis(expiresAtMs);
        tx.update(walletRef, {
            topUpBalance: nextTopUp,
            totalPromoSpent: nextPromoSpent,
            lastTransactionId: paymentId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(walletTxRef, {
            transactionId: paymentId,
            sellerUid,
            storeId,
            storeName,
            orderId: '',
            orderNumber: '',
            withdrawalRequestId: '',
            type: 'featured_menu_fee',
            amount: -fee,
            grossAmount: fee,
            commissionDeduction: 0,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            status: 'completed',
            authorizedSource: 'cloud_function',
            authorizedByUid: sellerUid,
            description: `Featured Menu (${plan.label}) for "${dishName}" paid via Top-Up Balance — ₱${formatPhpAmount(fee)}.`,
            payoutReference: featuredId,
            walletBucket: 'topup',
            sourceWallet: 'topup',
            destinationWallet: 'platform_featured',
            idempotencyKey,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        tx.set(paymentRef, {
            paymentId,
            featuredId,
            subscriptionId,
            sellerUid,
            sellerName,
            storeId,
            storeName,
            productId,
            dishName,
            planKey,
            durationDays: plan.durationDays,
            planLabel: plan.label,
            isRenewal: false,
            idempotencyKey,
            amount: fee,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            walletTransactionId: paymentId,
            status: 'completed',
            authorizedSource: 'cloud_function',
            expiresAtMs,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        tx.set(subRef, {
            subscriptionId,
            featuredId,
            sellerUid,
            sellerName,
            storeId,
            storeName,
            productId,
            dishName,
            planKey,
            durationDays: plan.durationDays,
            planLabel: plan.label,
            amountPaid: fee,
            paymentId,
            walletTransactionId: paymentId,
            idempotencyKey,
            isRenewal: false,
            previousSubscriptionId: '',
            purchasedAt: firestore_1.FieldValue.serverTimestamp(),
            activatedAt: firestore_1.FieldValue.serverTimestamp(),
            expiresAt: expiresAtTs,
            purchasedAtMs: nowMs,
            activatedAtMs: nowMs,
            expiresAtMs,
            status: 'active',
            notified24hSent: false,
            notified1hSent: false,
            notifiedExpiredSent: false,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(paidRef, {
            featuredId,
            sellerUid,
            storeId,
            storeName,
            productId,
            dishName,
            category: clampString(product.category, 80) || 'Menu',
            description: clampString(product.description, 500),
            price: roundMoney(Number(product.price) || 0),
            servingSize: clampString(product.servingSize, 80),
            imageUrl: clampString(product.imageUrl, 2000),
            isAvailable: product.isAvailable !== false,
            slotType: 'paid',
            status: 'approved',
            feePaid: fee,
            paymentId,
            activeSubscriptionId: subscriptionId,
            planKey,
            durationDays: plan.durationDays,
            planLabel: plan.label,
            subscriptionStatus: 'active',
            purchasedAt: firestore_1.FieldValue.serverTimestamp(),
            purchasedAtMs: nowMs,
            expiresAt: expiresAtTs,
            expiresAtMs,
            isRenewed: false,
            renewalCount: 0,
            moderationReason: '',
            moderatedByAdminUid: '',
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        return {
            featuredId,
            subscriptionId,
            paymentId,
            planKey,
            durationDays: plan.durationDays,
            feePaid: fee,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            expiresAtMs,
            storeName,
            dishName,
            deduplicated: false,
        };
    });
    if (!result.deduplicated) {
        await emitFeaturedSellerNotification({
            notificationId: `fmsub_act_${result.paymentId}`,
            sellerUid,
            storeId,
            storeName: result.storeName,
            featuredId: result.featuredId,
            type: 'featured_activated',
            title: `Featured Dish Active (${DEFAULT_FEATURED_PLANS[result.planKey].label})`,
            message: `"${result.dishName}" is now featured on the Buhkari House Customer Menu until ${formatManilaDateTime(result.expiresAtMs)}.`,
        });
    }
    return result;
});
/**
 * 9A-2. CALLABLE: SELLER RENEW PAID FEATURED DISH SUBSCRIPTION
 * Supports renewing active, expiring, or expired paid dishes.
 * - Before expiration: extends existing expiration date (oldExpiresAt + durationDays),
 *   marks prior subscription as 'renewed'.
 * - After expiration: starts fresh from renewal time (now + durationDays),
 *   keeps prior subscription 'expired' in history.
 */
exports.renewFeaturedDishSlot = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Paid Featured Dish renewals');
    if (!request.auth?.uid) {
        throw new https_1.HttpsError('unauthenticated', 'You must be signed in to renew a featured dish.');
    }
    const sellerUid = request.auth.uid;
    const data = (request.data || {});
    const storeId = clampString(data.storeId, 128);
    const productId = clampString(data.productId, 128);
    const rawPlanKey = clampString(data.planKey || '7d', 10);
    const idempotencyKey = sanitizeDocId(clampString(data.idempotencyKey, 80) ||
        `ren_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}_${sellerUid.slice(0, 10)}`);
    if (!storeId || !productId) {
        throw new https_1.HttpsError('invalid-argument', 'storeId and productId are required.');
    }
    if (!isFeaturedPlanKey(rawPlanKey)) {
        throw new https_1.HttpsError('invalid-argument', 'Invalid featured duration plan selected.');
    }
    const planKey = rawPlanKey;
    const featuredId = sanitizeDocId(`paid_${sellerUid}_${productId}`);
    const paymentId = makeSafeId('fmpay', idempotencyKey);
    const subscriptionId = makeSafeId('fmsub', idempotencyKey);
    const nowMs = Date.now();
    const settingsRef = db.collection('featuredMenuSettings').doc('default');
    const storeRef = db.collection('stores').doc(storeId);
    const productRef = db.collection('products').doc(productId);
    const walletRef = db.collection('sellerWallets').doc(sellerUid);
    const paidRef = db.collection('featuredDishes').doc(featuredId);
    const walletTxRef = db.collection('walletTransactions').doc(paymentId);
    const paymentRef = db.collection('featuredMenuPayments').doc(paymentId);
    const subRef = db.collection('featuredDishSubscriptions').doc(subscriptionId);
    const sellerFeaturedQuery = db.collection('featuredDishes').where('sellerUid', '==', sellerUid);
    const result = await db.runTransaction(async (tx) => {
        const [existingPaySnap, settingsSnap, storeSnap, productSnap, walletSnap, paidSnap, existingListSnap,] = await Promise.all([
            tx.get(paymentRef),
            tx.get(settingsRef),
            tx.get(storeRef),
            tx.get(productRef),
            tx.get(walletRef),
            tx.get(paidRef),
            tx.get(sellerFeaturedQuery),
        ]);
        if (existingPaySnap.exists) {
            const existingPay = existingPaySnap.data() || {};
            return {
                featuredId,
                subscriptionId: String(existingPay.subscriptionId || subscriptionId),
                paymentId,
                planKey: (existingPay.planKey || planKey),
                durationDays: Number(existingPay.durationDays) || DEFAULT_FEATURED_PLANS[planKey].durationDays,
                feePaid: roundMoney(Number(existingPay.amount) || 0),
                previousBalance: roundMoney(Number(existingPay.previousBalance) || 0),
                newBalance: roundMoney(Number(existingPay.newBalance) || 0),
                expiresAtMs: Number(existingPay.expiresAtMs) || nowMs,
                extendedExisting: Boolean(existingPay.extendedExisting),
                storeName: String(existingPay.storeName || 'Partner Store'),
                dishName: String(existingPay.dishName || 'Featured Dish'),
                deduplicated: true,
            };
        }
        if (!storeSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Store not found.');
        }
        const store = storeSnap.data() || {};
        if (store.ownerUid !== sellerUid || store.approvalStatus !== 'APPROVED' || store.isActive !== true) {
            throw new https_1.HttpsError('permission-denied', 'Only approved and active partner store owners can renew Featured Menu plans.');
        }
        if (!productSnap.exists) {
            throw new https_1.HttpsError('not-found', 'This dish no longer exists in your Food Menu.');
        }
        const product = productSnap.data() || {};
        if (product.ownerUid !== sellerUid || product.storeId !== storeId) {
            throw new https_1.HttpsError('permission-denied', 'You can only renew dishes that belong to your store.');
        }
        if (!paidSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Paid featured dish slot not found.');
        }
        const existingPaid = paidSnap.data() || {};
        if (existingPaid.slotType !== 'paid' || existingPaid.sellerUid !== sellerUid) {
            throw new https_1.HttpsError('failed-precondition', 'Only paid featured dish slots can be renewed.');
        }
        const settings = normalizeServerFeaturedSettings(settingsSnap.exists ? settingsSnap.data() : null);
        const plan = settings.plans[planKey];
        if (!settings.paidSlotsEnabled) {
            throw new https_1.HttpsError('failed-precondition', 'Paid featured dish plans are currently disabled by Admin.');
        }
        if (!plan || !plan.enabled) {
            throw new https_1.HttpsError('failed-precondition', `The ${DEFAULT_FEATURED_PLANS[planKey].label} duration plan is currently disabled by Admin.`);
        }
        const prevSubId = clampString(existingPaid.activeSubscriptionId, 128);
        let prevSubSnap = null;
        if (prevSubId) {
            prevSubSnap = await tx.get(db.collection('featuredDishSubscriptions').doc(prevSubId));
        }
        const prevSubData = prevSubSnap?.exists ? prevSubSnap.data() || {} : null;
        const prevExpiresAtMs = readTimestampMs(prevSubData?.expiresAt) ||
            Number(prevSubData?.expiresAtMs) ||
            readTimestampMs(existingPaid.expiresAt) ||
            Number(existingPaid.expiresAtMs) ||
            0;
        const isStillActiveBeforeExpiry = prevExpiresAtMs > nowMs;
        // If re-activating an expired dish, ensure maxPaidFeaturedPerSeller is not exceeded
        if (!isStillActiveBeforeExpiry) {
            const otherActivePaidCount = existingListSnap.docs.filter((d) => {
                if (d.id === featuredId)
                    return false;
                const item = d.data() || {};
                if (item.slotType !== 'paid' || item.status === 'removed')
                    return false;
                const expMs = readTimestampMs(item.expiresAt) || Number(item.expiresAtMs) || 0;
                if (item.subscriptionStatus === 'expired')
                    return false;
                if (expMs > 0 && expMs <= nowMs)
                    return false;
                return true;
            }).length;
            if (otherActivePaidCount + 1 > settings.maxPaidFeaturedPerSeller) {
                throw new https_1.HttpsError('failed-precondition', `You have reached the maximum of ${settings.maxPaidFeaturedPerSeller} active paid featured dishes.`);
            }
        }
        if (!walletSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', `Insufficient wallet balance. Required: ₱${formatPhpAmount(plan.price)}.`);
        }
        const wallet = walletSnap.data() || {};
        if (wallet.walletStatus !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your Seller Wallet is not active.');
        }
        const fee = roundMoney(plan.price);
        const prevTopUp = roundMoney(Number(wallet.topUpBalance) || 0);
        const prevPromoSpent = roundMoney(Number(wallet.totalPromoSpent) || 0);
        if (prevTopUp < fee) {
            throw new https_1.HttpsError('failed-precondition', `Insufficient Top-Up Balance. Available Top-Up: ₱${formatPhpAmount(prevTopUp)}, required: ₱${formatPhpAmount(fee)}. Please Cash In or transfer from your Earning Balance.`);
        }
        const nextTopUp = roundMoney(prevTopUp - fee);
        const nextPromoSpent = roundMoney(prevPromoSpent + fee);
        const dishName = clampString(product.name, 120) || 'Featured Dish';
        const storeName = clampString(store.name, 100) || 'Partner Store';
        const sellerName = clampString(store.ownerName || wallet.sellerName, 100) || 'Partner Seller';
        const baseActivationMs = isStillActiveBeforeExpiry ? prevExpiresAtMs : nowMs;
        const newExpiresAtMs = baseActivationMs + plan.durationDays * MS_PER_DAY;
        const newActivatedAtValue = isStillActiveBeforeExpiry
            ? firestore_1.Timestamp.fromMillis(prevExpiresAtMs)
            : firestore_1.FieldValue.serverTimestamp();
        const newExpiresAtTs = firestore_1.Timestamp.fromMillis(newExpiresAtMs);
        const prevRenewalCount = Math.max(0, Math.floor(Number(existingPaid.renewalCount) || 0));
        // 1. Atomic Seller Top-Up Balance Deduction (NEVER touches Earning Balance)
        tx.update(walletRef, {
            topUpBalance: nextTopUp,
            totalPromoSpent: nextPromoSpent,
            lastTransactionId: paymentId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        // 2. Immutable Wallet Transaction Record
        tx.set(walletTxRef, {
            transactionId: paymentId,
            sellerUid,
            storeId,
            storeName,
            orderId: '',
            orderNumber: '',
            withdrawalRequestId: '',
            type: 'featured_menu_fee',
            amount: -fee,
            grossAmount: fee,
            commissionDeduction: 0,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            status: 'completed',
            authorizedSource: 'cloud_function',
            authorizedByUid: sellerUid,
            description: `Featured Menu Renewal (${plan.label}) for "${dishName}" paid via Top-Up Balance — ₱${formatPhpAmount(fee)}.`,
            payoutReference: featuredId,
            walletBucket: 'topup',
            sourceWallet: 'topup',
            destinationWallet: 'platform_featured',
            idempotencyKey,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        // 3. Immutable Featured Menu Payment History Record
        tx.set(paymentRef, {
            paymentId,
            featuredId,
            subscriptionId,
            sellerUid,
            sellerName,
            storeId,
            storeName,
            productId,
            dishName,
            planKey,
            durationDays: plan.durationDays,
            planLabel: plan.label,
            isRenewal: true,
            extendedExisting: isStillActiveBeforeExpiry,
            idempotencyKey,
            amount: fee,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            walletTransactionId: paymentId,
            status: 'completed',
            authorizedSource: 'cloud_function',
            expiresAtMs: newExpiresAtMs,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        // 4. Mark prior active subscription as 'renewed' (preserve history; never delete or overwrite!)
        if (prevSubSnap?.exists && prevSubData?.status === 'active') {
            tx.update(prevSubSnap.ref, {
                status: isStillActiveBeforeExpiry ? 'renewed' : 'expired',
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        // 5. Create New Independent Subscription Record
        tx.set(subRef, {
            subscriptionId,
            featuredId,
            sellerUid,
            sellerName,
            storeId,
            storeName,
            productId,
            dishName,
            planKey,
            durationDays: plan.durationDays,
            planLabel: plan.label,
            amountPaid: fee,
            paymentId,
            walletTransactionId: paymentId,
            idempotencyKey,
            isRenewal: true,
            previousSubscriptionId: prevSubSnap?.exists ? prevSubId : '',
            purchasedAt: firestore_1.FieldValue.serverTimestamp(),
            activatedAt: newActivatedAtValue,
            expiresAt: newExpiresAtTs,
            purchasedAtMs: nowMs,
            activatedAtMs: baseActivationMs,
            expiresAtMs: newExpiresAtMs,
            status: 'active',
            notified24hSent: false,
            notified1hSent: false,
            notifiedExpiredSent: false,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        // 6. Update Paid Featured Dish with New Subscription & Expiration
        tx.update(paidRef, {
            storeName,
            dishName,
            category: clampString(product.category, 80) || 'Menu',
            description: clampString(product.description, 500),
            price: roundMoney(Number(product.price) || 0),
            servingSize: clampString(product.servingSize, 80),
            imageUrl: clampString(product.imageUrl, 2000),
            isAvailable: product.isAvailable !== false,
            status: 'approved',
            feePaid: fee,
            paymentId,
            activeSubscriptionId: subscriptionId,
            planKey,
            durationDays: plan.durationDays,
            planLabel: plan.label,
            subscriptionStatus: 'renewed',
            purchasedAt: firestore_1.FieldValue.serverTimestamp(),
            purchasedAtMs: nowMs,
            expiresAt: newExpiresAtTs,
            expiresAtMs: newExpiresAtMs,
            isRenewed: true,
            renewalCount: prevRenewalCount + 1,
            moderationReason: '',
            moderatedByAdminUid: '',
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return {
            featuredId,
            subscriptionId,
            paymentId,
            planKey,
            durationDays: plan.durationDays,
            feePaid: fee,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            expiresAtMs: newExpiresAtMs,
            extendedExisting: isStillActiveBeforeExpiry,
            storeName,
            dishName,
            deduplicated: false,
        };
    });
    if (!result.deduplicated) {
        await emitFeaturedSellerNotification({
            notificationId: `fmsub_ren_${result.paymentId}`,
            sellerUid,
            storeId,
            storeName: result.storeName,
            featuredId: result.featuredId,
            type: 'featured_renewed',
            title: `Featured Dish Renewed (${DEFAULT_FEATURED_PLANS[result.planKey].label})`,
            message: `"${result.dishName}" has been renewed for ${DEFAULT_FEATURED_PLANS[result.planKey].label}. New expiration: ${formatManilaDateTime(result.expiresAtMs)}.`,
        });
    }
    return result;
});
/**
 * 9B. CALLABLE: ADMIN UPDATE FEATURED MENU SETTINGS & DURATION PLANS
 */
exports.adminUpdateFeaturedMenuSettings = (0, https_1.onCall)(async (request) => {
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const paidSlotsEnabled = data.paidSlotsEnabled !== false;
    const maxPaidRaw = Math.floor(Number(data.maxPaidFeaturedPerSeller ??
        (Number(data.maxFeaturedPerSeller) ? Number(data.maxFeaturedPerSeller) - 1 : DEFAULT_MAX_PAID_FEATURED_PER_SELLER)));
    if (!Number.isFinite(maxPaidRaw) || maxPaidRaw < 0 || maxPaidRaw > 50) {
        throw new https_1.HttpsError('invalid-argument', 'maxPaidFeaturedPerSeller must be between 0 and 50.');
    }
    const rawPlans = (data.plans && typeof data.plans === 'object'
        ? data.plans
        : {});
    const plans = {};
    for (const key of FEATURED_PLAN_KEYS) {
        const def = DEFAULT_FEATURED_PLANS[key];
        const p = rawPlans[key] || {};
        const price = roundMoney(Number(p.price ?? def.price));
        if (!Number.isFinite(price) || price <= 0 || price > 100000) {
            throw new https_1.HttpsError('invalid-argument', `Plan ${def.label} price must be between ₱1 and ₱100,000.`);
        }
        plans[key] = {
            planKey: key,
            durationDays: def.durationDays,
            label: def.label,
            price,
            enabled: p.enabled !== false,
        };
    }
    const enabledPrices = FEATURED_PLAN_KEYS.map((k) => plans[k])
        .filter((p) => p.enabled)
        .map((p) => p.price);
    const paidSlotPrice = enabledPrices.length > 0 ? Math.min(...enabledPrices) : plans['3d'].price;
    const maxFeaturedPerSeller = Math.min(50, 1 + maxPaidRaw);
    const settingsRef = db.collection('featuredMenuSettings').doc('default');
    const nowMs = Date.now();
    const logId = makeSafeId('log_fmset', `default_${nowMs.toString(36)}`);
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(settingsRef);
        const prevPrice = snap.exists
            ? roundMoney(Number(snap.data()?.paidSlotPrice) || DEFAULT_FEATURED_PAID_SLOT_PRICE)
            : DEFAULT_FEATURED_PAID_SLOT_PRICE;
        tx.set(settingsRef, {
            settingId: 'default',
            freeSlotsPerSeller: 1,
            paidSlotPrice,
            paidSlotsEnabled,
            maxPaidFeaturedPerSeller: maxPaidRaw,
            maxFeaturedPerSeller,
            plans,
            updatedByAdminUid: adminUid,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(db.collection('walletAuditLogs').doc(logId), {
            logId,
            action: 'featured_menu_settings_updated',
            adminUid,
            sellerUid: '',
            storeId: '',
            relatedId: 'default',
            amount: paidSlotPrice,
            previousBalance: prevPrice,
            newBalance: paidSlotPrice,
            reason: `Admin updated Featured Menu plans (1d=₱${plans['1d'].price}, 3d=₱${plans['3d'].price}, 7d=₱${plans['7d'].price}, 14d=₱${plans['14d'].price}, 15d=₱${plans['15d'].price}, 30d=₱${plans['30d'].price}), paidEnabled=${paidSlotsEnabled}, maxPaidPerSeller=${maxPaidRaw}.`,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
    });
    return { ok: true };
});
/**
 * 9B-2. SCHEDULED PROCESSOR: AUTOMATIC FEATURED EXPIRATION & ONCE-ONLY REMINDERS
 * Runs every 5 minutes using authoritative server time:
 * 1) Automatically expires overdue paid featured subscriptions (updates featuredDishes
 *    so they disappear from Customer App Featured Menu, preserves all history, NEVER auto-charges).
 * 2) Sends once-only 24-hour expiration reminder (in-app + closed-app FCM push via /notifications).
 * 3) Sends once-only 1-hour expiration reminder (in-app + closed-app FCM push via /notifications).
 * 4) Sends once-only expiration alert when expired (with Renew Now deep-link).
 */
exports.processFeaturedDishSubscriptions = (0, scheduler_1.onSchedule)({
    schedule: 'every 5 minutes',
    timeZone: 'Asia/Manila',
}, async () => {
    const nowMs = Date.now();
    const activeSubsSnap = await db
        .collection('featuredDishSubscriptions')
        .where('status', '==', 'active')
        .get();
    if (activeSubsSnap.empty)
        return;
    let expiredCount = 0;
    let rem24hCount = 0;
    let rem1hCount = 0;
    for (const subDoc of activeSubsSnap.docs) {
        const sub = subDoc.data() || {};
        const subId = subDoc.id;
        const sellerUid = clampString(sub.sellerUid, 128);
        const storeId = clampString(sub.storeId, 128);
        const storeName = clampString(sub.storeName, 100) || 'Partner Store';
        const featuredId = clampString(sub.featuredId, 128);
        const dishName = clampString(sub.dishName, 120) || 'Featured Dish';
        const expiresAtMs = readTimestampMs(sub.expiresAt) || Number(sub.expiresAtMs) || 0;
        if (!sellerUid || !featuredId || !expiresAtMs)
            continue;
        const remainingMs = expiresAtMs - nowMs;
        // Case 1: EXPIRED — automatically hide from Customer App Featured Menu & notify seller once
        if (remainingMs <= 0) {
            const shouldSendExpired = await db.runTransaction(async (tx) => {
                const freshSubSnap = await tx.get(subDoc.ref);
                if (!freshSubSnap.exists)
                    return false;
                const freshSub = freshSubSnap.data() || {};
                if (freshSub.status !== 'active')
                    return false;
                const featRef = db.collection('featuredDishes').doc(featuredId);
                const featSnap = await tx.get(featRef);
                tx.update(subDoc.ref, {
                    status: 'expired',
                    notifiedExpiredSent: true,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                if (featSnap.exists && featSnap.data()?.activeSubscriptionId === subId) {
                    tx.update(featRef, {
                        subscriptionStatus: 'expired',
                        updatedAt: firestore_1.FieldValue.serverTimestamp(),
                    });
                }
                return freshSub.notifiedExpiredSent !== true;
            });
            if (shouldSendExpired) {
                await emitFeaturedSellerNotification({
                    notificationId: `fmsub_exp_${subId}`,
                    sellerUid,
                    storeId,
                    storeName,
                    featuredId,
                    type: 'featured_expired',
                    title: `Featured Dish Expired: ${dishName}`,
                    message: `Your featured dish "${dishName}" has expired and was removed from the Customer Featured Menu. Your dish remains in your Food Menu — tap Renew Now to feature it again.`,
                });
                expiredCount++;
            }
            continue;
        }
        // Case 2: 1 HOUR BEFORE EXPIRATION (once-only)
        if (remainingMs <= MS_1_HOUR && sub.notified1hSent !== true) {
            const claimed = await db.runTransaction(async (tx) => {
                const freshSubSnap = await tx.get(subDoc.ref);
                if (!freshSubSnap.exists)
                    return false;
                const freshSub = freshSubSnap.data() || {};
                if (freshSub.status !== 'active' || freshSub.notified1hSent === true)
                    return false;
                tx.update(subDoc.ref, {
                    notified1hSent: true,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                return true;
            });
            if (claimed) {
                const minsLeft = Math.max(1, Math.ceil(remainingMs / 60000));
                await emitFeaturedSellerNotification({
                    notificationId: `fmsub_1h_${subId}`,
                    sellerUid,
                    storeId,
                    storeName,
                    featuredId,
                    type: 'featured_expiring_1h',
                    title: `1 Hour Left: ${dishName}`,
                    message: `Your featured dish "${dishName}" expires in ${minsLeft} minute${minsLeft === 1 ? '' : 's'} (${formatManilaDateTime(expiresAtMs)}). Tap Renew Now to keep it featured without interruption.`,
                });
                rem1hCount++;
            }
            continue;
        }
        // Case 3: 24 HOURS BEFORE EXPIRATION (once-only)
        if (remainingMs <= MS_24_HOURS && sub.notified24hSent !== true) {
            const claimed = await db.runTransaction(async (tx) => {
                const freshSubSnap = await tx.get(subDoc.ref);
                if (!freshSubSnap.exists)
                    return false;
                const freshSub = freshSubSnap.data() || {};
                if (freshSub.status !== 'active' || freshSub.notified24hSent === true)
                    return false;
                tx.update(subDoc.ref, {
                    notified24hSent: true,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
                return true;
            });
            if (claimed) {
                await emitFeaturedSellerNotification({
                    notificationId: `fmsub_24h_${subId}`,
                    sellerUid,
                    storeId,
                    storeName,
                    featuredId,
                    type: 'featured_expiring_24h',
                    title: `Expiring in 24 Hours: ${dishName}`,
                    message: `Your featured dish "${dishName}" will expire on ${formatManilaDateTime(expiresAtMs)}. Tap Renew Now to extend your featured placement.`,
                });
                rem24hCount++;
            }
        }
    }
    if (expiredCount > 0 || rem24hCount > 0 || rem1hCount > 0) {
        logger.info('Processed featured dish subscriptions', {
            expiredCount,
            rem24hCount,
            rem1hCount,
        });
    }
});
/**
 * 9C. AUTOMATIC SYNC: PRODUCT UPDATED -> UPDATE FEATURED DISH SNAPSHOT
 */
exports.onProductUpdatedSyncFeaturedDishes = (0, firestore_2.onDocumentUpdated)({
    document: 'products/{productId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const after = event.data?.after.data();
    if (!after)
        return;
    const productId = event.params.productId;
    const featuredSnap = await db
        .collection('featuredDishes')
        .where('productId', '==', productId)
        .get();
    if (featuredSnap.empty)
        return;
    const batch = db.batch();
    for (const d of featuredSnap.docs) {
        batch.update(d.ref, {
            dishName: clampString(after.name, 120) || 'Featured Dish',
            category: clampString(after.category, 80) || 'Menu',
            description: clampString(after.description, 500),
            price: roundMoney(Number(after.price) || 0),
            servingSize: clampString(after.servingSize, 80),
            imageUrl: clampString(after.imageUrl, 2000),
            isAvailable: after.isAvailable !== false,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
    }
    await batch.commit();
});
/**
 * 9D. AUTOMATIC SYNC: PRODUCT DELETED -> REMOVE FEATURED DISH LISTINGS
 */
exports.onProductDeletedRemoveFeaturedDishes = (0, firestore_2.onDocumentDeleted)({
    document: 'products/{productId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const productId = event.params.productId;
    const featuredSnap = await db
        .collection('featuredDishes')
        .where('productId', '==', productId)
        .get();
    if (featuredSnap.empty)
        return;
    const batch = db.batch();
    for (const d of featuredSnap.docs) {
        batch.delete(d.ref);
    }
    await batch.commit();
});
/**
 * 9E. AUTOMATIC SYNC: STORE UPDATED -> SYNC STORE NAME OR SUSPEND FEATURED DISHES
 */
exports.onStoreUpdatedSyncFeaturedDishes = (0, firestore_2.onDocumentUpdated)({
    document: 'stores/{storeId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const after = event.data?.after.data();
    if (!after)
        return;
    const storeId = event.params.storeId;
    const featuredSnap = await db
        .collection('featuredDishes')
        .where('storeId', '==', storeId)
        .get();
    if (featuredSnap.empty)
        return;
    const isApprovedActive = after.approvalStatus === 'APPROVED' && after.isActive === true;
    const storeName = clampString(after.name, 100) || 'Partner Store';
    const batch = db.batch();
    for (const d of featuredSnap.docs) {
        const patch = {
            storeName,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        };
        if (!isApprovedActive && d.data()?.status === 'approved') {
            patch.status = 'suspended';
            patch.moderationReason = 'Store is currently inactive or suspended.';
        }
        batch.update(d.ref, patch);
    }
    await batch.commit();
});
// ============================================================================
// 10. SELLER WALLET MANUAL CASH-IN, EARNING-TO-TOP-UP TRANSFER & AUDIT SYSTEM
// ============================================================================
const DEFAULT_GCASH_CASHIN_SETTINGS = {
    gcashAccountName: 'Buhkari House Official',
    gcashNumber: '0917 000 0000',
    gcashQrImageUrl: '',
    paymentInstructions: 'Send the exact cash-in amount via GCash to the official Buhkari House account above, then upload a clear screenshot of your GCash receipt and enter your GCash reference number.',
    minCashInAmount: 50,
    maxCashInAmount: 50000,
    enabled: true,
};
function sanitizeSafeId(raw, fallbackPrefix = 'id') {
    const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
    return cleaned || `${fallbackPrefix}_${Date.now()}`;
}
async function appendWalletSecurityLogServer(entry) {
    const nowMs = Date.now();
    const logId = sanitizeSafeId(`wsec_${nowMs}_${Math.random().toString(36).slice(2, 8)}`);
    await db.collection('walletSecurityLogs').doc(logId).set({
        logId,
        eventType: entry.eventType,
        severity: entry.severity,
        actorUid: clampString(entry.actorUid, 128),
        sellerUid: clampString(entry.sellerUid, 128),
        storeId: clampString(entry.storeId, 128),
        relatedId: clampString(entry.relatedId, 128),
        amount: roundMoney(Number(entry.amount) || 0),
        message: clampString(entry.message, 400),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        createdAtMs: nowMs,
    });
}
/**
 * 10A. CALLABLE: SELLER SUBMIT MANUAL GCASH CASH-IN REQUEST
 * Creates a pending_verification request ONLY — never auto-credits Top-Up Balance.
 */
exports.submitSellerCashInRequest = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Manual GCash Cash-In requests');
    const sellerUid = request.auth?.uid;
    if (!sellerUid) {
        throw new https_1.HttpsError('unauthenticated', 'Please sign in first.');
    }
    const data = (request.data || {});
    const storeId = clampString(data.storeId, 128);
    const requestedAmount = roundMoney(Number(data.requestedAmount) || 0);
    const gcashReferenceNumber = clampString(data.gcashReferenceNumber, 80);
    const paymentDate = clampString(data.paymentDate, 40);
    const proofImageUrl = clampString(data.proofImageUrl, 1000);
    const referenceNumber = clampString(data.referenceNumber, 64) ||
        `CIN-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
    if (!storeId) {
        throw new https_1.HttpsError('invalid-argument', 'Store ID is required.');
    }
    if (!Number.isFinite(requestedAmount) || requestedAmount <= 0) {
        throw new https_1.HttpsError('invalid-argument', 'Cash-in amount must be greater than ₱0.00.');
    }
    if (gcashReferenceNumber.length < 4) {
        throw new https_1.HttpsError('invalid-argument', 'Please enter a valid GCash payment reference number.');
    }
    if (paymentDate.length < 4) {
        throw new https_1.HttpsError('invalid-argument', 'Please provide the payment date.');
    }
    if (proofImageUrl.length < 4) {
        throw new https_1.HttpsError('invalid-argument', 'Please upload a screenshot of your GCash payment receipt.');
    }
    const [storeSnap, gcashSnap, walletSnap] = await Promise.all([
        db.collection('stores').doc(storeId).get(),
        db.collection('gcashPaymentSettings').doc('default').get(),
        db.collection('sellerWallets').doc(sellerUid).get(),
    ]);
    if (!storeSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Store record not found.');
    }
    const store = storeSnap.data() || {};
    if (store.ownerUid !== sellerUid || store.approvalStatus !== 'APPROVED' || store.isActive !== true) {
        throw new https_1.HttpsError('permission-denied', 'Only approved active partner sellers can submit Cash-In requests.');
    }
    if (walletSnap.exists && String(walletSnap.data()?.walletStatus || 'active') !== 'active') {
        throw new https_1.HttpsError('failed-precondition', 'Your Seller Wallet is currently suspended or inactive.');
    }
    const gcash = gcashSnap.exists ? (gcashSnap.data() || {}) : DEFAULT_GCASH_CASHIN_SETTINGS;
    if (gcash.enabled === false) {
        throw new https_1.HttpsError('failed-precondition', 'Manual GCash Cash-In is temporarily paused by Admin.');
    }
    const minAmt = Number(gcash.minCashInAmount) || DEFAULT_GCASH_CASHIN_SETTINGS.minCashInAmount;
    const maxAmt = Number(gcash.maxCashInAmount) || DEFAULT_GCASH_CASHIN_SETTINGS.maxCashInAmount;
    if (requestedAmount < minAmt || requestedAmount > maxAmt) {
        throw new https_1.HttpsError('invalid-argument', `Cash-In amount must be between ₱${formatPhpAmount(minAmt)} and ₱${formatPhpAmount(maxAmt)}.`);
    }
    const nowMs = Date.now();
    const requestId = sanitizeSafeId(`cinreq_${sellerUid.slice(0, 10)}_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
    const storeName = clampString(store.name, 100) || 'Partner Store';
    const sellerName = clampString(store.ownerName || request.auth?.token?.name, 100) || 'Partner Seller';
    const sellerEmail = clampString(store.ownerEmail || request.auth?.token?.email, 160);
    await db.collection('cashInRequests').doc(requestId).set({
        requestId,
        referenceNumber,
        sellerUid,
        sellerName,
        sellerEmail,
        storeId,
        storeName,
        requestedAmount,
        gcashReferenceNumber,
        paymentDate,
        proofImageUrl,
        gcashRecipientNameSnapshot: clampString(gcash.gcashAccountName, 120),
        gcashRecipientNumberSnapshot: clampString(gcash.gcashNumber, 30),
        status: 'pending_verification',
        rejectionReason: '',
        adminNote: '',
        verifiedByAdminUid: '',
        walletTransactionId: '',
        verifiedAt: null,
        verifiedAtMs: 0,
        submittedAtMs: nowMs,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    await Promise.allSettled([
        emitSellerWalletNotification({
            recipientUid: sellerUid,
            storeId,
            storeName,
            type: 'cashin_submitted',
            title: 'Cash-In Request Submitted',
            message: `Your manual GCash cash-in of ₱${formatPhpAmount(requestedAmount)} (Ref: ${referenceNumber}) is pending Admin verification.`,
            relatedOrderId: requestId,
            orderNumber: referenceNumber,
        }),
        appendWalletSecurityLogServer({
            eventType: 'cashin_submitted',
            severity: 'info',
            actorUid: sellerUid,
            sellerUid,
            storeId,
            relatedId: requestId,
            amount: requestedAmount,
            message: `Manual GCash cash-in submitted for ₱${formatPhpAmount(requestedAmount)} (GCash Ref: ${gcashReferenceNumber}).`,
        }),
    ]);
    return { requestId, referenceNumber, status: 'pending_verification' };
});
/**
 * 10B. CALLABLE: ADMIN APPROVE CASH-IN REQUEST (ATOMIC, STRICT DUPLICATE-CREDIT PREVENTION)
 */
exports.adminApproveCashInRequest = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Approving Cash-In requests');
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const requestId = clampString(data.requestId, 128);
    const adminNote = clampString(data.adminNote, 300);
    if (!requestId) {
        throw new https_1.HttpsError('invalid-argument', 'Cash-In requestId is required.');
    }
    const reqRef = db.collection('cashInRequests').doc(requestId);
    const txId = sanitizeSafeId(`cin_${requestId}`);
    const walletTxRef = db.collection('walletTransactions').doc(txId);
    const nowMs = Date.now();
    const result = await db.runTransaction(async (tx) => {
        const [reqSnap, existingTxSnap] = await Promise.all([tx.get(reqRef), tx.get(walletTxRef)]);
        if (!reqSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Cash-In request not found.');
        }
        const req = reqSnap.data() || {};
        if (req.status !== 'pending_verification' || existingTxSnap.exists) {
            throw new https_1.HttpsError('already-exists', `This Cash-In request has already been processed (status: ${String(req.status || 'processed')}).`);
        }
        const sellerUid = clampString(req.sellerUid, 128);
        const storeId = clampString(req.storeId, 128);
        const storeName = clampString(req.storeName, 100) || 'Partner Store';
        const sellerName = clampString(req.sellerName, 100) || 'Partner Seller';
        const sellerEmail = clampString(req.sellerEmail, 160);
        const amount = roundMoney(Number(req.requestedAmount) || 0);
        const referenceNumber = clampString(req.referenceNumber, 64);
        const gcashReferenceNumber = clampString(req.gcashReferenceNumber, 80);
        if (amount <= 0) {
            throw new https_1.HttpsError('failed-precondition', 'Invalid cash-in amount.');
        }
        const walletRef = db.collection('sellerWallets').doc(sellerUid);
        const walletSnap = await tx.get(walletRef);
        const prevTopUp = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.topUpBalance) || 0) : 0;
        const prevTotalTopUps = walletSnap.exists ? roundMoney(Number(walletSnap.data()?.totalTopUps) || 0) : 0;
        const nextTopUp = roundMoney(prevTopUp + amount);
        const nextTotalTopUps = roundMoney(prevTotalTopUps + amount);
        if (!walletSnap.exists) {
            tx.set(walletRef, {
                sellerUid,
                storeId,
                storeName,
                sellerName,
                sellerEmail,
                availableBalance: 0,
                topUpBalance: nextTopUp,
                pendingBalance: 0,
                totalEarnings: 0,
                totalWithdrawals: 0,
                totalCommissionPaid: 0,
                totalTopUps: nextTotalTopUps,
                totalPromoSpent: 0,
                walletStatus: 'active',
                suspensionReason: '',
                lastTransactionId: txId,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        else {
            tx.update(walletRef, {
                topUpBalance: nextTopUp,
                totalTopUps: nextTotalTopUps,
                lastTransactionId: txId,
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            });
        }
        tx.set(walletTxRef, {
            transactionId: txId,
            sellerUid,
            storeId,
            storeName,
            orderId: '',
            orderNumber: referenceNumber,
            withdrawalRequestId: '',
            type: 'cash_in_credit',
            amount,
            grossAmount: amount,
            commissionDeduction: 0,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            status: 'completed',
            authorizedSource: 'admin_cashin_approval',
            authorizedByUid: adminUid,
            description: `Manual GCash Cash-In Verified (${referenceNumber} · GCash Ref: ${gcashReferenceNumber}).`,
            payoutReference: gcashReferenceNumber,
            walletBucket: 'topup',
            sourceWallet: 'manual_gcash',
            destinationWallet: 'topup',
            cashInRequestId: requestId,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        tx.update(reqRef, {
            status: 'approved',
            adminNote,
            verifiedByAdminUid: adminUid,
            walletTransactionId: txId,
            verifiedAt: firestore_1.FieldValue.serverTimestamp(),
            verifiedAtMs: nowMs,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const auditId = sanitizeSafeId(`aud_cin_app_${requestId}`);
        tx.set(db.collection('walletAuditLogs').doc(auditId), {
            logId: auditId,
            action: 'cashin_approved',
            adminUid,
            sellerUid,
            storeId,
            relatedId: requestId,
            amount,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            reason: adminNote || `Approved manual GCash cash-in (${referenceNumber} · GCash Ref: ${gcashReferenceNumber}).`,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        return { sellerUid, storeId, storeName, amount, prevTopUp, nextTopUp, referenceNumber, txId };
    });
    await Promise.allSettled([
        emitSellerWalletNotification({
            recipientUid: result.sellerUid,
            storeId: result.storeId,
            storeName: result.storeName,
            type: 'cashin_approved',
            title: 'Cash-In Approved & Credited',
            message: `₱${formatPhpAmount(result.amount)} has been verified and credited to your Top-Up Balance (Ref: ${result.referenceNumber}). New Top-Up Balance: ₱${formatPhpAmount(result.nextTopUp)}.`,
            relatedOrderId: requestId,
            orderNumber: result.referenceNumber,
        }),
        appendWalletSecurityLogServer({
            eventType: 'cashin_approved',
            severity: 'info',
            actorUid: adminUid,
            sellerUid: result.sellerUid,
            storeId: result.storeId,
            relatedId: requestId,
            amount: result.amount,
            message: `Admin approved Cash-In ${result.referenceNumber} for ₱${formatPhpAmount(result.amount)}. Top-Up Balance: ₱${formatPhpAmount(result.prevTopUp)} -> ₱${formatPhpAmount(result.nextTopUp)}.`,
        }),
    ]);
    return result;
});
/**
 * 10C. CALLABLE: ADMIN REJECT CASH-IN REQUEST (NEVER CREDITS BALANCE)
 */
exports.adminRejectCashInRequest = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Rejecting Cash-In requests');
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const requestId = clampString(data.requestId, 128);
    const rejectionReason = clampString(data.rejectionReason, 300);
    const adminNote = clampString(data.adminNote, 300);
    if (!requestId) {
        throw new https_1.HttpsError('invalid-argument', 'Cash-In requestId is required.');
    }
    if (rejectionReason.length < 4) {
        throw new https_1.HttpsError('invalid-argument', 'Please enter a clear rejection reason (at least 4 characters).');
    }
    const reqRef = db.collection('cashInRequests').doc(requestId);
    const nowMs = Date.now();
    const result = await db.runTransaction(async (tx) => {
        const reqSnap = await tx.get(reqRef);
        if (!reqSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Cash-In request not found.');
        }
        const req = reqSnap.data() || {};
        if (req.status !== 'pending_verification') {
            throw new https_1.HttpsError('already-exists', `This Cash-In request is already ${String(req.status)}.`);
        }
        const sellerUid = clampString(req.sellerUid, 128);
        const storeId = clampString(req.storeId, 128);
        const storeName = clampString(req.storeName, 100) || 'Partner Store';
        const amount = roundMoney(Number(req.requestedAmount) || 0);
        const referenceNumber = clampString(req.referenceNumber, 64);
        tx.update(reqRef, {
            status: 'rejected',
            rejectionReason,
            adminNote,
            verifiedByAdminUid: adminUid,
            walletTransactionId: '',
            verifiedAt: firestore_1.FieldValue.serverTimestamp(),
            verifiedAtMs: nowMs,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        const auditId = sanitizeSafeId(`aud_cin_rej_${requestId}`);
        tx.set(db.collection('walletAuditLogs').doc(auditId), {
            logId: auditId,
            action: 'cashin_rejected',
            adminUid,
            sellerUid,
            storeId,
            relatedId: requestId,
            amount,
            previousBalance: 0,
            newBalance: 0,
            reason: rejectionReason,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        return { sellerUid, storeId, storeName, amount, referenceNumber };
    });
    await Promise.allSettled([
        emitSellerWalletNotification({
            recipientUid: result.sellerUid,
            storeId: result.storeId,
            storeName: result.storeName,
            type: 'cashin_rejected',
            title: 'Cash-In Request Rejected',
            message: `Your Cash-In request of ₱${formatPhpAmount(result.amount)} (Ref: ${result.referenceNumber}) was rejected. Reason: ${rejectionReason}`,
            relatedOrderId: requestId,
            orderNumber: result.referenceNumber,
        }),
        appendWalletSecurityLogServer({
            eventType: 'cashin_rejected',
            severity: 'warning',
            actorUid: adminUid,
            sellerUid: result.sellerUid,
            storeId: result.storeId,
            relatedId: requestId,
            amount: result.amount,
            message: `Admin rejected Cash-In ${result.referenceNumber} (₱${formatPhpAmount(result.amount)}). Reason: ${rejectionReason}`,
        }),
    ]);
    return { requestId, status: 'rejected' };
});
/**
 * 10D. CALLABLE: ATOMIC SELLER TRANSFER FROM EARNING BALANCE -> TOP-UP BALANCE
 */
exports.transferEarningToTopUp = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Wallet balance transfers');
    const sellerUid = request.auth?.uid;
    if (!sellerUid) {
        throw new https_1.HttpsError('unauthenticated', 'Please sign in first.');
    }
    const data = (request.data || {});
    const amount = roundMoney(Number(data.amount) || 0);
    const idempotencyKey = sanitizeSafeId(clampString(data.idempotencyKey, 80) || `${sellerUid.slice(0, 8)}_${Date.now().toString(36)}`);
    if (!Number.isFinite(amount) || amount <= 0) {
        throw new https_1.HttpsError('invalid-argument', 'Transfer amount must be greater than ₱0.00.');
    }
    const outTxId = sanitizeSafeId(`xout_${idempotencyKey}`);
    const inTxId = sanitizeSafeId(`xin_${idempotencyKey}`);
    const walletRef = db.collection('sellerWallets').doc(sellerUid);
    const outTxRef = db.collection('walletTransactions').doc(outTxId);
    const inTxRef = db.collection('walletTransactions').doc(inTxId);
    const nowMs = Date.now();
    // Check pending (unreserved) withdrawal requests so sellers cannot double-spend pending payout funds
    const pendingWithdrawalsSnap = await db
        .collection('withdrawalRequests')
        .where('sellerUid', '==', sellerUid)
        .where('status', '==', 'pending')
        .get();
    const pendingUnreserved = roundMoney(pendingWithdrawalsSnap.docs.reduce((sum, d) => sum + (Number(d.data()?.requestedAmount) || 0), 0));
    const result = await db.runTransaction(async (tx) => {
        const [walletSnap, existingInSnap] = await Promise.all([tx.get(walletRef), tx.get(inTxRef)]);
        if (existingInSnap.exists) {
            const ex = existingInSnap.data() || {};
            return {
                deduplicated: true,
                transferId: inTxId,
                amount: roundMoney(Number(ex.amount) || amount),
                newEarningBalance: roundMoney(Number(walletSnap.data()?.availableBalance) || 0),
                newTopUpBalance: roundMoney(Number(ex.newBalance) || 0),
                storeId: clampString(ex.storeId, 128),
                storeName: clampString(ex.storeName, 100),
            };
        }
        if (!walletSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', 'Seller Wallet not found.');
        }
        const wallet = walletSnap.data() || {};
        if (String(wallet.walletStatus || 'active') !== 'active') {
            throw new https_1.HttpsError('failed-precondition', 'Your Seller Wallet is not active.');
        }
        const storeId = clampString(wallet.storeId, 128);
        const storeSnap = await tx.get(db.collection('stores').doc(storeId));
        if (!storeSnap.exists ||
            storeSnap.data()?.ownerUid !== sellerUid ||
            storeSnap.data()?.approvalStatus !== 'APPROVED' ||
            storeSnap.data()?.isActive !== true) {
            throw new https_1.HttpsError('permission-denied', 'Only approved active partner stores can transfer wallet balances.');
        }
        const prevEarning = roundMoney(Number(wallet.availableBalance) || 0);
        const prevTopUp = roundMoney(Number(wallet.topUpBalance) || 0);
        const transferableEarning = roundMoney(Math.max(0, prevEarning - pendingUnreserved));
        if (amount > transferableEarning) {
            throw new https_1.HttpsError('failed-precondition', `Insufficient transferable Earning Balance. Available to transfer: ₱${formatPhpAmount(transferableEarning)} (excluding ₱${formatPhpAmount(pendingUnreserved)} in pending withdrawal requests).`);
        }
        const nextEarning = roundMoney(prevEarning - amount);
        const nextTopUp = roundMoney(prevTopUp + amount);
        const storeName = clampString(wallet.storeName || storeSnap.data()?.name, 100) || 'Partner Store';
        tx.update(walletRef, {
            availableBalance: nextEarning,
            topUpBalance: nextTopUp,
            lastTransactionId: inTxId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        tx.set(outTxRef, {
            transactionId: outTxId,
            sellerUid,
            storeId,
            storeName,
            orderId: '',
            orderNumber: '',
            withdrawalRequestId: '',
            type: 'earning_to_topup_out',
            amount: -amount,
            grossAmount: amount,
            commissionDeduction: 0,
            previousBalance: prevEarning,
            newBalance: nextEarning,
            status: 'completed',
            authorizedSource: 'seller_earning_transfer',
            authorizedByUid: sellerUid,
            description: `Transferred ₱${formatPhpAmount(amount)} from Earning Balance to Top-Up Balance.`,
            payoutReference: inTxId,
            walletBucket: 'earning',
            sourceWallet: 'earning',
            destinationWallet: 'topup',
            idempotencyKey,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs,
        });
        tx.set(inTxRef, {
            transactionId: inTxId,
            sellerUid,
            storeId,
            storeName,
            orderId: '',
            orderNumber: '',
            withdrawalRequestId: '',
            type: 'earning_to_topup_in',
            amount,
            grossAmount: amount,
            commissionDeduction: 0,
            previousBalance: prevTopUp,
            newBalance: nextTopUp,
            status: 'completed',
            authorizedSource: 'seller_earning_transfer',
            authorizedByUid: sellerUid,
            description: `Received ₱${formatPhpAmount(amount)} top-up transfer from Earning Balance.`,
            payoutReference: outTxId,
            walletBucket: 'topup',
            sourceWallet: 'earning',
            destinationWallet: 'topup',
            idempotencyKey,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            createdAtMs: nowMs + 1,
        });
        return {
            deduplicated: false,
            transferId: inTxId,
            amount,
            newEarningBalance: nextEarning,
            newTopUpBalance: nextTopUp,
            storeId,
            storeName,
        };
    });
    if (!result.deduplicated) {
        await Promise.allSettled([
            emitSellerWalletNotification({
                recipientUid: sellerUid,
                storeId: result.storeId,
                storeName: result.storeName,
                type: 'wallet_transfer_completed',
                title: 'Earning-to-Top-Up Transfer Completed',
                message: `₱${formatPhpAmount(result.amount)} was transferred from your Earning Balance to your Top-Up Balance. New Top-Up Balance: ₱${formatPhpAmount(result.newTopUpBalance)}.`,
                relatedOrderId: result.transferId,
                orderNumber: '',
            }),
            appendWalletSecurityLogServer({
                eventType: 'earning_to_topup_transfer',
                severity: 'info',
                actorUid: sellerUid,
                sellerUid,
                storeId: result.storeId,
                relatedId: result.transferId,
                amount: result.amount,
                message: `Seller transferred ₱${formatPhpAmount(result.amount)} from Earning Balance to Top-Up Balance.`,
            }),
        ]);
    }
    return result;
});
/**
 * 10E. CALLABLE: ADMIN UPDATE OFFICIAL GCASH PAYMENT SETTINGS
 */
exports.adminUpdateGcashPaymentSettings = (0, https_1.onCall)(async (request) => {
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const gcashAccountName = clampString(data.gcashAccountName, 120);
    const gcashNumber = clampString(data.gcashNumber, 24);
    const gcashQrImageUrl = clampString(data.gcashQrImageUrl, 1000);
    const paymentInstructions = clampString(data.paymentInstructions, 800);
    const minCashInAmount = roundMoney(Number(data.minCashInAmount) || 0);
    const maxCashInAmount = roundMoney(Number(data.maxCashInAmount) || 0);
    const enabled = data.enabled !== false;
    if (gcashAccountName.length < 2) {
        throw new https_1.HttpsError('invalid-argument', 'GCash account holder name is required.');
    }
    if (gcashNumber.length < 7) {
        throw new https_1.HttpsError('invalid-argument', 'Valid GCash mobile number is required.');
    }
    if (minCashInAmount <= 0 || maxCashInAmount < minCashInAmount) {
        throw new https_1.HttpsError('invalid-argument', 'Maximum Cash-In amount must be >= Minimum Cash-In amount.');
    }
    const nowMs = Date.now();
    await db.collection('gcashPaymentSettings').doc('default').set({
        settingId: 'default',
        gcashAccountName,
        gcashNumber,
        gcashQrImageUrl,
        paymentInstructions,
        minCashInAmount,
        maxCashInAmount,
        enabled,
        updatedByAdminUid: adminUid,
        updatedAt: firestore_1.FieldValue.serverTimestamp(),
    });
    const auditId = sanitizeSafeId(`aud_gcash_${nowMs}`);
    await db.collection('walletAuditLogs').doc(auditId).set({
        logId: auditId,
        action: 'gcash_settings_updated',
        adminUid,
        sellerUid: '',
        storeId: '',
        relatedId: 'default',
        amount: 0,
        previousBalance: 0,
        newBalance: 0,
        reason: `Updated official GCash payment details (${gcashAccountName} · ${gcashNumber}; limits ₱${formatPhpAmount(minCashInAmount)}–₱${formatPhpAmount(maxCashInAmount)}; ${enabled ? 'enabled' : 'disabled'}).`,
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        createdAtMs: nowMs,
    });
    return { ok: true };
});
/**
 * 10F. AUTOMATED WALLET BALANCE RECONCILIATION (READ-ONLY AUDIT — NEVER OVERWRITES BALANCES)
 */
async function executeWalletReconciliationReport(triggeredByUid, triggerSource) {
    const [walletsSnap, txSnap] = await Promise.all([
        db.collection('sellerWallets').get(),
        db.collection('walletTransactions').get(),
    ]);
    const txBySeller = new Map();
    for (const d of txSnap.docs) {
        const row = d.data() || {};
        const uid = clampString(row.sellerUid, 128);
        if (!uid)
            continue;
        const list = txBySeller.get(uid) || [];
        list.push({ ...row, transactionId: d.id });
        txBySeller.set(uid, list);
    }
    const discrepancies = [];
    for (const wDoc of walletsSnap.docs) {
        const w = wDoc.data() || {};
        const sellerUid = wDoc.id;
        const storeId = clampString(w.storeId, 128);
        const storeName = clampString(w.storeName, 100) || 'Partner Store';
        const sellerName = clampString(w.sellerName, 100) || 'Partner Seller';
        const recordedEarning = roundMoney(Number(w.availableBalance) || 0);
        const recordedTopUp = roundMoney(Number(w.topUpBalance) || 0);
        const txs = txBySeller.get(sellerUid) || [];
        let ledgerEarning = 0;
        let ledgerTopUp = 0;
        const seenCashInRefs = new Set();
        for (const tx of txs) {
            const txType = clampString(tx.type, 40);
            const txBucket = clampString(tx.walletBucket, 20);
            const amt = roundMoney(Number(tx.amount) || 0);
            if (txType === 'cash_in_credit') {
                const cinId = clampString(tx.cashInRequestId, 128);
                if (cinId && seenCashInRefs.has(cinId)) {
                    discrepancies.push({
                        sellerUid,
                        storeId,
                        storeName,
                        sellerName,
                        walletBucket: 'topup',
                        recordedBalance: recordedTopUp,
                        ledgerExpectedBalance: roundMoney(ledgerTopUp),
                        difference: amt,
                        issueType: 'duplicate_credit',
                        details: `Duplicate cash_in_credit ledger entry detected for Cash-In request ${cinId}.`,
                    });
                }
                if (cinId)
                    seenCashInRefs.add(cinId);
                ledgerTopUp = roundMoney(ledgerTopUp + amt);
            }
            else if (txType === 'earning_to_topup_in' || txType === 'topup_adjustment') {
                ledgerTopUp = roundMoney(ledgerTopUp + amt);
            }
            else if (txType === 'featured_menu_fee') {
                // Legacy featured fees before walletBucket='topup' were deducted from earning balance
                if (txBucket === 'topup') {
                    ledgerTopUp = roundMoney(ledgerTopUp + amt);
                }
                else {
                    ledgerEarning = roundMoney(ledgerEarning + amt);
                }
            }
            else if (txType === 'order_earnings' ||
                txType === 'withdrawal_reservation' ||
                txType === 'withdrawal_refund' ||
                txType === 'admin_adjustment' ||
                txType === 'earning_to_topup_out' ||
                txType === 'commission_refund') {
                // Note: commission_deduction & withdrawal_payment do not change availableBalance directly
                ledgerEarning = roundMoney(ledgerEarning + amt);
            }
        }
        if (recordedEarning < 0) {
            discrepancies.push({
                sellerUid,
                storeId,
                storeName,
                sellerName,
                walletBucket: 'earning',
                recordedBalance: recordedEarning,
                ledgerExpectedBalance: ledgerEarning,
                difference: roundMoney(recordedEarning - ledgerEarning),
                issueType: 'negative_balance',
                details: `Negative Earning Balance detected (₱${formatPhpAmount(recordedEarning)}).`,
            });
        }
        if (recordedTopUp < 0) {
            discrepancies.push({
                sellerUid,
                storeId,
                storeName,
                sellerName,
                walletBucket: 'topup',
                recordedBalance: recordedTopUp,
                ledgerExpectedBalance: ledgerTopUp,
                difference: roundMoney(recordedTopUp - ledgerTopUp),
                issueType: 'negative_balance',
                details: `Negative Top-Up Balance detected (₱${formatPhpAmount(recordedTopUp)}).`,
            });
        }
        if (Math.abs(recordedEarning - ledgerEarning) > 0.05) {
            discrepancies.push({
                sellerUid,
                storeId,
                storeName,
                sellerName,
                walletBucket: 'earning',
                recordedBalance: recordedEarning,
                ledgerExpectedBalance: ledgerEarning,
                difference: roundMoney(recordedEarning - ledgerEarning),
                issueType: txs.length === 0 ? 'missing_transaction' : 'balance_mismatch',
                details: `Recorded Earning Balance (₱${formatPhpAmount(recordedEarning)}) differs from ledger sum (₱${formatPhpAmount(ledgerEarning)}).`,
            });
        }
        if (Math.abs(recordedTopUp - ledgerTopUp) > 0.05) {
            discrepancies.push({
                sellerUid,
                storeId,
                storeName,
                sellerName,
                walletBucket: 'topup',
                recordedBalance: recordedTopUp,
                ledgerExpectedBalance: ledgerTopUp,
                difference: roundMoney(recordedTopUp - ledgerTopUp),
                issueType: txs.length === 0 ? 'missing_transaction' : 'balance_mismatch',
                details: `Recorded Top-Up Balance (₱${formatPhpAmount(recordedTopUp)}) differs from ledger sum (₱${formatPhpAmount(ledgerTopUp)}).`,
            });
        }
    }
    const nowMs = Date.now();
    const reportId = sanitizeSafeId(`recon_${nowMs}`);
    const status = discrepancies.length === 0 ? 'healthy' : 'discrepancies_found';
    const summary = discrepancies.length === 0
        ? `All ${walletsSnap.size} seller wallets match ${txSnap.size} ledger transactions with zero discrepancies.`
        : `Flagged ${discrepancies.length} potential balance discrepancy(ies) across ${walletsSnap.size} seller wallets for Admin review. No balances were auto-overwritten.`;
    const reportDoc = {
        reportId,
        triggeredByUid,
        triggerSource,
        walletsChecked: walletsSnap.size,
        transactionsChecked: txSnap.size,
        discrepancyCount: discrepancies.length,
        status,
        summary,
        discrepancies: discrepancies.slice(0, 100),
        createdAt: firestore_1.FieldValue.serverTimestamp(),
        createdAtMs: nowMs,
    };
    await db.collection('walletReconciliationReports').doc(reportId).set(reportDoc);
    if (discrepancies.length > 0) {
        await appendWalletSecurityLogServer({
            eventType: 'reconciliation_alert',
            severity: 'critical',
            actorUid: triggeredByUid,
            sellerUid: '',
            storeId: '',
            relatedId: reportId,
            amount: 0,
            message: summary,
        });
    }
    return reportDoc;
}
exports.runWalletBalanceReconciliation = (0, https_1.onCall)(async (request) => {
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    return executeWalletReconciliationReport(adminUid, 'admin_manual');
});
exports.scheduledWalletBalanceReconciliation = (0, scheduler_1.onSchedule)({
    schedule: 'every 24 hours',
    timeZone: 'Asia/Manila',
}, async () => {
    await executeWalletReconciliationReport('system_scheduler', 'scheduled_function');
});
// ============================================================================
// 11. REAL-TIME OPEN RIDER DISPATCH SYSTEM (FIRST-COME, FIRST-SERVED)
// ============================================================================
const DISPATCH_RACE_LOST_MESSAGE = 'Sorry, this delivery has already been accepted by another rider.';
function emailToDocIdServer(email) {
    return String(email || '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '_');
}
function buildDispatchItemSummaryServer(order) {
    const items = Array.isArray(order.items) ? order.items : [];
    const itemCount = items.reduce((sum, item) => sum + Math.max(1, Math.floor(Number(item?.quantity || 1))), 0);
    const parts = items
        .slice(0, 3)
        .map((item) => {
        const qty = Math.max(1, Math.floor(Number(item?.quantity || 1)));
        const name = clampString(item?.name || 'Item', 48);
        return `${qty}x ${name}`;
    })
        .filter(Boolean);
    const remaining = Math.max(0, items.length - 3);
    const rawSummary = remaining > 0 ? `${parts.join(', ')} +${remaining} more` : parts.join(', ');
    return {
        itemCount: Math.max(1, itemCount || 1),
        itemSummaryPreview: clampString(rawSummary || '1 item', 180),
    };
}
async function computeDefaultRiderEarningsEstimateServer(deliveryFee) {
    const fee = roundMoney(Math.max(0, deliveryFee));
    try {
        const defSnap = await db.collection('rider_commission_settings').doc('default').get();
        if (defSnap.exists) {
            const d = defSnap.data() || {};
            if (d.commissionMethod === 'fixed') {
                const riderEarnings = roundMoney(Math.min(fee, Math.max(0, Number(d.fixedRiderCommission || 0))));
                return {
                    riderEarningsEstimate: riderEarnings,
                    platformCommissionEstimate: roundMoney(Math.max(0, fee - riderEarnings)),
                };
            }
            const pct = Math.max(0, Math.min(100, Number(d.riderCommissionPercent ?? 80)));
            const riderEarnings = roundMoney((fee * pct) / 100);
            return {
                riderEarningsEstimate: riderEarnings,
                platformCommissionEstimate: roundMoney(Math.max(0, fee - riderEarnings)),
            };
        }
    }
    catch {
        // fallback 80/20
    }
    const riderEarnings = roundMoney(fee * 0.8);
    return {
        riderEarningsEstimate: riderEarnings,
        platformCommissionEstimate: roundMoney(Math.max(0, fee - riderEarnings)),
    };
}
async function resolveStoreDispatchMetaServer(order) {
    const storeId = clampString(order.storeId || 'buhkari_house', 128) || 'buhkari_house';
    if (storeId === 'buhkari_house') {
        return { storeCategory: 'Arabic & Biryani', pickupArea: 'Brgy. Poblacion I, Bailen' };
    }
    try {
        const storeSnap = await db.collection('stores').doc(storeId).get();
        if (storeSnap.exists) {
            const s = storeSnap.data() || {};
            const brgy = clampString(s.barangay, 60) || 'Bailen, Cavite';
            const pickupArea = brgy.toLowerCase().includes('bailen') ? brgy : `Brgy. ${brgy}, Bailen`;
            return {
                storeCategory: clampString(s.category || 'Marketplace Store', 60) || 'Marketplace Store',
                pickupArea: clampString(pickupArea, 100),
            };
        }
    }
    catch {
        // Non-fatal fallback
    }
    return { storeCategory: 'Marketplace Store', pickupArea: 'Bailen, Cavite' };
}
/**
 * Ensures a PII-free `deliveryDispatches/{orderId}` document exists whenever an
 * unassigned order enters `ready_for_delivery` (READY TO PICKUP).
 * Supports Food, Grocery, Meat, and Fish marketplace stores.
 */
async function ensureDispatchForReadyOrderServer(orderId, order) {
    const status = getOrderStatus(order);
    const riderId = getOrderRiderId(order);
    if (status !== 'ready_for_delivery' || riderId)
        return;
    const settingsSnap = await db.collection('dispatchSettings').doc('default').get().catch(() => null);
    if (settingsSnap?.exists && settingsSnap.data()?.autoPublishOnReady === false) {
        return;
    }
    const dispatchRef = db.collection('deliveryDispatches').doc(orderId);
    const existing = await dispatchRef.get();
    if (existing.exists) {
        return;
    }
    const deliveryAddr = (order.deliveryAddress || {});
    const storeId = clampString(order.storeId || 'buhkari_house', 128) || 'buhkari_house';
    const storeName = storeId === 'buhkari_house'
        ? 'Bailen Food Hub'
        : clampString(order.storeName || 'Partner Store', 100) || 'Partner Store';
    const deliveryBarangay = clampString(order.barangay || deliveryAddr.barangay || 'Bailen, Cavite', 80) || 'Bailen, Cavite';
    const fee = roundMoney(Number(order.deliveryFee || 0));
    const [{ storeCategory, pickupArea }, split, itemMeta] = await Promise.all([
        resolveStoreDispatchMetaServer(order),
        computeDefaultRiderEarningsEstimateServer(fee),
        Promise.resolve(buildDispatchItemSummaryServer(order)),
    ]);
    const readyAtMs = toTimestampMs(order.readyForDeliveryAt || order.updatedAt || Date.now());
    const orderNumber = getOrderNumber(order, orderId);
    const created = await db.runTransaction(async (tx) => {
        const cur = await tx.get(dispatchRef);
        if (cur.exists)
            return false;
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.set(dispatchRef, {
            dispatchId: orderId,
            orderId,
            orderNumber,
            storeId,
            storeName,
            storeCategory,
            storeOwnerUid: clampString(order.storeOwnerUid, 128),
            pickupArea,
            deliveryBarangay,
            deliveryDistanceKm: typeof order.deliveryDistanceKm === 'number' && Number.isFinite(order.deliveryDistanceKm)
                ? Number(order.deliveryDistanceKm.toFixed(2))
                : null,
            estimatedDurationMinutes: typeof order.deliveryDurationMinutes === 'number' && Number.isFinite(order.deliveryDurationMinutes)
                ? Math.round(order.deliveryDurationMinutes)
                : null,
            deliveryFee: fee,
            riderEarningsEstimate: split.riderEarningsEstimate,
            platformCommissionEstimate: split.platformCommissionEstimate,
            orderTotalAmount: roundMoney(Number(order.totalAmount || 0)),
            paymentMethod: 'COD',
            itemCount: itemMeta.itemCount,
            itemSummaryPreview: itemMeta.itemSummaryPreview,
            preparationStatus: 'ready_for_pickup',
            status: 'available',
            assignedRiderDocId: '',
            assignedRiderId: '',
            assignedRiderName: '',
            assignedRiderAuthUid: '',
            acceptedAtMs: 0,
            reopenCount: 0,
            releaseRequestReason: '',
            releaseRequestedByRiderDocId: '',
            releaseRequestedAtMs: 0,
            overdueAlertCount: 0,
            lastOverdueAlertAtMs: 0,
            lastPushSentVersion: 0,
            publishVersion: 1,
            readyAtMs,
            createdAt: now,
            updatedAt: now,
        });
        const eventId = sanitizeDocId(`evt_pub_${orderId}_v1`);
        tx.set(db.collection('dispatchEvents').doc(eventId), {
            eventId,
            dispatchId: orderId,
            orderId,
            orderNumber,
            eventType: 'published',
            actorRole: 'system',
            actorId: 'cloud_function',
            actorName: 'Auto Dispatch',
            riderDocId: '',
            riderName: '',
            previousRiderDocId: '',
            note: clampString(`Order #${orderNumber} (${storeName}) marked Ready to Pickup and published to Open Dispatch.`, 240),
            createdAt: now,
            createdAtMs: Date.now(),
        });
        return true;
    });
    if (created) {
        logger.info('Published open rider dispatch for ready order', { orderId, orderNumber, storeId });
    }
}
async function finalizeDispatchAndReleaseRiderServer(orderId, finalDispatchStatus, riderDocId) {
    const dispatchRef = db.collection('deliveryDispatches').doc(orderId);
    const riderRef = riderDocId ? db.collection('riders').doc(riderDocId) : null;
    await db.runTransaction(async (tx) => {
        const [dispatchSnap, riderSnap] = await Promise.all([
            tx.get(dispatchRef),
            riderRef ? tx.get(riderRef) : Promise.resolve(null),
        ]);
        if (dispatchSnap.exists) {
            const curStatus = clampString(dispatchSnap.data()?.status, 40);
            if (curStatus !== finalDispatchStatus) {
                tx.update(dispatchRef, {
                    status: finalDispatchStatus,
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
        }
        if (riderRef && riderSnap?.exists) {
            const activeId = clampString(riderSnap.data()?.activeDispatchId, 128);
            if (activeId === orderId) {
                tx.update(riderRef, {
                    activeDispatchId: '',
                    updatedAt: firestore_1.FieldValue.serverTimestamp(),
                });
            }
        }
    });
}
/**
 * Broadcasts strictly PII-free open delivery dispatch alerts + FCM pushes ONLY to
 * eligible active, online, free (no other activeDispatchId) riders.
 */
async function sendPushToEligibleOnlineRiders(dispatchId, dispatchData) {
    const publishVersion = Math.max(1, Math.floor(Number(dispatchData.publishVersion || 1)));
    const dispatchRef = db.collection('deliveryDispatches').doc(dispatchId);
    // Atomically claim lastPushSentVersion so concurrent updates never trigger duplicate pushes
    const claimed = await db.runTransaction(async (tx) => {
        const fresh = await tx.get(dispatchRef);
        if (!fresh.exists)
            return false;
        const d = fresh.data() || {};
        const status = clampString(d.status, 40);
        const assigned = clampString(d.assignedRiderDocId, 128);
        const lastSent = Number(d.lastPushSentVersion || 0);
        if ((status !== 'available' && status !== 'reopened') || assigned || lastSent >= publishVersion) {
            return false;
        }
        tx.update(dispatchRef, {
            lastPushSentVersion: publishVersion,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return true;
    });
    if (!claimed)
        return;
    const ridersSnap = await db
        .collection('riders')
        .where('isActive', '==', true)
        .where('isAvailable', '==', true)
        .get();
    const eligibleRiders = ridersSnap.docs.filter((docSnap) => {
        const r = docSnap.data() || {};
        const activeStatusOk = r.accountStatus !== 'inactive';
        const availOk = r.availability !== 'offline';
        const activeDispatch = clampString(r.activeDispatchId, 128);
        return activeStatusOk && availOk && (!activeDispatch || activeDispatch === dispatchId);
    });
    if (eligibleRiders.length === 0) {
        logger.info('No eligible online riders currently available for open dispatch push', {
            dispatchId,
            publishVersion,
        });
        return;
    }
    const orderId = clampString(dispatchData.orderId || dispatchId, 128);
    const orderNumber = clampString(dispatchData.orderNumber || orderId, 40);
    const storeName = clampString(dispatchData.storeName || 'Bailen Food Hub', 100);
    const storeCategory = clampString(dispatchData.storeCategory || 'Food & Marketplace', 60);
    const pickupArea = clampString(dispatchData.pickupArea || 'Bailen, Cavite', 100);
    const deliveryBarangay = clampString(dispatchData.deliveryBarangay || 'Bailen, Cavite', 80);
    const deliveryFee = roundMoney(Number(dispatchData.deliveryFee || 0));
    const riderEarningsEstimate = roundMoney(Number(dispatchData.riderEarningsEstimate || 0));
    const distanceKm = typeof dispatchData.deliveryDistanceKm === 'number' && Number.isFinite(dispatchData.deliveryDistanceKm)
        ? `${dispatchData.deliveryDistanceKm.toFixed(1)} km`
        : 'Bailen area';
    const itemCount = Math.max(1, Math.floor(Number(dispatchData.itemCount || 1)));
    const itemSummaryPreview = clampString(dispatchData.itemSummaryPreview, 180);
    const notifTitle = `New Delivery Available · #${orderNumber}`;
    const notifBody = `${storeName} (${pickupArea}) → Brgy. ${deliveryBarangay} (${distanceKm}) · Est. Earnings ₱${formatPhpAmount(riderEarningsEstimate)}`;
    // 1. Write deduplicated in-app rider_notifications entries for every eligible rider
    const eligibleDocIds = new Set();
    const eligibleAuthUids = new Set();
    const batch = db.batch();
    let batchOps = 0;
    for (const rDoc of eligibleRiders) {
        const r = rDoc.data() || {};
        const riderDocId = rDoc.id;
        const riderId = clampString(r.riderId || riderDocId, 60);
        const riderAuthUid = clampString(r.authUid || r.uid, 128);
        eligibleDocIds.add(riderDocId);
        if (riderAuthUid)
            eligibleAuthUids.add(riderAuthUid);
        const rNotifId = sanitizeDocId(`rdisp_${orderId}_v${publishVersion}_${riderDocId}`);
        batch.set(db.collection('rider_notifications').doc(rNotifId), {
            notificationId: rNotifId,
            riderDocId,
            riderId,
            riderAuthUid,
            type: 'dispatch_available',
            title: notifTitle,
            message: notifBody,
            relatedOrderId: orderId,
            orderNumber,
            storeName,
            deliveryBarangay,
            deliveryFee,
            riderEarningsEstimate,
            isRead: false,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }, { merge: true });
        batchOps++;
        if (batchOps >= 450) {
            await batch.commit();
            batchOps = 0;
        }
    }
    if (batchOps > 0) {
        await batch.commit();
    }
    // 2. Gather active rider FCM tokens ONLY for eligible online/free riders
    const tokenDocs = [];
    const seenTokens = new Set();
    const tokensSnap = await db
        .collection('rider_fcm_tokens')
        .where('isActive', '==', true)
        .get();
    for (const tDoc of tokensSnap.docs) {
        const t = tDoc.data() || {};
        const tRiderDocId = clampString(t.riderDocId, 128);
        const tAuthUid = clampString(t.riderAuthUid, 128);
        const token = clampString(t.token, 512);
        if (!token || token.length < 20 || seenTokens.has(token))
            continue;
        const belongsToEligible = (tRiderDocId && eligibleDocIds.has(tRiderDocId)) ||
            (tAuthUid && eligibleAuthUids.has(tAuthUid));
        if (!belongsToEligible)
            continue;
        seenTokens.add(token);
        tokenDocs.push({ docId: tDoc.id, token });
    }
    if (tokenDocs.length === 0) {
        logger.info('No active FCM tokens found for eligible online riders', {
            dispatchId,
            eligibleCount: eligibleRiders.length,
        });
        return;
    }
    // Strictly PII-free data payload
    const payloadData = {
        portal: 'rider',
        notificationType: 'dispatch_available',
        actionTarget: 'rider_dispatch',
        tab: 'available',
        dispatchId,
        orderId,
        orderNumber,
        storeName,
        storeCategory,
        pickupArea,
        deliveryBarangay,
        deliveryFee: String(deliveryFee),
        riderEarningsEstimate: String(riderEarningsEstimate),
        deliveryDistanceKm: typeof dispatchData.deliveryDistanceKm === 'number'
            ? String(dispatchData.deliveryDistanceKm)
            : '',
        itemCount: String(itemCount),
        itemSummaryPreview,
        publishVersion: String(publishVersion),
        title: notifTitle,
        body: notifBody,
    };
    const invalidTokenIds = [];
    for (let i = 0; i < tokenDocs.length; i += 500) {
        const chunk = tokenDocs.slice(i, i + 500);
        const multicast = {
            tokens: chunk.map((entry) => entry.token),
            notification: {
                title: notifTitle,
                body: notifBody,
            },
            data: payloadData,
            android: {
                priority: 'high',
                notification: {
                    channelId: RIDER_NOTIFICATION_CHANNEL_ID,
                    sound: 'default',
                    defaultVibrateTimings: true,
                    priority: 'max',
                    visibility: 'public',
                    tag: `dispatch_${orderId}_v${publishVersion}`,
                },
            },
            webpush: {
                headers: {
                    Urgency: 'high',
                },
                notification: {
                    title: notifTitle,
                    body: notifBody,
                    icon: '/pwa-192x192.png',
                    badge: '/pwa-192x192.png',
                    tag: `dispatch_${orderId}_v${publishVersion}`,
                    requireInteraction: true,
                },
            },
        };
        const res = await messaging.sendEachForMulticast(multicast);
        logger.info('Sent open dispatch FCM push to eligible online riders', {
            dispatchId,
            publishVersion,
            successCount: res.successCount,
            failureCount: res.failureCount,
        });
        res.responses.forEach((r, idx) => {
            if (!r.success) {
                const code = r.error?.code || '';
                if (code === 'messaging/registration-token-not-registered' ||
                    code === 'messaging/invalid-registration-token' ||
                    code === 'messaging/mismatched-credential') {
                    invalidTokenIds.push(chunk[idx].docId);
                }
            }
        });
    }
    if (invalidTokenIds.length > 0) {
        const cleanup = db.batch();
        for (const id of invalidTokenIds) {
            cleanup.delete(db.collection('rider_fcm_tokens').doc(id));
        }
        await cleanup.commit();
    }
}
/**
 * 11A. FIRESTORE TRIGGER: WHEN A DISPATCH IS PUBLISHED OR REOPENED -> PUSH TO ELIGIBLE RIDERS
 */
exports.onDeliveryDispatchWrittenNotifyRiders = (0, firestore_2.onDocumentWritten)({
    document: 'deliveryDispatches/{dispatchId}',
    database: FIRESTORE_DATABASE_ID,
}, async (event) => {
    const after = event.data?.after.data();
    if (!after)
        return;
    const status = clampString(after.status, 40);
    const assigned = clampString(after.assignedRiderDocId, 128);
    if ((status !== 'available' && status !== 'reopened') || assigned)
        return;
    const lastSent = Number(after.lastPushSentVersion || 0);
    const pubVer = Math.max(1, Math.floor(Number(after.publishVersion || 1)));
    if (lastSent >= pubVer)
        return;
    await sendPushToEligibleOnlineRiders(event.params.dispatchId, after);
});
async function resolveAuthenticatedRiderServer(authContext, requestedRiderDocId) {
    if (!authContext?.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Please sign in as an approved Rider.');
    }
    const uid = authContext.uid;
    const email = clampString(authContext.token?.email, 160).toLowerCase();
    const candidateIds = new Set();
    if (requestedRiderDocId)
        candidateIds.add(clampString(requestedRiderDocId, 128));
    if (email)
        candidateIds.add(emailToDocIdServer(email));
    for (const cand of candidateIds) {
        if (!cand)
            continue;
        const snap = await db.collection('riders').doc(cand).get();
        if (snap.exists) {
            const r = snap.data() || {};
            const ownerMatches = clampString(r.authUid, 128) === uid ||
                clampString(r.uid, 128) === uid ||
                (email && clampString(r.email, 160).toLowerCase() === email);
            if (ownerMatches) {
                return { riderDocId: snap.id, riderData: r };
            }
        }
    }
    const byAuthSnap = await db.collection('riders').where('authUid', '==', uid).limit(1).get();
    if (!byAuthSnap.empty) {
        const docSnap = byAuthSnap.docs[0];
        return { riderDocId: docSnap.id, riderData: docSnap.data() || {} };
    }
    throw new https_1.HttpsError('permission-denied', 'Your account is not registered as an approved Rider.');
}
/**
 * 11B. CALLABLE: ATOMIC FIRST-COME, FIRST-SERVED DISPATCH ACCEPTANCE
 */
exports.acceptDeliveryDispatch = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Accepting delivery requests');
    const authCtx = request.auth;
    const data = (request.data || {});
    const orderId = clampString(data.orderId, 128);
    const requestedRiderDocId = clampString(data.riderDocId, 128);
    if (!orderId) {
        throw new https_1.HttpsError('invalid-argument', 'Order ID is required.');
    }
    const { riderDocId } = await resolveAuthenticatedRiderServer(authCtx, requestedRiderDocId);
    const authUid = authCtx.uid;
    const orderRef = db.collection('orders').doc(orderId);
    const dispatchRef = db.collection('deliveryDispatches').doc(orderId);
    const riderRef = db.collection('riders').doc(riderDocId);
    const nowMs = Date.now();
    const txResult = await db.runTransaction(async (tx) => {
        const [riderSnap, dispatchSnap, orderSnap] = await Promise.all([
            tx.get(riderRef),
            tx.get(dispatchRef),
            tx.get(orderRef),
        ]);
        if (!riderSnap.exists) {
            throw new https_1.HttpsError('permission-denied', 'Rider record not found.');
        }
        const r = riderSnap.data() || {};
        const riderActive = r.isActive === true && r.accountStatus !== 'inactive';
        const riderOnline = r.isAvailable === true && r.availability !== 'offline';
        const existingActiveDispatch = clampString(r.activeDispatchId, 128);
        if (!riderActive) {
            throw new https_1.HttpsError('permission-denied', 'Your rider account is currently inactive.');
        }
        if (!riderOnline) {
            throw new https_1.HttpsError('failed-precondition', 'You are currently Offline. Switch to Online to accept delivery requests.');
        }
        if (!orderSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Order no longer exists.');
        }
        const ord = orderSnap.data() || {};
        const ordStatus = getOrderStatus(ord);
        const ordRiderId = getOrderRiderId(ord);
        const orderNumber = getOrderNumber(ord, orderId);
        // Double-tap idempotency for the winning rider
        if (ordStatus === 'rider_assigned' &&
            ordRiderId === riderDocId &&
            (!dispatchSnap.exists || clampString(dispatchSnap.data()?.assignedRiderDocId, 128) === riderDocId)) {
            return {
                outcome: 'already_yours',
                orderId,
                orderNumber,
                riderName: clampString(r.fullName || 'Rider', 100),
                orderData: ord,
            };
        }
        if (existingActiveDispatch && existingActiveDispatch !== orderId) {
            throw new https_1.HttpsError('failed-precondition', 'Complete your current active delivery before accepting a new request.');
        }
        if (!dispatchSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', 'This delivery request is not open for dispatch.');
        }
        const disp = dispatchSnap.data() || {};
        const dispStatus = clampString(disp.status, 40);
        const dispAssigned = clampString(disp.assignedRiderDocId, 128);
        if ((dispStatus !== 'available' && dispStatus !== 'reopened') ||
            dispAssigned !== '' ||
            ordStatus !== 'ready_for_delivery' ||
            ordRiderId !== '') {
            throw new https_1.HttpsError('failed-precondition', DISPATCH_RACE_LOST_MESSAGE);
        }
        const riderName = clampString(r.fullName || 'Rider', 100) || 'Rider';
        const riderPhone = clampString(r.phone || r.mobileNumber, 30);
        const prevHistory = Array.isArray(ord.statusHistory)
            ? ord.statusHistory
            : [];
        const trimmedHistory = prevHistory.length > 35 ? [prevHistory[0], ...prevHistory.slice(-34)] : [...prevHistory];
        trimmedHistory.push({
            status: 'rider_assigned',
            previousStatus: 'ready_for_delivery',
            newStatus: 'rider_assigned',
            actorUid: authUid,
            actorName: riderName,
            note: `Accepted via Open Dispatch by Rider ${riderName}`,
            timestampMs: nowMs,
            actorRole: 'rider',
        });
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.update(orderRef, {
            status: 'rider_assigned',
            orderStatus: 'rider_assigned',
            riderId: riderDocId,
            assignedRiderId: riderDocId,
            riderName,
            riderPhone,
            riderAcknowledged: true,
            riderDeliveryStage: 'assigned',
            dispatchStatus: 'accepted',
            assignedAtMs: nowMs,
            releaseRequested: false,
            releaseRequestReason: '',
            releaseRequestedAtMs: 0,
            statusHistory: trimmedHistory,
            updatedAt: now,
        });
        tx.update(dispatchRef, {
            status: 'accepted',
            assignedRiderDocId: riderDocId,
            assignedRiderId: clampString(r.riderId || riderDocId, 60),
            assignedRiderName: riderName,
            assignedRiderAuthUid: authUid,
            acceptedAtMs: nowMs,
            releaseRequestReason: '',
            releaseRequestedByRiderDocId: '',
            releaseRequestedAtMs: 0,
            updatedAt: now,
        });
        tx.update(riderRef, {
            activeDispatchId: orderId,
            updatedAt: now,
        });
        const eventId = sanitizeDocId(`evt_acc_${orderId}_${nowMs.toString(36)}`);
        tx.set(db.collection('dispatchEvents').doc(eventId), {
            eventId,
            dispatchId: orderId,
            orderId,
            orderNumber,
            eventType: 'accepted',
            actorRole: 'rider',
            actorId: authUid,
            actorName: riderName,
            riderDocId,
            riderName,
            previousRiderDocId: '',
            note: clampString(`First-come accepted by ${riderName} (${r.riderId || riderDocId})`, 240),
            createdAt: now,
            createdAtMs: nowMs,
        });
        return {
            outcome: 'accepted',
            orderId,
            orderNumber,
            riderName,
            orderData: ord,
        };
    });
    if (txResult.outcome === 'accepted') {
        const storeId = clampString(txResult.orderData.storeId, 128);
        const storeOwnerUid = clampString(txResult.orderData.storeOwnerUid, 128);
        const storeName = clampString(txResult.orderData.storeName || 'Your Store', 100);
        const tasks = [
            ensureCustomerOrderNotificationInCloudFunction(orderId, txResult.orderData, 'rider_assigned'),
        ];
        if (storeOwnerUid && storeId && storeId !== 'buhkari_house') {
            const sellerNotifId = sanitizeDocId(`seller_rider_acc_${orderId}`);
            tasks.push(db.collection('notifications').doc(sellerNotifId).set({
                notificationId: sellerNotifId,
                recipientUid: storeOwnerUid,
                storeId,
                storeName,
                type: 'order_status',
                title: 'Rider Accepted Delivery Request',
                message: `Rider ${txResult.riderName} accepted Order #${txResult.orderNumber} and is heading to your store for pickup.`,
                relatedOrderId: orderId,
                orderNumber: txResult.orderNumber,
                actionTarget: 'orders',
                isRead: false,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            }, { merge: true }));
        }
        await Promise.allSettled(tasks);
    }
    return {
        outcome: txResult.outcome,
        orderId: txResult.orderId,
        orderNumber: txResult.orderNumber,
    };
});
/**
 * 11C. CALLABLE: CONTROLLED RIDER RELEASE REQUEST (ADMIN REVIEW REQUIRED)
 */
exports.requestDeliveryRelease = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Requesting delivery release');
    const authCtx = request.auth;
    const data = (request.data || {});
    const orderId = clampString(data.orderId, 128);
    const reason = clampString(data.reason, 220);
    if (!orderId) {
        throw new https_1.HttpsError('invalid-argument', 'Order ID is required.');
    }
    if (reason.length < 5) {
        throw new https_1.HttpsError('invalid-argument', 'Please provide a release reason of at least 5 characters.');
    }
    const { riderDocId, riderData } = await resolveAuthenticatedRiderServer(authCtx, clampString(data.riderDocId, 128));
    const authUid = authCtx.uid;
    const riderName = clampString(riderData.fullName || 'Rider', 100) || 'Rider';
    const nowMs = Date.now();
    const orderRef = db.collection('orders').doc(orderId);
    const dispatchRef = db.collection('deliveryDispatches').doc(orderId);
    const meta = await db.runTransaction(async (tx) => {
        const [orderSnap, dispatchSnap] = await Promise.all([
            tx.get(orderRef),
            tx.get(dispatchRef),
        ]);
        if (!orderSnap.exists || !dispatchSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Dispatch record not found.');
        }
        const ord = orderSnap.data() || {};
        const disp = dispatchSnap.data() || {};
        const ordStatus = getOrderStatus(ord);
        const assigned = getOrderRiderId(ord);
        if (assigned !== riderDocId) {
            throw new https_1.HttpsError('permission-denied', 'Only the assigned rider can request release.');
        }
        if (ordStatus !== 'rider_assigned' && ordStatus !== 'ready_for_delivery') {
            throw new https_1.HttpsError('failed-precondition', 'Release can only be requested before order pickup.');
        }
        if (clampString(disp.status, 40) !== 'accepted') {
            throw new https_1.HttpsError('failed-precondition', 'A release request is already pending or resolved.');
        }
        const prevHistory = Array.isArray(ord.statusHistory)
            ? ord.statusHistory
            : [];
        const trimmedHistory = prevHistory.length > 35 ? [prevHistory[0], ...prevHistory.slice(-34)] : [...prevHistory];
        trimmedHistory.push({
            status: ordStatus,
            previousStatus: ordStatus,
            newStatus: 'release_requested',
            actorUid: authUid,
            actorName: riderName,
            note: `Rider ${riderName} requested release: ${reason}`,
            timestampMs: nowMs,
            actorRole: 'rider',
        });
        const orderNumber = getOrderNumber(ord, orderId);
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.update(orderRef, {
            releaseRequested: true,
            releaseRequestReason: reason,
            releaseRequestedAtMs: nowMs,
            dispatchStatus: 'release_requested',
            statusHistory: trimmedHistory,
            updatedAt: now,
        });
        tx.update(dispatchRef, {
            status: 'release_requested',
            releaseRequestReason: reason,
            releaseRequestedByRiderDocId: riderDocId,
            releaseRequestedAtMs: nowMs,
            updatedAt: now,
        });
        const eventId = sanitizeDocId(`evt_relreq_${orderId}_${nowMs.toString(36)}`);
        tx.set(db.collection('dispatchEvents').doc(eventId), {
            eventId,
            dispatchId: orderId,
            orderId,
            orderNumber,
            eventType: 'release_requested',
            actorRole: 'rider',
            actorId: authUid,
            actorName: riderName,
            riderDocId,
            riderName,
            previousRiderDocId: riderDocId,
            note: clampString(`Release requested: ${reason}`, 240),
            createdAt: now,
            createdAtMs: nowMs,
        });
        return {
            orderNumber,
            customerName: getOrderCustomerName(ord),
            customerId: clampString(ord.customerId, 128),
            totalAmount: Number(ord.totalAmount || 0),
            storeId: clampString(ord.storeId, 128),
            storeName: clampString(ord.storeName || 'Bailen Food Hub', 100),
            previousStatus: ordStatus,
        };
    });
    await dispatchAdminNotification({
        notificationId: `adm_relreq_${orderId}_${nowMs.toString(36)}`,
        dedupeKey: `adm_relreq_${orderId}_${nowMs.toString(36)}`,
        category: 'rider_release_request',
        title: 'RIDER RELEASE REQUEST',
        message: `Rider ${riderName} requested dispatch release for Order #${meta.orderNumber} (${meta.storeName}). Reason: ${reason}`,
        customerName: meta.customerName,
        customerId: meta.customerId,
        orderId,
        orderNumber: meta.orderNumber,
        riderName,
        previousStatus: meta.previousStatus,
        newStatus: 'release_requested',
        totalAmount: meta.totalAmount,
        storeId: meta.storeId,
        storeName: meta.storeName,
        recordStatus: 'release_requested',
        actionTarget: 'dispatch',
    });
    return { ok: true, status: 'release_requested' };
});
/**
 * 11D. CALLABLE: ADMIN APPROVE RELEASE / REOPEN DISPATCH OR REASSIGN RIDER
 */
exports.adminResolveDispatchRelease = (0, https_1.onCall)(async (request) => {
    await assertOfficialLaunchModeCallable('Resolving rider dispatch');
    const adminUid = await assertVerifiedAdminCallable(request.auth);
    const data = (request.data || {});
    const orderId = clampString(data.orderId, 128);
    const action = clampString(data.action, 24); // 'reopen' | 'reassign'
    const targetRiderDocId = clampString(data.targetRiderDocId, 128);
    const note = clampString(data.note, 200);
    if (!orderId || (action !== 'reopen' && action !== 'reassign')) {
        throw new https_1.HttpsError('invalid-argument', 'orderId and valid action ("reopen" or "reassign") are required.');
    }
    const orderRef = db.collection('orders').doc(orderId);
    const dispatchRef = db.collection('deliveryDispatches').doc(orderId);
    const nowMs = Date.now();
    if (action === 'reopen') {
        const cleanNote = note || 'Approved by Admin and reopened to rider dispatch queue';
        let releasedRider = null;
        await db.runTransaction(async (tx) => {
            const [orderSnap, dispatchSnap] = await Promise.all([
                tx.get(orderRef),
                tx.get(dispatchRef),
            ]);
            if (!orderSnap.exists) {
                throw new https_1.HttpsError('not-found', 'Order record not found.');
            }
            const ord = orderSnap.data() || {};
            const ordStatus = getOrderStatus(ord);
            if (ordStatus === 'delivered' || ordStatus === 'cancelled') {
                throw new https_1.HttpsError('failed-precondition', 'Cannot reopen a delivered or cancelled order.');
            }
            const prevRiderDocId = getOrderRiderId(ord);
            const prevRiderRef = prevRiderDocId ? db.collection('riders').doc(prevRiderDocId) : null;
            const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;
            const orderNumber = getOrderNumber(ord, orderId);
            const prevHistory = Array.isArray(ord.statusHistory)
                ? ord.statusHistory
                : [];
            const trimmedHistory = prevHistory.length > 35 ? [prevHistory[0], ...prevHistory.slice(-34)] : [...prevHistory];
            trimmedHistory.push({
                status: 'ready_for_delivery',
                previousStatus: ordStatus,
                newStatus: 'reopened',
                actorUid: adminUid,
                actorName: 'Admin',
                note: `Dispatch reopened by Admin: ${cleanNote}`,
                timestampMs: nowMs,
                actorRole: 'admin',
            });
            const now = firestore_1.FieldValue.serverTimestamp();
            tx.update(orderRef, {
                status: 'ready_for_delivery',
                orderStatus: 'ready_for_delivery',
                riderId: '',
                assignedRiderId: '',
                riderName: '',
                riderPhone: '',
                riderAcknowledged: false,
                riderDeliveryStage: '',
                dispatchStatus: 'reopened',
                assignedAtMs: 0,
                releaseRequested: false,
                releaseRequestReason: '',
                releaseRequestedAtMs: 0,
                statusHistory: trimmedHistory,
                updatedAt: now,
            });
            if (dispatchSnap.exists) {
                const d = dispatchSnap.data() || {};
                tx.update(dispatchRef, {
                    status: 'reopened',
                    assignedRiderDocId: '',
                    assignedRiderId: '',
                    assignedRiderName: '',
                    assignedRiderAuthUid: '',
                    acceptedAtMs: 0,
                    reopenCount: Number(d.reopenCount || 0) + 1,
                    publishVersion: Number(d.publishVersion || 1) + 1,
                    releaseRequestReason: '',
                    releaseRequestedByRiderDocId: '',
                    releaseRequestedAtMs: 0,
                    updatedAt: now,
                });
            }
            if (prevRiderRef && prevRiderSnap?.exists) {
                const r = prevRiderSnap.data() || {};
                if (clampString(r.activeDispatchId, 128) === orderId) {
                    tx.update(prevRiderRef, {
                        activeDispatchId: '',
                        updatedAt: now,
                    });
                }
                releasedRider = {
                    id: prevRiderDocId,
                    riderId: clampString(r.riderId || prevRiderDocId, 60),
                    authUid: clampString(r.authUid || r.uid, 128),
                    orderNumber,
                };
            }
            const eventId = sanitizeDocId(`evt_reopen_${orderId}_${nowMs.toString(36)}`);
            tx.set(db.collection('dispatchEvents').doc(eventId), {
                eventId,
                dispatchId: orderId,
                orderId,
                orderNumber,
                eventType: 'reopened',
                actorRole: 'admin',
                actorId: adminUid,
                actorName: 'Admin',
                riderDocId: '',
                riderName: '',
                previousRiderDocId: prevRiderDocId,
                note: cleanNote,
                createdAt: now,
                createdAtMs: nowMs,
            });
        });
        if (releasedRider) {
            const info = releasedRider;
            const notifId = sanitizeDocId(`rider_rel_${orderId}_${nowMs.toString(36)}`);
            await db.collection('rider_notifications').doc(notifId).set({
                notificationId: notifId,
                riderDocId: info.id,
                riderId: info.riderId,
                riderAuthUid: info.authUid,
                type: 'dispatch_released',
                title: 'Dispatch Released by Admin',
                message: `Order #${info.orderNumber} has been reopened to the delivery queue. You can now accept new deliveries.`,
                relatedOrderId: orderId,
                orderNumber: info.orderNumber,
                isRead: false,
                createdAt: firestore_1.FieldValue.serverTimestamp(),
                updatedAt: firestore_1.FieldValue.serverTimestamp(),
            }).catch(() => { });
        }
        return { ok: true, action: 'reopen' };
    }
    // action === 'reassign'
    if (!targetRiderDocId) {
        throw new https_1.HttpsError('invalid-argument', 'targetRiderDocId is required for reassignment.');
    }
    const targetRiderRef = db.collection('riders').doc(targetRiderDocId);
    let targetMeta = null;
    let prevMeta = null;
    await db.runTransaction(async (tx) => {
        const [orderSnap, dispatchSnap, targetSnap] = await Promise.all([
            tx.get(orderRef),
            tx.get(dispatchRef),
            tx.get(targetRiderRef),
        ]);
        if (!orderSnap.exists)
            throw new https_1.HttpsError('not-found', 'Order record not found.');
        if (!targetSnap.exists)
            throw new https_1.HttpsError('not-found', 'Target rider not found.');
        const ord = orderSnap.data() || {};
        const ordStatus = getOrderStatus(ord);
        if (ordStatus === 'delivered' || ordStatus === 'cancelled') {
            throw new https_1.HttpsError('failed-precondition', 'Cannot reassign a delivered or cancelled order.');
        }
        const targetData = targetSnap.data() || {};
        if (targetData.isActive !== true) {
            throw new https_1.HttpsError('failed-precondition', 'Target rider must be active.');
        }
        const targetBusy = clampString(targetData.activeDispatchId, 128);
        if (targetBusy && targetBusy !== orderId) {
            throw new https_1.HttpsError('failed-precondition', 'Target rider already has an active delivery.');
        }
        const prevRiderDocId = getOrderRiderId(ord);
        const prevRiderRef = prevRiderDocId && prevRiderDocId !== targetRiderDocId
            ? db.collection('riders').doc(prevRiderDocId)
            : null;
        const prevRiderSnap = prevRiderRef ? await tx.get(prevRiderRef) : null;
        const targetName = clampString(targetData.fullName || 'Rider', 100) || 'Rider';
        const targetPhone = clampString(targetData.phone || targetData.mobileNumber, 30);
        const orderNumber = getOrderNumber(ord, orderId);
        const nextStatus = ordStatus === 'out_for_delivery' ? 'out_for_delivery' : 'rider_assigned';
        const nextStage = ordStatus === 'out_for_delivery'
            ? clampString(ord.riderDeliveryStage || 'on_the_way', 40)
            : 'assigned';
        const prevHistory = Array.isArray(ord.statusHistory)
            ? ord.statusHistory
            : [];
        const trimmedHistory = prevHistory.length > 35 ? [prevHistory[0], ...prevHistory.slice(-34)] : [...prevHistory];
        trimmedHistory.push({
            status: nextStatus,
            previousStatus: ordStatus,
            newStatus: nextStatus,
            actorUid: adminUid,
            actorName: 'Admin',
            note: note || `Admin assigned Order #${orderNumber} to Rider ${targetName}`,
            timestampMs: nowMs,
            actorRole: 'admin',
        });
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.update(orderRef, {
            status: nextStatus,
            orderStatus: nextStatus,
            riderId: targetRiderDocId,
            assignedRiderId: targetRiderDocId,
            riderName: targetName,
            riderPhone: targetPhone,
            riderAcknowledged: true,
            riderDeliveryStage: nextStage,
            dispatchStatus: 'accepted',
            assignedAtMs: nowMs,
            releaseRequested: false,
            releaseRequestReason: '',
            releaseRequestedAtMs: 0,
            statusHistory: trimmedHistory,
            updatedAt: now,
        });
        if (dispatchSnap.exists) {
            tx.update(dispatchRef, {
                status: 'accepted',
                assignedRiderDocId: targetRiderDocId,
                assignedRiderId: clampString(targetData.riderId || targetRiderDocId, 60),
                assignedRiderName: targetName,
                assignedRiderAuthUid: clampString(targetData.authUid || targetData.uid, 128),
                acceptedAtMs: nowMs,
                releaseRequestReason: '',
                releaseRequestedByRiderDocId: '',
                releaseRequestedAtMs: 0,
                updatedAt: now,
            });
        }
        tx.update(targetRiderRef, {
            activeDispatchId: orderId,
            updatedAt: now,
        });
        if (prevRiderRef && prevRiderSnap?.exists) {
            const prevData = prevRiderSnap.data() || {};
            if (clampString(prevData.activeDispatchId, 128) === orderId) {
                tx.update(prevRiderRef, {
                    activeDispatchId: '',
                    updatedAt: now,
                });
            }
            prevMeta = {
                id: prevRiderDocId,
                riderId: clampString(prevData.riderId || prevRiderDocId, 60),
                authUid: clampString(prevData.authUid || prevData.uid, 128),
                orderNumber,
            };
        }
        targetMeta = {
            riderId: clampString(targetData.riderId || targetRiderDocId, 60),
            authUid: clampString(targetData.authUid || targetData.uid, 128),
            name: targetName,
            orderNumber,
        };
        const eventId = sanitizeDocId(`evt_reassign_${orderId}_${nowMs.toString(36)}`);
        tx.set(db.collection('dispatchEvents').doc(eventId), {
            eventId,
            dispatchId: orderId,
            orderId,
            orderNumber,
            eventType: 'admin_reassigned',
            actorRole: 'admin',
            actorId: adminUid,
            actorName: 'Admin',
            riderDocId: targetRiderDocId,
            riderName: targetName,
            previousRiderDocId: prevRiderDocId,
            note: clampString(note || `Admin assigned Order #${orderNumber} to ${targetName}`, 240),
            createdAt: now,
            createdAtMs: nowMs,
        });
    });
    if (targetMeta) {
        const t = targetMeta;
        const notifId = sanitizeDocId(`rider_asg_${orderId}_${targetRiderDocId}_${nowMs.toString(36)}`);
        await db.collection('rider_notifications').doc(notifId).set({
            notificationId: notifId,
            riderDocId: targetRiderDocId,
            riderId: t.riderId,
            riderAuthUid: t.authUid,
            type: prevMeta ? 'reassignment' : 'assignment',
            title: 'Delivery Assigned by Admin',
            message: `You have been assigned Order #${t.orderNumber}. Please check Active Deliveries.`,
            relatedOrderId: orderId,
            orderNumber: t.orderNumber,
            isRead: false,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }).catch(() => { });
    }
    if (prevMeta) {
        const p = prevMeta;
        const prevNotifId = sanitizeDocId(`rider_unassign_${orderId}_${nowMs.toString(36)}`);
        await db.collection('rider_notifications').doc(prevNotifId).set({
            notificationId: prevNotifId,
            riderDocId: p.id,
            riderId: p.riderId,
            riderAuthUid: p.authUid,
            type: 'dispatch_released',
            title: 'Delivery Reassigned by Admin',
            message: `Order #${p.orderNumber} was reassigned by Admin. You are free to accept other deliveries.`,
            relatedOrderId: orderId,
            orderNumber: p.orderNumber,
            isRead: false,
            createdAt: firestore_1.FieldValue.serverTimestamp(),
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        }).catch(() => { });
    }
    return { ok: true, action: 'reassign', targetRiderDocId };
});
/**
 * 11E. SCHEDULED MONITOR: UNACCEPTED READY ORDERS TIMEOUT ALERT TO ADMIN
 * Unaccepted orders remain in queue indefinitely (NEVER auto-cancelled) and alert Admin
 * once waiting time crosses the configurable threshold (default 5 minutes).
 */
exports.scheduledUnassignedDispatchMonitor = (0, scheduler_1.onSchedule)({
    schedule: 'every 2 minutes',
    timeZone: 'Asia/Manila',
}, async () => {
    const settingsSnap = await db.collection('dispatchSettings').doc('default').get();
    const s = settingsSnap.exists ? settingsSnap.data() || {} : {};
    if (s.enableOverdueAdminAlerts === false)
        return;
    const thresholdMinutes = Math.max(1, Math.min(180, Math.round(Number(s.unassignedAlertThresholdMinutes || 5))));
    const repeatMinutes = Math.max(1, Math.min(180, Math.round(Number(s.repeatAlertIntervalMinutes || 5))));
    const thresholdMs = thresholdMinutes * 60 * 1000;
    const repeatMs = repeatMinutes * 60 * 1000;
    const openSnap = await db
        .collection('deliveryDispatches')
        .where('status', 'in', ['available', 'reopened'])
        .get();
    if (openSnap.empty)
        return;
    const nowMs = Date.now();
    for (const dDoc of openSnap.docs) {
        const d = dDoc.data() || {};
        if (clampString(d.assignedRiderDocId, 128))
            continue;
        const readyAtMs = Number(d.readyAtMs || toTimestampMs(d.createdAt));
        const waitingMs = Math.max(0, nowMs - readyAtMs);
        if (waitingMs < thresholdMs)
            continue;
        const lastAlertMs = Number(d.lastOverdueAlertAtMs || 0);
        if (lastAlertMs > 0 && nowMs - lastAlertMs < repeatMs)
            continue;
        const claimedCount = await db.runTransaction(async (tx) => {
            const freshSnap = await tx.get(dDoc.ref);
            if (!freshSnap.exists)
                return 0;
            const fresh = freshSnap.data() || {};
            const freshStatus = clampString(fresh.status, 40);
            if ((freshStatus !== 'available' && freshStatus !== 'reopened') || clampString(fresh.assignedRiderDocId, 128)) {
                return 0;
            }
            const freshLast = Number(fresh.lastOverdueAlertAtMs || 0);
            if (freshLast > 0 && nowMs - freshLast < repeatMs)
                return 0;
            const nextAlertCount = Number(fresh.overdueAlertCount || 0) + 1;
            const now = firestore_1.FieldValue.serverTimestamp();
            tx.update(dDoc.ref, {
                overdueAlertCount: nextAlertCount,
                lastOverdueAlertAtMs: nowMs,
                updatedAt: now,
            });
            const orderNumber = clampString(fresh.orderNumber || dDoc.id, 40);
            const waitMins = Math.max(1, Math.round(waitingMs / 60000));
            const eventId = sanitizeDocId(`evt_ovd_${dDoc.id}_c${nextAlertCount}`);
            tx.set(db.collection('dispatchEvents').doc(eventId), {
                eventId,
                dispatchId: dDoc.id,
                orderId: clampString(fresh.orderId || dDoc.id, 128),
                orderNumber,
                eventType: 'overdue_alert',
                actorRole: 'system',
                actorId: 'scheduled_monitor',
                actorName: 'Dispatch Monitor',
                riderDocId: '',
                riderName: '',
                previousRiderDocId: '',
                note: clampString(`Order #${orderNumber} has waited ${waitMins} min without a rider (Threshold: ${thresholdMinutes} min).`, 240),
                createdAt: now,
                createdAtMs: nowMs,
            });
            return nextAlertCount;
        });
        if (claimedCount > 0) {
            const waitMins = Math.max(1, Math.round(waitingMs / 60000));
            const orderId = clampString(d.orderId || dDoc.id, 128);
            const orderNumber = clampString(d.orderNumber || orderId, 40);
            const storeName = clampString(d.storeName || 'Bailen Food Hub', 100);
            const brgy = clampString(d.deliveryBarangay || 'Bailen', 80);
            await dispatchAdminNotification({
                notificationId: `adm_disp_ovd_${orderId}_c${claimedCount}`,
                dedupeKey: `adm_disp_ovd_${orderId}_c${claimedCount}`,
                category: 'dispatch_unassigned_alert',
                title: 'UNASSIGNED DISPATCH ALERT',
                message: `Order #${orderNumber} (${storeName} → ${brgy}) has been READY TO PICKUP for ${waitMins} min with no rider accepted yet.`,
                orderId,
                orderNumber,
                storeId: clampString(d.storeId, 128),
                storeName,
                totalAmount: Number(d.orderTotalAmount || 0),
                newStatus: 'overdue_unassigned',
                recordStatus: 'overdue_unassigned',
                eventTimestampMs: nowMs,
                actionTarget: 'dispatch',
            });
        }
    }
});
//# sourceMappingURL=index.js.map