import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Banknote,
  BarChart3,
  Bell,
  CalendarClock,
  Check,
  CheckCircle2,
  Download,
  Edit3,
  Eye,
  EyeOff,
  Globe,
  Loader2,
  LogOut,
  MapPin,
  Package,
  Plus,
  Receipt,
  RefreshCw,
  Rocket,
  Search,
  ShieldCheck,
  Smartphone,
  Star,
  Store,
  Tag,
  Trash2,
  Truck,
  Upload,
  Users,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { collection, limit, onSnapshot, query } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import {
  BRAND_LOGO_URL,
  formatDateTime,
  formatPHP,
  getRiderMilestoneTimestamps,
  getTimestampMs,
  IMAGE_PRESETS,
  ORDER_STATUS_META,
  sanitizeStr,
  SIGNATURE_MENU_SEEDS,
} from '../lib/catalog';
import { resolveUnifiedOrderStage } from '../lib/riderWorkflow';
import { apiRequest, isNativeBundledApp } from '../lib/api';
import { isAdminOnlyBuild } from '../lib/router';
import {
  BAILEN_BARANGAYS,
  BAILEN_BARANGAY_ITEMS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  formatBailenBarangayDisplay,
  formatCompleteDeliveryAddress,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from '../lib/bailen';
import {
  createMenuCategoryInFirestore,
  deleteMenuItemFromFirestore,
  getDishDisplayCategoryName,
  isPermanentAllCategory,
  migrateLegacyUploadedDishPhotos,
  reassignAndDeleteMenuCategoryInFirestore,
  reorderAdminFeaturedDishes,
  resolveDishCategoryId,
  saveMenuItemToFirestore,
  seedDefaultCategoriesIfEmpty,
  subscribeToAllCategories,
  syncMenuItemsToFirestoreIfNeeded,
  updateAdminMenuItemFields,
  uploadMenuDishPhoto,
} from '../lib/catalogSync';
import {
  syncAllBailenAreasToFirestore,
  syncDeliveryAreaToFirestore,
} from '../lib/deliveryAreasSync';
import { db, formatUserFriendlyError, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  ensureOrderNotification,
  mirrorRiderToFirestore,
  triggerOrderStatusPush,
} from '../lib/messaging';
import { formatCoordinates, getOrderCoordinates } from '../lib/maps';
import { stopAndClearLiveTracking } from '../lib/liveTrackingService';
import { OrderLocationMapCard, OrderLocationMapModal } from './DeliveryMapPicker';
import { LiveDeliveryTrackingMap } from './LiveDeliveryTrackingMap';
import { OrderLineItemRow } from './OrderItemCustomizationSummary';
import { ProductCustomizationEditor } from './ProductCustomizationEditor';
import { AdminAppReleasesPanel } from './AdminAppReleasesPanel';
import { getActiveCustomizationGroups, normalizeCustomizationGroups } from '../lib/customization';
import {
  adminResolveDeliveryIssueInFirestore,
  adminUpdateOrderInFirestore,
  backfillOrdersToFirestoreIfMissing,
  isActiveQueueStatus,
  mergeOrdersWithFirestorePriority,
  subscribeToAllAdminOrders,
} from '../lib/ordersSync';
import {
  createRiderNotificationInFirestore,
  subscribeToAllCodCollections,
  subscribeToAllRiders,
} from '../lib/riderService';
import { recordRiderDeliveryFeeTransaction } from '../lib/riderCommissionService';
import {
  buildCashInRequestAdminAlert,
  buildCustomerMessageAdminAlert,
  buildNewOrderAdminAlert,
  buildOrderUpdateAdminAlerts,
  buildSellerMessageAdminAlert,
  buildStoreRegistrationAdminAlert,
  buildWithdrawalRequestAdminAlert,
  markAdminNotificationRead,
  recordAdminNotificationIfMissing,
  subscribeToAdminFcmTokens,
  subscribeToAdminNotifications,
  syncAdminNotificationRecordStatusClient,
} from '../lib/adminNotifications';
import {
  ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
  checkNativeNotificationPermission,
  markAlertSeen,
  registerDeviceForPush,
  showNativeDeviceNotification,
  subscribeToAdminPushTokenRefresh,
  subscribeToForegroundPush,
} from '../lib/fcm';
import {
  type AdminFcmToken,
  type AdminNotification,
  type AppPortal,
  type CashInRequest,
  type CashInRequestStatus,
  type Conversation,
  type DeliveryArea,
  type DeliveryDispatch,
  type DispatchEvent,
  type DispatchSettings,
  FIELD_LIMITS,
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  MENU_CATEGORIES,
  type MenuCategory,
  type MenuCategoryItem,
  type MenuItem,
  type Order,
  type OrderReceipt,
  type OrderStatus,
  type ProductCustomizationGroup,
  type Promotion,
  type Rider,
  type RiderCodCollection,
  type SellerAdminConversation,
  type StoreApplication,
  type SupportTicket,
  type WithdrawalRequest,
  type WithdrawalStatus,
} from '../types';
import {
  DEFAULT_DISPATCH_SETTINGS,
  subscribeToAllDispatchesAdmin,
  subscribeToDispatchEventsAdmin,
  subscribeToDispatchSettings,
} from '../lib/dispatchService';
import {
  ensureOrderReceipt,
  fetchOrderByIdForReceipt,
  subscribeToOrderReceipts,
} from '../lib/receipts';
import { downloadReceiptPdf } from '../lib/receiptPdf';
import { FoodImage } from './FoodImage';
import { AdminCommunicationsHub } from './AdminCommunicationsHub';
import { AdminAdsManager } from './AdminAdsManager';
import { AdminRiderManagementPanel } from './AdminRiderManagementPanel';
import { OrderReceiptModal } from './OrderReceiptModal';
import { AdminReceiptHistory } from './AdminReceiptHistory';
import { AdminStoreManagementPanel } from './AdminStoreManagementPanel';
import { AdminSellerWalletPanel, type AdminWalletSubTab } from './AdminSellerWalletPanel';
import { AdminCommissionPanel } from './AdminCommissionPanel';
import { AdminFeaturedMenuPanel, type AdminFeaturedSubTab } from './AdminFeaturedMenuPanel';
import { AdminPromoManagementPanel } from './AdminPromoManagementPanel';
import { AdminDeliveryCoveragePanel } from './AdminDeliveryCoveragePanel';
import {
  createSellerNotification,
  subscribeToAllStoreApplicationsAdmin,
} from '../lib/marketplace';
import {
  adminReverseAllCommissionsForOrder,
  creditCodOrderToSellerWallets,
  subscribeToAllWithdrawalsAdmin,
} from '../lib/sellerWallet';
import {
  subscribeToAllCashInRequestsAdmin,
  subscribeToWalletReconciliationReportsAdmin,
} from '../lib/walletCashIn';
import { subscribeToAllSellerAdminConversationsAdmin } from '../lib/sellerAdminMessaging';
import { adminUpdateLaunchMode } from '../lib/launchMode';
import { PreLaunchAnnouncementBanner } from './PreLaunchAnnouncementBanner';
import { AdminDispatchMonitorPanel } from './AdminDispatchMonitorPanel';
import { AdminPreLaunchCleanupPanel } from './AdminPreLaunchCleanupPanel';
import { AdminSellerTermsPanel } from './AdminSellerTermsPanel';
import { AdminViolationsDisputesPanel } from './AdminViolationsDisputesPanel';
import {
  subscribeToAllPackagingReportsAdmin,
  subscribeToAllRefundDisputesAdmin,
  subscribeToAllSellerAppealsAdmin,
} from '../lib/sellerGovernance';
import { subscribeToAllSupportTicketsAdmin } from '../lib/bailenAssistant';
import { autoRegisterPublishedBackendUrlIfAdmin } from '../lib/backendConnection';

type AdminTab =
  | 'orders'
  | 'dispatch'
  | 'stores'
  | 'seller_terms'
  | 'seller_governance'
  | 'withdrawals'
  | 'cashin'
  | 'gcash_settings'
  | 'security_audit'
  | 'commissions'
  | 'featured_menu'
  | 'receipts'
  | 'ads'
  | 'messages'
  | 'promotions'
  | 'promo_codes'
  | 'notifications'
  | 'areas'
  | 'riders'
  | 'menu'
  | 'reports'
  | 'android'
  | 'pre_launch_cleanup';
type ReportPeriod = 'daily' | 'weekly' | 'monthly';

interface AdminPortalProps {
  menuItems: MenuItem[];
  categories: MenuCategoryItem[];
  deliveryAreas: DeliveryArea[];
  onRefreshCatalog: () => Promise<void>;
  onSwitchPortal: (portal: AppPortal) => void;
}

export function AdminPortal({
  menuItems: rawMenuItems,
  categories: rawCategories,
  deliveryAreas: rawDeliveryAreas,
  onRefreshCatalog,
  onSwitchPortal,
}: AdminPortalProps) {
  const menuItems = useMemo(
    () => (Array.isArray(rawMenuItems) ? rawMenuItems : []),
    [rawMenuItems]
  );
  const [allAdminCategories, setAllAdminCategories] = useState<MenuCategoryItem[]>([]);
  useEffect(() => {
    const unsub = subscribeToAllCategories((list) => setAllAdminCategories(list));
    return unsub;
  }, []);

  const categories = useMemo(() => {
    const source =
      allAdminCategories.length > 0
        ? allAdminCategories
        : Array.isArray(rawCategories)
        ? rawCategories
        : [];
    return source
      .filter((c) => !isPermanentAllCategory(c))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [allAdminCategories, rawCategories]);

  const categoryOptions = useMemo(() => {
    const names = categories.map((c) => c.name);
    const merged = Array.from(new Set([...(names.length > 0 ? names : MENU_CATEGORIES)]));
    return merged;
  }, [categories]);
  const deliveryAreas = Array.isArray(rawDeliveryAreas) ? rawDeliveryAreas : [];
  const {
    user,
    isRider,
    signOut,
    launchSettings,
    launchMode,
    isPreLaunchMode,
    isOfficialLaunchMode,
    launchSettingsLoading,
  } = useAuth();
  const adminOnlyApp = isAdminOnlyBuild();
  const [activeTab, setActiveTab] = useState<AdminTab>('orders');
  const [featuredMenuInitialSubTab, setFeaturedMenuInitialSubTab] =
    useState<AdminFeaturedSubTab>('subscriptions');
  const [pendingLaunchMode, setPendingLaunchMode] = useState<
    'pre_launch' | 'official_launch' | null
  >(null);
  const [updatingLaunchMode, setUpdatingLaunchMode] = useState(false);
  const [pendingStoreAppsCount, setPendingStoreAppsCount] = useState(0);
  const [pendingGovernanceCount, setPendingGovernanceCount] = useState(0);
  const [pendingWithdrawalsCount, setPendingWithdrawalsCount] = useState(0);
  const [pendingCashInCount, setPendingCashInCount] = useState(0);
  const [reconciliationAlertsCount, setReconciliationAlertsCount] = useState(0);
  const [firestoreOrders, setFirestoreOrders] = useState<Order[]>([]);
  const [sqlOrders, setSqlOrders] = useState<Order[]>([]);
  const orders = useMemo(
    () => mergeOrdersWithFirestorePriority(firestoreOrders, sqlOrders),
    [firestoreOrders, sqlOrders]
  );
  const backfilledOrderIdsRef = useRef<Set<string>>(new Set());
  const [firestoreRiders, setFirestoreRiders] = useState<Rider[]>([]);
  const [sqlRiders, setSqlRiders] = useState<Rider[]>([]);
  const [codCollections, setCodCollections] = useState<RiderCodCollection[]>([]);
  const [dispatches, setDispatches] = useState<DeliveryDispatch[]>([]);
  const [dispatchEvents, setDispatchEvents] = useState<DispatchEvent[]>([]);
  const [dispatchSettings, setDispatchSettings] = useState<DispatchSettings>(DEFAULT_DISPATCH_SETTINGS);
  const riders = useMemo(() => {
    const byId = new Map<string, Rider>();
    for (const r of sqlRiders) byId.set(r.id, r);
    // Firestore is authoritative for real-time ONLINE/OFFLINE availability, Rider ID, and active status
    for (const r of firestoreRiders) byId.set(r.id, r);
    return Array.from(byId.values()).sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [firestoreRiders, sqlRiders]);
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [ordersListenerError, setOrdersListenerError] = useState<string | null>(null);
  const [ordersListenerKey, setOrdersListenerKey] = useState(0);
  const [orderFilter, setOrderFilter] = useState<
    | 'active'
    | 'placed'
    | 'confirmed'
    | 'preparing'
    | 'ready_for_delivery'
    | 'out_for_delivery'
    | 'delivered'
    | 'cancelled'
    | 'all'
  >('active');
  const [reportPeriod, setReportPeriod] = useState<ReportPeriod>('daily');
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'error' } | null>(
    null
  );
  const [busyId, setBusyId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [detailOrderId, setDetailOrderId] = useState<string | null>(null);
  const [mapLocationOrder, setMapLocationOrder] = useState<Order | null>(null);

  // Cancel order modal state
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  // Delivery Area coverage state uses strictly the 14 official Bailen barangays
  // (active/inactive toggle ONLY; all delivery fees are road-distance based).

  // Menu item form state (Official BUHKARI HOUSE admin dishes)
  const menuFormRef = useRef<HTMLElement | null>(null);
  const [editingMenu, setEditingMenu] = useState<MenuItem | null>(null);
  const [menuForm, setMenuForm] = useState({
    name: '',
    category: 'Bukhari' as MenuCategory,
    description: '',
    price: '',
    servingSize: 'Good for 1',
    imageUrl: IMAGE_PRESETS[0].url,
    isAvailable: true,
    isPublished: true,
    isFeatured: false,
    featuredVisible: true,
    featuredSortOrder: '10',
    sortOrder: '10',
    customizationEnabled: false,
    customizationGroups: [] as ProductCustomizationGroup[],
  });
  const [menuSearch, setMenuSearch] = useState('');
  const [menuStatusFilter, setMenuStatusFilter] = useState<
    'all' | 'published' | 'unpublished' | 'featured' | 'unavailable'
  >('all');
  const [menuCategoryFilter, setMenuCategoryFilter] = useState<string>('All');
  const [confirmDeleteMenuId, setConfirmDeleteMenuId] = useState<string | null>(null);
  const [uploadingDishPhoto, setUploadingDishPhoto] = useState(false);
  const dishPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [savingCategory, setSavingCategory] = useState(false);
  const [seedingMenu, setSeedingMenu] = useState(false);
  const catalogBackfilledRef = useRef(false);

  // Real-time Customer Conversations, Seller Support Chats, Promotions & Admin Push Notifications (Firestore)
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [sellerConversations, setSellerConversations] = useState<SellerAdminConversation[]>([]);
  const [supportTickets, setSupportTickets] = useState<SupportTicket[]>([]);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [adminNotifications, setAdminNotifications] = useState<AdminNotification[]>([]);
  const [adminFcmTokens, setAdminFcmTokens] = useState<AdminFcmToken[]>([]);
  const [receipts, setReceipts] = useState<OrderReceipt[]>([]);
  const [busyReceiptOrderId, setBusyReceiptOrderId] = useState<string | null>(null);
  const [activeReceiptModal, setActiveReceiptModal] = useState<{
    order: Order;
    receipt: OrderReceipt;
    autoPrint?: boolean;
  } | null>(null);
  const [externalSelectedCustomerId, setExternalSelectedCustomerId] = useState<string | null>(null);
  const [externalMessagesSubTab, setExternalMessagesSubTab] = useState<
    'support' | 'seller_messages' | 'store_moderation' | 'tickets' | null
  >(null);
  const [externalSelectedSellerStoreId, setExternalSelectedSellerStoreId] = useState<string | null>(null);
  const [externalSelectedTicketId, setExternalSelectedTicketId] = useState<string | null>(null);
  const [storeDeepLink, setStoreDeepLink] = useState<{
    filter?: 'all' | 'pending';
    storeId?: string | null;
    applicationId?: string | null;
  } | null>(null);
  const [walletDeepLink, setWalletDeepLink] = useState<{
    withdrawalFilter?: 'all' | WithdrawalStatus;
    withdrawalRequestId?: string | null;
    cashInFilter?: 'all' | CashInRequestStatus;
    cashInRequestId?: string | null;
  } | null>(null);
  const prevUnreadByConvRef = useRef<Record<string, number>>({});
  const convBaselineLoadedRef = useRef(false);
  const prevUnreadBySellerConvRef = useRef<Record<string, number>>({});
  const sellerConvBaselineLoadedRef = useRef(false);
  const prevStoreAppStatusRef = useRef<Record<string, StoreApplication['status']>>({});
  const storeAppBaselineLoadedRef = useRef(false);
  const prevWithdrawalStatusRef = useRef<Record<string, WithdrawalRequest['status']>>({});
  const withdrawalBaselineLoadedRef = useRef(false);
  const prevCashInStatusRef = useRef<Record<string, CashInRequest['status']>>({});
  const cashInBaselineLoadedRef = useRef(false);
  const prevOrdersMapRef = useRef<Map<string, Order>>(new Map());
  const ordersBaselineLoadedRef = useRef(false);

  const notify = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setFeedback({ text, tone });
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 5000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  useEffect(() => {
    if (!user?.uid) return;
    void autoRegisterPublishedBackendUrlIfAdmin(user.uid);
  }, [user?.uid]);

  // Real-time Firestore listeners for Store Applications, Withdrawals, Cash-In Proofs, Customer & Seller Conversations
  useEffect(() => {
    convBaselineLoadedRef.current = false;
    prevUnreadByConvRef.current = {};
    sellerConvBaselineLoadedRef.current = false;
    prevUnreadBySellerConvRef.current = {};
    storeAppBaselineLoadedRef.current = false;
    prevStoreAppStatusRef.current = {};
    withdrawalBaselineLoadedRef.current = false;
    prevWithdrawalStatusRef.current = {};
    cashInBaselineLoadedRef.current = false;
    prevCashInStatusRef.current = {};

    const unsubStoreApps = subscribeToAllStoreApplicationsAdmin((apps) => {
      setPendingStoreAppsCount(
        apps.filter((a) => a.status === 'PENDING' || a.status === 'DOCS_REQUESTED').length
      );
      if (storeAppBaselineLoadedRef.current) {
        for (const app of apps) {
          const prevStatus = prevStoreAppStatusRef.current[app.applicationId];
          if (!prevStatus && app.status === 'PENDING') {
            const draft = buildStoreRegistrationAdminAlert(app);
            if (draft && !markAlertSeen(draft.dedupeKey)) {
              void recordAdminNotificationIfMissing(draft);
              notify(`${draft.title} (${draft.storeName || 'New Store'})`, 'success');
              void showNativeDeviceNotification({
                title: draft.title,
                body: draft.message,
                dedupeKey: draft.dedupeKey,
                actionTarget: 'store_registration',
                category: draft.category,
                storeId: draft.storeId,
                applicationId: draft.applicationId,
                notificationId: draft.notificationId,
                portal: 'admin',
                channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
              });
            }
          } else if (prevStatus && prevStatus !== app.status) {
            void syncAdminNotificationRecordStatusClient({
              notificationId: `adm_store_app_${app.applicationId}`,
              recordStatus: app.status,
            });
          }
        }
      } else {
        storeAppBaselineLoadedRef.current = true;
      }
      const nextStatusMap: Record<string, StoreApplication['status']> = {};
      for (const app of apps) {
        nextStatusMap[app.applicationId] = app.status;
      }
      prevStoreAppStatusRef.current = nextStatusMap;
    });

    const unsubWithdrawalsBadge = subscribeToAllWithdrawalsAdmin((reqs) => {
      setPendingWithdrawalsCount(reqs.filter((r) => r.status === 'pending').length);
      if (withdrawalBaselineLoadedRef.current) {
        for (const req of reqs) {
          const prevStatus = prevWithdrawalStatusRef.current[req.requestId];
          if (!prevStatus && req.status === 'pending') {
            const draft = buildWithdrawalRequestAdminAlert(req);
            if (draft && !markAlertSeen(draft.dedupeKey)) {
              void recordAdminNotificationIfMissing(draft);
              notify(`${draft.title} (${draft.storeName || 'Partner Store'})`, 'success');
              void showNativeDeviceNotification({
                title: draft.title,
                body: draft.message,
                dedupeKey: draft.dedupeKey,
                actionTarget: 'withdrawal_request',
                subTab: 'requests',
                category: draft.category,
                storeId: draft.storeId,
                requestId: draft.requestId,
                referenceNumber: draft.referenceNumber,
                notificationId: draft.notificationId,
                portal: 'admin',
                channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
              });
            }
          } else if (prevStatus && prevStatus !== req.status) {
            void syncAdminNotificationRecordStatusClient({
              notificationId: `adm_withdrawal_${req.requestId}`,
              recordStatus: req.status,
            });
          }
        }
      } else {
        withdrawalBaselineLoadedRef.current = true;
      }
      const nextStatusMap: Record<string, WithdrawalRequest['status']> = {};
      for (const req of reqs) {
        nextStatusMap[req.requestId] = req.status;
      }
      prevWithdrawalStatusRef.current = nextStatusMap;
    });

    const unsubCashInBadge = subscribeToAllCashInRequestsAdmin((reqs) => {
      setPendingCashInCount(reqs.filter((r) => r.status === 'pending_verification').length);
      if (cashInBaselineLoadedRef.current) {
        for (const req of reqs) {
          const prevStatus = prevCashInStatusRef.current[req.requestId];
          if (!prevStatus && req.status === 'pending_verification') {
            const draft = buildCashInRequestAdminAlert(req);
            if (draft && !markAlertSeen(draft.dedupeKey)) {
              void recordAdminNotificationIfMissing(draft);
              notify(`${draft.title} (${draft.storeName || 'Partner Store'})`, 'success');
              void showNativeDeviceNotification({
                title: draft.title,
                body: draft.message,
                dedupeKey: draft.dedupeKey,
                actionTarget: 'cash_in_verification',
                subTab: 'cashin',
                category: draft.category,
                storeId: draft.storeId,
                requestId: draft.requestId,
                referenceNumber: draft.referenceNumber,
                notificationId: draft.notificationId,
                portal: 'admin',
                channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
              });
            }
          } else if (prevStatus && prevStatus !== req.status) {
            void syncAdminNotificationRecordStatusClient({
              notificationId: `adm_cashin_${req.requestId}`,
              recordStatus: req.status,
            });
          }
        }
      } else {
        cashInBaselineLoadedRef.current = true;
      }
      const nextStatusMap: Record<string, CashInRequest['status']> = {};
      for (const req of reqs) {
        nextStatusMap[req.requestId] = req.status;
      }
      prevCashInStatusRef.current = nextStatusMap;
    });

    const unsubReconBadge = subscribeToWalletReconciliationReportsAdmin((reps) => {
      setReconciliationAlertsCount(reps[0]?.discrepancyCount ?? 0);
    });

    const unsubSellerConvs = subscribeToAllSellerAdminConversationsAdmin((list) => {
      if (sellerConvBaselineLoadedRef.current) {
        for (const c of list) {
          const prevCount = prevUnreadBySellerConvRef.current[c.conversationId] || 0;
          if (c.unreadAdminCount > prevCount && c.lastMessageSenderRole === 'seller') {
            const draft = buildSellerMessageAdminAlert(c);
            if (draft && !markAlertSeen(draft.dedupeKey)) {
              void recordAdminNotificationIfMissing(draft);
              notify(`${draft.title} (${draft.storeName || 'Partner Store'})`, 'success');
              void showNativeDeviceNotification({
                title: draft.title,
                body: draft.message,
                dedupeKey: draft.dedupeKey,
                actionTarget: 'seller_conversation',
                subTab: 'seller_messages',
                category: draft.category,
                storeId: draft.storeId,
                conversationId: draft.conversationId,
                sellerUid: draft.sellerUid,
                notificationId: draft.notificationId,
                portal: 'admin',
                channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
              });
            }
          }
        }
      } else {
        sellerConvBaselineLoadedRef.current = true;
      }
      const nextSellerUnread: Record<string, number> = {};
      for (const c of list) {
        nextSellerUnread[c.conversationId] = c.unreadAdminCount || 0;
      }
      prevUnreadBySellerConvRef.current = nextSellerUnread;
      setSellerConversations(list);
    });

    const unsubConvs = onSnapshot(
      query(collection(db, 'CONVERSATIONS'), limit(100)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Conversation)
          .sort(
            (a, b) =>
              getTimestampMs(b.lastMessageTimestamp) - getTimestampMs(a.lastMessageTimestamp)
          );

        if (convBaselineLoadedRef.current) {
          for (const c of list) {
            const prevCount = prevUnreadByConvRef.current[c.conversationId] || 0;
            if (c.unreadAdminCount > prevCount && c.lastSenderRole === 'customer') {
              const draft = buildCustomerMessageAdminAlert(c);
              if (draft && !markAlertSeen(draft.dedupeKey)) {
                void recordAdminNotificationIfMissing(draft);
                notify(`${draft.title}: ${draft.message}`, 'success');
                void showNativeDeviceNotification({
                  title: draft.title,
                  body: draft.message,
                  dedupeKey: draft.dedupeKey,
                  actionTarget: 'customer_conversation',
                  subTab: 'support',
                  category: draft.category,
                  customerId: draft.customerId,
                  conversationId: draft.conversationId,
                  notificationId: draft.notificationId,
                  portal: 'admin',
                  channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
                });
              }
            }
          }
        } else {
          convBaselineLoadedRef.current = true;
        }

        const nextUnreadMap: Record<string, number> = {};
        for (const c of list) {
          nextUnreadMap[c.conversationId] = c.unreadAdminCount || 0;
        }
        prevUnreadByConvRef.current = nextUnreadMap;
        setConversations(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'CONVERSATIONS');
        } catch {
          // Non-fatal
        }
      }
    );

    const unsubPromos = onSnapshot(
      query(collection(db, 'PROMOTIONS'), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Promotion)
          .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
        setPromotions(list);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.LIST, 'PROMOTIONS');
        } catch {
          // Non-fatal
        }
      }
    );

    const unsubSupportTickets = subscribeToAllSupportTicketsAdmin(setSupportTickets);

    return () => {
      unsubStoreApps();
      unsubWithdrawalsBadge();
      unsubCashInBadge();
      unsubReconBadge();
      unsubSellerConvs();
      unsubConvs();
      unsubPromos();
      unsubSupportTickets();
    };
  }, [notify]);

  const totalUnreadCustomerMessages = useMemo(
    () => conversations.reduce((sum, c) => sum + (c.unreadAdminCount || 0), 0),
    [conversations]
  );

  const totalUnreadSellerMessages = useMemo(
    () => sellerConversations.reduce((sum, c) => sum + (c.unreadAdminCount || 0), 0),
    [sellerConversations]
  );

  const totalUnreadSupportTickets = useMemo(
    () => supportTickets.filter((t) => t.unreadByAdmin).length,
    [supportTickets]
  );

  const totalUnreadAdminInboxMessages =
    totalUnreadCustomerMessages + totalUnreadSellerMessages + totalUnreadSupportTickets;

  const unreadAdminNotificationsCount = useMemo(
    () => adminNotifications.filter((n) => !n.isRead).length,
    [adminNotifications]
  );

  const dispatchAlertsBadgeCount = useMemo(() => {
    const thresholdMs =
      Math.max(1, dispatchSettings.unassignedAlertThresholdMinutes || 5) * 60_000;
    const nowMs = Date.now();
    return dispatches.filter((d) => {
      if (d.status === 'release_requested') return true;
      if ((d.status === 'available' || d.status === 'reopened') && nowMs - (d.readyAtMs || nowMs) >= thresholdMs) {
        return true;
      }
      return false;
    }).length;
  }, [dispatches, dispatchSettings.unassignedAlertThresholdMinutes]);

  const handleOpenOrderFromNotification = useCallback((orderId: string) => {
    if (!orderId) return;
    setActiveTab('orders');
    setOrderFilter('all');
    setDetailOrderId(orderId);
  }, []);

  const handleOpenConversationFromNotification = useCallback((customerId: string) => {
    if (!customerId) return;
    setActiveTab('messages');
    setExternalMessagesSubTab('support');
    setExternalSelectedCustomerId(customerId);
  }, []);

  const handleOpenStoreApplicationFromNotification = useCallback(
    (params?: { storeId?: string; applicationId?: string }) => {
      setActiveTab('stores');
      setStoreDeepLink({
        filter: 'pending',
        storeId: params?.storeId || null,
        applicationId: params?.applicationId || null,
      });
    },
    []
  );

  const handleOpenWithdrawalFromNotification = useCallback((requestId?: string) => {
    setActiveTab('withdrawals');
    setWalletDeepLink({
      withdrawalFilter: 'pending',
      withdrawalRequestId: requestId || null,
    });
  }, []);

  const handleOpenCashInFromNotification = useCallback((requestId?: string) => {
    setActiveTab('cashin');
    setWalletDeepLink({
      cashInFilter: 'pending_verification',
      cashInRequestId: requestId || null,
    });
  }, []);

  const handleOpenSellerConversationFromNotification = useCallback((storeId?: string) => {
    setActiveTab('messages');
    setExternalMessagesSubTab('seller_messages');
    if (storeId) {
      setExternalSelectedSellerStoreId(storeId);
    }
  }, []);

  const handleOpenSupportTicketFromNotification = useCallback((ticketId?: string) => {
    setActiveTab('messages');
    setExternalMessagesSubTab('tickets');
    if (ticketId) {
      setExternalSelectedTicketId(ticketId);
    }
  }, []);

  const navigateFromAdminNotification = useCallback(
    (target: {
      tab?: string;
      subTab?: string;
      category?: string;
      orderId?: string;
      customerId?: string;
      notificationId?: string;
      storeId?: string;
      applicationId?: string;
      requestId?: string;
    }) => {
      if (target.notificationId) {
        void markAdminNotificationRead(target.notificationId);
      }

      const routeKey = String(target.tab || '').trim();
      if (routeKey === 'dispatch') {
        setActiveTab('dispatch');
        return;
      }
      if (routeKey === 'seller_governance') {
        setActiveTab('seller_governance');
        return;
      }
      if (routeKey === 'seller_terms') {
        setActiveTab('seller_terms');
        return;
      }
      if (routeKey === 'store_registration' || routeKey === 'stores') {
        handleOpenStoreApplicationFromNotification({
          storeId: target.storeId,
          applicationId: target.applicationId,
        });
        return;
      }
      if (routeKey === 'withdrawal_request' || routeKey === 'withdrawals') {
        handleOpenWithdrawalFromNotification(target.requestId);
        return;
      }
      if (routeKey === 'cash_in_verification' || routeKey === 'cashin') {
        handleOpenCashInFromNotification(target.requestId);
        return;
      }
      if (
        routeKey === 'support_ticket' ||
        target.subTab === 'tickets' ||
        target.category === 'support_ticket'
      ) {
        handleOpenSupportTicketFromNotification(target.requestId);
        return;
      }
      if (
        routeKey === 'seller_conversation' ||
        target.subTab === 'seller_messages' ||
        target.category === 'seller_message'
      ) {
        handleOpenSellerConversationFromNotification(target.storeId);
        return;
      }
      if (
        routeKey === 'customer_conversation' ||
        routeKey === 'conversation' ||
        target.customerId ||
        routeKey === 'messages'
      ) {
        if (target.customerId) {
          handleOpenConversationFromNotification(target.customerId);
        } else {
          setActiveTab('messages');
          if (target.subTab === 'store_moderation') {
            setExternalMessagesSubTab('store_moderation');
          } else if (target.subTab === 'seller_messages') {
            setExternalMessagesSubTab('seller_messages');
          } else if (target.subTab === 'tickets') {
            setExternalMessagesSubTab('tickets');
          } else {
            setExternalMessagesSubTab('support');
          }
        }
        return;
      }
      if (target.orderId) {
        handleOpenOrderFromNotification(target.orderId);
        return;
      }
      if (routeKey === 'orders') {
        setActiveTab('orders');
        return;
      }
      setActiveTab('notifications');
    },
    [
      handleOpenStoreApplicationFromNotification,
      handleOpenWithdrawalFromNotification,
      handleOpenCashInFromNotification,
      handleOpenSupportTicketFromNotification,
      handleOpenSellerConversationFromNotification,
      handleOpenConversationFromNotification,
      handleOpenOrderFromNotification,
    ]
  );

  // Honor notification deep-link query params on initial load (e.g. cold-start PWA notification click)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab') || '';
    const subTab = params.get('subTab') || '';
    const storeId = params.get('storeId') || '';
    const applicationId = params.get('applicationId') || '';
    const requestId = params.get('requestId') || '';
    const customerId = params.get('customerId') || '';
    const orderId = params.get('orderId') || '';
    const notificationId = params.get('notificationId') || '';
    const category = params.get('category') || '';

    if (
      tab ||
      subTab ||
      storeId ||
      applicationId ||
      requestId ||
      customerId ||
      orderId ||
      notificationId
    ) {
      navigateFromAdminNotification({
        tab,
        subTab,
        category,
        storeId,
        applicationId,
        requestId,
        customerId,
        orderId,
        notificationId,
      });
      const cleanUrl = `${window.location.pathname}${window.location.hash || ''}`;
      window.history.replaceState({}, document.title, cleanUrl);
    }
  }, [navigateFromAdminNotification]);

  // Subscribe to Admin Notification History, FCM Tokens & Permanent Customer Receipts
  useEffect(() => {
    if (!user?.uid) return;
    const unsubNotifs = subscribeToAdminNotifications((items) => {
      setAdminNotifications(items);
    });
    const unsubTokens = subscribeToAdminFcmTokens((tokens) => {
      setAdminFcmTokens(tokens);
    });
    const unsubReceipts = subscribeToOrderReceipts((items) => {
      setReceipts(items);
    });
    const unsubDispatches = subscribeToAllDispatchesAdmin((items) => {
      setDispatches(items);
    });
    const unsubDispatchEvents = subscribeToDispatchEventsAdmin((items) => {
      setDispatchEvents(items);
    });
    const unsubDispatchSettings = subscribeToDispatchSettings((settings) => {
      setDispatchSettings(settings);
    });
    let pkgPending = 0;
    let appPending = 0;
    let dispPending = 0;
    const syncGovBadge = () => setPendingGovernanceCount(pkgPending + appPending + dispPending);
    const unsubPkgReports = subscribeToAllPackagingReportsAdmin((list) => {
      pkgPending = list.filter((r) => r.status === 'pending_review').length;
      syncGovBadge();
    });
    const unsubAppeals = subscribeToAllSellerAppealsAdmin((list) => {
      appPending = list.filter((a) => a.status === 'pending').length;
      syncGovBadge();
    });
    const unsubDisputes = subscribeToAllRefundDisputesAdmin((list) => {
      dispPending = list.filter((d) => d.status === 'pending').length;
      syncGovBadge();
    });
    return () => {
      unsubNotifs();
      unsubTokens();
      unsubReceipts();
      unsubDispatches();
      unsubDispatchEvents();
      unsubDispatchSettings();
      unsubPkgReports();
      unsubAppeals();
      unsubDisputes();
    };
  }, [user?.uid]);

  const receiptsByOrderId = useMemo(() => {
    const map = new Map<string, OrderReceipt>();
    for (const r of receipts) {
      map.set(r.orderId, r);
    }
    return map;
  }, [receipts]);

  const firestoreOrderIds = useMemo(
    () => new Set(firestoreOrders.map((o) => o.id)),
    [firestoreOrders]
  );

  const handleOpenOrderReceipt = useCallback(
    async (order: Order, autoPrint = false) => {
      if (!order?.id) return;
      const existingReceipt = receiptsByOrderId.get(order.id);
      if (!existingReceipt && isPreLaunchMode) {
        notify(
          'New transaction receipts are disabled during Pre-Launch Mode. Historical receipts remain viewable.',
          'error'
        );
        return;
      }
      setBusyReceiptOrderId(order.id);
      try {
        if (existingReceipt && isPreLaunchMode) {
          setActiveReceiptModal({ order, receipt: existingReceipt, autoPrint });
          return;
        }
        if (!firestoreOrderIds.has(order.id)) {
          await backfillOrdersToFirestoreIfMissing([order]);
        }
        const receipt = await ensureOrderReceipt(order);
        setActiveReceiptModal({ order, receipt, autoPrint });
      } catch (err) {
        notify(formatUserFriendlyError(err), 'error');
      } finally {
        setBusyReceiptOrderId(null);
      }
    },
    [firestoreOrderIds, receiptsByOrderId, isPreLaunchMode, notify]
  );

  const resolveOrderForReceipt = useCallback(
    async (receipt: OrderReceipt): Promise<Order | null> => {
      const localMatch = orders.find((o) => o.id === receipt.orderId);
      if (localMatch) return localMatch;
      return fetchOrderByIdForReceipt(receipt.orderId);
    },
    [orders]
  );

  const handlePreviewHistoricalReceipt = useCallback(
    async (receipt: OrderReceipt) => {
      setBusyReceiptOrderId(receipt.orderId);
      try {
        const order = await resolveOrderForReceipt(receipt);
        if (!order) {
          notify(`Order record for ${receipt.receiptNumber} could not be found.`, 'error');
          return;
        }
        const syncedReceipt = await ensureOrderReceipt(order);
        setActiveReceiptModal({ order, receipt: syncedReceipt, autoPrint: false });
      } catch (err) {
        notify(formatUserFriendlyError(err), 'error');
      } finally {
        setBusyReceiptOrderId(null);
      }
    },
    [resolveOrderForReceipt, notify]
  );

  const handleReprintHistoricalReceipt = useCallback(
    async (receipt: OrderReceipt) => {
      setBusyReceiptOrderId(receipt.orderId);
      try {
        const order = await resolveOrderForReceipt(receipt);
        if (!order) {
          notify(`Order record for ${receipt.receiptNumber} could not be found.`, 'error');
          return;
        }
        const syncedReceipt = await ensureOrderReceipt(order);
        setActiveReceiptModal({ order, receipt: syncedReceipt, autoPrint: true });
      } catch (err) {
        notify(formatUserFriendlyError(err), 'error');
      } finally {
        setBusyReceiptOrderId(null);
      }
    },
    [resolveOrderForReceipt, notify]
  );

  const handleDownloadHistoricalReceiptPdf = useCallback(
    async (receipt: OrderReceipt) => {
      setBusyReceiptOrderId(receipt.orderId);
      try {
        const order = await resolveOrderForReceipt(receipt);
        if (!order) {
          notify(`Order record for ${receipt.receiptNumber} could not be found.`, 'error');
          return;
        }
        const syncedReceipt = await ensureOrderReceipt(order);
        const filename = await downloadReceiptPdf(order, syncedReceipt, {
          paperSize: 'a4',
          blackAndWhite: false,
        });
        notify(`Receipt PDF saved (${filename}).`, 'success');
      } catch (err) {
        notify(formatUserFriendlyError(err), 'error');
      } finally {
        setBusyReceiptOrderId(null);
      }
    },
    [resolveOrderForReceipt, notify]
  );

  // Auto-sync Admin device FCM token & listen for token refreshes and push notification taps
  useEffect(() => {
    if (!user?.uid) return;
    let cancelled = false;

    void checkNativeNotificationPermission().then((perm) => {
      if (cancelled) return;
      if (perm === 'granted' || (adminOnlyApp && perm === 'default')) {
        void registerDeviceForPush('admin');
      }
    });

    const unsubTokenRefresh = subscribeToAdminPushTokenRefresh();
    const unsubForegroundPush = subscribeToForegroundPush(
      (payload) => {
        notify(`${payload.title}: ${payload.body}`, 'success');
        void showNativeDeviceNotification({
          title: payload.title,
          body: payload.body,
          dedupeKey: payload.dedupeKey,
          actionTarget: payload.actionTarget,
          subTab: payload.subTab,
          category: payload.category,
          relatedOrderId: payload.relatedOrderId,
          customerId: payload.customerId,
          notificationId: payload.notificationId,
          conversationId: payload.conversationId,
          storeId: payload.storeId,
          applicationId: payload.applicationId,
          requestId: payload.requestId,
          referenceNumber: payload.referenceNumber,
          sellerUid: payload.sellerUid,
          portal: payload.portal || 'admin',
          channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
        });
      },
      (target) => {
        navigateFromAdminNotification(target);
      }
    );

    return () => {
      cancelled = true;
      unsubTokenRefresh();
      unsubForegroundPush();
    };
  }, [user?.uid, adminOnlyApp, notify, navigateFromAdminNotification]);

  // Real-time Firestore subscription to the shared `/orders` collection (authoritative source of truth)
  useEffect(() => {
    setOrdersListenerError(null);
    ordersBaselineLoadedRef.current = false;
    prevOrdersMapRef.current = new Map();

    const unsubOrders = subscribeToAllAdminOrders(
      (list) => {
        if (ordersBaselineLoadedRef.current) {
          const prevMap = prevOrdersMapRef.current;
          for (const order of list) {
            const prev = prevMap.get(order.id);
            if (!prev) {
              const draft = buildNewOrderAdminAlert(order);
              if (!markAlertSeen(draft.dedupeKey)) {
                void recordAdminNotificationIfMissing(draft);
                notify(`${draft.title}: ${draft.message}`, 'success');
                void showNativeDeviceNotification({
                  title: draft.title,
                  body: draft.message,
                  dedupeKey: draft.dedupeKey,
                  actionTarget: 'orders',
                  relatedOrderId: draft.orderId,
                  notificationId: draft.notificationId,
                  channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
                });
              }
            } else {
              const alerts = buildOrderUpdateAdminAlerts(prev, order);
              for (const draft of alerts) {
                if (!markAlertSeen(draft.dedupeKey)) {
                  void recordAdminNotificationIfMissing(draft);
                  notify(`${draft.title}: ${draft.message}`, 'success');
                  void showNativeDeviceNotification({
                    title: draft.title,
                    body: draft.message,
                    dedupeKey: draft.dedupeKey,
                    actionTarget: 'orders',
                    relatedOrderId: draft.orderId,
                    notificationId: draft.notificationId,
                    channelId: ADMIN_ANDROID_NOTIFICATION_CHANNEL_ID,
                  });
                }
              }
            }
          }
        } else {
          ordersBaselineLoadedRef.current = true;
        }

        const nextMap = new Map<string, Order>();
        for (const o of list) {
          nextMap.set(o.id, o);
        }
        prevOrdersMapRef.current = nextMap;

        setFirestoreOrders(list);
        setOrdersListenerError(null);
        setLoadingOrders(false);
      },
      (err) => {
        console.error('Admin Firestore Live Delivery Queue listener error:', err);
        setOrdersListenerError(formatUserFriendlyError(err));
        setLoadingOrders(false);
      }
    );
    return () => unsubOrders();
  }, [ordersListenerKey, user?.uid, notify]);

  const refreshAdminData = useCallback(async (silent = false) => {
    if (silent && typeof document !== 'undefined' && document.hidden) return;
    if (isNativeBundledApp()) {
      setLoadingOrders(false);
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setLoadingOrders(false);
      return;
    }
    if (!silent) setLoadingOrders(true);
    try {
      const [orderList, riderList] = await Promise.all([
        apiRequest<Order[]>('/api/admin/orders', { requireAuth: true }),
        apiRequest<Rider[]>('/api/admin/riders', { requireAuth: true }),
      ]);
      if (Array.isArray(orderList)) {
        const sorted = orderList.sort(
          (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt)
        );
        setSqlOrders(sorted);
        // Safely mirror any SQL orders missing from shared Firestore (non-destructive, per-order idempotent)
        const unattempted = sorted.filter((o) => o?.id && !backfilledOrderIdsRef.current.has(o.id));
        if (unattempted.length > 0) {
          for (const o of unattempted) backfilledOrderIdsRef.current.add(o.id);
          void backfillOrdersToFirestoreIfMissing(unattempted);
        }
      }
      if (Array.isArray(riderList)) {
        const sortedRiders = riderList.sort((a, b) => a.fullName.localeCompare(b.fullName));
        setSqlRiders(sortedRiders);
        // Ensure legacy SQL riders exist in Firestore `/riders/{id}` without overwriting newer Firestore state
        for (const r of sortedRiders) {
          if (r.isActive) void mirrorRiderToFirestore(r);
        }
      }
    } catch (err) {
      if (!silent) {
        notify(formatUserFriendlyError(err), 'error');
      }
    } finally {
      setLoadingOrders(false);
    }
  }, [notify]);

  // Real-time Firestore listeners for Riders Directory & COD Collections Ledger
  useEffect(() => {
    const unsubRiders = subscribeToAllRiders((liveRiders) => {
      setFirestoreRiders(liveRiders);
    });
    const unsubCod = subscribeToAllCodCollections((liveCod) => {
      setCodCollections(liveCod);
    });
    return () => {
      unsubRiders();
      unsubCod();
    };
  }, []);

  // Load riders & historical SQL orders, and refresh on reconnect/visibility
  useEffect(() => {
    void refreshAdminData(false);
    const interval = window.setInterval(() => {
      void refreshAdminData(true);
    }, 15000);
    const handleReconnect = () => {
      if (!document.hidden) {
        void refreshAdminData(true);
      }
    };
    window.addEventListener('online', handleReconnect);
    document.addEventListener('visibilitychange', handleReconnect);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', handleReconnect);
      document.removeEventListener('visibilitychange', handleReconnect);
    };
  }, [refreshAdminData]);

  // One-time backfill of existing Cloud SQL dishes & default categories into Firestore
  // so Admin Dashboard and Customer Page stay synchronized on one shared Firestore database.
  useEffect(() => {
    if (catalogBackfilledRef.current) return;
    catalogBackfilledRef.current = true;
    void seedDefaultCategoriesIfEmpty();
    if (isNativeBundledApp()) return;
    void (async () => {
      try {
        const sqlMenu = await apiRequest<MenuItem[]>('/api/menu');
        if (Array.isArray(sqlMenu) && sqlMenu.length > 0) {
          await syncMenuItemsToFirestoreIfNeeded(sqlMenu);
          const migrated = await migrateLegacyUploadedDishPhotos(sqlMenu);
          if (migrated) {
            await onRefreshCatalog();
          }
        }
      } catch {
        // Non-fatal fallback
      }
    })();
  }, [onRefreshCatalog]);

  // Dashboard Live Metrics
  const metrics = useMemo(() => {
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();

    const ordersToday = orders.filter((o) => getTimestampMs(o.createdAt) >= todayMs).length;
    const activeQueue = orders.filter((o) => isActiveQueueStatus(o.status)).length;
    const pending = orders.filter((o) => o.status === 'placed').length;
    const confirmed = orders.filter((o) => o.status === 'confirmed').length;
    const preparingOnly = orders.filter((o) => o.status === 'preparing').length;
    const readyForDelivery = orders.filter(
      (o) => o.status === 'ready_for_delivery' || o.status === 'rider_assigned'
    ).length;
    const outForDelivery = orders.filter((o) => o.status === 'out_for_delivery').length;
    const preparing = preparingOnly + readyForDelivery;
    const activeDeliveries = orders.filter(
      (o) => o.status === 'rider_assigned' || o.status === 'out_for_delivery'
    ).length;
    const completed = orders.filter((o) => o.status === 'delivered').length;
    const cancelled = orders.filter((o) => o.status === 'cancelled').length;

    const totalSales = orders
      .filter((o) => o.status !== 'cancelled')
      .reduce((sum, o) => sum + o.totalAmount, 0);
    const codCollected = orders
      .filter((o) => o.status === 'delivered' && o.paymentStatus === 'collected')
      .reduce((sum, o) => sum + o.totalAmount, 0);
    const codOutstanding = orders
      .filter((o) => o.status !== 'cancelled' && o.paymentStatus === 'pending_collection')
      .reduce((sum, o) => sum + o.totalAmount, 0);
    const deliveredUncollectedCount = orders.filter(
      (o) => o.status === 'delivered' && o.paymentStatus === 'pending_collection'
    ).length;

    return {
      ordersToday,
      activeQueue,
      pending,
      confirmed,
      preparingOnly,
      readyForDelivery,
      outForDelivery,
      preparing,
      activeDeliveries,
      completed,
      cancelled,
      totalSales,
      codCollected,
      codOutstanding,
      deliveredUncollectedCount,
    };
  }, [orders]);

  const activeRiders = useMemo(() => riders.filter((r) => r.isActive), [riders]);

  // Reconcile authoritative 14 Bailen barangays from backend into canonical Firestore
  // `/deliveryAreas/{barangayId}` documents once on Admin mount (and clean up legacy duplicates).
  const areasReconciledRef = useRef(false);
  useEffect(() => {
    if (areasReconciledRef.current || isNativeBundledApp()) return;
    areasReconciledRef.current = true;
    void (async () => {
      try {
        const backendAreas = await apiRequest<DeliveryArea[]>('/api/delivery-areas');
        if (Array.isArray(backendAreas) && backendAreas.length > 0) {
          await syncAllBailenAreasToFirestore(backendAreas);
        }
      } catch (err) {
        console.warn('Initial Bailen delivery areas Firestore sync skipped:', err);
      }
    })();
  }, []);

  // Order count per canonical Bailen barangayId for Admin Delivery Areas Management
  const orderCountByBarangayId = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const order of orders) {
      const barangayId = resolveBailenBarangayId(order.deliveryAddress?.barangay);
      if (barangayId) {
        counts[barangayId] = (counts[barangayId] || 0) + 1;
      }
    }
    return counts;
  }, [orders]);

  // All 14 official Bailen barangays keyed strictly by canonical barangayId
  const bailenAreaRows = useMemo(() => {
    const byBarangayId = new Map<string, DeliveryArea>();
    for (const area of deliveryAreas) {
      const id = resolveBailenBarangayId(
        area.barangayId || area.barangayName || area.barangay || area.id
      );
      if (id) {
        byBarangayId.set(id, area);
      }
    }
    return BAILEN_BARANGAY_ITEMS.map(({ barangayId, barangayName }) => ({
      barangayId,
      barangay: barangayName,
      area: byBarangayId.get(barangayId) ?? null,
      orderCount: orderCountByBarangayId[barangayId] || 0,
    }));
  }, [deliveryAreas, orderCountByBarangayId]);

  const activeBailenAreasCount = useMemo(
    () => deliveryAreas.filter((a) => a.isActive).length,
    [deliveryAreas]
  );

  const detailOrder = useMemo(
    () => (detailOrderId ? orders.find((o) => o.id === detailOrderId) || null : null),
    [orders, detailOrderId]
  );

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (orderFilter === 'active') return isActiveQueueStatus(o.status);
      if (orderFilter === 'placed') return o.status === 'placed';
      if (orderFilter === 'confirmed') return o.status === 'confirmed';
      if (orderFilter === 'preparing') return o.status === 'preparing';
      if (orderFilter === 'ready_for_delivery')
        return o.status === 'ready_for_delivery' || o.status === 'rider_assigned';
      if (orderFilter === 'out_for_delivery') return o.status === 'out_for_delivery';
      if (orderFilter === 'delivered') return o.status === 'delivered';
      if (orderFilter === 'cancelled') return o.status === 'cancelled';
      return true;
    });
  }, [orders, orderFilter]);

  // Period-filtered report datasets
  const reportData = useMemo(() => {
    const now = new Date();
    const start = new Date(now);
    if (reportPeriod === 'daily') {
      start.setHours(0, 0, 0, 0);
    } else if (reportPeriod === 'weekly') {
      start.setDate(now.getDate() - 6);
      start.setHours(0, 0, 0, 0);
    } else {
      start.setDate(now.getDate() - 29);
      start.setHours(0, 0, 0, 0);
    }
    const cutoff = start.getTime();
    const scoped = orders.filter((o) => getTimestampMs(o.createdAt) >= cutoff);

    const deliveredCollected = scoped.filter(
      (o) => o.status === 'delivered' && o.paymentStatus === 'collected'
    );
    const deliveredUncollected = scoped.filter(
      (o) => o.status === 'delivered' && o.paymentStatus === 'pending_collection'
    );
    const nonCancelled = scoped.filter((o) => o.status !== 'cancelled');
    const cancelledList = scoped.filter((o) => o.status === 'cancelled');

    return {
      totalOrders: scoped.length,
      cancelledCount: cancelledList.length,
      grossSales: nonCancelled.reduce((s, o) => s + o.totalAmount, 0),
      deliveryFeesTotal: nonCancelled.reduce((s, o) => s + o.deliveryFee, 0),
      codCollectedTotal: deliveredCollected.reduce((s, o) => s + o.totalAmount, 0),
      codUncollectedDeliveredTotal: deliveredUncollected.reduce((s, o) => s + o.totalAmount, 0),
      deliveredCollected,
      deliveredUncollected,
    };
  }, [orders, reportPeriod]);

  const handleConfirmSwitchLaunchMode = async () => {
    if (!user || !pendingLaunchMode) return;
    setUpdatingLaunchMode(true);
    try {
      await adminUpdateLaunchMode({
        mode: pendingLaunchMode,
        adminUid: user.uid,
        adminEmail: user.email || '',
      });
      notify(
        pendingLaunchMode === 'official_launch'
          ? 'Platform switched to Official Launch Mode — ordering, deliveries, payments, and withdrawals are now enabled in real time.'
          : 'Platform switched to Pre-Launch Mode — ordering, deliveries, and financial transactions are paused across all portals.'
      );
      setPendingLaunchMode(null);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setUpdatingLaunchMode(false);
    }
  };

  // Order workflow actions — write directly to shared Firestore `/orders/{orderId}` first,
  // confirm Firebase persistence, then mirror to backend SQL & send deduplicated notification + FCM push.
  const updateOrderStatus = async (order: Order, nextStatus: OrderStatus, note: string) => {
    if (!user) return;
    if (isPreLaunchMode) {
      notify('Order workflow transitions are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(order.id);
    const cleanNote = sanitizeStr(note, FIELD_LIMITS.historyNote);
    try {
      const result = await adminUpdateOrderInFirestore({
        order,
        adminUid: user.uid,
        action: 'status',
        nextStatus,
        note: cleanNote,
      });

      // Best-effort local SQL sync (never fails if order originated on another environment or APK)
      if (!isNativeBundledApp()) {
        void apiRequest<Order>(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          body: {
            action: 'status',
            status: nextStatus,
            note: cleanNote,
          },
          requireAuth: true,
        }).catch(() => {});
      }

      if (nextStatus === 'delivered' || nextStatus === 'cancelled') {
        void stopAndClearLiveTracking(order.id, nextStatus);
      }

      if (result.statusChanged) {
        await ensureOrderNotification(
          result.updatedOrder,
          result.updatedOrder.status,
          result.previousStatus
        );
        void triggerOrderStatusPush(
          result.updatedOrder,
          result.updatedOrder.status,
          result.previousStatus
        );
      }

      notify(`Order ${order.orderNumber} updated to ${ORDER_STATUS_META[nextStatus].label}`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const assignRiderToOrder = async (order: Order, riderId: string) => {
    if (!user) return;
    if (isPreLaunchMode) {
      notify('Rider order assignments are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    const rider = activeRiders.find((r) => r.id === riderId);
    if (!rider) {
      notify('Selected rider account is inactive or no longer registered.', 'error');
      return;
    }
    const currentAssignedId = order.assignedRiderId || order.riderId || '';
    if (currentAssignedId === rider.id) return;

    if (!rider.isAvailable) {
      notify(
        `${rider.fullName} (${rider.riderId || rider.id}) is currently OFFLINE and cannot receive new assignments.`,
        'error'
      );
      return;
    }

    setBusyId(order.id);
    const isReassign = Boolean(currentAssignedId && currentAssignedId !== rider.id);
    const previousRider = isReassign
      ? riders.find((r) => r.id === currentAssignedId) || null
      : null;

    try {
      await mirrorRiderToFirestore(rider);
      const result = await adminUpdateOrderInFirestore({
        order,
        adminUid: user.uid,
        action: 'assign_rider',
        rider,
      });

      if (!isNativeBundledApp()) {
        void apiRequest<Order>(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          body: {
            action: 'assign_rider',
            riderId: rider.id,
          },
          requireAuth: true,
        }).catch(() => {});
      }

      const runTag = Date.now().toString(36);
      // Notify newly assigned rider inside their private Rider Notification Center + Push
      void createRiderNotificationInFirestore({
        notificationId: `assign_${order.id}_${rider.id}_${runTag}`,
        rider,
        type: isReassign ? 'reassignment' : 'assignment',
        title: isReassign
          ? `Order Reassigned to You: ${order.orderNumber}`
          : `New Delivery Assigned: ${order.orderNumber}`,
        message: `Deliver to ${order.deliveryAddress?.fullName || order.customerName || 'Customer'} in Brgy. ${order.deliveryAddress?.barangay || order.barangay || 'Bailen'}. COD Total: ${formatPHP(order.totalAmount)}.`,
        relatedOrderId: order.id,
        orderNumber: order.orderNumber,
      });

      if (!isNativeBundledApp() && (rider.authUid || rider.uid)) {
        void apiRequest('/api/push/send', {
          method: 'POST',
          requireAuth: true,
          body: {
            kind: 'rider_assignment',
            dedupeKey: `assign_${order.id}_${rider.id}_${runTag}`,
            riderAuthUid: rider.authUid || rider.uid,
            orderId: order.id,
            orderNumber: order.orderNumber,
            title: `New Delivery: ${order.orderNumber}`,
            body: `Brgy. ${order.deliveryAddress?.barangay || order.barangay || 'Bailen'} · COD ${formatPHP(order.totalAmount)}`,
          },
        }).catch(() => {});
      }

      // If reassigned from a previous rider, notify them so they do not attempt pickup
      if (previousRider) {
        void createRiderNotificationInFirestore({
          notificationId: `reassign_removed_${order.id}_${previousRider.id}_${runTag}`,
          rider: previousRider,
          type: 'reassignment',
          title: `Order Reassigned: ${order.orderNumber}`,
          message: `Order ${order.orderNumber} has been reassigned to ${rider.fullName} by Bailen Food Hub dispatch.`,
          relatedOrderId: order.id,
          orderNumber: order.orderNumber,
        });
      }

      if (order.storeOwnerUid) {
        void createSellerNotification({
          recipientUid: order.storeOwnerUid,
          storeId: order.storeId || '',
          storeName: order.storeName || FLAGSHIP_STORE_NAME,
          type: 'order_status',
          title: `Rider Assigned · ${order.orderNumber}`,
          message: `Delivery rider ${rider.fullName}${rider.phone ? ` (${rider.phone})` : ''} has been assigned to pick up order ${order.orderNumber}.`,
          relatedOrderId: order.id,
          orderNumber: order.orderNumber,
          senderUid: user?.uid || '',
          senderName: 'Bailen Food Hub Dispatch',
          senderRole: 'admin',
          actionTarget: 'orders',
        }).catch(() => {});
      }

      if (result.statusChanged) {
        await ensureOrderNotification(
          result.updatedOrder,
          result.updatedOrder.status,
          result.previousStatus
        );
        void triggerOrderStatusPush(
          result.updatedOrder,
          result.updatedOrder.status,
          result.previousStatus
        );
      }

      notify(
        `${isReassign ? 'Reassigned' : 'Assigned'} ${order.orderNumber} to ${rider.fullName} (${rider.riderId || rider.id})`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleResolveDeliveryIssue = async (order: Order) => {
    if (isPreLaunchMode) {
      notify('Delivery transaction actions are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(order.id);
    try {
      await adminResolveDeliveryIssueInFirestore(order);
      notify(`Delivery issue marked resolved for ${order.orderNumber}.`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancelOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget || !user) return;
    if (isPreLaunchMode) {
      notify('Order cancellations & commission refunds are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(cancelTarget.id);
    const reason = sanitizeStr(
      cancelReason.trim() || 'Cancelled by restaurant admin',
      FIELD_LIMITS.cancelReason
    );
    const assignedRiderDocId = cancelTarget.assignedRiderId || cancelTarget.riderId || '';
    const assignedRiderObj = assignedRiderDocId
      ? riders.find((r) => r.id === assignedRiderDocId) || null
      : null;

    try {
      const result = await adminUpdateOrderInFirestore({
        order: cancelTarget,
        adminUid: user.uid,
        action: 'cancel',
        cancelReason: reason,
      });

      if (!isNativeBundledApp()) {
        void apiRequest<Order>(`/api/admin/orders/${cancelTarget.id}`, {
          method: 'PATCH',
          body: {
            action: 'cancel',
            cancelReason: reason,
          },
          requireAuth: true,
        }).catch(() => {});
      }

      if (assignedRiderObj) {
        void createRiderNotificationInFirestore({
          notificationId: `cancel_${cancelTarget.id}_${assignedRiderObj.id}`,
          rider: assignedRiderObj,
          type: 'cancellation',
          title: `Order Cancelled: ${cancelTarget.orderNumber}`,
          message: `Order ${cancelTarget.orderNumber} was cancelled by administration. Reason: ${reason}`,
          relatedOrderId: cancelTarget.id,
          orderNumber: cancelTarget.orderNumber,
        });
      }

      if (result.statusChanged) {
        await ensureOrderNotification(result.updatedOrder, 'cancelled', result.previousStatus);
        void triggerOrderStatusPush(result.updatedOrder, 'cancelled', result.previousStatus);
      }

      // Automatically and idempotently reverse any previously deducted partner-seller commission
      const revRes = await adminReverseAllCommissionsForOrder({
        order: cancelTarget,
        adminUid: user.uid,
        reason: `Order #${cancelTarget.orderNumber} cancelled: ${reason}`,
      });

      notify(
        revRes.reversedCount > 0
          ? `Order ${cancelTarget.orderNumber} cancelled & ₱${revRes.totalRefunded.toFixed(2)} commission refunded to seller wallet.`
          : `Order ${cancelTarget.orderNumber} cancelled`
      );
      setCancelTarget(null);
      setCancelReason('');
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const adminMarkCodCollected = async (order: Order) => {
    if (!user) return;
    if (isPreLaunchMode) {
      notify('COD collection & seller wallet settlement are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(order.id);
    try {
      await adminUpdateOrderInFirestore({
        order,
        adminUid: user.uid,
        action: 'collect_cod',
      });

      const creditResult = await creditCodOrderToSellerWallets({
        order,
        collectedAmount: order.totalAmount,
        actorUid: user.uid,
        source: 'rider_remittance_reconciliation',
        writeAdminAuditLog: true,
      });

      if (order.status === 'delivered' && order.riderId) {
        const matchedRider = riders.find((r) => r.id === order.riderId);
        void recordRiderDeliveryFeeTransaction({
          order: { ...order, paymentStatus: 'collected' },
          riderDocId: order.riderId,
          riderId: matchedRider?.riderId || order.riderId,
          riderAuthUid: matchedRider?.uid || '',
          riderName: matchedRider?.fullName || order.riderName || 'Rider',
          collectedAmount: order.totalAmount,
          collectedAtMs: Date.now(),
          confirmedCollected: true,
        }).catch((feeErr) => {
          console.warn('Admin COD rider delivery fee auto-record note:', feeErr);
        });
      }

      if (!isNativeBundledApp()) {
        void apiRequest<Order>(`/api/admin/orders/${order.id}`, {
          method: 'PATCH',
          body: {
            action: 'collect_cod',
          },
          requireAuth: true,
        }).catch(() => {});
      }

      notify(
        creditResult.settledSellers > 0
          ? `COD collected for ${order.orderNumber} — Seller wallet credited ${formatPHP(creditResult.totalNetCredited)} net earnings.`
          : `COD collection recorded for ${order.orderNumber}.`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  // Official 14-Barangay Coverage Toggle (NO flat barangay delivery fees — road-distance pricing only)
  const toggleAreaActive = async (barangayId: string, barangayName: string, area: DeliveryArea | null) => {
    const canonicalBarangay = normalizeBailenBarangay(barangayName) || barangayName;
    const canonicalBarangayId = resolveBailenBarangayId(barangayId || canonicalBarangay) || barangayId;
    const nextActive = area ? !area.isActive : true;

    setBusyId(canonicalBarangayId);
    try {
      const bodyPayload = {
        barangayId: canonicalBarangayId,
        barangayName: canonicalBarangay,
        municipality: BAILEN_MUNICIPALITY,
        province: BAILEN_PROVINCE,
        city: BAILEN_MUNICIPALITY,
        barangay: canonicalBarangay,
        deliveryFee: 0,
        feeConfigured: true,
        minOrderAmount: 0,
        estimatedTime: sanitizeStr(
          area?.estimatedTime || '30–45 mins',
          FIELD_LIMITS.estimatedTime
        ),
        isActive: nextActive,
      };
      const nowIso = new Date().toISOString();
      const saved: DeliveryArea = {
        id: canonicalBarangayId,
        ...bodyPayload,
        createdAt: area?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      await syncDeliveryAreaToFirestore(saved);

      if (!isNativeBundledApp()) {
        try {
          if (area) {
            await apiRequest<DeliveryArea>(`/api/admin/delivery-areas/${area.id}`, {
              method: 'PUT',
              body: bodyPayload,
              requireAuth: true,
            });
          } else {
            await apiRequest<DeliveryArea>('/api/admin/delivery-areas', {
              method: 'POST',
              body: bodyPayload,
              requireAuth: true,
            });
          }
        } catch (sqlErr) {
          console.warn('Secondary SQL delivery area toggle note (Firestore succeeded):', sqlErr);
        }
      }

      await onRefreshCatalog();
      notify(
        `Brgy. ${canonicalBarangay} ${
          nextActive
            ? 'is now Active for Road-Distance Delivery'
            : 'deactivated (Currently Not Available)'
        }`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  // Menu Management CRUD (Dual-write: Cloud SQL for server-side COD checkout validation + Firestore for instant Customer Page sync)
  const handleDishPhotoSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingDishPhoto(true);
    try {
      const uploadedUrl = await uploadMenuDishPhoto(file);
      setMenuForm((f) => ({ ...f, imageUrl: uploadedUrl }));
      notify('Dish photo uploaded. Click Add Dish or Update Dish to publish live.');
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setUploadingDishPhoto(false);
      e.target.value = '';
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = sanitizeStr(newCategoryName, 40);
    if (cleaned.length < 2) {
      notify('Enter a category name of at least 2 characters.', 'error');
      return;
    }
    if (cleaned.toLowerCase() === 'all') {
      notify('"All" is already the permanent default filter category.', 'error');
      return;
    }
    if (categoryOptions.some((c) => c.toLowerCase() === cleaned.toLowerCase())) {
      notify(`Category "${cleaned}" already exists.`, 'error');
      return;
    }
    setSavingCategory(true);
    try {
      await seedDefaultCategoriesIfEmpty();
      const created = await createMenuCategoryInFirestore({
        name: cleaned,
        isActive: true,
      });
      setNewCategoryName('');
      notify(`Added category "${created.name}" — live on Customer App & Seller Dashboard now.`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingCategory(false);
    }
  };

  const handleDeleteCategory = async (cat: MenuCategoryItem) => {
    if (isPermanentAllCategory(cat)) {
      notify('"All" is the permanent default category and cannot be deleted.', 'error');
      return;
    }
    setBusyId(cat.id);
    try {
      const targetCategory = categories.find((c) => c.id !== cat.id) || null;
      const { reassignedCount } = await reassignAndDeleteMenuCategoryInFirestore({
        category: cat,
        targetCategory,
      });
      if (menuForm.category === cat.name) {
        setMenuForm((f) => ({
          ...f,
          category: targetCategory ? targetCategory.name : 'Uncategorized',
        }));
      }
      notify(
        `Removed category "${cat.name}" safely.${
          reassignedCount > 0
            ? ` ${reassignedCount} dish record(s) reassigned to "${
                targetCategory ? targetCategory.name : 'Uncategorized'
              }".`
            : ''
        }`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const adminMenuStats = useMemo(() => {
    let published = 0;
    let unpublished = 0;
    let available = 0;
    let unavailable = 0;
    let featured = 0;
    let featuredLive = 0;
    for (const item of menuItems) {
      const isPub = item.isPublished !== false;
      const isFeatVis = item.featuredVisible !== false;
      if (isPub) published += 1;
      else unpublished += 1;
      if (item.isAvailable) available += 1;
      else unavailable += 1;
      if (item.isFeatured) {
        featured += 1;
        if (isPub && item.isAvailable && isFeatVis) featuredLive += 1;
      }
    }
    return {
      total: menuItems.length,
      published,
      unpublished,
      available,
      unavailable,
      featured,
      featuredLive,
    };
  }, [menuItems]);

  const adminFeaturedDishes = useMemo(() => {
    return menuItems
      .filter((item) => item.isFeatured)
      .sort(
        (a, b) =>
          (a.featuredSortOrder ?? a.sortOrder ?? 10) -
            (b.featuredSortOrder ?? b.sortOrder ?? 10) || a.name.localeCompare(b.name)
      );
  }, [menuItems]);

  const filteredAdminMenuItems = useMemo(() => {
    const q = menuSearch.trim().toLowerCase();
    return menuItems.filter((item) => {
      const isPub = item.isPublished !== false;
      if (menuStatusFilter === 'published' && !isPub) return false;
      if (menuStatusFilter === 'unpublished' && isPub) return false;
      if (menuStatusFilter === 'featured' && !item.isFeatured) return false;
      if (menuStatusFilter === 'unavailable' && item.isAvailable) return false;
      if (menuCategoryFilter !== 'All' && item.category !== menuCategoryFilter) return false;
      if (q) {
        return (
          item.name.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menuItems, menuSearch, menuStatusFilter, menuCategoryFilter]);

  const resetMenuForm = useCallback(() => {
    setEditingMenu(null);
    if (dishPhotoInputRef.current) {
      dishPhotoInputRef.current.value = '';
    }
    setMenuForm({
      name: '',
      category: categoryOptions[0] || 'Bukhari',
      description: '',
      price: '',
      servingSize: 'Good for 1',
      imageUrl: IMAGE_PRESETS[0].url,
      isAvailable: true,
      isPublished: true,
      isFeatured: false,
      featuredVisible: true,
      featuredSortOrder: String((adminFeaturedDishes.length + 1) * 10),
      sortOrder: String((menuItems.length + 1) * 10),
      customizationEnabled: false,
      customizationGroups: [],
    });
  }, [adminFeaturedDishes.length, categoryOptions, menuItems.length]);

  const startEditMenuItem = useCallback((item: MenuItem) => {
    setEditingMenu(item);
    setConfirmDeleteMenuId(null);
    setMenuForm({
      name: item.name,
      category: item.category,
      description: item.description,
      price: String(item.price),
      servingSize: item.servingSize,
      imageUrl: item.imageUrl || IMAGE_PRESETS[0].url,
      isAvailable: item.isAvailable,
      isPublished: item.isPublished !== false,
      isFeatured: Boolean(item.isFeatured),
      featuredVisible: item.featuredVisible !== false,
      featuredSortOrder: String(item.featuredSortOrder ?? item.sortOrder ?? 10),
      sortOrder: String(item.sortOrder ?? 10),
      customizationEnabled: Boolean(item.customizationEnabled),
      customizationGroups: normalizeCustomizationGroups(item.customizationGroups),
    });
    if (menuFormRef.current) {
      menuFormRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleLoadSignatureMenu = async () => {
    setSeedingMenu(true);
    try {
      await seedDefaultCategoriesIfEmpty();
      const nowIso = new Date().toISOString();
      for (const seed of SIGNATURE_MENU_SEEDS) {
        await saveMenuItemToFirestore({
          ...seed,
          createdBy: 'admin',
          storeId: FLAGSHIP_STORE_ID,
          storeName: FLAGSHIP_STORE_NAME,
          isPublished: true,
          featuredVisible: true,
          featuredSortOrder: seed.sortOrder,
          customizationEnabled: false,
          customizationGroups: [],
          createdAt: nowIso,
          updatedAt: nowIso,
        });
      }
      if (!isNativeBundledApp()) {
        try {
          await apiRequest<{ count: number }>('/api/admin/menu/seed', {
            method: 'POST',
            body: { items: SIGNATURE_MENU_SEEDS },
            requireAuth: true,
          });
        } catch (sqlErr) {
          console.warn('Secondary SQL signature menu seed note (Firestore succeeded):', sqlErr);
        }
      }
      await onRefreshCatalog();
      notify(`Published ${SIGNATURE_MENU_SEEDS.length} signature Bailen Food Hub dishes live to customers.`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setSeedingMenu(false);
    }
  };

  const handleSaveMenuItem = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = Number(menuForm.price);
    const sortOrder = Number(menuForm.sortOrder || 10);
    const featuredSortOrder = Number(menuForm.featuredSortOrder || sortOrder || 10);
    const cleanedName = sanitizeStr(menuForm.name, FIELD_LIMITS.menuName);

    if (
      cleanedName.length < 2 ||
      menuForm.description.trim().length < 4 ||
      Number.isNaN(price) ||
      price <= 0
    ) {
      notify('Please enter a valid dish name, description, and positive price.', 'error');
      return;
    }

    // Prevent accidental duplicate official dishes with the same name
    const duplicate = menuItems.find(
      (existing) =>
        existing.id !== editingMenu?.id &&
        existing.name.trim().toLowerCase() === cleanedName.toLowerCase()
    );
    if (duplicate) {
      notify(
        `An official dish named "${duplicate.name}" already exists. Edit the existing dish instead of creating a duplicate.`,
        'error'
      );
      return;
    }

    const normalizedGroups = normalizeCustomizationGroups(menuForm.customizationGroups);
    if (menuForm.customizationEnabled) {
      const invalidGroup = menuForm.customizationGroups.find(
        (g) => !g.name.trim() || g.options.filter((o) => o.name.trim().length > 0).length === 0
      );
      if (invalidGroup) {
        notify(
          `Each customization group needs a name and at least one named option before saving.`,
          'error'
        );
        return;
      }
    }

    setBusyId(editingMenu ? editingMenu.id : 'new_dish');
    try {
      const rawCategory = sanitizeStr(menuForm.category, 40) || categoryOptions[0] || 'Bukhari';
      const resolvedCategoryName = rawCategory.length >= 2 ? rawCategory : 'Bukhari';
      const resolvedCategoryId = resolveDishCategoryId(
        { category: resolvedCategoryName },
        categories
      );
      const cleaned = {
        createdBy: 'admin' as const,
        storeId: FLAGSHIP_STORE_ID,
        storeName: FLAGSHIP_STORE_NAME,
        name: cleanedName,
        category: resolvedCategoryName,
        ...(resolvedCategoryId ? { categoryId: resolvedCategoryId } : {}),
        description: sanitizeStr(menuForm.description, FIELD_LIMITS.menuDescription),
        price: Number(price.toFixed(2)),
        servingSize:
          sanitizeStr(menuForm.servingSize || 'Good for 1', FIELD_LIMITS.servingSize) ||
          'Good for 1',
        imageUrl: sanitizeStr(menuForm.imageUrl, FIELD_LIMITS.imageUrl),
        isAvailable: menuForm.isAvailable,
        isPublished: menuForm.isPublished,
        isFeatured: menuForm.isFeatured,
        featuredVisible: menuForm.isFeatured ? menuForm.featuredVisible : true,
        featuredSortOrder: Number.isNaN(featuredSortOrder)
          ? 10
          : Math.max(0, Math.min(10000, Math.floor(featuredSortOrder))),
        sortOrder: Number.isNaN(sortOrder)
          ? 10
          : Math.max(0, Math.min(10000, Math.floor(sortOrder))),
        customizationEnabled: Boolean(menuForm.customizationEnabled),
        customizationGroups: normalizedGroups,
      };
      const itemId = editingMenu
        ? editingMenu.id
        : `dish_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

      const nowIso = new Date().toISOString();
      const itemToSave: MenuItem = {
        id: itemId,
        ...cleaned,
        createdAt: editingMenu?.createdAt ?? nowIso,
        updatedAt: nowIso,
      };

      // Write directly to shared Firebase Firestore first so Android APK & all live customer devices sync immediately
      await saveMenuItemToFirestore(itemToSave);

      // Best-effort secondary mirror to Cloud SQL when running with web backend attached
      if (!isNativeBundledApp()) {
        try {
          if (editingMenu) {
            await apiRequest<MenuItem>(`/api/admin/menu/${itemId}`, {
              method: 'PUT',
              body: cleaned,
              requireAuth: true,
            });
          } else {
            await apiRequest<MenuItem>('/api/admin/menu', {
              method: 'POST',
              body: { id: itemId, ...cleaned },
              requireAuth: true,
            });
          }
        } catch (sqlErr) {
          console.warn('Secondary SQL menu sync note (Firestore succeeded):', sqlErr);
        }
      }

      const featureNote = cleaned.isFeatured
        ? cleaned.featuredVisible
          ? ' and added to Featured Dishes'
          : ' (in Featured Dishes, currently hidden)'
        : '';
      const publishNote = cleaned.isPublished ? 'live for customers' : 'saved as unpublished draft';
      notify(
        editingMenu
          ? `Updated "${cleaned.name}" (${publishNote}${featureNote}).`
          : `Added "${cleaned.name}" (${publishNote}${featureNote}).`
      );
      await onRefreshCatalog();
      resetMenuForm();
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleMenuPublish = async (item: MenuItem) => {
    const nextPublished = item.isPublished === false;
    setBusyId(item.id);
    try {
      await updateAdminMenuItemFields(item.id, { isPublished: nextPublished });
      await onRefreshCatalog();
      notify(
        nextPublished
          ? `Published "${item.name}" — now visible on Customer App.`
          : `Unpublished "${item.name}" — hidden from Customer App.`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleMenuAvailability = async (item: MenuItem) => {
    const nextAvailable = !item.isAvailable;
    setBusyId(item.id);
    try {
      await updateAdminMenuItemFields(item.id, { isAvailable: nextAvailable });

      if (!isNativeBundledApp()) {
        try {
          const normalizedGroups = normalizeCustomizationGroups(item.customizationGroups);
          await apiRequest<MenuItem>(`/api/admin/menu/${item.id}`, {
            method: 'PUT',
            body: {
              name: item.name,
              category: item.category,
              description: item.description,
              price: item.price,
              servingSize: item.servingSize,
              imageUrl: item.imageUrl,
              isAvailable: nextAvailable,
              isFeatured: item.isFeatured,
              sortOrder: item.sortOrder,
              customizationEnabled: Boolean(item.customizationEnabled),
              customizationGroups: normalizedGroups,
            },
            requireAuth: true,
          });
        } catch (sqlErr) {
          console.warn('Secondary SQL menu toggle note (Firestore succeeded):', sqlErr);
        }
      }

      await onRefreshCatalog();
      notify(
        nextAvailable
          ? `"${item.name}" is now Available for customer ordering.`
          : `"${item.name}" marked Unavailable and hidden from customer ordering.`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleMenuFeatured = async (item: MenuItem) => {
    const nextFeatured = !item.isFeatured;
    setBusyId(item.id);
    try {
      const nextOrder =
        item.featuredSortOrder && item.featuredSortOrder > 0
          ? item.featuredSortOrder
          : (adminFeaturedDishes.length + 1) * 10;
      await updateAdminMenuItemFields(item.id, {
        isFeatured: nextFeatured,
        ...(nextFeatured ? { featuredVisible: true, featuredSortOrder: nextOrder } : {}),
      });
      await onRefreshCatalog();
      notify(
        nextFeatured
          ? `Added "${item.name}" to Featured Dishes.`
          : `Removed "${item.name}" from Featured Dishes (dish kept in Menu Management).`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const toggleFeaturedVisibility = async (item: MenuItem) => {
    const nextVisible = item.featuredVisible === false;
    setBusyId(item.id);
    try {
      await updateAdminMenuItemFields(item.id, { featuredVisible: nextVisible });
      await onRefreshCatalog();
      notify(
        nextVisible
          ? `"${item.name}" is now visible in Customer Featured Dishes.`
          : `"${item.name}" hidden from Customer Featured Dishes.`
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const moveFeaturedDish = async (itemId: string, direction: 'up' | 'down') => {
    const index = adminFeaturedDishes.findIndex((d) => d.id === itemId);
    if (index === -1) return;
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    if (swapIndex < 0 || swapIndex >= adminFeaturedDishes.length) return;

    const reordered = [...adminFeaturedDishes];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(swapIndex, 0, moved);

    setBusyId(itemId);
    try {
      await reorderAdminFeaturedDishes(reordered.map((d) => d.id));
      await onRefreshCatalog();
      notify(`Updated Featured Dishes order for "${moved.name}".`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  const deleteMenuItem = async (item: MenuItem) => {
    setBusyId(item.id);
    try {
      await deleteMenuItemFromFirestore(item.id);
      if (!isNativeBundledApp()) {
        try {
          await apiRequest<{ ok: boolean }>(`/api/admin/menu/${item.id}`, {
            method: 'DELETE',
            requireAuth: true,
          });
        } catch (sqlErr) {
          console.warn('Secondary SQL menu delete note (Firestore succeeded):', sqlErr);
        }
      }
      if (editingMenu?.id === item.id) {
        resetMenuForm();
      }
      setConfirmDeleteMenuId(null);
      await onRefreshCatalog();
      notify(`Deleted "${item.name}" from Official Menu.`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  };

  // Export CSV report
  const handleDownloadCsv = () => {
    const rows = [
      [
        'Order Number',
        'Date',
        'Customer',
        'Barangay',
        'City',
        'Rider',
        'Status',
        'Payment Method',
        'Payment Status',
        'Subtotal (PHP)',
        'Delivery Fee (PHP)',
        'Total (PHP)',
        'COD Collected At',
      ],
      ...[...reportData.deliveredCollected, ...reportData.deliveredUncollected].map((o) => [
        o.orderNumber,
        formatDateTime(o.createdAt),
        o.deliveryAddress.fullName,
        o.deliveryAddress.barangay,
        o.deliveryAddress.city,
        o.riderName || 'Unassigned',
        ORDER_STATUS_META[o.status].label,
        o.paymentMethod,
        o.paymentStatus === 'collected' ? 'Collected' : 'Uncollected',
        o.subtotal.toFixed(2),
        o.deliveryFee.toFixed(2),
        o.totalAmount.toFixed(2),
        o.codCollectedAtMs ? formatDateTime(o.codCollectedAtMs) : '',
      ]),
    ];

    const csvContent = rows
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bailen-food-hub-cod-report-${reportPeriod}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#141416] flex flex-col">
      {/* Admin Top Bar */}
      <header className="sticky top-0 z-30 bg-[#141416] text-white border-b border-zinc-800 pt-safe">
        <div className="max-w-7xl mx-auto px-4 md:px-6 h-16 flex items-center justify-between gap-6">
          <div className="flex items-center gap-3 whitespace-nowrap shrink-0">
            <img
              src={BRAND_LOGO_URL}
              alt="Bailen Food Hub logo"
              className="w-9 h-9 rounded-full object-cover border border-amber-500/40"
            />
            <span className="font-display text-lg font-bold tracking-tight whitespace-nowrap shrink-0">
              Bailen Food Hub Admin
            </span>
          </div>

          <nav className="hidden lg:flex items-center gap-4 text-xs xl:text-sm font-medium text-zinc-300 overflow-x-auto">
            {(
              [
                ['orders', 'Orders'],
                ['dispatch', 'Dispatch Monitor'],
                ['stores', 'Stores'],
                ['seller_governance', 'Strikes & Disputes'],
                ['seller_terms', 'Seller Terms'],
                ['withdrawals', 'Withdrawals'],
                ['cashin', 'Cash-In'],
                ['gcash_settings', 'GCash'],
                ['security_audit', 'Wallet Audit'],
                ['commissions', 'Commissions'],
                ['featured_menu', 'Featured Menu'],
                ['receipts', 'Receipts'],
                ['ads', 'Ads'],
                ['messages', 'Messages'],
                ['promotions', 'Promotions'],
                ['promo_codes', 'Promo Codes'],
                ['notifications', 'Notifications'],
                ['areas', 'Areas'],
                ['riders', 'Riders'],
                ['menu', 'Menu'],
                ['reports', 'Reports'],
                ['android', 'Android'],
                ['pre_launch_cleanup', 'Launch Cleanup'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                title={
                  key === 'dispatch'
                    ? 'Real-Time Open Rider Dispatch Monitor'
                    : key === 'seller_governance'
                      ? 'Seller Strikes, Packaging Reports, Appeals & Refund Disputes'
                      : key === 'seller_terms'
                        ? 'Manage Published Seller Terms & Legal Acceptance'
                        : key === 'withdrawals'
                    ? 'Seller Withdrawal Requests & Wallets'
                    : key === 'cashin'
                      ? 'Seller Cash-In Verification'
                      : key === 'gcash_settings'
                        ? 'Official GCash Payment Settings'
                        : key === 'security_audit'
                          ? 'Wallet Balance Reconciliation & Security Audit Logs'
                          : key === 'commissions'
                            ? 'Seller Commission Management'
                            : key === 'featured_menu'
                              ? 'Featured Menu Management'
                              : label
                }
                onClick={() => setActiveTab(key)}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                  activeTab === key
                    ? 'text-amber-300 font-semibold border-b-2 border-amber-400'
                    : 'hover:text-white'
                }`}
              >
                <span>{label}</span>
                {key === 'dispatch' && dispatchAlertsBadgeCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {dispatchAlertsBadgeCount > 99 ? '99+' : dispatchAlertsBadgeCount}
                  </span>
                )}
                {key === 'stores' && pendingStoreAppsCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {pendingStoreAppsCount > 99 ? '99+' : pendingStoreAppsCount}
                  </span>
                )}
                {key === 'seller_governance' && pendingGovernanceCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {pendingGovernanceCount > 99 ? '99+' : pendingGovernanceCount}
                  </span>
                )}
                {key === 'withdrawals' && pendingWithdrawalsCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {pendingWithdrawalsCount > 99 ? '99+' : pendingWithdrawalsCount}
                  </span>
                )}
                {key === 'cashin' && pendingCashInCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {pendingCashInCount > 99 ? '99+' : pendingCashInCount}
                  </span>
                )}
                {key === 'security_audit' && reconciliationAlertsCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {reconciliationAlertsCount > 99 ? '99+' : reconciliationAlertsCount}
                  </span>
                )}
                {key === 'messages' && totalUnreadAdminInboxMessages > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {totalUnreadAdminInboxMessages > 99 ? '99+' : totalUnreadAdminInboxMessages}
                  </span>
                )}
                {key === 'notifications' && unreadAdminNotificationsCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                    {unreadAdminNotificationsCount > 99 ? '99+' : unreadAdminNotificationsCount}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('notifications')}
              title="Open Admin Notification Center"
              aria-label="Open Admin Notification Center"
              className={`relative min-h-[38px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                activeTab === 'notifications'
                  ? 'bg-[#991B1B] border-[#991B1B] text-white'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-200 hover:bg-zinc-800'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadAdminNotificationsCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {unreadAdminNotificationsCount > 99 ? '99+' : unreadAdminNotificationsCount}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() =>
                setPendingLaunchMode(isPreLaunchMode ? 'official_launch' : 'pre_launch')
              }
              title="Switch Platform Launch Mode"
              className={`min-h-[38px] px-3 py-1.5 rounded-xl border text-[11px] font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                isPreLaunchMode
                  ? 'bg-amber-500/15 border-amber-400/50 text-amber-300 hover:bg-amber-500/25'
                  : 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300 hover:bg-emerald-500/25'
              }`}
            >
              {isPreLaunchMode ? (
                <CalendarClock className="w-3.5 h-3.5" />
              ) : (
                <Rocket className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {launchSettingsLoading
                  ? 'Syncing Mode...'
                  : isPreLaunchMode
                    ? 'Pre-Launch Mode'
                    : 'Official Launch'}
              </span>
            </button>
            {adminOnlyApp ? (
              <button
                type="button"
                disabled={signingOut}
                onClick={async () => {
                  if (signingOut) return;
                  setSigningOut(true);
                  try {
                    await signOut();
                  } finally {
                    setSigningOut(false);
                  }
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-800 text-zinc-100 text-xs font-semibold hover:bg-zinc-700 disabled:opacity-60 flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {signingOut ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <LogOut className="w-3.5 h-3.5" />
                )}
                <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
              </button>
            ) : (
              <>
                {isRider && (
                  <button
                    type="button"
                    onClick={() => onSwitchPortal('rider')}
                    className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-800 text-zinc-100 text-xs font-semibold hover:bg-zinc-700 whitespace-nowrap shrink-0"
                  >
                    Rider Portal
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => onSwitchPortal('customer')}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#B91C1C] flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Store className="w-3.5 h-3.5" />
                  <span>Customer App</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Mobile/Tablet scrollable admin tab strip */}
        <div className="lg:hidden border-t border-zinc-800 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {(
            [
              ['orders', 'Orders'],
              ['dispatch', 'Dispatch Monitor'],
              ['stores', 'Stores'],
              ['seller_governance', 'Strikes & Disputes'],
              ['seller_terms', 'Seller Terms'],
              ['withdrawals', 'Seller Withdrawals'],
              ['cashin', 'Cash-In Verification'],
              ['gcash_settings', 'GCash Settings'],
              ['security_audit', 'Wallet Security & Audit'],
              ['commissions', 'Seller Commission Management'],
              ['featured_menu', 'Featured Menu Management'],
              ['receipts', 'Receipts'],
              ['ads', 'Ads'],
              ['messages', 'Messages'],
              ['promotions', 'Promotions'],
              ['promo_codes', 'Promo Codes'],
              ['notifications', 'Notifications'],
              ['areas', 'Areas'],
              ['riders', 'Riders'],
              ['menu', 'Menu'],
              ['reports', 'Reports'],
              ['android', 'Android'],
              ['pre_launch_cleanup', 'Launch Cleanup'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                activeTab === key
                  ? 'bg-amber-500 text-zinc-950'
                  : 'bg-zinc-900 text-zinc-300'
              }`}
            >
              <span>{label}</span>
              {key === 'dispatch' && dispatchAlertsBadgeCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {dispatchAlertsBadgeCount > 99 ? '99+' : dispatchAlertsBadgeCount}
                </span>
              )}
              {key === 'stores' && pendingStoreAppsCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {pendingStoreAppsCount > 99 ? '99+' : pendingStoreAppsCount}
                </span>
              )}
              {key === 'seller_governance' && pendingGovernanceCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {pendingGovernanceCount > 99 ? '99+' : pendingGovernanceCount}
                </span>
              )}
              {key === 'withdrawals' && pendingWithdrawalsCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {pendingWithdrawalsCount > 99 ? '99+' : pendingWithdrawalsCount}
                </span>
              )}
              {key === 'cashin' && pendingCashInCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {pendingCashInCount > 99 ? '99+' : pendingCashInCount}
                </span>
              )}
              {key === 'security_audit' && reconciliationAlertsCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {reconciliationAlertsCount > 99 ? '99+' : reconciliationAlertsCount}
                </span>
              )}
              {key === 'messages' && totalUnreadAdminInboxMessages > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {totalUnreadAdminInboxMessages > 99 ? '99+' : totalUnreadAdminInboxMessages}
                </span>
              )}
              {key === 'notifications' && unreadAdminNotificationsCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {unreadAdminNotificationsCount > 99 ? '99+' : unreadAdminNotificationsCount}
                </span>
              )}
            </button>
          ))}
        </div>
      </header>

      {/* Feedback Banner */}
      {feedback && (
        <div className="max-w-7xl w-full mx-auto px-4 md:px-6 pt-4">
          <div
            className={`rounded-xl px-4 py-3 text-sm font-medium flex items-center justify-between gap-3 border ${
              feedback.tone === 'error'
                ? 'bg-red-50 border-red-200 text-[#991B1B]'
                : 'bg-emerald-50 border-emerald-200 text-emerald-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {feedback.tone === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              )}
              <span>{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              aria-label="Close message"
              className="p-1 opacity-70 hover:opacity-100"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <main className="flex-1 w-full max-w-7xl mx-auto px-4 md:px-6 py-6 space-y-6">
        <PreLaunchAnnouncementBanner variant="admin" />

        {/* Platform Launch Mode Switcher (Admin-only, synced live via Firestore) */}
        <section className="rounded-2xl bg-white border border-zinc-200 p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-xs">
          <div className="flex items-start gap-3">
            <div
              className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
                isPreLaunchMode
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-emerald-50 border-emerald-300 text-emerald-800'
              }`}
            >
              {isPreLaunchMode ? (
                <CalendarClock className="w-5 h-5" />
              ) : (
                <Rocket className="w-5 h-5" />
              )}
            </div>
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  Platform Launch Mode
                </span>
                <span
                  className={`px-2 py-0.5 rounded-md text-[11px] font-bold border ${
                    isPreLaunchMode
                      ? 'bg-amber-50 border-amber-300 text-amber-900'
                      : 'bg-emerald-50 border-emerald-300 text-emerald-900'
                  }`}
                >
                  {isPreLaunchMode
                    ? 'PRE-LAUNCH MODE · JAN 2027'
                    : 'OFFICIAL LAUNCH MODE · LIVE'}
                </span>
              </div>
              <p className="text-xs text-zinc-600 leading-relaxed">
                {isPreLaunchMode
                  ? 'Store & rider onboarding, profile/menu setup, and approvals are active. Customer ordering, delivery transactions, payments, and withdrawals are enforced disabled on Firebase & APIs.'
                  : 'All portals are live: customer ordering, seller fulfillment, rider deliveries, payments, cash-ins, commissions, and withdrawals are active.'}
                {launchSettings.updatedByEmail && (
                  <span className="ml-1.5 text-zinc-400">
                    (Last set by {launchSettings.updatedByEmail})
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={updatingLaunchMode || isPreLaunchMode}
              onClick={() => setPendingLaunchMode('pre_launch')}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold border transition-colors flex items-center gap-1.5 ${
                isPreLaunchMode
                  ? 'bg-amber-500 text-zinc-950 border-amber-500 cursor-default'
                  : 'bg-white border-zinc-300 text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              <span>Pre-Launch Mode</span>
            </button>
            <button
              type="button"
              disabled={updatingLaunchMode || isOfficialLaunchMode}
              onClick={() => setPendingLaunchMode('official_launch')}
              className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-bold border transition-colors flex items-center gap-1.5 ${
                isOfficialLaunchMode
                  ? 'bg-emerald-700 text-white border-emerald-700 cursor-default'
                  : 'bg-[#991B1B] border-[#991B1B] text-white hover:bg-[#7F1D1D]'
              }`}
            >
              <Rocket className="w-3.5 h-3.5" />
              <span>Official Launch Mode</span>
            </button>
          </div>
        </section>

        {/* ================= ORDERS DISPATCH & LIVE KPI DASHBOARD ================= */}
        {activeTab === 'orders' && (
          <div className="space-y-6">
            {/* KPI Grid */}
            <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
              <KpiCard label="Orders Today" value={String(metrics.ordersToday)} />
              <KpiCard
                label="Pending Review"
                value={String(metrics.pending)}
                highlight={metrics.pending > 0}
              />
              <KpiCard label="Confirmed" value={String(metrics.confirmed)} />
              <KpiCard label="Preparing / Ready" value={String(metrics.preparing)} />
              <KpiCard label="Active Deliveries" value={String(metrics.activeDeliveries)} />
              <KpiCard label="Completed Deliveries" value={String(metrics.completed)} />
              <KpiCard label="Cancelled Orders" value={String(metrics.cancelled)} />
              <KpiCard label="Total Sales" value={formatPHP(metrics.totalSales)} mono />
              <KpiCard
                label="COD Collected"
                value={formatPHP(metrics.codCollected)}
                mono
                tone="emerald"
              />
              <KpiCard
                label="Outstanding COD"
                value={formatPHP(metrics.codOutstanding)}
                mono
                tone={metrics.codOutstanding > 0 ? 'amber' : 'default'}
              />
            </section>

            {/* Quick Setup Reminders */}
            {(activeBailenAreasCount === 0 || menuItems.length === 0 || activeRiders.length === 0) && (
              <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-3">
                <h2 className="text-sm font-bold text-zinc-900">Operations Setup Checklist</h2>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <button
                    type="button"
                    onClick={() => setActiveTab('menu')}
                    className="p-3.5 rounded-xl border border-zinc-200 hover:border-zinc-400 text-left flex items-center justify-between"
                  >
                    <div>
                      <p className="font-semibold text-zinc-900">1. Menu Catalog</p>
                      <p className="text-zinc-500 mt-0.5">
                        {menuItems.length > 0
                          ? `${menuItems.length} dishes live`
                          : 'Publish Bailen Food Hub dishes'}
                      </p>
                    </div>
                    <UtensilsCrossed className="w-4 h-4 text-zinc-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('areas')}
                    className="p-3.5 rounded-xl border border-zinc-200 hover:border-zinc-400 text-left flex items-center justify-between"
                  >
                    <div>
                      <p className="font-semibold text-zinc-900">2. Bailen Delivery Areas</p>
                      <p className="text-zinc-500 mt-0.5">
                        {activeBailenAreasCount > 0
                          ? `${activeBailenAreasCount} of 14 Bailen barangays active`
                          : 'Set fees & activate Bailen barangays'}
                      </p>
                    </div>
                    <MapPin className="w-4 h-4 text-zinc-400" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('riders')}
                    className="p-3.5 rounded-xl border border-zinc-200 hover:border-zinc-400 text-left flex items-center justify-between"
                  >
                    <div>
                      <p className="font-semibold text-zinc-900">3. Delivery Riders</p>
                      <p className="text-zinc-500 mt-0.5">
                        {activeRiders.length > 0
                          ? `${activeRiders.length} active riders`
                          : 'Register rider accounts'}
                      </p>
                    </div>
                    <Users className="w-4 h-4 text-zinc-400" />
                  </button>
                </div>
              </section>
            )}

            {/* Order Queue Filter Bar */}
            <section className="space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <h1 className="font-display text-2xl font-bold text-zinc-900">
                    Live Delivery Queue
                  </h1>
                  <button
                    type="button"
                    onClick={() => {
                      setOrdersListenerKey((k) => k + 1);
                      void refreshAdminData(false);
                    }}
                    className="inline-flex items-center gap-1.5 min-h-[34px] px-3 py-1 rounded-lg bg-white border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingOrders ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {(
                    [
                      ['active', `Active Queue (${metrics.activeQueue})`],
                      ['placed', `Order Placed (${metrics.pending})`],
                      ['confirmed', `Confirmed (${metrics.confirmed})`],
                      ['preparing', `Preparing (${metrics.preparingOnly})`],
                      ['ready_for_delivery', `Ready (${metrics.readyForDelivery})`],
                      ['out_for_delivery', `Out for Delivery (${metrics.outForDelivery})`],
                      ['delivered', `Delivered (${metrics.completed})`],
                      ['cancelled', `Cancelled (${metrics.cancelled})`],
                      ['all', `All History (${orders.length})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setOrderFilter(key)}
                      className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                        orderFilter === key
                          ? 'bg-[#141416] text-white'
                          : 'bg-white border border-zinc-200 text-zinc-600 hover:bg-zinc-50'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {ordersListenerError && (
                <div className="bg-red-50 border border-red-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-start gap-2.5 text-sm text-red-900">
                    <AlertCircle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold">Live Delivery Queue connection interrupted</p>
                      <p className="text-xs text-red-800 mt-0.5">{ordersListenerError}</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOrdersListenerKey((k) => k + 1)}
                    className="min-h-[40px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] shrink-0"
                  >
                    Reconnect Live Queue
                  </button>
                </div>
              )}

              {loadingOrders && orders.length === 0 ? (
                <div className="h-40 bg-white border border-zinc-200 rounded-2xl animate-pulse" />
              ) : filteredOrders.length === 0 ? (
                <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-2">
                  <Package className="w-9 h-9 text-zinc-400 mx-auto" />
                  <p className="text-base font-semibold text-zinc-900">
                    {orderFilter === 'active'
                      ? 'No active orders in the Live Delivery Queue'
                      : 'No orders in this filter'}
                  </p>
                  <p className="text-sm text-zinc-500">
                    {orderFilter === 'active'
                      ? 'New Cash on Delivery customer orders appear here automatically in real time. Completed and cancelled orders are stored in Delivered / Cancelled history.'
                      : 'New Cash on Delivery customer orders appear here in real time.'}
                  </p>
                  {orderFilter === 'active' && orders.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setOrderFilter('all')}
                      className="mt-2 inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                    >
                      View All {orders.length} Historical Orders
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredOrders.map((order) => {
                    const isBusy = busyId === order.id;
                    const isReceiptBusy = busyReceiptOrderId === order.id;
                    const issuedReceipt = receiptsByOrderId.get(order.id);
                    const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.placed;
                    const unifiedStage = resolveUnifiedOrderStage(order);
                    const milestones = getRiderMilestoneTimestamps(order);
                    const milestoneChips = [
                      { label: 'Arrived at Store', ms: milestones.arrivedAtStoreMs },
                      { label: 'Picked Up', ms: milestones.pickedUpMs },
                      { label: 'On the Way', ms: milestones.onTheWayMs },
                      { label: 'At Customer', ms: milestones.arrivedAtCustomerMs },
                      { label: 'Delivered', ms: milestones.deliveredMs },
                    ].filter((m) => m.ms > 0);
                    const customerPhone =
                      order.customerPhone || order.deliveryAddress.mobileNumber || 'No phone';
                    return (
                      <article
                        key={order.id}
                        className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4"
                      >
                        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4 pb-4 border-b border-zinc-100">
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-500">
                              <span className="font-mono-num text-sm font-bold text-zinc-900">
                                {order.orderNumber}
                              </span>
                              <span className="font-mono-num text-[11px] text-zinc-400">
                                ({order.orderId || order.id})
                              </span>
                              {issuedReceipt && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono-num text-[11px] font-semibold text-zinc-700">
                                    {issuedReceipt.receiptNumber}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span>{formatDateTime(order.createdAt)}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-[#991B1B]">
                                {unifiedStage.label || statusMeta.label}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-zinc-700">
                                {order.paymentMethod || 'COD'} (Cash on Delivery)
                              </span>
                              <span aria-hidden="true">·</span>
                              <span
                                className={`font-semibold ${
                                  order.paymentStatus === 'collected'
                                    ? 'text-emerald-700'
                                    : 'text-amber-700'
                                }`}
                              >
                                {order.paymentStatus === 'collected'
                                  ? 'Paid / Collected'
                                  : 'Pending Collection'}
                              </span>
                            </div>
                            <p className="text-sm font-semibold text-zinc-900">
                              {order.customerName || order.deliveryAddress.fullName} ·{' '}
                              <span className="font-mono-num font-normal text-zinc-600">
                                {customerPhone}
                              </span>
                              {order.storeName && (
                                <span className="ml-2 text-xs font-semibold text-amber-800">
                                  · Store: {order.storeName}
                                </span>
                              )}
                            </p>
                            <p className="text-xs text-zinc-700 leading-relaxed">
                              <strong className="text-zinc-900">
                                Brgy. {order.barangay || order.deliveryAddress.barangay}
                              </strong>{' '}
                              · {formatCompleteDeliveryAddress(order.deliveryAddress)}
                            </p>
                            {order.deliveryAddress.landmark && (
                              <p className="text-xs text-zinc-600">
                                Landmark: <strong>{order.deliveryAddress.landmark}</strong>
                              </p>
                            )}
                            {order.deliveryAddress.instructions && (
                              <p className="text-xs text-amber-800">
                                Note: {order.deliveryAddress.instructions}
                              </p>
                            )}
                            {order.status === 'cancelled' && order.cancelReason && (
                              <p className="text-xs text-[#991B1B] font-medium">
                                Cancelled: {order.cancelReason}
                              </p>
                            )}
                            {milestoneChips.length > 0 && (
                              <div className="flex flex-wrap gap-1.5 pt-1">
                                {milestoneChips.map((m) => (
                                  <span
                                    key={m.label}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-100 border border-zinc-200 text-[11px] text-zinc-700"
                                  >
                                    <span className="font-semibold text-zinc-600">{m.label}:</span>
                                    <span className="font-mono-num text-zinc-900">{formatDateTime(m.ms)}</span>
                                  </span>
                                ))}
                              </div>
                            )}
                            {order.deliveryIssueReason && order.deliveryIssueResolved === false && (
                              <div className="mt-2 rounded-xl bg-amber-50 border border-amber-300 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
                                <div className="flex items-start gap-1.5">
                                  <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                                  <span>
                                    <strong>Rider Reported Issue:</strong>{' '}
                                    {order.deliveryIssueReason.replace(/_/g, ' ')}
                                    {order.deliveryIssueNote ? ` — ${order.deliveryIssueNote}` : ''}
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  disabled={isBusy || isPreLaunchMode}
                                  onClick={() => void handleResolveDeliveryIssue(order)}
                                  className="px-2.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 disabled:opacity-50 disabled:cursor-not-allowed text-white text-[11px] font-bold"
                                >
                                  Mark Resolved
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="md:text-right shrink-0 space-y-0.5">
                            <p className="text-xs text-zinc-500">Total COD Payable</p>
                            <p className="font-mono-num text-xl font-bold text-zinc-900">
                              {formatPHP(order.totalAmount)}
                            </p>
                            <p className="text-xs text-zinc-500 font-mono-num">
                              Subtotal {formatPHP(order.subtotal)} + Delivery{' '}
                              {formatPHP(order.deliveryFee)}
                              {typeof order.deliveryDistanceKm === 'number'
                                ? ` (${order.deliveryDistanceKm.toFixed(2)} km road)`
                                : ' (Legacy fee)'}
                            </p>
                          </div>
                        </div>

                        {/* Items & Kitchen Customization Breakdown */}
                        <div className="rounded-xl bg-zinc-50 border border-zinc-200/80 px-3.5 py-2.5 divide-y divide-zinc-200/70">
                          {order.items.map((item, idx) => (
                            <OrderLineItemRow
                              key={`${order.id}_${item.menuItemId}_${idx}`}
                              item={item}
                              variant="kitchen"
                              showPriceBreakdown
                            />
                          ))}
                        </div>

                        {/* Workflow Action Bar */}
                        <div className="pt-3 border-t border-zinc-100 flex flex-wrap items-center justify-between gap-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {order.status === 'placed' && (
                              <button
                                type="button"
                                disabled={isBusy || isPreLaunchMode}
                                title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                onClick={() =>
                                  updateOrderStatus(
                                    order,
                                    'confirmed',
                                    'Order confirmed by Bailen Food Hub kitchen'
                                  )
                                }
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Confirm Order
                              </button>
                            )}

                            {order.status === 'confirmed' && (
                              <button
                                type="button"
                                disabled={isBusy || isPreLaunchMode}
                                title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                onClick={() =>
                                  updateOrderStatus(
                                    order,
                                    'preparing',
                                    'Kitchen started preparing your food'
                                  )
                                }
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Start Preparing Food
                              </button>
                            )}

                            {order.status === 'preparing' && (
                              <button
                                type="button"
                                disabled={isBusy || isPreLaunchMode}
                                title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                onClick={() =>
                                  updateOrderStatus(
                                    order,
                                    'ready_for_delivery',
                                    'Order is packed hot and ready for delivery pickup'
                                  )
                                }
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Mark as Ready for Delivery
                              </button>
                            )}

                            {(order.status === 'ready_for_delivery' ||
                              order.status === 'rider_assigned') && (
                              <button
                                type="button"
                                disabled={isBusy || isPreLaunchMode}
                                title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                onClick={() =>
                                  updateOrderStatus(
                                    order,
                                    'out_for_delivery',
                                    'Order dispatched — Out for Delivery'
                                  )
                                }
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Mark Out for Delivery
                              </button>
                            )}

                            {(order.status === 'ready_for_delivery' ||
                              order.status === 'rider_assigned' ||
                              order.status === 'out_for_delivery') && (
                              <button
                                type="button"
                                disabled={isBusy || isPreLaunchMode}
                                title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                onClick={() =>
                                  updateOrderStatus(
                                    order,
                                    'delivered',
                                    'Order marked as delivered by Bailen Food Hub admin'
                                  )
                                }
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Mark as Delivered</span>
                              </button>
                            )}

                            {/* Rider Assignment / Reassignment Selector (Excludes OFFLINE & Inactive Riders for New Assignments) */}
                            {order.status !== 'delivered' &&
                              order.status !== 'cancelled' &&
                              order.status !== 'placed' && (
                                <div className="flex flex-wrap items-center gap-2">
                                  <select
                                    aria-label="Assign delivery rider"
                                    disabled={isBusy || isPreLaunchMode || activeRiders.length === 0}
                                    value={order.assignedRiderId || order.riderId || ''}
                                    onChange={(e) => {
                                      if (e.target.value) {
                                        void assignRiderToOrder(order, e.target.value);
                                      }
                                    }}
                                    className="min-h-[42px] px-3 py-2 rounded-xl border border-zinc-300 bg-white text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#991B1B]"
                                  >
                                    <option value="">
                                      {activeRiders.filter((r) => r.isAvailable).length === 0
                                        ? 'No ONLINE riders available'
                                        : 'Assign Online Rider...'}
                                    </option>
                                    {activeRiders.map((r) => {
                                      const activeLoad = orders.filter(
                                        (o) =>
                                          (o.assignedRiderId || o.riderId) === r.id &&
                                          (o.status === 'ready_for_delivery' ||
                                            o.status === 'rider_assigned' ||
                                            o.status === 'out_for_delivery')
                                      ).length;
                                      const workloadLabel =
                                        activeLoad === 0
                                          ? 'Idle'
                                          : activeLoad <= 2
                                          ? 'Light'
                                          : 'Busy';
                                      const isCurrentlyAssigned =
                                        (order.assignedRiderId || order.riderId) === r.id;
                                      return (
                                        <option
                                          key={r.id}
                                          value={r.id}
                                          disabled={!r.isAvailable && !isCurrentlyAssigned}
                                        >
                                          {r.fullName} ({r.riderId || r.id} ·{' '}
                                          {r.isAvailable ? 'ONLINE' : 'OFFLINE'} · {activeLoad}{' '}
                                          active · {workloadLabel})
                                        </option>
                                      );
                                    })}
                                  </select>
                                  {(order.assignedRiderId || order.riderId) && (
                                    <span className="text-xs text-zinc-500">
                                      {order.riderAcknowledged
                                        ? 'Rider acknowledged'
                                        : 'Awaiting rider pickup'}
                                    </span>
                                  )}
                                </div>
                              )}

                            {/* Admin COD Reconciliation for Delivered Unpaid Orders */}
                            {order.status === 'delivered' &&
                              order.paymentStatus === 'pending_collection' && (
                                <button
                                  type="button"
                                  disabled={isBusy || isPreLaunchMode}
                                  title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                  onClick={() => adminMarkCodCollected(order)}
                                  className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-bold hover:bg-emerald-800 disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1.5"
                                >
                                  <Banknote className="w-4 h-4" />
                                  <span>Verify COD Collected</span>
                                </button>
                              )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            {getOrderCoordinates(order) && (
                              <button
                                type="button"
                                onClick={() => setMapLocationOrder(order)}
                                className="min-h-[40px] px-3 py-2 rounded-xl bg-[#141416] text-amber-300 text-xs font-bold hover:bg-zinc-800 flex items-center gap-1.5"
                              >
                                <MapPin className="w-3.5 h-3.5" />
                                <span>VIEW CUSTOMER LOCATION</span>
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={isReceiptBusy}
                              onClick={() => void handleOpenOrderReceipt(order, false)}
                              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-60 flex items-center gap-1.5"
                            >
                              {isReceiptBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Receipt className="w-3.5 h-3.5 text-[#991B1B]" />
                              )}
                              <span>VIEW / PRINT RECEIPT</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setDetailOrderId(order.id)}
                              className="min-h-[40px] px-3 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View Details</span>
                            </button>
                            {order.status !== 'delivered' && order.status !== 'cancelled' && (
                              <button
                                type="button"
                                disabled={isBusy || isPreLaunchMode}
                                title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                                onClick={() => {
                                  setCancelTarget(order);
                                  setCancelReason('');
                                }}
                                className="min-h-[40px] px-3 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-600 hover:text-[#991B1B] hover:border-red-200 disabled:opacity-50 disabled:cursor-not-allowed"
                              >
                                Cancel Order
                              </button>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        )}

        {/* ================= OPEN RIDER DISPATCH MONITOR ================= */}
        {activeTab === 'dispatch' && user && (
          <AdminDispatchMonitorPanel
            adminUid={user.uid}
            orders={orders}
            riders={riders}
            dispatches={dispatches}
            dispatchEvents={dispatchEvents}
            dispatchSettings={dispatchSettings}
            isPreLaunchMode={isPreLaunchMode}
            onNotify={notify}
            onOpenOrder={handleOpenOrderFromNotification}
          />
        )}

        {/* ================= MULTI-VENDOR STORE MANAGEMENT ================= */}
        {activeTab === 'stores' && user && (
          <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-5 sm:p-6 text-zinc-100">
            <AdminStoreManagementPanel
              adminUid={user.uid}
              initialFilter={storeDeepLink?.filter}
              initialStoreId={storeDeepLink?.storeId}
              initialApplicationId={storeDeepLink?.applicationId}
              onConsumeDeepLink={() => setStoreDeepLink(null)}
              onPendingCountChange={setPendingStoreAppsCount}
            />
          </div>
        )}

        {/* ================= SELLER TERMS & LEGAL COMPLIANCE ================= */}
        {activeTab === 'seller_terms' && user && (
          <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-5 sm:p-6 text-zinc-100">
            <AdminSellerTermsPanel adminUid={user.uid} onNotify={notify} />
          </div>
        )}

        {/* ================= STRIKES, PACKAGING REPORTS, APPEALS & REFUND DISPUTES ================= */}
        {activeTab === 'seller_governance' && user && (
          <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-5 sm:p-6 text-zinc-100">
            <AdminViolationsDisputesPanel
              adminUid={user.uid}
              orders={orders}
              onNotify={notify}
              onPendingGovernanceCountChange={setPendingGovernanceCount}
            />
          </div>
        )}

        {/* ================= SELLER WITHDRAWALS, CASH-IN VERIFICATION, GCASH SETTINGS & WALLET AUDIT ================= */}
        {(activeTab === 'withdrawals' ||
          activeTab === 'cashin' ||
          activeTab === 'gcash_settings' ||
          activeTab === 'security_audit') &&
          user && (
            <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-5 sm:p-6 text-zinc-100">
              <AdminSellerWalletPanel
                adminUid={user.uid}
                codCollections={codCollections}
                orders={orders}
                initialSubTab={
                  (activeTab === 'withdrawals' ? 'requests' : activeTab) as AdminWalletSubTab
                }
                initialWithdrawalFilter={walletDeepLink?.withdrawalFilter}
                initialWithdrawalRequestId={walletDeepLink?.withdrawalRequestId}
                initialCashInFilter={walletDeepLink?.cashInFilter}
                initialCashInRequestId={walletDeepLink?.cashInRequestId}
                onConsumeDeepLink={() => setWalletDeepLink(null)}
                onNotify={notify}
                onPendingCountChange={setPendingWithdrawalsCount}
                onPendingCashInCountChange={setPendingCashInCount}
                onReconciliationAlertChange={setReconciliationAlertsCount}
              />
            </div>
          )}

        {/* ================= SELLER COMMISSION MANAGEMENT ================= */}
        {activeTab === 'commissions' && user && (
          <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-5 sm:p-6 text-zinc-100">
            <AdminCommissionPanel
              adminUid={user.uid}
              orders={orders}
              onNotify={notify}
            />
          </div>
        )}

        {/* ================= FEATURED MENU MANAGEMENT ================= */}
        {activeTab === 'featured_menu' && user && (
          <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-5 sm:p-6 text-zinc-100">
            <AdminFeaturedMenuPanel
              adminUid={user.uid}
              onNotify={notify}
              initialSubTab={featuredMenuInitialSubTab}
            />
          </div>
        )}

        {/* ================= RECEIPT HISTORY ================= */}
        {activeTab === 'receipts' && (
          <AdminReceiptHistory
            receipts={receipts}
            orders={orders}
            busyOrderId={busyReceiptOrderId}
            onPreviewReceipt={handlePreviewHistoricalReceipt}
            onReprintReceipt={handleReprintHistoricalReceipt}
            onDownloadReceiptPdf={handleDownloadHistoricalReceiptPdf}
            onGenerateReceiptForOrder={(order) => handleOpenOrderReceipt(order, false)}
          />
        )}

        {/* ================= HOMEPAGE ADS SLIDESHOW MANAGER ================= */}
        {activeTab === 'ads' && (
          <AdminAdsManager onNotify={notify} onRefreshCatalog={onRefreshCatalog} />
        )}

        {/* ================= BAILEN 14-BARANGAY DELIVERY AREA MANAGEMENT ================= */}
        {activeTab === 'areas' && (
          <div className="space-y-6">
            <AdminDeliveryCoveragePanel
              adminUid={user?.uid || ''}
              orders={orders}
              notify={(message, type = 'success') =>
                notify(message, type === 'error' ? 'error' : 'success')
              }
            />

            <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-zinc-100">
                <div>
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                    Coverage Availability Only
                  </p>
                  <h2 className="font-display text-xl font-bold text-zinc-900 mt-0.5">
                    Official 14 Bailen Barangays
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    {BAILEN_MUNICIPALITY}, {BAILEN_PROVINCE} · Activate or deactivate service per barangay. All delivery fees are calculated automatically by actual road distance in kilometers using the pricing panel above.
                  </p>
                </div>
                <span className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-xs font-bold">
                  {activeBailenAreasCount} / 14 Active
                </span>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {bailenAreaRows.map(({ barangayId, barangay, area, orderCount }, idx) => {
                  const isActive = Boolean(area?.isActive);
                  const isBusyRow = busyId === barangayId || Boolean(area && busyId === area.id);

                  return (
                    <div
                      key={barangayId}
                      className="p-4 rounded-xl border border-zinc-200 bg-zinc-50/40 flex items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-num text-xs font-bold text-zinc-400">
                            {idx + 1}.
                          </span>
                          <p className="text-sm font-bold text-zinc-900 truncate">
                            Brgy. {formatBailenBarangayDisplay(barangay)}
                          </p>
                          <span
                            className={`text-[10px] font-bold px-2 py-0.5 rounded-md border ${
                              isActive
                                ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                                : 'bg-red-50 text-[#991B1B] border-red-200'
                            }`}
                          >
                            {isActive ? 'Active' : 'Unavailable'}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-500 pl-5">
                          Road-distance pricing · Orders:{' '}
                          <strong className="font-mono-num text-zinc-800">{orderCount}</strong>
                        </p>
                      </div>

                      <button
                        type="button"
                        disabled={isBusyRow}
                        onClick={() => void toggleAreaActive(barangayId, barangay, area)}
                        className={`shrink-0 min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 ${
                          isActive
                            ? 'border-amber-200 bg-amber-50 text-amber-900 hover:bg-amber-100'
                            : 'border-emerald-200 bg-emerald-700 text-white hover:bg-emerald-800'
                        }`}
                      >
                        {isBusyRow ? 'Updating...' : isActive ? 'Deactivate' : 'Activate'}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>
          </div>
        )}

        {/* ================= RIDER MANAGEMENT ================= */}
        {activeTab === 'riders' && user && (
          <AdminRiderManagementPanel
            riders={riders}
            orders={orders}
            codCollections={codCollections}
            adminUid={user.uid}
            onNotify={notify}
            onRefreshAdmin={() => refreshAdminData(true)}
          />
        )}

        {/* ================= MENU CATALOG MANAGER ================= */}
        {activeTab === 'menu' && (
          <div className="space-y-6">
            {/* Header & Compact KPI Strip */}
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h1 className="font-display text-2xl font-bold text-zinc-900">
                  Official Menu &amp; Featured Dishes
                </h1>
                <p className="text-sm text-zinc-500 mt-0.5">
                  Manage official Bailen Food Hub dishes, control publishing &amp; availability, and curate admin Featured Dishes independently of seller slots.
                </p>
              </div>
              {editingMenu && (
                <button
                  type="button"
                  onClick={resetMenuForm}
                  className="min-h-[40px] px-4 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 self-start sm:self-auto"
                >
                  + Create New Dish
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs font-medium text-zinc-500">Official Dishes</p>
                <p className="font-mono-num text-2xl font-bold text-zinc-900 mt-1">
                  {adminMenuStats.total}
                </p>
                <p className="text-[11px] text-zinc-500 mt-0.5">Admin-owned catalog</p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs font-medium text-zinc-500">Published</p>
                <p className="font-mono-num text-2xl font-bold text-emerald-700 mt-1">
                  {adminMenuStats.published}
                </p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {adminMenuStats.unpublished} draft{adminMenuStats.unpublished === 1 ? '' : 's'} hidden
                </p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs font-medium text-zinc-500">Available</p>
                <p className="font-mono-num text-2xl font-bold text-zinc-900 mt-1">
                  {adminMenuStats.available}
                </p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {adminMenuStats.unavailable} unavailable
                </p>
              </div>
              <div className="bg-white border border-zinc-200 rounded-2xl p-4">
                <p className="text-xs font-medium text-zinc-500">Featured Dishes</p>
                <p className="font-mono-num text-2xl font-bold text-[#991B1B] mt-1">
                  {adminMenuStats.featured}
                </p>
                <p className="text-[11px] text-zinc-500 mt-0.5">
                  {adminMenuStats.featuredLive} live on Customer App
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* LEFT: Add / Edit Official Dish Form + Categories */}
              <section
                ref={menuFormRef}
                className="lg:col-span-5 bg-white border border-zinc-200 rounded-2xl p-6 space-y-5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h2 className="font-display text-xl font-bold text-zinc-900">
                      {editingMenu ? 'Edit Official Dish' : 'Add Official Dish'}
                    </h2>
                    <p className="text-xs text-zinc-500 mt-1">
                      Official dishes belong exclusively to Bailen Food Hub and sync in real time to customers.
                    </p>
                  </div>
                  {editingMenu && (
                    <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-800 shrink-0">
                      Editing
                    </span>
                  )}
                </div>

                {menuItems.length === 0 && (
                  <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-2.5">
                    <p className="text-xs font-semibold text-amber-950">
                      Quick Start: Publish Bailen Food Hub Signature Menu
                    </p>
                    <p className="text-xs text-amber-800">
                      Loads 8 authentic Bukhari, Biryani, Kabsa, Mandi, and Sides dishes with photography into the official menu. You can edit prices, visibility, or featured placement anytime.
                    </p>
                    <button
                      type="button"
                      disabled={seedingMenu}
                      onClick={handleLoadSignatureMenu}
                      className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-amber-900 text-white text-xs font-bold hover:bg-amber-950 disabled:opacity-50"
                    >
                      {seedingMenu
                        ? 'Publishing Signature Menu...'
                        : 'Publish Signature Menu (8 Dishes)'}
                    </button>
                  </div>
                )}

                <form onSubmit={handleSaveMenuItem} className="space-y-4">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">Dish Name *</span>
                    <input
                      required
                      minLength={2}
                      maxLength={FIELD_LIMITS.menuName}
                      placeholder="Signature Chicken Bukhari"
                      value={menuForm.name}
                      onChange={(e) => setMenuForm((f) => ({ ...f, name: e.target.value }))}
                      className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700">Category *</span>
                      <select
                        value={menuForm.category}
                        onChange={(e) =>
                          setMenuForm((f) => ({ ...f, category: e.target.value as MenuCategory }))
                        }
                        className="w-full min-h-[44px] px-3 py-2.5 rounded-xl border border-zinc-200 bg-white text-sm focus:outline-none focus:border-[#991B1B]"
                      >
                        {Array.from(
                          new Set([...categoryOptions, menuForm.category].filter(Boolean))
                        ).map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700">Price (PHP) *</span>
                      <input
                        required
                        type="number"
                        min={1}
                        max={100000}
                        step="0.01"
                        placeholder="265"
                        value={menuForm.price}
                        onChange={(e) => setMenuForm((f) => ({ ...f, price: e.target.value }))}
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono-num focus:outline-none focus:border-[#991B1B]"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700">Serving Size *</span>
                      <input
                        required
                        maxLength={FIELD_LIMITS.servingSize}
                        placeholder="Good for 1"
                        value={menuForm.servingSize}
                        onChange={(e) => setMenuForm((f) => ({ ...f, servingSize: e.target.value }))}
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                      />
                    </label>

                    <label className="block space-y-1">
                      <span className="text-xs font-medium text-zinc-700">Menu Order</span>
                      <input
                        type="number"
                        min={0}
                        max={10000}
                        step="1"
                        placeholder="10"
                        value={menuForm.sortOrder}
                        onChange={(e) => setMenuForm((f) => ({ ...f, sortOrder: e.target.value }))}
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm font-mono-num focus:outline-none focus:border-[#991B1B]"
                      />
                    </label>
                  </div>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">Description *</span>
                    <textarea
                      required
                      rows={3}
                      minLength={4}
                      maxLength={FIELD_LIMITS.menuDescription}
                      placeholder="Describe spices, rice, and accompaniments..."
                      value={menuForm.description}
                      onChange={(e) => setMenuForm((f) => ({ ...f, description: e.target.value }))}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                    />
                  </label>

                  {/* Dish Photo Upload & Presets */}
                  <div className="space-y-2.5">
                    <span className="text-xs font-medium text-zinc-700 block">Dish Image</span>

                    <input
                      ref={dishPhotoInputRef}
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      onChange={handleDishPhotoSelected}
                      className="hidden"
                    />

                    <button
                      type="button"
                      disabled={uploadingDishPhoto}
                      onClick={() => dishPhotoInputRef.current?.click()}
                      className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-dashed border-zinc-300 hover:border-[#991B1B] bg-zinc-50 hover:bg-red-50/40 text-xs font-semibold text-zinc-700 flex items-center justify-center gap-2 transition-colors disabled:opacity-60"
                    >
                      {uploadingDishPhoto ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-[#991B1B]" />
                          <span>Uploading dish image...</span>
                        </>
                      ) : (
                        <>
                          <Upload className="w-4 h-4 text-[#991B1B]" />
                          <span>Upload / Change Dish Image (JPG, PNG, WebP)</span>
                        </>
                      )}
                    </button>

                    {menuForm.imageUrl && (
                      <div className="rounded-xl overflow-hidden border border-zinc-200 bg-zinc-50 p-2 flex items-center gap-3">
                        <FoodImage
                          src={menuForm.imageUrl}
                          alt={menuForm.name || 'Dish preview'}
                          aspectClass="w-16 h-16 rounded-lg shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-zinc-800">Selected Dish Photo</p>
                          <p className="text-[11px] text-zinc-500 truncate">
                            {menuForm.imageUrl.startsWith('fsmedia://')
                              ? 'Uploaded to shared cloud photo library'
                              : menuForm.imageUrl}
                          </p>
                        </div>
                      </div>
                    )}

                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-zinc-500">
                        Or choose a kitchen photo preset
                      </span>
                      <select
                        value={
                          IMAGE_PRESETS.some((p) => p.url === menuForm.imageUrl)
                            ? menuForm.imageUrl
                            : ''
                        }
                        onChange={(e) => {
                          if (e.target.value) {
                            setMenuForm((f) => ({ ...f, imageUrl: e.target.value }));
                          }
                        }}
                        className="w-full min-h-[40px] px-3 py-2 rounded-xl border border-zinc-200 bg-white text-xs text-zinc-700 focus:outline-none focus:border-[#991B1B]"
                      >
                        <option value="">Custom uploaded photo / URL</option>
                        {IMAGE_PRESETS.map((p) => (
                          <option key={p.url} value={p.url}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>

                  {/* Publishing & Availability Controls */}
                  <div className="rounded-xl border border-zinc-200 bg-zinc-50/70 p-3.5 space-y-3">
                    <p className="text-xs font-bold text-zinc-800">
                      Publishing &amp; Availability
                    </p>
                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={menuForm.isPublished}
                        onChange={(e) =>
                          setMenuForm((f) => ({ ...f, isPublished: e.target.checked }))
                        }
                        className="mt-0.5 w-4 h-4 accent-[#991B1B]"
                      />
                      <span className="text-xs text-zinc-700 leading-snug">
                        <strong className="text-zinc-900">Publish Dish</strong> — Make visible in
                        the Customer App. Uncheck to save as an unpublished draft.
                      </span>
                    </label>

                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={menuForm.isAvailable}
                        onChange={(e) =>
                          setMenuForm((f) => ({ ...f, isAvailable: e.target.checked }))
                        }
                        className="mt-0.5 w-4 h-4 accent-[#991B1B]"
                      />
                      <span className="text-xs text-zinc-700 leading-snug">
                        <strong className="text-zinc-900">Available for Ordering</strong> — Uncheck
                        to mark Unavailable and hide from customer ordering.
                      </span>
                    </label>
                  </div>

                  {/* Featured Dishes Controls */}
                  <div className="rounded-xl border border-zinc-200 bg-white p-3.5 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Star className="w-4 h-4 text-[#991B1B]" />
                        <p className="text-xs font-bold text-zinc-900">Featured Dishes Placement</p>
                      </div>
                      <span className="text-[11px] font-medium text-zinc-500">Admin Official</span>
                    </div>

                    <label className="flex items-start gap-2.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={menuForm.isFeatured}
                        onChange={(e) =>
                          setMenuForm((f) => ({
                            ...f,
                            isFeatured: e.target.checked,
                            featuredVisible: e.target.checked ? f.featuredVisible : true,
                          }))
                        }
                        className="mt-0.5 w-4 h-4 accent-[#991B1B]"
                      />
                      <span className="text-xs text-zinc-700 leading-snug">
                        <strong className="text-zinc-900">Add to Featured Dishes</strong> — Showcase
                        this official dish in the Customer Featured Menu without using seller slots
                        or wallet payments.
                      </span>
                    </label>

                    {menuForm.isFeatured && (
                      <div className="pt-2.5 border-t border-zinc-100 space-y-3 pl-1">
                        <label className="flex items-center gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={menuForm.featuredVisible}
                            onChange={(e) =>
                              setMenuForm((f) => ({ ...f, featuredVisible: e.target.checked }))
                            }
                            className="w-4 h-4 accent-[#991B1B]"
                          />
                          <span className="text-xs text-zinc-700">
                            Visible in Customer Featured Dishes
                          </span>
                        </label>

                        <label className="block space-y-1">
                          <span className="text-[11px] font-medium text-zinc-600">
                            Featured Display Order (lower number shows first)
                          </span>
                          <input
                            type="number"
                            min={0}
                            max={10000}
                            step="1"
                            value={menuForm.featuredSortOrder}
                            onChange={(e) =>
                              setMenuForm((f) => ({ ...f, featuredSortOrder: e.target.value }))
                            }
                            className="w-36 min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-200 text-xs font-mono-num focus:outline-none focus:border-[#991B1B]"
                          />
                        </label>
                      </div>
                    )}
                  </div>

                  <ProductCustomizationEditor
                    enabled={menuForm.customizationEnabled}
                    groups={menuForm.customizationGroups}
                    onEnabledChange={(enabled) =>
                      setMenuForm((f) => ({ ...f, customizationEnabled: enabled }))
                    }
                    onGroupsChange={(groups) =>
                      setMenuForm((f) => ({ ...f, customizationGroups: groups }))
                    }
                  />

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={Boolean(busyId) || uploadingDishPhoto}
                      className="flex-1 min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] flex items-center justify-center gap-1.5 disabled:opacity-50"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{editingMenu ? 'Save Dish Changes' : 'Add Official Dish'}</span>
                    </button>
                    {editingMenu && (
                      <button
                        type="button"
                        onClick={resetMenuForm}
                        className="min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-200 text-sm font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </form>

                {/* Dynamic Menu Categories Manager */}
                <div className="pt-5 border-t border-zinc-200 space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Tag className="w-4 h-4 text-[#991B1B]" />
                      <h3 className="text-sm font-bold text-zinc-900">Menu Categories</h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setFeaturedMenuInitialSubTab('categories');
                        setActiveTab('featured_menu');
                      }}
                      className="text-[11px] font-semibold text-[#991B1B] hover:underline"
                    >
                      Advanced Manager →
                    </button>
                  </div>
                  <p className="text-[11px] text-zinc-500">
                    Quick-add categories or open Featured Menu Category Management to reorder,
                    edit, hide/show, upload icons, and reassign dishes.
                  </p>
                  <form onSubmit={handleAddCategory} className="flex items-center gap-2">
                    <input
                      type="text"
                      minLength={2}
                      maxLength={40}
                      placeholder="e.g., Grilled Specialties"
                      value={newCategoryName}
                      onChange={(e) => setNewCategoryName(e.target.value)}
                      className="flex-1 min-h-[40px] px-3 py-2 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
                    />
                    <button
                      type="submit"
                      disabled={savingCategory || newCategoryName.trim().length < 2}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 disabled:opacity-50"
                    >
                      {savingCategory ? 'Adding...' : 'Add'}
                    </button>
                  </form>
                  <div className="flex flex-wrap gap-1.5">
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
                      All (Permanent)
                    </span>
                    {categories.map((cat) => (
                      <span
                        key={cat.id}
                        className={`inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-lg border text-xs font-medium ${
                          cat.isActive
                            ? 'bg-zinc-100 border-zinc-200 text-zinc-800'
                            : 'bg-zinc-50 border-zinc-200/70 text-zinc-400'
                        }`}
                      >
                        <span>
                          {cat.name}
                          {!cat.isActive ? ' (Hidden)' : ''}
                        </span>
                        <button
                          type="button"
                          disabled={busyId === cat.id}
                          onClick={() => handleDeleteCategory(cat)}
                          aria-label={`Remove ${cat.name} category`}
                          className="p-0.5 rounded text-zinc-400 hover:text-[#991B1B] hover:bg-white"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </span>
                    ))}
                  </div>
                </div>
              </section>

              {/* RIGHT: Featured Dishes Organizer + All Official Dishes */}
              <div className="lg:col-span-7 space-y-6">
                {/* Admin Featured Dishes Display Order & Visibility Panel */}
                <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-2">
                        <Star className="w-4 h-4 text-[#991B1B] fill-[#991B1B]" />
                        <h2 className="font-display text-lg font-bold text-zinc-900">
                          Admin Featured Dishes ({adminFeaturedDishes.length})
                        </h2>
                      </div>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Arrange display order, show or hide featured dishes, or remove them from Featured Dishes without deleting the dish.
                      </p>
                    </div>
                  </div>

                  {adminFeaturedDishes.length === 0 ? (
                    <div className="rounded-xl border border-dashed border-zinc-200 bg-zinc-50/70 p-5 text-center space-y-1">
                      <p className="text-sm font-semibold text-zinc-800">
                        No official dishes featured yet
                      </p>
                      <p className="text-xs text-zinc-500">
                        Check &ldquo;Add to Featured Dishes&rdquo; when creating a dish or click the Feature button on any dish below.
                      </p>
                    </div>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {adminFeaturedDishes.map((item, idx) => {
                        const isPub = item.isPublished !== false;
                        const isFeatVis = item.featuredVisible !== false;
                        const isLiveNow = isPub && item.isAvailable && isFeatVis;
                        return (
                          <div
                            key={item.id}
                            className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-3 min-w-0">
                              <div className="flex flex-col items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={idx === 0 || busyId === item.id}
                                  onClick={() => moveFeaturedDish(item.id, 'up')}
                                  aria-label={`Move ${item.name} up`}
                                  className="w-7 h-6 rounded border border-zinc-200 bg-white flex items-center justify-center text-zinc-600 hover:bg-zinc-50 disabled:opacity-30"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <span className="font-mono-num text-[10px] font-bold text-zinc-500">
                                  #{idx + 1}
                                </span>
                                <button
                                  type="button"
                                  disabled={
                                    idx === adminFeaturedDishes.length - 1 || busyId === item.id
                                  }
                                  onClick={() => moveFeaturedDish(item.id, 'down')}
                                  aria-label={`Move ${item.name} down`}
                                  className="w-7 h-6 rounded border border-zinc-200 bg-white flex items-center justify-center text-zinc-600 hover:bg-zinc-50 disabled:opacity-30"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <FoodImage
                                src={item.imageUrl}
                                alt={item.name}
                                aspectClass="w-12 h-12 rounded-xl shrink-0"
                              />

                              <div className="min-w-0">
                                <p className="text-sm font-bold text-zinc-900 truncate">
                                  {item.name}
                                </p>
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500 mt-0.5">
                                  <span>{item.category}</span>
                                  <span>·</span>
                                  <span className="font-mono-num font-semibold text-zinc-900">
                                    {formatPHP(item.price)}
                                  </span>
                                  <span>·</span>
                                  <span
                                    className={
                                      isLiveNow
                                        ? 'text-emerald-700 font-semibold'
                                        : 'text-amber-700 font-semibold'
                                    }
                                  >
                                    {isLiveNow
                                      ? 'Live in Featured Menu'
                                      : !isPub
                                        ? 'Draft — Publish to show'
                                        : !item.isAvailable
                                          ? 'Unavailable — Restock to show'
                                          : 'Hidden from Featured'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0 pl-10 sm:pl-0">
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => toggleFeaturedVisibility(item)}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5 disabled:opacity-50"
                              >
                                {isFeatVis ? (
                                  <>
                                    <EyeOff className="w-3.5 h-3.5 text-zinc-500" />
                                    <span>Hide</span>
                                  </>
                                ) : (
                                  <>
                                    <Eye className="w-3.5 h-3.5 text-emerald-700" />
                                    <span>Show</span>
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                onClick={() => toggleMenuFeatured(item)}
                                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-[#991B1B] hover:bg-red-50 disabled:opacity-50"
                              >
                                Remove
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>

                {/* All Official Dishes List & Filters */}
                <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-lg font-bold text-zinc-900">
                        All Official Dishes ({filteredAdminMenuItems.length}
                        {filteredAdminMenuItems.length !== menuItems.length
                          ? ` of ${menuItems.length}`
                          : ''}
                        )
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Customers only see dishes that are both Published and Available.
                      </p>
                    </div>
                  </div>

                  {/* Search & Filter Controls */}
                  {menuItems.length > 0 && (
                    <div className="space-y-3">
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <div className="relative flex-1">
                          <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="search"
                            value={menuSearch}
                            onChange={(e) => setMenuSearch(e.target.value)}
                            placeholder="Search official dishes by name or category..."
                            className="w-full min-h-[40px] pl-9 pr-3 py-2 rounded-xl border border-zinc-200 text-xs text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:border-[#991B1B]"
                          />
                        </div>
                        <select
                          value={menuCategoryFilter}
                          onChange={(e) => setMenuCategoryFilter(e.target.value)}
                          aria-label="Filter official dishes by category"
                          className="min-h-[40px] px-3 py-2 rounded-xl border border-zinc-200 bg-white text-xs font-medium text-zinc-700 focus:outline-none focus:border-[#991B1B]"
                        >
                          <option value="All">All Categories</option>
                          {Array.from(
                            new Set([...categoryOptions, ...menuItems.map((m) => m.category)])
                          ).map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                        {(
                          [
                            ['all', `All (${adminMenuStats.total})`],
                            ['published', `Published (${adminMenuStats.published})`],
                            ['unpublished', `Drafts (${adminMenuStats.unpublished})`],
                            ['featured', `Featured (${adminMenuStats.featured})`],
                            ['unavailable', `Unavailable (${adminMenuStats.unavailable})`],
                          ] as const
                        ).map(([key, label]) => (
                          <button
                            key={key}
                            type="button"
                            onClick={() => setMenuStatusFilter(key)}
                            className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                              menuStatusFilter === key
                                ? 'bg-[#141416] text-white'
                                : 'bg-zinc-100 text-zinc-600 hover:bg-zinc-200/70'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {menuItems.length === 0 ? (
                    <p className="text-sm text-zinc-500 py-8 text-center">
                      No official dishes added yet. Use the form on the left or load the signature menu to get started.
                    </p>
                  ) : filteredAdminMenuItems.length === 0 ? (
                    <div className="py-8 text-center space-y-2">
                      <p className="text-sm font-medium text-zinc-700">
                        No official dishes match your current filters.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setMenuSearch('');
                          setMenuCategoryFilter('All');
                          setMenuStatusFilter('all');
                        }}
                        className="min-h-[36px] px-3.5 py-1.5 rounded-lg border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        Clear Filters
                      </button>
                    </div>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {filteredAdminMenuItems.map((item) => {
                        const isPub = item.isPublished !== false;
                        const isFeatVis = item.featuredVisible !== false;
                        const activeGroups = getActiveCustomizationGroups(item);
                        const confirmingDelete = confirmDeleteMenuId === item.id;

                        return (
                          <div key={item.id} className="py-4 space-y-3">
                            <div className="flex items-start justify-between gap-3">
                              <div className="flex items-start gap-3 min-w-0">
                                <FoodImage
                                  src={item.imageUrl}
                                  alt={item.name}
                                  aspectClass="w-16 h-16 rounded-xl shrink-0"
                                  className={
                                    !item.isAvailable || !isPub
                                      ? 'opacity-70 grayscale-[30%]'
                                      : ''
                                  }
                                />
                                <div className="min-w-0 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <p className="text-sm font-bold text-zinc-900 truncate">
                                      {item.name}
                                    </p>
                                    {item.isFeatured && (
                                      <span
                                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider border ${
                                          isFeatVis
                                            ? 'bg-red-50 text-[#991B1B] border-red-200'
                                            : 'bg-zinc-100 text-zinc-600 border-zinc-200'
                                        }`}
                                      >
                                        <Star className="w-2.5 h-2.5 fill-current" />
                                        {isFeatVis ? 'Featured' : 'Featured · Hidden'}
                                      </span>
                                    )}
                                  </div>

                                  <p className="text-xs text-zinc-500 line-clamp-1">
                                    {item.description}
                                  </p>

                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                                    <span>
                                      {getDishDisplayCategoryName(item, categories) || item.category}
                                    </span>
                                    <span>·</span>
                                    <span className="font-mono-num font-semibold text-zinc-900">
                                      {formatPHP(item.price)}
                                    </span>
                                    <span>·</span>
                                    <span>{item.servingSize}</span>
                                    <span>·</span>
                                    <span
                                      className={
                                        isPub
                                          ? 'text-emerald-700 font-semibold'
                                          : 'text-amber-700 font-semibold'
                                      }
                                    >
                                      {isPub ? 'Published' : 'Unpublished Draft'}
                                    </span>
                                    <span>·</span>
                                    <span
                                      className={
                                        item.isAvailable
                                          ? 'text-emerald-700 font-medium'
                                          : 'text-[#991B1B] font-medium'
                                      }
                                    >
                                      {item.isAvailable ? 'Available' : 'Unavailable'}
                                    </span>
                                    {activeGroups.length > 0 && (
                                      <span className="text-amber-700 font-semibold">
                                        · {activeGroups.length} add-on group
                                        {activeGroups.length === 1 ? '' : 's'}
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </div>

                            {/* Organized Action Bar */}
                            <div className="flex flex-wrap items-center justify-between gap-2 pl-0 sm:pl-[76px]">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={busyId === item.id}
                                  onClick={() => toggleMenuFeatured(item)}
                                  className={`min-h-[34px] px-2.5 py-1 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                                    item.isFeatured
                                      ? 'border-red-200 bg-red-50 text-[#991B1B] hover:bg-red-100/70'
                                      : 'border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50'
                                  }`}
                                >
                                  <Star
                                    className={`w-3.5 h-3.5 ${
                                      item.isFeatured ? 'fill-current' : ''
                                    }`}
                                  />
                                  <span>
                                    {item.isFeatured ? 'Remove Featured' : 'Add to Featured'}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={busyId === item.id}
                                  onClick={() => toggleMenuPublish(item)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5 disabled:opacity-50"
                                >
                                  <Globe className="w-3.5 h-3.5 text-zinc-500" />
                                  <span>{isPub ? 'Unpublish' : 'Publish'}</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={busyId === item.id}
                                  onClick={() => toggleMenuAvailability(item)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
                                >
                                  {item.isAvailable ? 'Mark Unavailable' : 'Set Available'}
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => startEditMenuItem(item)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Edit</span>
                                </button>

                                {confirmingDelete ? (
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      disabled={busyId === item.id}
                                      onClick={() => deleteMenuItem(item)}
                                      className="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] disabled:opacity-50"
                                    >
                                      Confirm Delete
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteMenuId(null)}
                                      className="min-h-[34px] px-2 py-1 rounded-lg border border-zinc-200 bg-white text-xs font-medium text-zinc-600 hover:bg-zinc-50"
                                    >
                                      Cancel
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    type="button"
                                    aria-label={`Delete ${item.name}`}
                                    onClick={() => setConfirmDeleteMenuId(item.id)}
                                    className="min-w-[34px] min-h-[34px] rounded-lg border border-zinc-200 bg-white flex items-center justify-center text-zinc-500 hover:text-[#991B1B] hover:border-red-200"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              </div>
            </div>
          </div>
        )}

        {/* ================= DAILY / WEEKLY / MONTHLY REPORTS ================= */}
        {activeTab === 'reports' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-bold text-zinc-900">
                  Sales & COD Collection Reports
                </h1>
                <p className="text-sm text-zinc-500 mt-0.5">
                  Reconcile delivered orders with collected cash versus uncollected rider remittances.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1 p-1 bg-zinc-200/70 rounded-xl">
                  {(
                    [
                      ['daily', 'Daily'],
                      ['weekly', 'Weekly'],
                      ['monthly', 'Monthly'],
                    ] as const
                  ).map(([period, label]) => (
                    <button
                      key={period}
                      type="button"
                      onClick={() => setReportPeriod(period)}
                      className={`min-h-[36px] px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        reportPeriod === period
                          ? 'bg-white text-zinc-900 shadow-sm'
                          : 'text-zinc-600 hover:text-zinc-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={handleDownloadCsv}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <Download className="w-4 h-4" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Report Totals */}
            <section className="grid grid-cols-2 md:grid-cols-5 gap-3">
              <KpiCard label="Total Orders" value={String(reportData.totalOrders)} />
              <KpiCard label="Gross Sales" value={formatPHP(reportData.grossSales)} mono />
              <KpiCard
                label="Delivery Fees"
                value={formatPHP(reportData.deliveryFeesTotal)}
                mono
              />
              <KpiCard
                label="Delivered COD Collected"
                value={formatPHP(reportData.codCollectedTotal)}
                mono
                tone="emerald"
              />
              <KpiCard
                label="Delivered Uncollected COD"
                value={formatPHP(reportData.codUncollectedDeliveredTotal)}
                mono
                tone={reportData.codUncollectedDeliveredTotal > 0 ? 'amber' : 'default'}
              />
            </section>

            {/* Separated Table 1: Delivered Orders with Uncollected COD */}
            <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    Delivered Orders — Uncollected COD Payments (
                    {reportData.deliveredUncollected.length})
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Orders marked delivered that have not yet been confirmed as COD collected.
                  </p>
                </div>
                <span className="font-mono-num text-sm font-bold text-amber-700">
                  {formatPHP(reportData.codUncollectedDeliveredTotal)}
                </span>
              </div>

              {reportData.deliveredUncollected.length === 0 ? (
                <p className="text-sm text-zinc-500 py-4">
                  Zero uncollected delivered orders for this period.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-zinc-200 text-zinc-500">
                      <tr>
                        <th className="py-2.5 pr-4 font-semibold">Order #</th>
                        <th className="py-2.5 pr-4 font-semibold">Date</th>
                        <th className="py-2.5 pr-4 font-semibold">Customer</th>
                        <th className="py-2.5 pr-4 font-semibold">Rider</th>
                        <th className="py-2.5 pr-4 font-semibold text-right">Amount Due</th>
                        <th className="py-2.5 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {reportData.deliveredUncollected.map((order) => (
                        <tr key={order.id}>
                          <td className="py-3 pr-4 font-mono-num font-bold text-zinc-900">
                            {order.orderNumber}
                          </td>
                          <td className="py-3 pr-4 text-zinc-600">
                            {formatDateTime(order.createdAt)}
                          </td>
                          <td className="py-3 pr-4 text-zinc-800">
                            {order.deliveryAddress.fullName}
                          </td>
                          <td className="py-3 pr-4 text-zinc-700">
                            {order.riderName || 'Unassigned'}
                          </td>
                          <td className="py-3 pr-4 text-right font-mono-num font-bold text-amber-800">
                            {formatPHP(order.totalAmount)}
                          </td>
                          <td className="py-3 text-right">
                            <button
                              type="button"
                              disabled={busyId === order.id}
                              onClick={() => adminMarkCodCollected(order)}
                              className="px-3 py-1.5 rounded-lg bg-emerald-700 text-white font-semibold hover:bg-emerald-800"
                            >
                              Mark Collected
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Separated Table 2: Delivered Orders with Collected COD */}
            <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-base font-bold text-zinc-900">
                    Delivered Orders — Collected COD Payments (
                    {reportData.deliveredCollected.length})
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Completed deliveries with verified Cash on Delivery collection.
                  </p>
                </div>
                <span className="font-mono-num text-sm font-bold text-emerald-700">
                  {formatPHP(reportData.codCollectedTotal)}
                </span>
              </div>

              {reportData.deliveredCollected.length === 0 ? (
                <p className="text-sm text-zinc-500 py-4">
                  No collected COD deliveries recorded in this period yet.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-zinc-200 text-zinc-500">
                      <tr>
                        <th className="py-2.5 pr-4 font-semibold">Order #</th>
                        <th className="py-2.5 pr-4 font-semibold">Order Date</th>
                        <th className="py-2.5 pr-4 font-semibold">Customer</th>
                        <th className="py-2.5 pr-4 font-semibold">Rider</th>
                        <th className="py-2.5 pr-4 font-semibold">Collected At</th>
                        <th className="py-2.5 font-semibold text-right">COD Collected</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-100">
                      {reportData.deliveredCollected.map((order) => (
                        <tr key={order.id}>
                          <td className="py-3 pr-4 font-mono-num font-bold text-zinc-900">
                            {order.orderNumber}
                          </td>
                          <td className="py-3 pr-4 text-zinc-600">
                            {formatDateTime(order.createdAt)}
                          </td>
                          <td className="py-3 pr-4 text-zinc-800">
                            {order.deliveryAddress.fullName}
                          </td>
                          <td className="py-3 pr-4 text-zinc-700">
                            {order.riderName || 'Unassigned'}
                          </td>
                          <td className="py-3 pr-4 font-mono-num text-zinc-600">
                            {formatDateTime(order.codCollectedAtMs)}
                          </td>
                          <td className="py-3 text-right font-mono-num font-bold text-emerald-700">
                            {formatPHP(order.totalAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        )}

        {/* ================= ANDROID AUTO-UPDATES & CAPACITOR PACKAGING ================= */}
        {activeTab === 'android' && (
          <div className="space-y-6">
            {user && <AdminAppReleasesPanel adminUid={user.uid} onNotify={notify} />}

            <section className="max-w-4xl bg-white border border-zinc-200 rounded-2xl p-6 space-y-5">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-[#141416] text-amber-400 flex items-center justify-center shrink-0">
                <Smartphone className="w-5 h-5" />
              </div>
              <div>
                <h1 className="font-display text-2xl font-bold text-zinc-900">
                  Android Studio & Capacitor APK Packaging
                </h1>
                <p className="text-sm text-zinc-600 mt-1">
                  This web application is pre-configured with Capacitor (<code className="font-mono text-xs bg-zinc-100 px-1.5 py-0.5 rounded">capacitor.config.ts</code>) and native Android hardware back-button support (<code className="font-mono text-xs bg-zinc-100 px-1.5 py-0.5 rounded">@capacitor/app</code>). Note: An APK binary is not compiled inside the browser preview — build the signed APK locally using Android Studio.
                </p>
              </div>
            </div>

            <div className="space-y-3 text-sm text-zinc-700">
              <p className="font-bold text-zinc-900">Step-by-Step Android APK Build Commands</p>
              <pre className="bg-[#141416] text-zinc-100 rounded-xl p-4 text-xs font-mono overflow-x-auto leading-relaxed">
{`# 1. Install dependencies & Android platform package
npm install
npm install @capacitor/android

# 2. Build production web bundle (outputs to dist/)
npm run build

# 3. Generate native Android Studio project (first time only)
npx cap add android

# 4. Sync built web assets and plugins to Android project
npx cap sync android

# 5. Open project in Android Studio to generate Debug or Signed Release APK
npx cap open android

# Optional CLI Debug APK build (requires Android SDK & JDK 17+)
cd android && ./gradlew assembleDebug`}
              </pre>
              <p className="text-xs text-zinc-500 leading-relaxed">
                Full instructions including Firebase authorized domains, release keystore signing, and Play Store AAB packaging are also saved in <code className="font-mono bg-zinc-100 px-1 py-0.5 rounded">ANDROID_BUILD_GUIDE.md</code> in the project root.
              </p>
            </div>
          </section>
          </div>
        )}

        {/* ================= CUSTOMER MESSAGES, PROMOTIONS & NOTIFICATIONS ================= */}
        {(activeTab === 'messages' ||
          activeTab === 'promotions' ||
          activeTab === 'notifications') &&
          user && (
            <AdminCommunicationsHub
              mode={activeTab}
              adminUid={user.uid}
              conversations={conversations}
              sellerConversations={sellerConversations}
              supportTickets={supportTickets}
              promotions={promotions}
              adminNotifications={adminNotifications}
              adminDeviceCount={adminFcmTokens.length}
              externalSelectedCustomerId={externalSelectedCustomerId}
              externalMessagesSubTab={externalMessagesSubTab}
              externalSelectedSellerStoreId={externalSelectedSellerStoreId}
              externalSelectedTicketId={externalSelectedTicketId}
              onClearExternalSelectedCustomer={() => setExternalSelectedCustomerId(null)}
              onClearExternalSellerDeepLink={() => {
                setExternalMessagesSubTab(null);
                setExternalSelectedSellerStoreId(null);
                setExternalSelectedTicketId(null);
              }}
              onOpenOrder={handleOpenOrderFromNotification}
              onOpenConversation={handleOpenConversationFromNotification}
              onOpenStoreApplication={handleOpenStoreApplicationFromNotification}
              onOpenWithdrawalRequest={handleOpenWithdrawalFromNotification}
              onOpenCashInRequest={handleOpenCashInFromNotification}
              onOpenSellerConversation={handleOpenSellerConversationFromNotification}
              onOpenSupportTicket={handleOpenSupportTicketFromNotification}
              onOpenGovernance={() => setActiveTab('seller_governance')}
              onNotify={notify}
            />
          )}

        {/* ================= PROMO CODE MANAGEMENT ================= */}
        {activeTab === 'promo_codes' && user && (
          <AdminPromoManagementPanel
            adminUid={user.uid}
            flagshipMenuItems={menuItems}
            onNotify={(title, message, type) =>
              notify(`${title}: ${message}`, type === 'error' ? 'error' : 'success')
            }
          />
        )}
        {/* ================= PRE-LAUNCH DATABASE CLEANUP ================= */}
        {activeTab === 'pre_launch_cleanup' && user && (
          <AdminPreLaunchCleanupPanel
            adminEmail={user.email || ''}
            launchMode={launchMode}
            onRequestSwitchToPreLaunch={() => setPendingLaunchMode('pre_launch')}
            onRequestSwitchToOfficialLaunch={() => setPendingLaunchMode('official_launch')}
            onNotify={(msg) => notify(msg)}
          />
        )}
      </main>

      {/* Order Details Inspection Modal */}
      {detailOrder && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto bg-white rounded-2xl p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-zinc-100 pb-4">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                  Order Details
                </p>
                <h2 className="font-display text-xl font-bold text-zinc-900 mt-0.5">
                  {detailOrder.orderNumber}
                </h2>
                <p className="text-xs font-mono-num text-zinc-500 mt-0.5">
                  ID: {detailOrder.orderId || detailOrder.id} · Placed{' '}
                  {formatDateTime(detailOrder.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailOrderId(null)}
                aria-label="Close order details"
                className="p-2 rounded-xl text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="bg-zinc-50 rounded-xl p-3.5 space-y-1">
                <p className="font-bold text-zinc-500 uppercase tracking-wider text-[10px]">
                  Customer & Contact
                </p>
                <p className="text-sm font-semibold text-zinc-900">
                  {detailOrder.customerName || detailOrder.deliveryAddress.fullName}
                </p>
                <p className="font-mono-num text-zinc-700">
                  {detailOrder.customerPhone || detailOrder.deliveryAddress.mobileNumber}
                </p>
                {detailOrder.customerEmail && (
                  <p className="text-zinc-500 truncate">{detailOrder.customerEmail}</p>
                )}
              </div>

              <div className="bg-zinc-50 rounded-xl p-3.5 space-y-1">
                <p className="font-bold text-zinc-500 uppercase tracking-wider text-[10px]">
                  Status & Payment
                </p>
                <p className="text-sm font-bold text-[#991B1B]">
                  {resolveUnifiedOrderStage(detailOrder).label}
                </p>
                <p className="text-zinc-700">
                  Cash on Delivery (COD) ·{' '}
                  {detailOrder.paymentStatus === 'collected'
                    ? 'Paid / Collected'
                    : 'Pending Collection'}
                </p>
                {detailOrder.riderName && (
                  <p className="text-zinc-600">
                    Rider: <strong>{detailOrder.riderName}</strong> ({detailOrder.riderPhone})
                  </p>
                )}
              </div>
            </div>

            <div className="bg-zinc-50 rounded-xl p-3.5 space-y-1 text-xs">
              <p className="font-bold text-zinc-500 uppercase tracking-wider text-[10px]">
                Delivery Address (Bailen, Cavite)
              </p>
              <p className="font-semibold text-zinc-900">
                Brgy. {detailOrder.barangay || detailOrder.deliveryAddress.barangay}
              </p>
              <p className="text-zinc-700">
                {formatCompleteDeliveryAddress(detailOrder.deliveryAddress)}
              </p>
              {detailOrder.deliveryAddress.landmark && (
                <p className="text-zinc-600">
                  Landmark: <strong>{detailOrder.deliveryAddress.landmark}</strong>
                </p>
              )}
              {detailOrder.deliveryAddress.instructions && (
                <p className="text-amber-800">
                  Instructions: {detailOrder.deliveryAddress.instructions}
                </p>
              )}
              {(() => {
                const coords = getOrderCoordinates(detailOrder);
                if (!coords) {
                  return (
                    <p className="text-[11px] text-zinc-500 pt-1.5 border-t border-zinc-200 mt-1.5">
                      No GPS map pin was saved on this order.
                    </p>
                  );
                }
                return (
                  <p className="text-[11px] font-mono text-zinc-700 pt-1.5 border-t border-zinc-200 mt-1.5">
                    GPS Pin: <strong>{formatCoordinates(coords.lat, coords.lng)}</strong>
                  </p>
                );
              })()}
            </div>

            {detailOrder.status !== 'delivered' && detailOrder.status !== 'cancelled' ? (
              <LiveDeliveryTrackingMap order={detailOrder} viewerRole="admin" />
            ) : (
              (() => {
                const coords = getOrderCoordinates(detailOrder);
                if (!coords) return null;
                return (
                  <div className="space-y-2">
                    <p className="text-xs font-bold text-zinc-700 uppercase tracking-wider flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5 text-[#991B1B]" />
                      Customer Pinned Delivery Location
                    </p>
                    <OrderLocationMapCard
                      latitude={coords.lat}
                      longitude={coords.lng}
                      mapAddress={detailOrder.deliveryAddress.mapAddress || detailOrder.mapAddress}
                      customerName={detailOrder.customerName || detailOrder.deliveryAddress.fullName}
                      mode="admin"
                      onOpenFullMap={() => setMapLocationOrder(detailOrder)}
                    />
                  </div>
                );
              })()
            )}

            <div className="space-y-2">
              <p className="text-xs font-bold text-zinc-700 uppercase tracking-wider">
                Ordered Items
              </p>
              <div className="border border-zinc-200 rounded-xl divide-y divide-zinc-100">
                {detailOrder.items.map((item) => (
                  <div
                    key={`detail_${detailOrder.id}_${item.menuItemId}`}
                    className="px-3.5 py-2.5 flex items-center justify-between text-xs"
                  >
                    <div>
                      <span className="font-mono-num font-bold text-zinc-900">
                        {item.quantity}×
                      </span>{' '}
                      <span className="font-medium text-zinc-900">{item.name}</span>
                      <span className="text-zinc-500 ml-1.5 font-mono-num">
                        @ {formatPHP(item.unitPrice)}
                      </span>
                    </div>
                    <span className="font-mono-num font-semibold text-zinc-900">
                      {formatPHP(item.lineTotal)}
                    </span>
                  </div>
                ))}
                <div className="px-3.5 py-2.5 space-y-1 bg-zinc-50 text-xs">
                  <div className="flex justify-between text-zinc-600">
                    <span>Food Subtotal</span>
                    <span className="font-mono-num">{formatPHP(detailOrder.subtotal)}</span>
                  </div>
                  <div className="flex justify-between text-zinc-600 gap-2">
                    <span>
                      Delivery Fee (Brgy.{' '}
                      {detailOrder.barangay || detailOrder.deliveryAddress.barangay}
                      {typeof detailOrder.deliveryDistanceKm === 'number'
                        ? ` · ${detailOrder.deliveryDistanceKm.toFixed(2)} km road`
                        : ' · Legacy fee preserved'}
                      )
                    </span>
                    <span className="font-mono-num shrink-0">{formatPHP(detailOrder.deliveryFee)}</span>
                  </div>
                  {detailOrder.deliveryFeeBreakdown && (
                    <p className="text-[11px] text-zinc-500">{detailOrder.deliveryFeeBreakdown}</p>
                  )}
                  <div className="flex justify-between font-bold text-sm text-zinc-900 pt-1 border-t border-zinc-200">
                    <span>Total COD Amount</span>
                    <span className="font-mono-num text-[#991B1B]">
                      {formatPHP(detailOrder.totalAmount)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {(() => {
              const msMap = getRiderMilestoneTimestamps(detailOrder);
              const items = [
                { label: 'Arrived at Store', ms: msMap.arrivedAtStoreMs },
                { label: 'Picked Up', ms: msMap.pickedUpMs },
                { label: 'On the Way', ms: msMap.onTheWayMs },
                { label: 'Arrived at Customer', ms: msMap.arrivedAtCustomerMs },
                { label: 'Delivered', ms: msMap.deliveredMs },
              ].filter((m) => m.ms > 0);
              if (items.length === 0) return null;
              return (
                <div className="bg-zinc-50 rounded-xl p-3.5 space-y-2 text-xs">
                  <p className="font-bold text-zinc-500 uppercase tracking-wider text-[10px]">
                    Rider Delivery Milestones
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {items.map((m) => (
                      <span
                        key={m.label}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-zinc-200 text-[11px]"
                      >
                        <span className="font-semibold text-zinc-600">{m.label}:</span>
                        <span className="font-mono-num font-bold text-zinc-900">{formatDateTime(m.ms)}</span>
                      </span>
                    ))}
                  </div>
                </div>
              );
            })()}

            {detailOrder.statusHistory && detailOrder.statusHistory.length > 0 && (
              <div className="space-y-2">
                <p className="text-xs font-bold text-zinc-700 uppercase tracking-wider">
                  Status Timeline
                </p>
                <ol className="space-y-2 border-l-2 border-zinc-200 pl-3.5 text-xs">
                  {detailOrder.statusHistory.map((h, idx) => (
                    <li key={`${h.timestampMs}_${idx}`} className="space-y-0.5">
                      <p className="font-semibold text-zinc-900">
                        {(ORDER_STATUS_META[h.status] || ORDER_STATUS_META.placed).label}{' '}
                        <span className="font-normal text-zinc-500">
                          · {formatDateTime(h.timestampMs)} ({h.actorRole})
                        </span>
                      </p>
                      <p className="text-zinc-600">{h.note}</p>
                    </li>
                  ))}
                </ol>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-100">
              <button
                type="button"
                disabled={busyReceiptOrderId === detailOrder.id}
                onClick={() => void handleOpenOrderReceipt(detailOrder, false)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-50 border border-amber-300 text-xs font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-60 flex items-center gap-1.5"
              >
                {busyReceiptOrderId === detailOrder.id ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Receipt className="w-3.5 h-3.5 text-[#991B1B]" />
                )}
                <span>VIEW / PRINT RECEIPT</span>
              </button>
              <button
                type="button"
                onClick={() => setDetailOrderId(null)}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#141416] text-white text-xs font-bold hover:bg-zinc-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full-Screen Admin Customer Location Map Modal */}
      {mapLocationOrder && (() => {
        const coords = getOrderCoordinates(mapLocationOrder);
        if (!coords) return null;
        return (
          <OrderLocationMapModal
            open={true}
            onClose={() => setMapLocationOrder(null)}
            orderNumber={mapLocationOrder.orderNumber}
            customerName={
              mapLocationOrder.customerName || mapLocationOrder.deliveryAddress.fullName
            }
            mobileNumber={
              mapLocationOrder.customerPhone || mapLocationOrder.deliveryAddress.mobileNumber
            }
            addressSummary={formatCompleteDeliveryAddress(mapLocationOrder.deliveryAddress)}
            barangay={mapLocationOrder.barangay || mapLocationOrder.deliveryAddress.barangay}
            landmark={mapLocationOrder.deliveryAddress.landmark}
            instructions={mapLocationOrder.deliveryAddress.instructions}
            latitude={coords.lat}
            longitude={coords.lng}
            mapAddress={
              mapLocationOrder.deliveryAddress.mapAddress || mapLocationOrder.mapAddress
            }
            mode="admin"
          />
        );
      })()}

      {/* Cancel Order Reason Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmCancelOrder}
            className="w-full max-w-md bg-white rounded-2xl p-6 space-y-4 shadow-2xl"
          >
            <h2 className="font-display text-lg font-bold text-zinc-900">
              Cancel Order {cancelTarget.orderNumber}
            </h2>
            <p className="text-xs text-zinc-600">
              The customer will be notified immediately. Cancelled orders remain in the audit log.
            </p>
            <label className="block space-y-1">
              <span className="text-xs font-medium text-zinc-700">Cancellation Reason</span>
              <input
                required
                maxLength={FIELD_LIMITS.cancelReason}
                placeholder="e.g., Unreachable customer phone, out of stock"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
              />
            </label>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700"
              >
                Keep Order
              </button>
              <button
                type="submit"
                disabled={busyId === cancelTarget.id || isPreLaunchMode}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed"
              >
                Confirm Cancellation
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Customer Receipt Preview, Print & PDF Download Modal */}
      {activeReceiptModal && (() => {
        const liveOrder =
          orders.find((o) => o.id === activeReceiptModal.order.id) || activeReceiptModal.order;
        const liveReceipt =
          receiptsByOrderId.get(activeReceiptModal.order.id) || activeReceiptModal.receipt;
        return (
          <OrderReceiptModal
            order={liveOrder}
            receipt={liveReceipt}
            autoPrintOnOpen={Boolean(activeReceiptModal.autoPrint)}
            onClose={() => setActiveReceiptModal(null)}
            onNotify={notify}
          />
        );
      })()}

      {/* Platform Launch Mode Switch Confirmation Modal */}
      {pendingLaunchMode && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-white rounded-2xl border border-zinc-200 p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                    pendingLaunchMode === 'official_launch'
                      ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                      : 'bg-amber-50 text-amber-800 border border-amber-200'
                  }`}
                >
                  {pendingLaunchMode === 'official_launch' ? (
                    <Rocket className="w-5 h-5" />
                  ) : (
                    <CalendarClock className="w-5 h-5" />
                  )}
                </div>
                <div>
                  <h2 className="font-display text-lg font-bold text-zinc-900">
                    {pendingLaunchMode === 'official_launch'
                      ? 'Activate Official Launch Mode?'
                      : 'Switch Back to Pre-Launch Mode?'}
                  </h2>
                  <p className="text-xs text-zinc-500 mt-0.5">
                    Real-time update across Customer, Seller, Rider, and Admin portals
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={updatingLaunchMode}
                onClick={() => setPendingLaunchMode(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-700 hover:bg-zinc-100"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3.5 space-y-2 text-xs text-zinc-700">
              {pendingLaunchMode === 'official_launch' ? (
                <>
                  <p className="font-semibold text-zinc-900">
                    Switching to Official Launch Mode immediately enables:
                  </p>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>Customer add-to-cart, checkout, and real COD ordering</li>
                    <li>Seller order acceptance, preparation, and fulfillment</li>
                    <li>Rider order pickups, delivery steps, and COD collections</li>
                    <li>Payments, cash-ins, withdrawals, and commission ledger credits</li>
                  </ul>
                </>
              ) : (
                <>
                  <p className="font-semibold text-zinc-900">
                    Switching to Pre-Launch Mode safely pauses transactions:
                  </p>
                  <ul className="list-disc pl-4 space-y-1">
                    <li>Customers can still browse stores &amp; menus with the January 2027 announcement</li>
                    <li>Store &amp; rider registrations, approvals, and menu setup remain open</li>
                    <li>Ordering, deliveries, payments, cash-ins, and withdrawals are blocked</li>
                  </ul>
                </>
              )}
              <p className="text-[11px] text-emerald-700 font-semibold flex items-center gap-1.5 pt-1 border-t border-zinc-200">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>
                  All existing users, stores, menus, orders, wallets, and history remain preserved.
                </span>
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={updatingLaunchMode}
                onClick={() => setPendingLaunchMode(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={updatingLaunchMode || launchMode === pendingLaunchMode}
                onClick={() => void handleConfirmSwitchLaunchMode()}
                className={`min-h-[42px] px-4 py-2 rounded-xl text-xs font-bold text-white flex items-center gap-1.5 disabled:opacity-60 ${
                  pendingLaunchMode === 'official_launch'
                    ? 'bg-emerald-700 hover:bg-emerald-800'
                    : 'bg-amber-600 hover:bg-amber-700'
                }`}
              >
                {updatingLaunchMode && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {pendingLaunchMode === 'official_launch'
                    ? 'Confirm Official Launch'
                    : 'Confirm Pre-Launch Mode'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  label,
  value,
  mono = false,
  highlight = false,
  tone = 'default',
}: {
  label: string;
  value: string;
  mono?: boolean;
  highlight?: boolean;
  tone?: 'default' | 'emerald' | 'amber';
}) {
  const valueClass =
    tone === 'emerald'
      ? 'text-emerald-700'
      : tone === 'amber'
      ? 'text-amber-700'
      : highlight
      ? 'text-[#991B1B]'
      : 'text-zinc-900';

  return (
    <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-1">
      <p className="text-xs text-zinc-500 truncate">{label}</p>
      <p
        className={`text-lg md:text-xl font-bold tabular-nums truncate ${
          mono ? 'font-mono-num' : ''
        } ${valueClass}`}
      >
        {value}
      </p>
    </div>
  );
}
