import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Banknote,
  Bell,
  Bike,
  Check,
  CheckCheck,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  History,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LocateFixed,
  Lock,
  LogOut,
  MapPin,
  Navigation,
  Package,
  Phone,
  Power,
  Radio,
  RefreshCw,
  ShieldCheck,
  Store,
  Truck,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useRiderLiveTracking } from '../hooks/useRiderLiveTracking';
import { RiderLoginPage } from './RiderLoginPage';
import { PWAInstallButton } from './PWAInstallButton';
import { AppVersionUpdateCard } from './AppUpdatePrompt';
import { FoodImage } from './FoodImage';
import { PreLaunchAnnouncementBanner } from './PreLaunchAnnouncementBanner';
import {
  RiderDualLocationMapCard,
  RiderDualLocationMapModal,
  type RiderMapFocusTarget,
} from './DeliveryMapPicker';
import {
  formatTrackingClock,
  stopAndClearLiveTracking,
  syncTrackingAccessForOrder,
} from '../lib/liveTrackingService';
import { formatCoordinates } from '../lib/maps';
import {
  formatDateTime,
  formatPHP,
  getRiderMilestoneTimestamps,
  getTimestampMs,
  ORDER_STATUS_META,
} from '../lib/catalog';
import { groupSelectedOptionsForDisplay } from '../lib/customization';
import { formatUserFriendlyError } from '../lib/firebase';
import { apiRequest, isNativeBundledApp } from '../lib/api';
import { handleCardKeyDown } from '../lib/clickFeedback';
import {
  mergeOrdersWithFirestorePriority,
  riderUpdateOrderInFirestore,
  subscribeToRiderOrders,
} from '../lib/ordersSync';
import {
  ensureRiderStageCustomerNotification,
} from '../lib/messaging';
import {
  createSellerNotification,
  subscribeToStoresByIds,
} from '../lib/marketplace';
import {
  buildAddressOnlyGoogleMapsUrl,
  buildExactNavigationUrl,
  buildRiderStageNotificationCopy,
  copyTextToClipboard,
  getAvailableRiderActions,
  isOrderCompletedForPrivacy,
  resolveCustomerDeliveryDetails,
  resolveSellerPickupDetails,
  resolveUnifiedOrderStage,
  RIDER_WORKFLOW_STEPS,
  type RiderWorkflowAction,
} from '../lib/riderWorkflow';
import {
  markAllRiderNotificationsRead,
  markRiderNotificationRead,
  recordRiderCodCollection,
  sendRiderPasswordReset,
  subscribeToRiderCodCollections,
  subscribeToRiderNotifications,
  updateRiderAvailabilityInFirestore,
  updateRiderOwnProfileInFirestore,
} from '../lib/riderService';
import { subscribeToRiderDeliveryFeeTransactions } from '../lib/riderCommissionService';
import {
  acceptDeliveryDispatchAtomic,
  isRiderEligibleForOpenDispatch,
  requestDeliveryReleaseAtomic,
  subscribeToAvailableDispatches,
} from '../lib/dispatchService';
import {
  PACKAGING_REPORT_REASON_LABELS,
  submitPackagingReport,
} from '../lib/sellerGovernance';
import {
  checkNativeNotificationPermission,
  markAlertSeen,
  registerDeviceForPush,
  showNativeDeviceNotification,
  subscribeToForegroundPush,
  subscribeToRiderPushTokenRefresh,
} from '../lib/fcm';
import {
  FLAGSHIP_STORE_ID,
  type DeliveryDispatch,
  type DeliveryIssueReason,
  type MarketplaceStore,
  type Order,
  type PackagingReportReason,
  type RiderCodCollection,
  type RiderDeliveryFeeTransaction,
  type RiderDeliveryStage,
  type RiderNotification,
  type RiderRoute,
} from '../types';

interface RiderPortalProps {
  route: RiderRoute;
  orderIdParam?: string | null;
  onNavigate: (path: string, options?: { replace?: boolean }) => void;
}

const ISSUE_OPTIONS: { value: DeliveryIssueReason; label: string; hint: string }[] = [
  {
    value: 'customer_unavailable',
    label: 'Customer unavailable',
    hint: 'No one answered calls or at the delivery gate',
  },
  {
    value: 'incorrect_address',
    label: 'Incorrect address',
    hint: 'Address or landmark could not be located in the barangay',
  },
  {
    value: 'reschedule_requested',
    label: 'Customer requested rescheduling',
    hint: 'Customer asked to deliver at a later time',
  },
  {
    value: 'other',
    label: 'Other delivery issue',
    hint: 'Weather, road closure, or special situation',
  },
];

function isSameLocalDay(ms: number, nowMs: number): boolean {
  if (!ms) return false;
  const a = new Date(ms);
  const b = new Date(nowMs);
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function getRiderInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'BH';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function formatDispatchWaitTimer(readyAtMs: number, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - (readyAtMs || nowMs)) / 1000));
  const mins = Math.floor(diffSec / 60);
  const secs = diffSec % 60;
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    return `${hrs}h ${mins % 60}m`;
  }
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function RiderPortal({ route, orderIdParam, onNavigate }: RiderPortalProps) {
  const {
    user,
    riderProfile,
    riderProfileLoading,
    isRider,
    isInactiveRider,
    isPreLaunchMode,
    signOut,
  } = useAuth();

  const [firestoreOrders, setFirestoreOrders] = useState<Order[]>([]);
  const [sqlOrders, setSqlOrders] = useState<Order[]>([]);
  const [notifications, setNotifications] = useState<RiderNotification[]>([]);
  const [codCollections, setCodCollections] = useState<RiderCodCollection[]>([]);
  const [deliveryFeeTransactions, setDeliveryFeeTransactions] = useState<
    RiderDeliveryFeeTransaction[]
  >([]);
  const [storesById, setStoresById] = useState<Record<string, MarketplaceStore>>({});
  const [loadingOrders, setLoadingOrders] = useState(true);
  const [ordersError, setOrdersError] = useState<string | null>(null);

  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const inFlightOrderIdsRef = useRef<Set<string>>(new Set());
  const [togglingAvailability, setTogglingAvailability] = useState(false);
  const [feedback, setFeedback] = useState<{ text: string; tone: 'success' | 'error' } | null>(
    null
  );

  // Order filters & detail modal
  const [ordersFilter, setOrdersFilter] = useState<'all' | 'ready' | 'out' | 'cod_pending'>('all');
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(orderIdParam || null);

  // Delivery Issue modal
  const [issueModalOrder, setIssueModalOrder] = useState<Order | null>(null);
  const [issueReason, setIssueReason] = useState<DeliveryIssueReason>('customer_unavailable');
  const [issueNote, setIssueNote] = useState('');

  // Separate COD Collection modal
  const [codModalOrder, setCodModalOrder] = useState<Order | null>(null);
  const [codAmountInput, setCodAmountInput] = useState('');

  // History filters
  const [historyDateFilter, setHistoryDateFilter] = useState<'all' | 'today' | '7d' | '30d'>('all');
  const [historyStatusFilter, setHistoryStatusFilter] = useState<
    'all' | 'delivered' | 'cancelled' | 'issues'
  >('all');

  // Profile editing state
  const [profilePhone, setProfilePhone] = useState('');
  const [profilePhotoUrl, setProfilePhotoUrl] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const [sendingReset, setSendingReset] = useState(false);
  const [enablingPush, setEnablingPush] = useState(false);
  const [syncingOrders, setSyncingOrders] = useState(false);
  const [markingAllNotifsRead, setMarkingAllNotifsRead] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  // Real-Time Open Rider Dispatch System state
  const [availableDispatches, setAvailableDispatches] = useState<DeliveryDispatch[]>([]);
  const [loadingDispatches, setLoadingDispatches] = useState(true);
  const [acceptingDispatchId, setAcceptingDispatchId] = useState<string | null>(null);
  const [acceptedBanner, setAcceptedBanner] = useState<{
    orderId: string;
    orderNumber: string;
  } | null>(null);
  const [releaseModalOrder, setReleaseModalOrder] = useState<Order | null>(null);
  const [releaseReason, setReleaseReason] = useState('');
  const [submittingRelease, setSubmittingRelease] = useState(false);
  const [packagingModalOrder, setPackagingModalOrder] = useState<Order | null>(null);
  const [packagingReason, setPackagingReason] = useState<PackagingReportReason>('unsealed_food');
  const [packagingNotes, setPackagingNotes] = useState('');
  const [submittingPackagingReport, setSubmittingPackagingReport] = useState(false);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  const notify = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setFeedback({ text, tone });
  }, []);

  useEffect(() => {
    if (!feedback) return;
    const t = window.setTimeout(() => setFeedback(null), 5000);
    return () => window.clearTimeout(t);
  }, [feedback]);

  // Sync URL ?orderId= parameter when deep-linking from notifications
  useEffect(() => {
    if (orderIdParam) {
      setSelectedOrderId(orderIdParam);
    }
  }, [orderIdParam]);

  // Sync editable profile form inputs when riderProfile loads
  useEffect(() => {
    if (riderProfile) {
      setProfilePhone(riderProfile.mobileNumber || riderProfile.phone || '');
      setProfilePhotoUrl(riderProfile.profileImage || '');
    }
  }, [riderProfile]);

  // Enforce route redirects cleanly
  useEffect(() => {
    if (riderProfileLoading) return;
    if (!user || !isRider || isInactiveRider) {
      if (route !== 'login') {
        onNavigate('/rider/login', { replace: true });
      }
      return;
    }
    if (route === 'login') {
      onNavigate('/rider/dashboard', { replace: true });
    }
  }, [user, isRider, isInactiveRider, riderProfileLoading, route, onNavigate]);

  // Real-time Firestore subscriptions for this active rider ONLY
  const refreshSqlFallback = useCallback(
    async (manual = false) => {
      if (!isRider || isNativeBundledApp()) return;
      if (manual) setSyncingOrders(true);
      try {
        const data = await apiRequest<Order[]>('/api/rider/orders', { requireAuth: true });
        setSqlOrders(data);
        if (manual) {
          setFeedback({ text: 'Assigned deliveries synced.', tone: 'success' });
        }
      } catch (err) {
        if (manual) {
          setFeedback({ text: formatUserFriendlyError(err), tone: 'error' });
        }
        // Firestore is authoritative; SQL is optional fallback
      } finally {
        if (manual) setSyncingOrders(false);
      }
    },
    [isRider]
  );

  useEffect(() => {
    if (!user || !isRider || !riderProfile?.id) {
      setFirestoreOrders([]);
      setSqlOrders([]);
      setNotifications([]);
      setCodCollections([]);
      setDeliveryFeeTransactions([]);
      setLoadingOrders(false);
      return;
    }

    setLoadingOrders(true);
    setOrdersError(null);

    const unsubOrders = subscribeToRiderOrders(
      riderProfile.id,
      (list) => {
        setFirestoreOrders(list);
        setOrdersError(null);
        setLoadingOrders(false);
      },
      (err) => {
        setOrdersError(formatUserFriendlyError(err));
        setLoadingOrders(false);
      }
    );

    const unsubNotifs = subscribeToRiderNotifications(riderProfile.id, (list) => {
      setNotifications(list);
    });

    const unsubCod = subscribeToRiderCodCollections(riderProfile.id, (list) => {
      setCodCollections(list);
    });

    const unsubFeeTx = subscribeToRiderDeliveryFeeTransactions(riderProfile.id, (list) => {
      setDeliveryFeeTransactions(list);
    });

    setLoadingDispatches(true);
    const unsubDispatches = subscribeToAvailableDispatches(
      (list) => {
        setAvailableDispatches(list);
        setLoadingDispatches(false);
      },
      () => {
        setLoadingDispatches(false);
      }
    );

    const isNativeApk = isNativeBundledApp();
    void checkNativeNotificationPermission().then((perm) => {
      if (perm === 'granted' || (isNativeApk && perm === 'default')) {
        void registerDeviceForPush('rider');
      }
    });
    const unsubTokenRefresh = subscribeToRiderPushTokenRefresh();
    const riderNotifBaseline = { ready: false };
    window.setTimeout(() => {
      riderNotifBaseline.ready = true;
    }, 1500);

    const unsubPush = subscribeToForegroundPush(
      (payload) => {
        notify(`${payload.title}: ${payload.body}`, 'success');
        if (isNativeApk && payload.actionTarget === 'rider_dispatch') {
          void showNativeDeviceNotification({
            title: payload.title,
            body: payload.body,
            dedupeKey: payload.dedupeKey,
            actionTarget: 'rider_dispatch',
            relatedOrderId: payload.relatedOrderId,
            portal: 'rider',
          });
        }
      },
      ({ orderId }) => {
        if (orderId) {
          setSelectedOrderId(orderId);
          onNavigate(`/rider/orders?orderId=${encodeURIComponent(orderId)}`);
        } else {
          onNavigate('/rider/orders');
        }
      }
    );

    void refreshSqlFallback();

    return () => {
      unsubOrders();
      unsubNotifs();
      unsubCod();
      unsubFeeTx();
      unsubDispatches();
      unsubTokenRefresh();
      unsubPush();
    };
  }, [user, isRider, riderProfile?.id, refreshSqlFallback, notify, onNavigate]);

  // Live 1s timer while open dispatches are visible
  useEffect(() => {
    if (availableDispatches.length === 0) return;
    const t = window.setInterval(() => setNowTickMs(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [availableDispatches.length]);

  // Native notification alert when newly arrived unread dispatch_available notification arrives
  const seenRiderNotifsRef = useRef<Set<string>>(new Set());
  const riderNotifBaselineLoadedRef = useRef(false);
  useEffect(() => {
    if (!notifications.length) return;
    if (!riderNotifBaselineLoadedRef.current) {
      for (const n of notifications) {
        seenRiderNotifsRef.current.add(n.notificationId);
      }
      riderNotifBaselineLoadedRef.current = true;
      return;
    }
    for (const n of notifications) {
      if (n.isRead || seenRiderNotifsRef.current.has(n.notificationId)) continue;
      seenRiderNotifsRef.current.add(n.notificationId);
      if (
        (n.type === 'dispatch_available' || n.type === 'assignment' || n.type === 'reassignment') &&
        !markAlertSeen(`rdr_${n.notificationId}`)
      ) {
        notify(`${n.title}: ${n.message}`, 'success');
        void showNativeDeviceNotification({
          title: n.title,
          body: n.message,
          dedupeKey: `rdr_${n.notificationId}`,
          actionTarget: 'rider_dispatch',
          relatedOrderId: n.relatedOrderId,
          portal: 'rider',
        });
      }
    }
  }, [notifications, notify]);

  const orders = useMemo(
    () => mergeOrdersWithFirestorePriority(firestoreOrders, sqlOrders),
    [firestoreOrders, sqlOrders]
  );

  // Automatic Grab-style Live GPS Sharing (starts on "Start Delivery", updates every 12s, stops on Delivered/Cancelled)
  const liveTracking = useRiderLiveTracking({
    allOrders: orders,
    riderProfile,
    riderAuthUid: user?.uid || null,
    enabled: Boolean(user && isRider && riderProfile),
  });

  // Live-subscribe to real Firestore `/stores/{storeId}` docs for every assigned order
  const assignedStoreIdsKey = useMemo(() => {
    const ids = Array.from(
      new Set(
        orders
          .map((o) => String(o.storeId || '').trim())
          .filter((sid) => sid && sid !== FLAGSHIP_STORE_ID)
      )
    ).sort();
    return ids.join(',');
  }, [orders]);

  useEffect(() => {
    if (!user || !isRider || !assignedStoreIdsKey) {
      setStoresById({});
      return;
    }
    const ids = assignedStoreIdsKey.split(',').filter(Boolean);
    const unsub = subscribeToStoresByIds(ids, (nextMap) => {
      setStoresById(nextMap);
    });
    return () => unsub();
  }, [user, isRider, assignedStoreIdsKey]);

  const codByOrderId = useMemo(() => {
    const map = new Map<string, RiderCodCollection>();
    for (const c of codCollections) {
      map.set(c.orderId, c);
    }
    return map;
  }, [codCollections]);

  const feeTxByOrderId = useMemo(() => {
    const map = new Map<string, RiderDeliveryFeeTransaction>();
    for (const tx of deliveryFeeTransactions) {
      map.set(tx.orderId, tx);
    }
    return map;
  }, [deliveryFeeTransactions]);

  const totalRiderFeeEarnings = useMemo(
    () =>
      deliveryFeeTransactions.reduce((sum, tx) => sum + Number(tx.riderEarnings || 0), 0),
    [deliveryFeeTransactions]
  );

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === 'confirmed' ||
          o.status === 'preparing' ||
          o.status === 'ready_for_delivery' ||
          o.status === 'rider_assigned' ||
          o.status === 'out_for_delivery' ||
          (o.status === 'delivered' && o.paymentStatus === 'pending_collection')
      ),
    [orders]
  );

  const readyOrders = useMemo(
    () =>
      orders.filter(
        (o) =>
          o.status === 'confirmed' ||
          o.status === 'preparing' ||
          o.status === 'ready_for_delivery' ||
          o.status === 'rider_assigned'
      ),
    [orders]
  );

  const outForDeliveryOrders = useMemo(
    () => orders.filter((o) => o.status === 'out_for_delivery'),
    [orders]
  );

  const pendingCodOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.status === 'delivered' && o.paymentStatus === 'pending_collection'
      ),
    [orders]
  );

  const todayStats = useMemo(() => {
    const nowMs = Date.now();
    const todayOrders = orders.filter((o) =>
      isSameLocalDay(getTimestampMs(o.createdAt) || getTimestampMs(o.updatedAt), nowMs)
    );
    const deliveredToday = orders.filter(
      (o) =>
        o.status === 'delivered' &&
        isSameLocalDay(
          getTimestampMs(o.deliveredAt) || getTimestampMs(o.updatedAt),
          nowMs
        )
    );
    const cancelledOrIssues = orders.filter(
      (o) =>
        o.status === 'cancelled' ||
        (Boolean(o.deliveryIssueReason) && o.deliveryIssueResolved === false)
    );
    const todayCodCollected = orders
      .filter(
        (o) =>
          o.paymentStatus === 'collected' &&
          isSameLocalDay(o.codCollectedAtMs || getTimestampMs(o.updatedAt), nowMs)
      )
      .reduce((sum, o) => sum + Number(o.codCollectedAmount ?? o.totalAmount ?? 0), 0);

    const pendingCodAmount = pendingCodOrders.reduce((sum, o) => sum + Number(o.totalAmount || 0), 0);

    return {
      assignedToday: todayOrders.length,
      pendingPickup: readyOrders.length,
      outForDelivery: outForDeliveryOrders.length,
      deliveredToday: deliveredToday.length,
      cancelledOrIssues: cancelledOrIssues.length,
      todayCodCollected,
      pendingCodAmount,
    };
  }, [orders, readyOrders.length, outForDeliveryOrders.length, pendingCodOrders]);

  const unreadNotifCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const filteredActiveOrders = useMemo(() => {
    if (ordersFilter === 'ready') return readyOrders;
    if (ordersFilter === 'out') return outForDeliveryOrders;
    if (ordersFilter === 'cod_pending') return pendingCodOrders;
    return activeOrders;
  }, [ordersFilter, activeOrders, readyOrders, outForDeliveryOrders, pendingCodOrders]);

  const historyOrders = useMemo(() => {
    const nowMs = Date.now();
    return orders.filter((o) => {
      const isHistorical =
        o.status === 'delivered' ||
        o.status === 'cancelled' ||
        Boolean(o.deliveryIssueReason);
      if (!isHistorical) return false;

      if (historyStatusFilter === 'delivered' && o.status !== 'delivered') return false;
      if (historyStatusFilter === 'cancelled' && o.status !== 'cancelled') return false;
      if (historyStatusFilter === 'issues' && !o.deliveryIssueReason) return false;

      const ts =
        getTimestampMs(o.deliveredAt) ||
        getTimestampMs(o.cancelledAt) ||
        getTimestampMs(o.updatedAt) ||
        getTimestampMs(o.createdAt);
      if (historyDateFilter === 'today' && !isSameLocalDay(ts, nowMs)) return false;
      if (historyDateFilter === '7d' && nowMs - ts > 7 * 24 * 60 * 60 * 1000) return false;
      if (historyDateFilter === '30d' && nowMs - ts > 30 * 24 * 60 * 60 * 1000) return false;

      return true;
    });
  }, [orders, historyDateFilter, historyStatusFilter]);

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || null,
    [orders, selectedOrderId]
  );

  // Recent delivery activity derived from order statusHistory entries
  const recentActivity = useMemo(() => {
    const events: {
      id: string;
      orderNumber: string;
      orderId: string;
      note: string;
      timestampMs: number;
      status: Order['status'];
    }[] = [];
    for (const o of orders.slice(0, 20)) {
      const hist = Array.isArray(o.statusHistory) ? o.statusHistory : [];
      for (const h of hist.slice(-3)) {
        events.push({
          id: `${o.id}_${h.timestampMs}_${h.status}`,
          orderNumber: o.orderNumber,
          orderId: o.id,
          note: h.note,
          timestampMs: h.timestampMs,
          status: h.status,
        });
      }
    }
    return events.sort((a, b) => b.timestampMs - a.timestampMs).slice(0, 8);
  }, [orders]);

  // === Rider Actions ===

  const handleToggleAvailability = async () => {
    if (!riderProfile) return;
    setTogglingAvailability(true);
    const nextAvailable = !riderProfile.isAvailable;
    try {
      await updateRiderAvailabilityInFirestore(riderProfile, nextAvailable);
      notify(
        nextAvailable
          ? 'You are now ONLINE and eligible for new delivery assignments.'
          : 'You are now OFFLINE. New assignments are paused; existing deliveries remain active.'
      );
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setTogglingAvailability(false);
    }
  };

  const handleDeliveryAction = async (
    order: Order,
    action: RiderWorkflowAction
  ) => {
    if (!riderProfile || !user) {
      notify('Your rider session is not active. Please sign in again and retry.', 'error');
      return;
    }
    if (isPreLaunchMode) {
      notify(
        'Delivery transactions are disabled during Pre-Launch Mode (Official Launch in January 2027).',
        'error'
      );
      return;
    }
    if (inFlightOrderIdsRef.current.has(order.id)) {
      return;
    }
    inFlightOrderIdsRef.current.add(order.id);
    setBusyOrderId(order.id);
    try {
      const result = await riderUpdateOrderInFirestore({
        order,
        rider: riderProfile,
        riderUid: user.uid,
        action,
      });

      if (action === 'start_delivery') {
        void syncTrackingAccessForOrder({
          orderId: result.updatedOrder.id,
          customerId: result.updatedOrder.customerId,
          riderAuthUid: user.uid,
          riderId: riderProfile.riderId || riderProfile.id,
          storeOwnerUid: result.updatedOrder.storeOwnerUid,
          status: result.updatedOrder.status,
        }).catch(() => {});
      } else if (action === 'deliver') {
        void stopAndClearLiveTracking(result.updatedOrder.id, 'delivered');
      }

      // Mirror delivery transitions to SQL API best-effort (never blocks Firestore confirmation)
      void apiRequest(`/api/rider/orders/${encodeURIComponent(order.id)}`, {
        method: 'PATCH',
        requireAuth: true,
        body: { action },
      }).catch(() => {});

      // Map rider action to milestone stage for automatic Customer & Seller notifications
      const stageByAction: Partial<Record<RiderWorkflowAction, RiderDeliveryStage>> = {
        arrive_store: 'arrived_at_store',
        pickup: 'picked_up',
        start_delivery: 'on_the_way',
        arrive_customer: 'arrived_at_customer',
        deliver: 'delivered',
      };
      const milestoneStage = stageByAction[action];

      if (milestoneStage) {
        const copy = buildRiderStageNotificationCopy({
          order: result.updatedOrder,
          rider: riderProfile,
          stage: milestoneStage,
        });

        // 1. Notify Customer (single deduplicated in-app Firestore NOTIFICATIONS doc + FCM push)
        void ensureRiderStageCustomerNotification({
          order: result.updatedOrder,
          stageKey: copy.dedupeSuffix,
          canonicalOrderStatus: copy.canonicalOrderStatus,
          title: copy.customerTitle,
          message: copy.customerMessage,
        });

        void apiRequest('/api/push/send', {
          method: 'POST',
          requireAuth: true,
          body: {
            kind: 'order_status',
            dedupeKey: `ord_${result.updatedOrder.id}_${copy.dedupeSuffix}`,
            customerId: result.updatedOrder.customerId,
            orderId: result.updatedOrder.id,
            orderNumber: result.updatedOrder.orderNumber,
            orderStatus: copy.canonicalOrderStatus,
            title: copy.customerTitle,
            body: copy.customerMessage,
          },
        }).catch(() => {});

        // 2. Automatically Notify Seller whenever status changes (for partner stores)
        if (result.updatedOrder.storeOwnerUid) {
          void createSellerNotification({
            notificationId: `sord_${result.updatedOrder.id}_${copy.dedupeSuffix}`.replace(
              /[^a-zA-Z0-9_-]/g,
              '_'
            ),
            recipientUid: result.updatedOrder.storeOwnerUid,
            storeId: result.updatedOrder.storeId || FLAGSHIP_STORE_ID,
            storeName: result.updatedOrder.storeName || 'Store',
            type: 'order_status',
            title: copy.sellerTitle,
            message: copy.sellerMessage,
            relatedOrderId: result.updatedOrder.id,
            orderNumber: result.updatedOrder.orderNumber,
            senderUid: user.uid,
            senderName: riderProfile.fullName,
            senderRole: 'rider',
            actionTarget: 'orders',
          });
        }
      }

      const toastByAction: Record<RiderWorkflowAction, string> = {
        acknowledge: `Order ${order.orderNumber} acknowledged. Proceed to Seller Pickup Location.`,
        arrive_store: `Arrival at ${order.storeName || 'store'} confirmed. Seller & customer notified.`,
        pickup: `Order ${order.orderNumber} marked Picked Up. Tap Start Delivery when departing.`,
        start_delivery: `Delivery started for ${order.orderNumber}! Live GPS location sharing is now active.`,
        arrive_customer: `Arrival at customer location confirmed for ${order.orderNumber}. Customer & seller notified.`,
        deliver: `Order ${order.orderNumber} successfully delivered! Live GPS sharing stopped. Confirm COD cash collection below.`,
      };
      notify(toastByAction[action]);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      inFlightOrderIdsRef.current.delete(order.id);
      setBusyOrderId((prev) => (prev === order.id ? null : prev));
    }
  };

  const handleSubmitDeliveryIssue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueModalOrder || !riderProfile || !user) return;
    if (isPreLaunchMode) {
      notify('Delivery issue reporting is disabled during Pre-Launch Mode.', 'error');
      return;
    }
    if (inFlightOrderIdsRef.current.has(issueModalOrder.id)) return;
    inFlightOrderIdsRef.current.add(issueModalOrder.id);
    setBusyOrderId(issueModalOrder.id);
    try {
      await riderUpdateOrderInFirestore({
        order: issueModalOrder,
        rider: riderProfile,
        riderUid: user.uid,
        action: 'report_issue',
        issueReason,
        issueNote,
      });

      const reasonLabel =
        ISSUE_OPTIONS.find((opt) => opt.value === issueReason)?.label || issueReason;

      // Alert Bailen Food Hub Administration via push notification
      void apiRequest('/api/push/send', {
        method: 'POST',
        requireAuth: true,
        body: {
          kind: 'rider_delivery_issue',
          dedupeKey: `issue_${issueModalOrder.id}_${Date.now().toString(36)}`,
          orderId: issueModalOrder.id,
          orderNumber: issueModalOrder.orderNumber,
          title: `Delivery Issue: ${issueModalOrder.orderNumber}`,
          body: `${riderProfile.fullName} (${riderProfile.riderId || riderProfile.id}) reported: ${reasonLabel}${issueNote.trim() ? ` — ${issueNote.trim()}` : ''}`,
        },
      }).catch(() => {});

      notify(
        `Delivery issue reported to Bailen Food Hub Admin for ${issueModalOrder.orderNumber}. Order was NOT marked delivered.`
      );
      setIssueModalOrder(null);
      setIssueNote('');
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      inFlightOrderIdsRef.current.delete(issueModalOrder.id);
      setBusyOrderId((prev) => (prev === issueModalOrder.id ? null : prev));
    }
  };

  const handleConfirmCodCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codModalOrder || !riderProfile || !user) return;
    if (isPreLaunchMode) {
      notify(
        'COD payment collection is disabled during Pre-Launch Mode (Official Launch in January 2027).',
        'error'
      );
      return;
    }
    const parsed = Number(codAmountInput);
    if (!Number.isFinite(parsed) || parsed < 0) {
      notify('Please enter a valid collected cash amount.', 'error');
      return;
    }
    if (inFlightOrderIdsRef.current.has(codModalOrder.id)) return;
    inFlightOrderIdsRef.current.add(codModalOrder.id);
    setBusyOrderId(codModalOrder.id);
    try {
      await riderUpdateOrderInFirestore({
        order: codModalOrder,
        rider: riderProfile,
        riderUid: user.uid,
        action: 'collect_cod',
        collectedAmount: parsed,
      });

      const codResult = await recordRiderCodCollection({
        order: codModalOrder,
        rider: riderProfile,
        collectedAmount: parsed,
        riderAuthUid: user.uid,
      });

      void apiRequest(`/api/rider/orders/${encodeURIComponent(codModalOrder.id)}`, {
        method: 'PATCH',
        requireAuth: true,
        body: { action: 'collect_cod' },
      }).catch(() => {});

      const earnedNote = codResult.deliveryFeeTransaction
        ? ` Your delivery fee earning: ${formatPHP(codResult.deliveryFeeTransaction.riderEarnings)}.`
        : '';
      notify(
        codResult.settledSellers > 0
          ? `COD collection of ${formatPHP(parsed)} confirmed for ${codModalOrder.orderNumber}.${earnedNote} Seller wallet credited ${formatPHP(codResult.totalNetCredited)}.`
          : `COD collection of ${formatPHP(parsed)} confirmed for ${codModalOrder.orderNumber}.${earnedNote}`
      );
      setCodModalOrder(null);
      setCodAmountInput('');
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      inFlightOrderIdsRef.current.delete(codModalOrder.id);
      setBusyOrderId((prev) => (prev === codModalOrder.id ? null : prev));
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!riderProfile) return;
    setSavingProfile(true);
    try {
      await updateRiderOwnProfileInFirestore(riderProfile, {
        phone: profilePhone,
        profileImage: profilePhotoUrl,
      });
      notify('Rider profile updated.');
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSendPasswordReset = async () => {
    if (!riderProfile?.email) return;
    setSendingReset(true);
    try {
      await sendRiderPasswordReset(riderProfile.email);
      notify(`Password reset email sent to ${riderProfile.email}.`);
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setSendingReset(false);
    }
  };

  const handleEnableRiderPush = async () => {
    setEnablingPush(true);
    try {
      const res = await registerDeviceForPush('rider');
      if (res.status === 'enabled') {
        notify('Delivery push alerts enabled on this device.');
      } else {
        notify(res.message || 'Browser notifications are not enabled.', 'error');
      }
    } catch (err) {
      notify(formatUserFriendlyError(err), 'error');
    } finally {
      setEnablingPush(false);
    }
  };

  const handleAcceptDispatch = async (dispatch: DeliveryDispatch) => {
    if (!riderProfile || !user) {
      notify('Please sign in with your Rider account to accept deliveries.', 'error');
      return;
    }
    if (isPreLaunchMode) {
      notify(
        'Accepting deliveries is paused during Pre-Launch Mode (Official Launch in January 2027).',
        'error'
      );
      return;
    }
    if (acceptingDispatchId) return;
    setAcceptingDispatchId(dispatch.orderId);
    try {
      const res = await acceptDeliveryDispatchAtomic({
        orderId: dispatch.orderId,
        rider: riderProfile,
        riderAuthUid: user.uid,
      });
      setAcceptedBanner({ orderId: res.orderId, orderNumber: res.orderNumber });
      setSelectedOrderId(res.orderId);
      setOrdersFilter('all');
      onNavigate(`/rider/orders?orderId=${encodeURIComponent(res.orderId)}`);
      notify(
        res.outcome === 'already_yours'
          ? `Order #${res.orderNumber} is already assigned to you.`
          : `Delivery Accepted! Order #${res.orderNumber} is now in your Active Deliveries.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : formatUserFriendlyError(err), 'error');
    } finally {
      setAcceptingDispatchId(null);
    }
  };

  const handleSubmitReleaseRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!releaseModalOrder || !riderProfile || !user) return;
    setSubmittingRelease(true);
    try {
      await requestDeliveryReleaseAtomic({
        order: releaseModalOrder,
        rider: riderProfile,
        riderAuthUid: user.uid,
        reason: releaseReason,
      });
      notify(
        `Release request submitted for Order #${releaseModalOrder.orderNumber}. Admin will review and reopen or reassign it.`
      );
      setReleaseModalOrder(null);
      setReleaseReason('');
    } catch (err) {
      notify(err instanceof Error ? err.message : formatUserFriendlyError(err), 'error');
    } finally {
      setSubmittingRelease(false);
    }
  };

  const handleSubmitPackagingReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!packagingModalOrder || !riderProfile || !user) return;
    if (isPreLaunchMode) {
      notify('Packaging issue reporting is paused during Pre-Launch Mode.', 'error');
      return;
    }
    setSubmittingPackagingReport(true);
    try {
      const storeMatch = packagingModalOrder.storeId
        ? storesById[packagingModalOrder.storeId] || null
        : null;
      await submitPackagingReport({
        order: packagingModalOrder,
        riderId: riderProfile.id,
        riderName: riderProfile.fullName,
        storeId:
          packagingModalOrder.storeId ||
          packagingModalOrder.items[0]?.storeId ||
          storeMatch?.storeId,
        storeName:
          packagingModalOrder.storeName ||
          packagingModalOrder.items[0]?.storeName ||
          storeMatch?.name,
        sellerUid:
          packagingModalOrder.sellerUid ||
          packagingModalOrder.storeOwnerUid ||
          storeMatch?.ownerUid,
        reason: packagingReason,
        notes: packagingNotes,
      });
      notify(
        `Packaging issue reported for Order #${packagingModalOrder.orderNumber}. Bailen Food Hub Admin has been notified for fair investigation.`
      );
      setPackagingModalOrder(null);
      setPackagingNotes('');
    } catch (err) {
      notify(err instanceof Error ? err.message : formatUserFriendlyError(err), 'error');
    } finally {
      setSubmittingPackagingReport(false);
    }
  };

  // === Strict Access Gate: Unauthenticated, Inactive Rider, Non-Rider, or Login Route ===
  if (riderProfileLoading || !user || !isRider || isInactiveRider || !riderProfile || route === 'login') {
    return <RiderLoginPage onNavigate={onNavigate} />;
  }

  const isOnline = riderProfile.isAvailable;

  const navItems: {
    key: Exclude<RiderRoute, 'login'>;
    label: string;
    path: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }[] = [
    { key: 'dashboard', label: 'Dashboard', path: '/rider/dashboard', icon: LayoutDashboard },
    {
      key: 'orders',
      label: 'Orders',
      path: '/rider/orders',
      icon: Package,
      badge: activeOrders.length,
    },
    { key: 'history', label: 'History', path: '/rider/history', icon: History },
    {
      key: 'notifications',
      label: 'Alerts',
      path: '/rider/notifications',
      icon: Bell,
      badge: unreadNotifCount,
    },
    { key: 'profile', label: 'Profile', path: '/rider/profile', icon: User },
  ];

  const openOrderDetail = (order: Order) => {
    setSelectedOrderId(order.id);
    if (route !== 'orders') {
      onNavigate(`/rider/orders?orderId=${encodeURIComponent(order.id)}`);
    }
  };

  return (
    <div className="rider-shell bg-[#111113] text-zinc-100">
      {/* Compact Sticky Mobile-First Top Bar */}
      <header className="sticky top-0 z-30 bg-[#141416]/95 backdrop-blur border-b border-zinc-800/90 rider-header-safe">
        <div className="max-w-5xl mx-auto min-h-14 py-2 flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#991B1B] to-[#651111] border border-amber-400/40 flex items-center justify-center shrink-0">
              <Bike className="w-4 h-4 text-amber-300" />
            </div>
            <div className="min-w-0">
              <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-amber-400 leading-none">
                Bailen Food Hub
              </p>
              <p className="text-sm font-bold text-white truncate">
                Rider Portal · {riderProfile.riderId || 'RDR'}
              </p>
            </div>
          </div>

          {/* Desktop Inline Navigation */}
          <nav className="hidden md:flex items-center gap-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = route === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(null);
                    onNavigate(item.path);
                  }}
                  className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                    active
                      ? 'bg-[#991B1B] text-white'
                      : 'text-zinc-300 hover:bg-zinc-800 hover:text-white'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{item.label}</span>
                  {item.badge && item.badge > 0 ? (
                    <span className="ml-0.5 px-1.5 py-0.5 rounded bg-amber-400 text-[#141416] text-[10px] font-extrabold tabular-nums">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton variant="compact" appTarget="rider" />

            {/* Instant ONLINE/OFFLINE Header Toggle */}
            <button
              type="button"
              disabled={togglingAvailability}
              onClick={handleToggleAvailability}
              className={`min-h-[38px] px-3 rounded-xl text-xs font-bold flex items-center gap-1.5 border transition-colors shrink-0 ${
                isOnline
                  ? 'bg-emerald-950/70 border-emerald-500/60 text-emerald-300 hover:bg-emerald-900/70'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>{isOnline ? 'ONLINE' : 'OFFLINE'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="w-full max-w-5xl mx-auto flex-1 pt-5 space-y-5 rider-main-safe md:pb-10">
        <PreLaunchAnnouncementBanner variant="rider" />
        {feedback && (
          <div
            role="status"
            aria-live="polite"
            className={`fixed top-16 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-1.5rem)] max-w-xl rounded-xl px-4 py-3 text-xs font-semibold flex items-start justify-between gap-3 border shadow-2xl backdrop-blur-md ${
              feedback.tone === 'success'
                ? 'bg-emerald-950/95 border-emerald-500/70 text-emerald-100'
                : 'bg-red-950/95 border-red-500/80 text-red-100'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {feedback.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              )}
              <span className="leading-snug">{feedback.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="text-current opacity-70 hover:opacity-100 shrink-0"
              aria-label="Dismiss alert"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {ordersError && (
          <div className="rounded-xl bg-red-950/60 border border-red-800/70 p-4 flex items-center justify-between gap-3 text-xs text-red-100">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{ordersError}</span>
            </div>
            <button
              type="button"
              disabled={syncingOrders}
              onClick={() => void refreshSqlFallback(true)}
              className="px-3 py-1.5 rounded-lg bg-red-900/60 hover:bg-red-800 disabled:opacity-60 text-white font-semibold inline-flex items-center gap-1.5"
            >
              {syncingOrders && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{syncingOrders ? 'Retrying...' : 'Retry'}</span>
            </button>
          </div>
        )}

        {/* Active Delivery Live GPS Sharing Banner (shown strictly when Start Delivery is active) */}
        {liveTracking.isTracking && liveTracking.activeTrackedOrder && (route === 'dashboard' || route === 'orders') && (
          <div
            className={`rounded-2xl border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
              liveTracking.connectionStatus === 'error'
                ? 'bg-red-950/60 border-red-500/45 text-red-100'
                : liveTracking.connectionStatus === 'reconnecting'
                  ? 'bg-amber-950/50 border-amber-500/45 text-amber-100'
                  : 'bg-emerald-950/50 border-emerald-500/45 text-emerald-100'
            }`}
          >
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-black/30 border border-white/10 flex items-center justify-center shrink-0">
                <Radio className="w-5 h-5 text-emerald-400" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <p className="text-xs sm:text-sm font-extrabold">
                    Live GPS Sharing Active · {liveTracking.activeTrackedOrder.orderNumber}
                  </p>
                  <span className="text-[11px] font-semibold opacity-90">
                    {liveTracking.connectionStatus === 'reconnecting'
                      ? '· Reconnecting & buffering GPS'
                      : liveTracking.connectionStatus === 'error'
                        ? '· GPS Permission Needed'
                        : liveTracking.connectionStatus === 'connecting'
                          ? '· Syncing live GPS...'
                          : '· Updating every 12s'}
                  </span>
                </div>
                <p className="text-[11px] opacity-85 font-mono tabular-nums truncate">
                  {liveTracking.lastPosition
                    ? `${formatCoordinates(liveTracking.lastPosition.lat, liveTracking.lastPosition.lng)}${
                        liveTracking.lastSyncedAtMs > 0
                          ? ` · Synced ${formatTrackingClock(liveTracking.lastSyncedAtMs)}`
                          : ''
                      }`
                    : liveTracking.gpsError || 'Acquiring rider GPS coordinates...'}
                </p>
                {liveTracking.gpsError && liveTracking.lastPosition && (
                  <p className="text-[11px] text-amber-300">{liveTracking.gpsError}</p>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={liveTracking.forceSyncNow}
              className="min-h-[44px] px-4 rounded-xl bg-black/35 hover:bg-black/55 border border-white/15 text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0"
            >
              <LocateFixed className="w-4 h-4" />
              <span>Refresh GPS</span>
            </button>
          </div>
        )}

        {/* ================= /rider/dashboard ================= */}
        {route === 'dashboard' && (
          <div className="space-y-5">
            {/* Rider Identity & Availability Hero Card */}
            <section className="rounded-2xl bg-gradient-to-br from-[#1C1C20] via-[#18181B] to-[#231416] border border-amber-500/25 p-5 shadow-xl">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-center gap-3.5 min-w-0">
                  {riderProfile.profileImage ? (
                    <img
                      src={riderProfile.profileImage}
                      alt={riderProfile.fullName}
                      className="w-14 h-14 rounded-2xl object-cover border border-amber-400/50 shrink-0"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-2xl bg-[#991B1B] border border-amber-400/50 flex items-center justify-center text-lg font-extrabold text-amber-200 shrink-0">
                      {getRiderInitials(riderProfile.fullName)}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h1 className="text-lg font-extrabold text-white truncate">
                        {riderProfile.fullName}
                      </h1>
                      <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                        {riderProfile.riderId || riderProfile.id}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      {riderProfile.vehicleType} · Plate {riderProfile.plateNumber} ·{' '}
                      {riderProfile.mobileNumber || riderProfile.phone}
                    </p>
                  </div>
                </div>

                {/* Large Touch-Friendly Availability Switch */}
                <button
                  type="button"
                  disabled={togglingAvailability}
                  onClick={handleToggleAvailability}
                  className={`min-h-[48px] px-5 rounded-xl text-xs font-extrabold uppercase tracking-wider flex items-center justify-center gap-2 border transition-colors shrink-0 ${
                    isOnline
                      ? 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400/50 text-white'
                      : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-600 text-zinc-200'
                  }`}
                >
                  <Power className="w-4 h-4" />
                  <span>
                    {togglingAvailability
                      ? 'Updating...'
                      : isOnline
                      ? 'Online · Accepting Orders'
                      : 'Offline · Tap to Go Online'}
                  </span>
                </button>
              </div>

              {!isOnline && (
                <div className="mt-4 pt-3 border-t border-zinc-800 text-xs text-amber-200/90 flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    You are currently OFFLINE. Bailen Food Hub dispatch will not assign new orders to
                    you, while your existing assigned orders remain accessible below.
                  </span>
                </div>
              )}
            </section>

            {/* Today's Delivery & COD Metrics */}
            <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-zinc-400">Assigned Today</p>
                <p className="text-2xl font-extrabold text-white mt-1 tabular-nums">
                  {todayStats.assignedToday}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-amber-300">Pending Pickup</p>
                <p className="text-2xl font-extrabold text-amber-400 mt-1 tabular-nums">
                  {todayStats.pendingPickup}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-red-300">Out for Delivery</p>
                <p className="text-2xl font-extrabold text-red-400 mt-1 tabular-nums">
                  {todayStats.outForDelivery}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-emerald-300">Delivered Today</p>
                <p className="text-2xl font-extrabold text-emerald-400 mt-1 tabular-nums">
                  {todayStats.deliveredToday}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-zinc-400">Issues / Cancelled</p>
                <p className="text-2xl font-extrabold text-zinc-200 mt-1 tabular-nums">
                  {todayStats.cancelledOrIssues}
                </p>
              </div>
              <div className="rounded-xl bg-gradient-to-br from-amber-950/60 to-[#1A1A1E] border border-amber-500/40 p-3.5">
                <p className="text-[11px] font-semibold text-amber-300">Today COD Collected</p>
                <p className="text-xl font-extrabold text-amber-300 mt-1 tabular-nums">
                  {formatPHP(todayStats.todayCodCollected)}
                </p>
              </div>
            </section>

            {/* Post-Acceptance Confirmation Banner */}
            {acceptedBanner && (
              <div className="rounded-xl bg-emerald-950/60 border border-emerald-500/50 p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 text-xs">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <div>
                    <p className="font-extrabold text-emerald-200">
                      Delivery Accepted · Order #{acceptedBanner.orderNumber}
                    </p>
                    <p className="text-emerald-300/85">
                      Full store &amp; customer delivery details are now unlocked in Active Deliveries.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setAcceptedBanner(null)}
                  className="p-1 text-emerald-300/70 hover:text-white"
                  aria-label="Dismiss confirmation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Real-Time Available Deliveries Queue (Strictly PII-Free Pre-Acceptance) */}
            <RiderAvailableDispatchesSection
              dispatches={availableDispatches}
              loading={loadingDispatches}
              rider={riderProfile}
              isPreLaunchMode={isPreLaunchMode}
              acceptingDispatchId={acceptingDispatchId}
              nowTickMs={nowTickMs}
              onAccept={(d) => void handleAcceptDispatch(d)}
            />

            {/* Pending COD Alert Banner */}
            {pendingCodOrders.length > 0 && (
              <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5">
                  <Banknote className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-bold text-amber-200">
                      {pendingCodOrders.length} Delivered Order
                      {pendingCodOrders.length > 1 ? 's' : ''} Awaiting COD Cash Confirmation
                    </p>
                    <p className="text-xs text-amber-200/80">
                      Total pending confirmation: {formatPHP(todayStats.pendingCodAmount)}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setOrdersFilter('cod_pending');
                    onNavigate('/rider/orders');
                  }}
                  className="min-h-[42px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#141416] text-xs font-extrabold shrink-0"
                >
                  Confirm COD Now
                </button>
              </div>
            )}

            {/* Active Assigned Deliveries Preview */}
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-white">
                  Active Assigned Deliveries ({activeOrders.length})
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('/rider/orders')}
                  className="text-xs font-semibold text-amber-400 hover:text-amber-300 flex items-center gap-1"
                >
                  <span>View All Orders</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>

              {loadingOrders ? (
                <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-8 text-center text-xs text-zinc-400">
                  Syncing your assigned deliveries...
                </div>
              ) : activeOrders.length === 0 ? (
                <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-8 text-center space-y-2">
                  <Truck className="w-8 h-8 text-zinc-600 mx-auto" />
                  <p className="text-sm font-bold text-zinc-200">No active deliveries right now</p>
                  <p className="text-xs text-zinc-400">
                    {isOnline
                      ? 'Stay ONLINE — new orders assigned by Bailen Food Hub dispatch will appear here automatically.'
                      : 'Switch ONLINE above when you are ready to receive new delivery assignments.'}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {activeOrders.slice(0, 6).map((order) => (
                    <RiderOrderSummaryCard
                      key={order.id}
                      order={order}
                      liveStore={order.storeId ? storesById[order.storeId] || null : null}
                      isBusy={busyOrderId === order.id}
                      isPreLaunchMode={isPreLaunchMode}
                      onOpenDetails={() => openOrderDetail(order)}
                      onAction={(act) => void handleDeliveryAction(order, act)}
                      onOpenCod={() => {
                        setCodModalOrder(order);
                        setCodAmountInput(String(order.totalAmount));
                      }}
                      onRequestRelease={() => {
                        setReleaseModalOrder(order);
                        setReleaseReason('');
                      }}
                    />
                  ))}
                </div>
              )}
            </section>

            {/* Recent Delivery Activity */}
            {recentActivity.length > 0 && (
              <section className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-5 space-y-3">
                <h2 className="text-sm font-bold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-400" />
                  <span>Recent Delivery Activity</span>
                </h2>
                <div className="divide-y divide-zinc-800/80">
                  {recentActivity.map((ev) => (
                    <div
                      key={ev.id}
                      className="py-2.5 flex items-start justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-amber-300 mr-2">{ev.orderNumber}</span>
                        <span className="text-zinc-300">{ev.note}</span>
                      </div>
                      <span className="text-[11px] text-zinc-500 shrink-0 tabular-nums">
                        {formatDateTime(ev.timestampMs)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* ================= /rider/orders ================= */}
        {route === 'orders' && (
          <div className="space-y-4">
            {selectedOrder ? (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedOrderId(null);
                    onNavigate('/rider/orders', { replace: true });
                  }}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-400 hover:text-amber-300 min-h-[36px]"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>Back to Assigned Orders</span>
                </button>

                <RiderOrderDetailView
                  order={selectedOrder}
                  liveStore={
                    selectedOrder.storeId ? storesById[selectedOrder.storeId] || null : null
                  }
                  codRecord={codByOrderId.get(selectedOrder.id)}
                  isBusy={busyOrderId === selectedOrder.id}
                  isPreLaunchMode={isPreLaunchMode}
                  onAction={(act) => void handleDeliveryAction(selectedOrder, act)}
                  onCopyFeedback={(msg) => notify(msg)}
                  onOpenIssue={() => {
                    setIssueModalOrder(selectedOrder);
                    setIssueReason('customer_unavailable');
                    setIssueNote('');
                  }}
                  onOpenCod={() => {
                    setCodModalOrder(selectedOrder);
                    setCodAmountInput(String(selectedOrder.totalAmount));
                  }}
                  onRequestRelease={() => {
                    setReleaseModalOrder(selectedOrder);
                    setReleaseReason('');
                  }}
                  onReportPackaging={() => {
                    setPackagingModalOrder(selectedOrder);
                    setPackagingReason('unsealed_food');
                    setPackagingNotes('');
                  }}
                />
              </div>
            ) : (
              <>
                {acceptedBanner && (
                  <div className="rounded-xl bg-emerald-950/60 border border-emerald-500/50 p-3.5 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span className="font-bold text-emerald-200">
                        Order #{acceptedBanner.orderNumber} assigned to you — proceed to pickup.
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => setAcceptedBanner(null)}
                      className="p-1 text-emerald-300/70 hover:text-white"
                      aria-label="Dismiss"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                <RiderAvailableDispatchesSection
                  dispatches={availableDispatches}
                  loading={loadingDispatches}
                  rider={riderProfile}
                  isPreLaunchMode={isPreLaunchMode}
                  acceptingDispatchId={acceptingDispatchId}
                  nowTickMs={nowTickMs}
                  onAccept={(d) => void handleAcceptDispatch(d)}
                />

                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2">
                  <div>
                    <h1 className="text-lg font-extrabold text-white">Assigned Delivery Orders</h1>
                    <p className="text-xs text-zinc-400">
                      Live updates from Bailen Food Hub Dispatch · Tap any order for full details
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={syncingOrders}
                    onClick={() => void refreshSqlFallback(true)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-60 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 self-start sm:self-auto"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${syncingOrders ? 'animate-spin' : ''}`} />
                    <span>{syncingOrders ? 'Syncing...' : 'Sync'}</span>
                  </button>
                </div>

                {/* Filter Bar */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {[
                    { key: 'all', label: `All Active (${activeOrders.length})` },
                    { key: 'ready', label: `Ready for Pickup (${readyOrders.length})` },
                    { key: 'out', label: `Out for Delivery (${outForDeliveryOrders.length})` },
                    { key: 'cod_pending', label: `Pending COD (${pendingCodOrders.length})` },
                  ].map((tab) => (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setOrdersFilter(tab.key as typeof ordersFilter)}
                      className={`min-h-[40px] px-3.5 rounded-xl text-xs font-bold whitespace-nowrap border transition-colors ${
                        ordersFilter === tab.key
                          ? 'bg-[#991B1B] border-[#991B1B] text-white'
                          : 'bg-[#1A1A1E] border-zinc-800 text-zinc-300 hover:border-zinc-700'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                {loadingOrders ? (
                  <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-8 text-center text-xs text-zinc-400">
                    Loading assigned orders...
                  </div>
                ) : filteredActiveOrders.length === 0 ? (
                  <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-10 text-center space-y-2">
                    <Package className="w-8 h-8 text-zinc-600 mx-auto" />
                    <p className="text-sm font-bold text-zinc-200">No orders in this queue</p>
                    <p className="text-xs text-zinc-400">
                      Orders accepted by or assigned to {riderProfile.fullName} will appear here in real time.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {filteredActiveOrders.map((order) => (
                      <RiderOrderSummaryCard
                        key={order.id}
                        order={order}
                        liveStore={order.storeId ? storesById[order.storeId] || null : null}
                        isBusy={busyOrderId === order.id}
                        isPreLaunchMode={isPreLaunchMode}
                        onOpenDetails={() => openOrderDetail(order)}
                        onAction={(act) => void handleDeliveryAction(order, act)}
                        onOpenCod={() => {
                          setCodModalOrder(order);
                          setCodAmountInput(String(order.totalAmount));
                        }}
                        onRequestRelease={() => {
                          setReleaseModalOrder(order);
                          setReleaseReason('');
                        }}
                      />
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= /rider/history ================= */}
        {route === 'history' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-lg font-extrabold text-white">Delivery History</h1>
              <p className="text-xs text-zinc-400">
                Completed deliveries, cancelled assignments, and COD remittance tracking
              </p>
            </div>

            {/* Summary Metrics */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-zinc-400">Completed</p>
                <p className="text-xl font-extrabold text-emerald-400 mt-0.5 tabular-nums">
                  {orders.filter((o) => o.status === 'delivered').length}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-zinc-400">Total COD Collected</p>
                <p className="text-lg font-extrabold text-amber-300 mt-0.5 tabular-nums">
                  {formatPHP(
                    orders
                      .filter((o) => o.paymentStatus === 'collected')
                      .reduce((s, o) => s + Number(o.codCollectedAmount ?? o.totalAmount ?? 0), 0)
                  )}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-zinc-400">My Delivery Earnings</p>
                <p className="text-lg font-extrabold text-emerald-400 mt-0.5 tabular-nums">
                  {formatPHP(totalRiderFeeEarnings)}
                </p>
              </div>
              <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-3.5">
                <p className="text-[11px] font-semibold text-zinc-400">Admin Verified</p>
                <p className="text-xl font-extrabold text-white mt-0.5 tabular-nums">
                  {codCollections.filter((c) => c.reconciliationStatus === 'verified').length}
                </p>
              </div>
            </div>

            {/* Date & Status Filters */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Filter history by date"
                value={historyDateFilter}
                onChange={(e) => setHistoryDateFilter(e.target.value as typeof historyDateFilter)}
                className="min-h-[42px] px-3 rounded-xl bg-[#1A1A1E] border border-zinc-700 text-xs font-semibold text-zinc-200 focus:outline-none focus:border-amber-400"
              >
                <option value="all">All Dates</option>
                <option value="today">Today</option>
                <option value="7d">Last 7 Days</option>
                <option value="30d">Last 30 Days</option>
              </select>
              <select
                aria-label="Filter history by status"
                value={historyStatusFilter}
                onChange={(e) =>
                  setHistoryStatusFilter(e.target.value as typeof historyStatusFilter)
                }
                className="min-h-[42px] px-3 rounded-xl bg-[#1A1A1E] border border-zinc-700 text-xs font-semibold text-zinc-200 focus:outline-none focus:border-amber-400"
              >
                <option value="all">All Statuses</option>
                <option value="delivered">Delivered Only</option>
                <option value="cancelled">Cancelled Only</option>
                <option value="issues">With Reported Issues</option>
              </select>
            </div>

            {historyOrders.length === 0 ? (
              <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-10 text-center space-y-2">
                <History className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-sm font-bold text-zinc-200">No matching delivery records</p>
                <p className="text-xs text-zinc-400">
                  Completed or cancelled deliveries will appear here with COD status.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                {historyOrders.map((order) => {
                  const codRec = codByOrderId.get(order.id);
                  const feeTx = feeTxByOrderId.get(order.id);
                  const meta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.placed;
                  return (
                    <article
                      key={order.id}
                      role="button"
                      tabIndex={0}
                      data-feedback-card="true"
                      aria-label={`View delivery record ${order.orderNumber}`}
                      onClick={() => openOrderDetail(order)}
                      onKeyDown={(e) => handleCardKeyDown(e, () => openOrderDetail(order))}
                      className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 hover:border-amber-500/40 p-4 cursor-pointer transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-extrabold text-white">
                              {order.orderNumber}
                            </span>
                            <span className="text-[11px] font-bold uppercase tracking-wide text-amber-300">
                              {meta.label}
                            </span>
                          </div>
                          <p className="text-xs text-zinc-300 mt-1 truncate">
                            {order.deliveryAddress?.fullName} · Brgy.{' '}
                            {order.deliveryAddress?.barangay}
                          </p>
                          <p className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                            {formatDateTime(
                              order.deliveredAt || order.cancelledAt || order.updatedAt
                            )}
                          </p>
                        </div>

                        <div className="text-right shrink-0">
                          <p className="text-sm font-extrabold text-white tabular-nums">
                            {formatPHP(order.codCollectedAmount ?? order.totalAmount)}
                          </p>
                          <p
                            className={`text-[11px] font-bold mt-0.5 ${
                              order.paymentStatus === 'collected'
                                ? 'text-emerald-400'
                                : 'text-amber-400'
                            }`}
                          >
                            {order.paymentStatus === 'collected'
                              ? codRec?.reconciliationStatus === 'verified'
                                ? 'COD Verified'
                                : codRec?.reconciliationStatus === 'discrepancy'
                                ? 'COD Discrepancy'
                                : 'COD Collected'
                              : 'COD Pending'}
                          </p>
                        </div>
                      </div>

                      {feeTx && (
                        <div className="mt-2.5 pt-2.5 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                          <span className="text-zinc-400">
                            Delivery Fee: <strong className="text-zinc-200">{formatPHP(feeTx.deliveryFee)}</strong>
                          </span>
                          <span className="text-emerald-400 font-bold">
                            My Earning: {formatPHP(feeTx.riderEarnings)} ({feeTx.riderCommissionPercent}%)
                          </span>
                          <span className="text-zinc-400">
                            Platform: <strong className="text-zinc-300">{formatPHP(feeTx.platformCommission)}</strong>
                          </span>
                        </div>
                      )}

                      {order.deliveryIssueReason && (
                        <div className="mt-2.5 pt-2.5 border-t border-zinc-800 text-[11px] text-amber-300 flex items-center gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Issue reported: {order.deliveryIssueReason.replace(/_/g, ' ')}
                            {order.deliveryIssueResolved ? ' (Resolved)' : ' (Open)'}
                          </span>
                        </div>
                      )}
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ================= /rider/notifications ================= */}
        {route === 'notifications' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h1 className="text-lg font-extrabold text-white">Rider Notifications</h1>
                <p className="text-xs text-zinc-400">
                  New assignments, reassignments, cancellations, and admin dispatch notes
                </p>
              </div>
              {unreadNotifCount > 0 && (
                <button
                  type="button"
                  disabled={markingAllNotifsRead}
                  onClick={async () => {
                    if (markingAllNotifsRead) return;
                    setMarkingAllNotifsRead(true);
                    try {
                      await markAllRiderNotificationsRead(notifications);
                      notify('All rider notifications marked as read.');
                    } catch (err) {
                      notify(formatUserFriendlyError(err), 'error');
                    } finally {
                      setMarkingAllNotifsRead(false);
                    }
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-zinc-800 hover:bg-zinc-700 disabled:opacity-60 text-xs font-semibold text-amber-300 flex items-center gap-1.5"
                >
                  {markingAllNotifsRead ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCheck className="w-3.5 h-3.5" />
                  )}
                  <span>{markingAllNotifsRead ? 'Marking Read...' : 'Mark All Read'}</span>
                </button>
              )}
            </div>

            <div className="rounded-xl bg-[#1A1A1E] border border-zinc-800 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-zinc-300">
                <p className="font-bold text-white">Device Push Alerts</p>
                <p className="text-zinc-400 mt-0.5">
                  Enable browser/device notifications to hear new order assignments immediately.
                </p>
              </div>
              <button
                type="button"
                disabled={enablingPush}
                onClick={handleEnableRiderPush}
                className="min-h-[42px] px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-bold shrink-0"
              >
                {enablingPush ? 'Enabling...' : 'Enable Push Alerts'}
              </button>
            </div>

            {notifications.length === 0 ? (
              <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-10 text-center space-y-2">
                <Bell className="w-8 h-8 text-zinc-600 mx-auto" />
                <p className="text-sm font-bold text-zinc-200">No notifications yet</p>
                <p className="text-xs text-zinc-400">
                  When Bailen Food Hub assigns an order or sends an instruction, it will appear here.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {notifications.map((n) => (
                  <button
                    key={n.notificationId}
                    type="button"
                    onClick={() => {
                      if (!n.isRead) {
                        void markRiderNotificationRead(n.notificationId);
                      }
                      if (n.relatedOrderId) {
                        setSelectedOrderId(n.relatedOrderId);
                        onNavigate(`/rider/orders?orderId=${encodeURIComponent(n.relatedOrderId)}`);
                      }
                    }}
                    className={`w-full text-left rounded-2xl p-4 border transition-colors ${
                      n.isRead
                        ? 'bg-[#17171A] border-zinc-800/80'
                        : 'bg-[#22191A] border-amber-500/40'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                            {n.type}
                          </span>
                          {!n.isRead && (
                            <span className="text-[10px] font-bold uppercase text-red-400">
                              NEW
                            </span>
                          )}
                        </div>
                        <p className="text-sm font-bold text-white mt-0.5">{n.title}</p>
                        <p className="text-xs text-zinc-300 mt-1 leading-relaxed">{n.message}</p>
                      </div>
                      <span className="text-[11px] text-zinc-500 shrink-0 tabular-nums">
                        {formatDateTime(n.createdAt)}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ================= /rider/profile ================= */}
        {route === 'profile' && (
          <div className="space-y-5 max-w-2xl">
            <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-5 flex items-center gap-4">
              {riderProfile.profileImage ? (
                <img
                  src={riderProfile.profileImage}
                  alt={riderProfile.fullName}
                  className="w-16 h-16 rounded-2xl object-cover border border-amber-400/50"
                />
              ) : (
                <div className="w-16 h-16 rounded-2xl bg-[#991B1B] border border-amber-400/50 flex items-center justify-center text-xl font-extrabold text-amber-200">
                  {getRiderInitials(riderProfile.fullName)}
                </div>
              )}
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-wider text-amber-400">
                  {riderProfile.riderId || riderProfile.id} · Active Rider
                </p>
                <h1 className="text-lg font-extrabold text-white truncate">
                  {riderProfile.fullName}
                </h1>
                <p className="text-xs text-zinc-400 truncate">{riderProfile.email}</p>
              </div>
            </div>

            {/* Assigned Fleet Details (Admin-managed read-only) */}
            <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-5 space-y-3">
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <ShieldCheck className="w-4 h-4 text-amber-400" />
                <span>Registered Delivery Credentials</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="rounded-xl bg-[#141416] border border-zinc-800 p-3">
                  <p className="text-zinc-500">Rider ID</p>
                  <p className="font-bold text-white mt-0.5">
                    {riderProfile.riderId || riderProfile.id}
                  </p>
                </div>
                <div className="rounded-xl bg-[#141416] border border-zinc-800 p-3">
                  <p className="text-zinc-500">Account Status</p>
                  <p className="font-bold text-emerald-400 mt-0.5">Active &amp; Verified</p>
                </div>
                <div className="rounded-xl bg-[#141416] border border-zinc-800 p-3">
                  <p className="text-zinc-500">Vehicle Type</p>
                  <p className="font-bold text-white mt-0.5">{riderProfile.vehicleType}</p>
                </div>
                <div className="rounded-xl bg-[#141416] border border-zinc-800 p-3">
                  <p className="text-zinc-500">Plate Number</p>
                  <p className="font-bold text-white mt-0.5">{riderProfile.plateNumber}</p>
                </div>
              </div>
            </div>

            {/* Update Contact & Photo */}
            <form
              onSubmit={handleSaveProfile}
              className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-5 space-y-4"
            >
              <h2 className="text-sm font-bold text-white">Contact &amp; Profile Settings</h2>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Mobile Number
                </label>
                <input
                  type="tel"
                  required
                  value={profilePhone}
                  onChange={(e) => setProfilePhone(e.target.value)}
                  placeholder="0917 123 4567"
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#141416] border border-zinc-700 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Profile Photo URL (Optional)
                </label>
                <input
                  type="url"
                  value={profilePhotoUrl}
                  onChange={(e) => setProfilePhotoUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full min-h-[46px] px-3.5 rounded-xl bg-[#141416] border border-zinc-700 text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>
              <button
                type="submit"
                disabled={savingProfile}
                className="min-h-[46px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-[#141416] text-xs font-extrabold"
              >
                {savingProfile ? 'Saving Changes...' : 'Save Contact Settings'}
              </button>
            </form>

            {/* Security & Sign Out */}
            <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-5 space-y-3">
              <h2 className="text-sm font-bold text-white">Account Security</h2>
              <div className="flex flex-col sm:flex-row gap-3">
                <button
                  type="button"
                  disabled={sendingReset}
                  onClick={handleSendPasswordReset}
                  className="flex-1 min-h-[46px] px-4 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-bold text-amber-300 flex items-center justify-center gap-2"
                >
                  <KeyRound className="w-4 h-4" />
                  <span>{sendingReset ? 'Sending Email...' : 'Send Password Reset Email'}</span>
                </button>
                <button
                  type="button"
                  disabled={signingOut}
                  onClick={async () => {
                    if (signingOut) return;
                    setSigningOut(true);
                    try {
                      await signOut();
                      onNavigate('/rider/login', { replace: true });
                    } catch (err) {
                      notify(formatUserFriendlyError(err), 'error');
                    } finally {
                      setSigningOut(false);
                    }
                  }}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2"
                >
                  {signingOut ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <LogOut className="w-4 h-4" />
                  )}
                  <span>{signingOut ? 'Signing Out...' : 'Sign Out of Rider Portal'}</span>
                </button>
              </div>
            </div>

            <AppVersionUpdateCard dark />
          </div>
        )}
      </main>

      {/* Mobile Fixed Thumb-Zone Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 z-30 bg-[#141416]/95 backdrop-blur border-t border-zinc-800 rider-bottom-nav-safe">
        <div className="grid grid-cols-5 h-16">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = route === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => {
                  setSelectedOrderId(null);
                  onNavigate(item.path);
                }}
                className={`relative flex flex-col items-center justify-center gap-1 text-[10px] font-bold transition-colors ${
                  active ? 'text-amber-400' : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <div className="relative">
                  <Icon className="w-5 h-5" />
                  {item.badge && item.badge > 0 ? (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-4 px-1 rounded-full bg-[#991B1B] text-white text-[9px] font-extrabold flex items-center justify-center tabular-nums">
                      {item.badge > 9 ? '9+' : item.badge}
                    </span>
                  ) : null}
                </div>
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* ================= REPORT DELIVERY ISSUE MODAL ================= */}
      {issueModalOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center rider-modal-safe">
          <form
            onSubmit={handleSubmitDeliveryIssue}
            className="w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto rounded-2xl bg-[#1C1C20] border border-zinc-700 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                  Report Delivery Issue
                </p>
                <h3 className="text-base font-extrabold text-white">
                  {issueModalOrder.orderNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIssueModalOrder(null)}
                className="p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-zinc-400">
              Reporting an issue alerts Bailen Food Hub Administration immediately and keeps the order
              open (it will NOT be marked delivered).
            </p>

            <div className="space-y-2">
              {ISSUE_OPTIONS.map((opt) => (
                <label
                  key={opt.value}
                  className={`block rounded-xl p-3 border cursor-pointer transition-colors ${
                    issueReason === opt.value
                      ? 'bg-[#2A1718] border-[#991B1B] text-white'
                      : 'bg-[#141416] border-zinc-800 text-zinc-300'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <input
                      type="radio"
                      name="delivery_issue_reason"
                      checked={issueReason === opt.value}
                      onChange={() => setIssueReason(opt.value)}
                      className="accent-[#991B1B]"
                    />
                    <div>
                      <p className="text-xs font-bold">{opt.label}</p>
                      <p className="text-[11px] text-zinc-400">{opt.hint}</p>
                    </div>
                  </div>
                </label>
              ))}
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Additional Details for Admin (Optional)
              </label>
              <textarea
                rows={3}
                maxLength={240}
                value={issueNote}
                onChange={(e) => setIssueNote(e.target.value)}
                placeholder="e.g., Called 3 times, gate locked, customer requested 5:30 PM drop-off..."
                className="w-full p-3 rounded-xl bg-[#141416] border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setIssueModalOrder(null)}
                className="flex-1 min-h-[46px] rounded-xl border border-zinc-700 text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyOrderId === issueModalOrder.id}
                className="flex-1 min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#141416] text-xs font-extrabold"
              >
                {busyOrderId === issueModalOrder.id ? 'Submitting...' : 'Submit Issue Report'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= SEPARATE COD COLLECTION CONFIRMATION MODAL ================= */}
      {codModalOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center rider-modal-safe">
          <form
            onSubmit={handleConfirmCodCollection}
            className="w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto rounded-2xl bg-[#1C1C20] border border-emerald-700/60 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                  Cash on Delivery Confirmation
                </p>
                <h3 className="text-base font-extrabold text-white">
                  {codModalOrder.orderNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setCodModalOrder(null)}
                className="p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-[#141416] border border-zinc-800 p-3.5 flex items-center justify-between text-xs">
              <span className="text-zinc-400">Expected COD Total</span>
              <span className="text-base font-extrabold text-amber-300 tabular-nums">
                {formatPHP(codModalOrder.totalAmount)}
              </span>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Actual Cash Collected (PHP)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={codAmountInput}
                onChange={(e) => setCodAmountInput(e.target.value)}
                className="w-full min-h-[48px] px-4 rounded-xl bg-[#141416] border border-zinc-700 text-base font-bold text-white tabular-nums focus:outline-none focus:border-emerald-400"
              />
              {Number(codAmountInput) !== Number(codModalOrder.totalAmount) && (
                <p className="text-[11px] text-amber-300 mt-1.5">
                  Amount differs from expected order total — Bailen Food Hub Admin will review this
                  during COD reconciliation.
                </p>
              )}
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setCodModalOrder(null)}
                className="flex-1 min-h-[46px] rounded-xl border border-zinc-700 text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyOrderId === codModalOrder.id}
                className="flex-1 min-h-[46px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
              >
                <Banknote className="w-4 h-4" />
                <span>
                  {busyOrderId === codModalOrder.id ? 'Recording...' : 'Confirm Cash Collected'}
                </span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= CONTROLLED DISPATCH RELEASE REQUEST MODAL ================= */}
      {releaseModalOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center rider-modal-safe">
          <form
            onSubmit={handleSubmitReleaseRequest}
            className="w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto rounded-2xl bg-[#1C1C20] border border-amber-500/40 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                  Request Dispatch Release
                </p>
                <h3 className="text-base font-extrabold text-white">
                  Order #{releaseModalOrder.orderNumber}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setReleaseModalOrder(null)}
                className="p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-zinc-400 leading-relaxed">
              Accepted deliveries remain assigned to you until Bailen Food Hub Admin approves a release
              or reassigns another rider. State your exact reason below.
            </p>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Reason for Release (Required)
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                maxLength={220}
                value={releaseReason}
                onChange={(e) => setReleaseReason(e.target.value)}
                placeholder="e.g., Flat motorcycle tire near Poblacion I, cannot reach store on time..."
                className="w-full p-3 rounded-xl bg-[#141416] border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setReleaseModalOrder(null)}
                className="flex-1 min-h-[46px] rounded-xl border border-zinc-700 text-xs font-bold text-zinc-300"
              >
                Keep Delivery
              </button>
              <button
                type="submit"
                disabled={submittingRelease || releaseReason.trim().length < 5}
                className="flex-1 min-h-[46px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-[#141416] text-xs font-extrabold"
              >
                {submittingRelease ? 'Submitting...' : 'Submit Release Request'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= RIDER REPORT IMPROPER PACKAGING MODAL ================= */}
      {packagingModalOrder && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center rider-modal-safe">
          <form
            onSubmit={handleSubmitPackagingReport}
            className="w-full max-w-md max-h-[calc(100dvh-2rem-env(safe-area-inset-top)-env(safe-area-inset-bottom))] overflow-y-auto rounded-2xl bg-[#1C1C20] border border-red-500/40 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-red-400">
                  Report Improper Packaging
                </p>
                <h3 className="text-base font-extrabold text-white">
                  Order #{packagingModalOrder.orderNumber}
                </h3>
                <p className="text-[11px] text-zinc-400 mt-0.5">
                  {packagingModalOrder.storeName || 'Partner Store'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPackagingModalOrder(null)}
                className="p-1.5 text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-3 text-[11px] text-zinc-300 leading-relaxed">
              Reporting alerts Bailen Food Hub Admin for manual review. No automatic penalty is
              applied to the seller until Admin verifies the issue.
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Packaging / Handover Issue *
              </label>
              <select
                value={packagingReason}
                onChange={(e) => setPackagingReason(e.target.value as PackagingReportReason)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#141416] border border-zinc-700 text-xs text-white focus:outline-none focus:border-red-400"
              >
                {(Object.entries(PACKAGING_REPORT_REASON_LABELS) as [PackagingReportReason, string][]).map(
                  ([key, label]) => (
                    <option key={key} value={key}>
                      {label}
                    </option>
                  )
                )}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Exact Observations at Pickup (Required) *
              </label>
              <textarea
                rows={3}
                required
                minLength={5}
                maxLength={400}
                value={packagingNotes}
                onChange={(e) => setPackagingNotes(e.target.value)}
                placeholder="e.g., Soup container lid was loose and leaked into the paper bag during handover..."
                className="w-full p-3 rounded-xl bg-[#141416] border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-red-400"
              />
            </div>

            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setPackagingModalOrder(null)}
                className="flex-1 min-h-[46px] rounded-xl border border-zinc-700 text-xs font-bold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={submittingPackagingReport || packagingNotes.trim().length < 5}
                className="flex-1 min-h-[46px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-extrabold"
              >
                {submittingPackagingReport ? 'Sending...' : 'Submit Packaging Report'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// === Sub-components ===

function RiderAvailableDispatchesSection({
  dispatches,
  loading,
  rider,
  isPreLaunchMode,
  acceptingDispatchId,
  nowTickMs,
  onAccept,
}: {
  dispatches: DeliveryDispatch[];
  loading: boolean;
  rider: NonNullable<ReturnType<typeof useAuth>['riderProfile']>;
  isPreLaunchMode: boolean;
  acceptingDispatchId: string | null;
  nowTickMs: number;
  onAccept: (dispatch: DeliveryDispatch) => void;
}) {
  const eligibility = isRiderEligibleForOpenDispatch(rider);

  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-base font-bold text-white flex items-center gap-2">
            <Package className="w-4 h-4 text-amber-400" />
            <span>Available Deliveries ({dispatches.length})</span>
          </h2>
          <p className="text-[11px] text-zinc-400">
            Confirmed Ready-to-Pickup orders · First eligible online rider to accept gets the delivery
          </p>
        </div>
        {dispatches.length > 0 && (
          <span className="text-[11px] font-bold text-amber-300 tabular-nums">
            Live Open Queue
          </span>
        )}
      </div>

      {!eligibility.eligible && (
        <div className="rounded-xl bg-amber-950/40 border border-amber-500/40 p-3.5 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <span>{eligibility.reason}</span>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-6 text-center text-xs text-zinc-400">
          Listening for Ready-to-Pickup delivery requests...
        </div>
      ) : dispatches.length === 0 ? (
        <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-6 text-center space-y-1.5">
          <Bike className="w-7 h-7 text-zinc-600 mx-auto" />
          <p className="text-xs font-bold text-zinc-200">No open Ready-to-Pickup orders right now</p>
          <p className="text-[11px] text-zinc-400">
            When any Food, Grocery, Meat, or Fish seller marks an order Ready to Pickup, it appears here immediately.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {dispatches.map((dispatch) => {
            const isAccepting = acceptingDispatchId === dispatch.orderId;
            const waitText = formatDispatchWaitTimer(dispatch.readyAtMs, nowTickMs);
            return (
              <article
                key={dispatch.dispatchId}
                className="rounded-2xl bg-[#1A1A1E] border border-amber-500/35 p-4 flex flex-col justify-between gap-3.5 shadow-lg"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="text-sm font-extrabold text-white tabular-nums">
                          #{dispatch.orderNumber}
                        </p>
                        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-emerald-950/70 border border-emerald-500/40 text-emerald-300">
                          Ready for Pickup
                        </span>
                      </div>
                      <p className="text-xs font-bold text-amber-300 mt-1 truncate">
                        {dispatch.storeName} · {dispatch.storeCategory}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <p className="text-sm font-extrabold text-emerald-400">
                        Est. {formatPHP(dispatch.riderEarningsEstimate)}
                      </p>
                      <p className="text-[10px] text-zinc-400">
                        Delivery Fee {formatPHP(dispatch.deliveryFee)}
                      </p>
                    </div>
                  </div>

                  <div className="rounded-xl bg-[#141416] border border-zinc-800 p-3 space-y-1.5 text-xs">
                    <p className="text-zinc-300 flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Pickup Area</span>
                      <span className="font-semibold text-white text-right">{dispatch.pickupArea}</span>
                    </p>
                    <p className="text-zinc-300 flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Drop-off Barangay</span>
                      <span className="font-semibold text-amber-200 text-right">
                        Brgy. {dispatch.deliveryBarangay}
                      </span>
                    </p>
                    <p className="text-zinc-300 flex items-center justify-between gap-2">
                      <span className="text-zinc-400">Distance / Items</span>
                      <span className="font-semibold text-zinc-200 text-right tabular-nums">
                        {typeof dispatch.deliveryDistanceKm === 'number'
                          ? `${dispatch.deliveryDistanceKm.toFixed(2)} km · `
                          : ''}
                        {dispatch.itemCount} item{dispatch.itemCount !== 1 ? 's' : ''}
                      </span>
                    </p>
                    {dispatch.itemSummaryPreview && (
                      <p className="text-[11px] text-zinc-400 pt-1 border-t border-zinc-800/80">
                        {dispatch.itemSummaryPreview}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300 tabular-nums whitespace-nowrap">
                    <Clock className="w-3.5 h-3.5" />
                    <span>Waiting {waitText}</span>
                  </span>
                  <button
                    type="button"
                    disabled={!eligibility.eligible || isAccepting || Boolean(acceptingDispatchId) || isPreLaunchMode}
                    onClick={() => onAccept(dispatch)}
                    className="min-h-[44px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 disabled:cursor-not-allowed text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
                  >
                    {isAccepting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Accepting...</span>
                      </>
                    ) : isPreLaunchMode ? (
                      <span>Pre-Launch Locked</span>
                    ) : (
                      <>
                        <Check className="w-4 h-4" />
                        <span>Accept Delivery</span>
                      </>
                    )}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

function RiderOrderSummaryCard({
  order,
  liveStore,
  isBusy,
  isPreLaunchMode,
  onOpenDetails,
  onAction,
  onOpenCod,
  onRequestRelease,
}: {
  order: Order;
  liveStore: MarketplaceStore | null;
  isBusy: boolean;
  isPreLaunchMode: boolean;
  onOpenDetails: () => void;
  onAction: (act: RiderWorkflowAction) => void;
  onOpenCod: () => void;
  onRequestRelease: () => void;
}) {
  const stageInfo = resolveUnifiedOrderStage(order);
  const actions = getAvailableRiderActions(order);
  const seller = resolveSellerPickupDetails(order, liveStore);
  const customer = resolveCustomerDeliveryDetails(order);
  const hideContact = isOrderCompletedForPrivacy(order);

  const isHeadingToPickup =
    order.status === 'confirmed' ||
    order.status === 'preparing' ||
    order.status === 'ready_for_delivery' ||
    order.status === 'rider_assigned';

  const sellerNavUrl = !hideContact
    ? buildExactNavigationUrl(seller.coordinates) ||
      buildAddressOnlyGoogleMapsUrl(seller.completeAddress)
    : null;

  const customerNavUrl = !hideContact
    ? buildExactNavigationUrl(customer.coordinates) ||
      buildAddressOnlyGoogleMapsUrl(customer.completeAddress)
    : null;

  return (
    <article className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-4 flex flex-col justify-between gap-3.5 shadow-lg">
      <div className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <p className="text-sm font-extrabold text-white">{order.orderNumber}</p>
              <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300">
                {stageInfo.label}
              </span>
            </div>
            <p className="text-[11px] text-zinc-400 mt-1">
              Prep: <span className="text-zinc-200 font-semibold">{stageInfo.preparationStatusLabel}</span>
            </p>
          </div>
          <div className="text-right shrink-0">
            <p className="text-base font-extrabold text-amber-300 tabular-nums">
              {formatPHP(order.totalAmount)}
            </p>
            <p className="text-[10px] font-bold uppercase text-zinc-400">
              {order.paymentStatus === 'collected' ? 'COD Collected' : 'COD to Collect'}
            </p>
          </div>
        </div>

        {/* 1. Seller / Pickup Snapshot */}
        <div className="rounded-xl bg-[#141416] border border-amber-500/20 p-3 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-[10px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1">
              <Store className="w-3 h-3" />
              1. Seller Pickup
            </p>
            {!hideContact && (
              <span
                className={`text-[10px] font-mono tabular-nums ${
                  seller.hasPin ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {seller.hasPin && seller.coordinates
                  ? formatCoordinates(seller.coordinates.lat, seller.coordinates.lng)
                  : 'No Store Pin'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2.5">
            {seller.storeLogoUrl ? (
              <div className="w-8 h-8 rounded-lg overflow-hidden border border-zinc-700 shrink-0 bg-zinc-900">
                <FoodImage
                  src={seller.storeLogoUrl}
                  alt={seller.storeName}
                  aspectClass="w-full h-full"
                />
              </div>
            ) : (
              <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                <Store className="w-4 h-4 text-amber-400" />
              </div>
            )}
            <div className="min-w-0">
              <p className="font-bold text-white truncate">{seller.storeName}</p>
              <p className="text-[11px] text-zinc-300 truncate">
                {seller.completeAddress || 'Open order details for pickup address'}
              </p>
            </div>
          </div>
          {!hideContact && seller.sellerPhone && (
            <p className="text-[11px] text-zinc-400">
              Seller: <span className="text-zinc-200 font-semibold">{seller.sellerName || seller.storeName}</span> ·{' '}
              <span className="font-mono text-emerald-300">{seller.sellerPhone}</span>
            </p>
          )}
        </div>

        {/* 2. Customer / Delivery Snapshot */}
        <div className="rounded-xl bg-[#141416] border border-zinc-800/80 p-3 space-y-1.5 text-xs">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <p className="text-[10px] font-bold uppercase tracking-wider text-red-300 flex items-center gap-1">
              <User className="w-3 h-3" />
              2. Customer Delivery
            </p>
            {!hideContact && (
              <span
                className={`text-[10px] font-mono tabular-nums ${
                  customer.hasPin ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {customer.hasPin && customer.coordinates
                  ? formatCoordinates(customer.coordinates.lat, customer.coordinates.lng)
                  : 'No Customer Pin'}
              </span>
            )}
          </div>
          <p className="font-bold text-white">
            {customer.customerName}
            {!hideContact && customer.customerPhone ? (
              <span className="ml-2 font-mono text-[11px] font-semibold text-emerald-300">
                {customer.customerPhone}
              </span>
            ) : null}
          </p>
          <p className="text-zinc-300 flex items-start gap-1.5">
            <MapPin className="w-3.5 h-3.5 text-red-400 shrink-0 mt-0.5" />
            <span>
              {hideContact
                ? `Brgy. ${customer.barangay}, Bailen, Cavite (details hidden after completion)`
                : customer.completeAddress}
            </span>
          </p>
          <div className="space-y-1 pt-1 border-t border-zinc-800/80">
            <p className="text-zinc-400 text-[11px]">
              {order.items.reduce((s, it) => s + it.quantity, 0)} item
              {order.items.reduce((s, it) => s + it.quantity, 0) !== 1 ? 's' : ''} ·{' '}
              {order.items.map((it) => `${it.quantity}× ${it.name}`).join(', ')}
            </p>
            {order.items.some(
              (it) =>
                (Array.isArray(it.selectedOptions) && it.selectedOptions.length > 0) ||
                Boolean(it.specialInstructions)
            ) && (
              <div className="rounded-lg bg-zinc-900/90 border border-zinc-800 px-2.5 py-2 space-y-1 text-[11px]">
                {order.items.map((it, idx) => {
                  const grouped = groupSelectedOptionsForDisplay(it.selectedOptions);
                  const note = (it.specialInstructions || '').trim();
                  if (grouped.length === 0 && !note) return null;
                  return (
                    <div key={`${it.menuItemId}_${idx}`} className="space-y-0.5">
                      <p className="font-semibold text-amber-300">
                        {it.quantity}× {it.name}
                      </p>
                      {grouped.length > 0 && (
                        <p className="text-zinc-300 leading-snug">
                          {grouped
                            .map(
                              (g) =>
                                `${g.groupName}: ${g.items
                                  .map((o) => `${o.quantity > 1 ? `${o.quantity}× ` : ''}${o.optionName}`)
                                  .join(', ')}`
                            )
                            .join(' · ')}
                        </p>
                      )}
                      {note && <p className="text-amber-200/90">Note: {note}</p>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {order.deliveryIssueReason && !order.deliveryIssueResolved && (
          <div className="rounded-lg bg-amber-950/50 border border-amber-600/40 px-3 py-2 text-[11px] text-amber-200 flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-400" />
            <span>Issue reported: {order.deliveryIssueReason.replace(/_/g, ' ')}</span>
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-1">
        <button
          type="button"
          onClick={onOpenDetails}
          className="min-h-[44px] px-3.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-bold text-zinc-200"
        >
          Full Details
        </button>

        {isHeadingToPickup && sellerNavUrl && (
          <a
            href={sellerNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 border bg-amber-500/15 border-amber-500/45 hover:bg-amber-500/25 text-amber-300"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Nav to Store</span>
          </a>
        )}

        {customerNavUrl && (
          <a
            href={customerNavUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-3.5 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 border bg-red-950/60 border-red-500/45 hover:bg-red-900/60 text-red-200"
          >
            <Navigation className="w-3.5 h-3.5" />
            <span>Navigate to Customer</span>
          </a>
        )}

        {actions.primaryNextAction === 'arrive_store' && (
          <button
            type="button"
            disabled={isBusy || isPreLaunchMode}
            onClick={() => onAction('arrive_store')}
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-[#141416] text-xs font-extrabold"
          >
            {isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Arrived at Store'}
          </button>
        )}

        {actions.primaryNextAction === 'pickup' && (
          <button
            type="button"
            disabled={isBusy || isPreLaunchMode}
            onClick={() => onAction('pickup')}
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold"
          >
            {isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Confirm Order Picked Up'}
          </button>
        )}

        {actions.primaryNextAction === 'start_delivery' && (
          <button
            type="button"
            disabled={isBusy || isPreLaunchMode}
            onClick={() => onAction('start_delivery')}
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold"
          >
            {isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Start Delivery'}
          </button>
        )}

        {actions.canArriveAtCustomer && (
          <button
            type="button"
            disabled={isBusy || isPreLaunchMode}
            onClick={() => onAction('arrive_customer')}
            className="min-h-[44px] px-3.5 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold"
          >
            {isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Arrived at Customer'}
          </button>
        )}

        {actions.primaryNextAction === 'deliver' && (
          <button
            type="button"
            disabled={isBusy || isPreLaunchMode}
            onClick={() => onAction('deliver')}
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-1.5"
          >
            <Check className="w-4 h-4" />
            <span>{isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Confirm Delivered'}</span>
          </button>
        )}

        {actions.needsCod && (
          <button
            type="button"
            disabled={isBusy || isPreLaunchMode}
            onClick={onOpenCod}
            className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-[#141416] text-xs font-extrabold flex items-center justify-center gap-1.5"
          >
            <Banknote className="w-4 h-4" />
            <span>{isPreLaunchMode ? 'COD Paused' : 'Confirm COD Collected'}</span>
          </button>
        )}

        {(order.status === 'rider_assigned' || order.status === 'ready_for_delivery') && (
          order.releaseRequested ? (
            <span className="min-h-[44px] px-3 rounded-xl border border-amber-500/40 bg-amber-950/40 text-amber-300 text-[11px] font-bold inline-flex items-center">
              Release Requested · Pending Admin
            </span>
          ) : (
            <button
              type="button"
              disabled={isBusy || isPreLaunchMode}
              onClick={onRequestRelease}
              className="min-h-[44px] px-3 rounded-xl border border-zinc-700 hover:border-amber-500/50 text-zinc-300 hover:text-amber-300 text-xs font-bold whitespace-nowrap"
            >
              Request Release
            </button>
          )
        )}
      </div>
    </article>
  );
}

function RiderOrderDetailView({
  order,
  liveStore,
  codRecord,
  isBusy,
  isPreLaunchMode,
  onAction,
  onCopyFeedback,
  onOpenIssue,
  onOpenCod,
  onRequestRelease,
  onReportPackaging,
}: {
  order: Order;
  liveStore: MarketplaceStore | null;
  codRecord?: RiderCodCollection;
  isBusy: boolean;
  isPreLaunchMode: boolean;
  onAction: (act: RiderWorkflowAction) => void;
  onCopyFeedback: (message: string) => void;
  onOpenIssue: () => void;
  onOpenCod: () => void;
  onRequestRelease: () => void;
  onReportPackaging: () => void;
}) {
  const stageInfo = resolveUnifiedOrderStage(order);
  const actions = getAvailableRiderActions(order);
  const seller = resolveSellerPickupDetails(order, liveStore);
  const customer = resolveCustomerDeliveryDetails(order);
  const hideContact = isOrderCompletedForPrivacy(order);

  const [mapFocus, setMapFocus] = useState<RiderMapFocusTarget>('both');
  const [fullMapModalFocus, setFullMapModalFocus] = useState<RiderMapFocusTarget | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<'seller' | 'customer' | null>(null);

  const sellerExactNavUrl = buildExactNavigationUrl(seller.coordinates);
  const sellerFallbackNavUrl = !sellerExactNavUrl
    ? buildAddressOnlyGoogleMapsUrl(seller.completeAddress)
    : null;

  const customerExactNavUrl = buildExactNavigationUrl(customer.coordinates);
  const customerFallbackNavUrl = !customerExactNavUrl
    ? buildAddressOnlyGoogleMapsUrl(customer.completeAddress)
    : null;

  const handleCopyAddress = async (target: 'seller' | 'customer', text: string) => {
    const ok = await copyTextToClipboard(text);
    if (ok) {
      setCopiedTarget(target);
      onCopyFeedback(
        target === 'seller'
          ? 'Store pickup address copied to clipboard.'
          : 'Customer delivery address copied to clipboard.'
      );
      window.setTimeout(() => {
        setCopiedTarget((prev) => (prev === target ? null : prev));
      }, 2000);
    } else {
      onCopyFeedback('Could not access clipboard. Please copy the address manually.');
    }
  };

  return (
    <div className="rounded-2xl bg-[#1A1A1E] border border-zinc-800 p-4 sm:p-6 space-y-5">
      {/* Order Header & Status Summary */}
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-zinc-800">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-extrabold uppercase tracking-wider px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-300">
              {stageInfo.label}
            </span>
            <span className="text-[11px] font-semibold px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-zinc-300">
              {order.paymentMethod === 'COD' ? 'Cash on Delivery (COD)' : order.paymentMethod}
            </span>
          </div>
          <h2 className="text-xl font-extrabold text-white">{order.orderNumber}</h2>
          <p className="text-[11px] font-mono text-zinc-500">Order ID: {order.id}</p>
          <p className="text-xs text-zinc-400">
            Placed {formatDateTime(order.createdAt)} · ETA {order.estimatedDeliveryTime}
          </p>
        </div>

        <div className="text-right">
          <p className="text-xs font-semibold text-zinc-400">Order Total (COD)</p>
          <p className="text-2xl font-extrabold text-amber-300 tabular-nums">
            {formatPHP(order.totalAmount)}
          </p>
          <p
            className={`text-xs font-bold mt-0.5 ${
              order.paymentStatus === 'collected' ? 'text-emerald-400' : 'text-amber-400'
            }`}
          >
            {order.paymentStatus === 'collected'
              ? `COD Collected (${formatPHP(order.codCollectedAmount ?? order.totalAmount)})`
              : 'Pending Cash Collection'}
          </p>
        </div>
      </div>

      {/* Sequential 5-Step Rider Delivery Workflow */}
      {order.status !== 'cancelled' && (
        <section className="rounded-2xl bg-[#141416] border border-zinc-800 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-400 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5" />
              Rider Pickup &amp; Delivery Workflow
            </p>
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-zinc-400">
                Prep: <strong className="text-zinc-100">{stageInfo.preparationStatusLabel}</strong>
              </span>
              <span className="text-zinc-600">·</span>
              <span className="text-zinc-400">
                Delivery:{' '}
                <strong className="text-amber-300">{stageInfo.pickupDeliveryStatusLabel}</strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
            {RIDER_WORKFLOW_STEPS.map((s) => {
              const isDone = stageInfo.stepNumber > s.step || order.status === 'delivered';
              const isCurrent = stageInfo.stepNumber === s.step && order.status !== 'delivered';
              return (
                <div
                  key={s.step}
                  className={`rounded-xl p-2.5 border text-xs transition-colors ${
                    isDone
                      ? 'bg-emerald-950/40 border-emerald-700/50 text-emerald-200'
                      : isCurrent
                        ? 'bg-amber-950/40 border-amber-500/60 text-amber-100'
                        : 'bg-zinc-950/70 border-zinc-800 text-zinc-500'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-extrabold">
                    <span
                      className={`w-5 h-5 rounded-full flex items-center justify-center text-[10px] shrink-0 ${
                        isDone
                          ? 'bg-emerald-500 text-[#141416]'
                          : isCurrent
                            ? 'bg-amber-400 text-[#141416]'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {isDone ? '✓' : s.step}
                    </span>
                    <span className="truncate">{s.title}</span>
                  </div>
                  <p className="text-[10px] opacity-80 mt-1 leading-snug">{s.subtitle}</p>
                </div>
              );
            })}
          </div>

          {/* Recorded Delivery Milestone Timestamps */}
          {(() => {
            const milestones = getRiderMilestoneTimestamps(order);
            const items = [
              { label: 'Arrived at Store', ms: milestones.arrivedAtStoreMs },
              { label: 'Picked Up', ms: milestones.pickedUpMs },
              { label: 'On the Way', ms: milestones.onTheWayMs },
              { label: 'At Customer', ms: milestones.arrivedAtCustomerMs },
              { label: 'Delivered', ms: milestones.deliveredMs },
            ].filter((m) => m.ms > 0);
            if (items.length === 0) return null;
            return (
              <div className="flex flex-wrap gap-2 pt-1">
                {items.map((m) => (
                  <span
                    key={m.label}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-[10px] text-zinc-300"
                  >
                    <Clock className="w-3 h-3 text-amber-400" />
                    <span className="font-semibold text-zinc-400">{m.label}:</span>
                    <span className="font-mono text-zinc-100">{formatDateTime(m.ms)}</span>
                  </span>
                ))}
              </div>
            );
          })()}

          {/* Contextual Sequential Action Buttons */}
          {!hideContact && (
            <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 pt-1">
              {actions.canAcknowledge && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={() => onAction('acknowledge')}
                  className="min-h-[46px] px-4 rounded-xl border border-amber-500/50 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-50 disabled:cursor-not-allowed text-amber-300 text-xs font-extrabold"
                >
                  {isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Acknowledge Assignment'}
                </button>
              )}

              {actions.canArriveAtStore && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={() => onAction('arrive_store')}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-[#141416] text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  <Store className="w-4 h-4" />
                  <span>{isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Step 2: Confirm Arrival at Store'}</span>
                </button>
              )}

              {actions.canPickup && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={() => onAction('pickup')}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  <Package className="w-4 h-4" />
                  <span>{isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Step 3: Confirm Order Picked Up'}</span>
                </button>
              )}

              {actions.canStartDelivery && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={() => onAction('start_delivery')}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  <Truck className="w-4 h-4" />
                  <span>{isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Step 4: Start Delivery'}</span>
                </button>
              )}

              {actions.canArriveAtCustomer && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={() => onAction('arrive_customer')}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  <MapPin className="w-4 h-4" />
                  <span>{isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Step 4B: Arrived at Customer Location'}</span>
                </button>
              )}

              {actions.canDeliver && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={() => onAction('deliver')}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-extrabold flex items-center justify-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  <span>{isPreLaunchMode ? 'Pre-Launch Locked' : isBusy ? 'Updating...' : 'Step 5: Confirm Successful Delivery'}</span>
                </button>
              )}

              {(order.status === 'rider_assigned' || order.status === 'ready_for_delivery') && (
                order.releaseRequested ? (
                  <span className="min-h-[46px] px-4 rounded-xl border border-amber-500/40 bg-amber-950/40 text-amber-300 text-xs font-bold inline-flex items-center">
                    Release Requested — Pending Admin Review
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isBusy || isPreLaunchMode}
                    onClick={onRequestRelease}
                    className="min-h-[46px] px-4 rounded-xl border border-zinc-700 hover:border-amber-500/50 text-zinc-300 hover:text-amber-300 text-xs font-bold whitespace-nowrap"
                  >
                    Request Dispatch Release
                  </button>
                )
              )}
            </div>
          )}
        </section>
      )}

      {/* Privacy Notice After Order Completion */}
      {hideContact && (
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-700 p-4 flex items-start gap-3 text-xs">
          <Lock className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <p className="font-bold text-white">
              Contact &amp; Location Details Hidden (Privacy Policy)
            </p>
            <p className="text-zinc-400">
              This order is {order.status === 'delivered' ? 'completed' : 'cancelled'}. Seller and customer phone numbers, exact map pins, and navigation links are automatically hidden to protect user privacy.
            </p>
          </div>
        </div>
      )}

      {/* === 1. SELLER / PICKUP DETAILS & 2. CUSTOMER / DELIVERY DETAILS === */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* 1. SELLER / PICKUP DETAILS CARD */}
        <section className="rounded-2xl bg-[#141416] border border-amber-500/30 p-4 sm:p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-12 rounded-xl overflow-hidden border border-amber-400/40 bg-zinc-900 shrink-0">
                {seller.storeLogoUrl ? (
                  <FoodImage
                    src={seller.storeLogoUrl}
                    alt={seller.storeName}
                    aspectClass="w-full h-full"
                  />
                ) : (
                  <div className="w-full h-full flex items-center justify-center bg-amber-500/15">
                    <Store className="w-5 h-5 text-amber-400" />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-400">
                  1. Seller / Pickup Details
                </p>
                <h3 className="text-base font-extrabold text-white truncate">{seller.storeName}</h3>
                {seller.sellerName && (
                  <p className="text-xs text-zinc-300 truncate">
                    Seller: <span className="font-semibold text-white">{seller.sellerName}</span>
                  </p>
                )}
              </div>
            </div>
            {seller.operatingHours && (
              <span className="text-[10px] font-semibold px-2 py-1 rounded-lg bg-zinc-900 border border-zinc-800 text-zinc-300 shrink-0">
                {seller.operatingHours}
              </span>
            )}
          </div>

          <div className="space-y-2 text-xs">
            {/* Seller Contact Number */}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2">
              <span className="text-zinc-400">Seller Contact</span>
              {hideContact ? (
                <span className="text-zinc-500 italic">Hidden after completion</span>
              ) : seller.sellerPhone ? (
                <span className="font-mono font-bold text-emerald-300">{seller.sellerPhone}</span>
              ) : (
                <span className="text-zinc-500">Not listed</span>
              )}
            </div>

            {/* Complete Store Address */}
            <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-1">
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Complete Store Address
              </p>
              <p className="text-zinc-100 leading-relaxed">
                {hideContact
                  ? seller.barangay
                    ? `Brgy. ${seller.barangay}, Bailen, Cavite`
                    : seller.storeName
                  : seller.completeAddress || 'Address not provided by store'}
              </p>
              {!hideContact && (
                <div className="pt-1.5 border-t border-zinc-800/80 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-zinc-400">Store Map Pin</span>
                  {seller.hasPin && seller.coordinates ? (
                    <span className="font-mono text-emerald-300 font-semibold">
                      {formatCoordinates(seller.coordinates.lat, seller.coordinates.lng)}
                    </span>
                  ) : (
                    <span className="text-amber-300 font-semibold">
                      Map pin unavailable — use address above
                    </span>
                  )}
                </div>
              )}
              {!hideContact && seller.mapAddress && (
                <p className="text-[11px] text-zinc-400">Pin Address: {seller.mapAddress}</p>
              )}
            </div>

            {/* Operating Hours & Pickup Instructions */}
            {seller.operatingHours && (
              <p className="text-zinc-400 flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>
                  <strong className="text-zinc-200">Operating Hours:</strong> {seller.operatingHours}
                </span>
              </p>
            )}

            <div className="rounded-xl bg-amber-950/35 border border-amber-500/30 p-3 space-y-0.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                Seller Pickup Instructions
              </p>
              <p className="text-amber-100/95 leading-relaxed">
                {seller.pickupInstructions ||
                  'Present Order ID at the store pickup counter and verify all food items & add-ons before departure.'}
              </p>
            </div>
          </div>

          {/* Seller Action Buttons */}
          {!hideContact && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              {seller.sellerPhone ? (
                <a
                  href={`tel:${seller.sellerPhone.replace(/\s+/g, '')}`}
                  className="min-h-[42px] px-3 rounded-xl bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-600/45 text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Call Seller</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="min-h-[42px] px-3 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-500 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-not-allowed"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>No Seller Phone</span>
                </button>
              )}

              <button
                type="button"
                disabled={!seller.hasPin}
                onClick={() => {
                  setMapFocus('pickup');
                  setFullMapModalFocus('pickup');
                }}
                className="min-h-[42px] px-3 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-45 disabled:cursor-not-allowed border border-amber-500/40 text-amber-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{seller.hasPin ? 'View Pickup Location' : 'No Pickup Pin'}</span>
              </button>

              {sellerExactNavUrl ? (
                <a
                  href={sellerExactNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 min-h-[44px] px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#141416] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Navigation className="w-4 h-4" />
                  <span>Navigate to Store (Google Maps)</span>
                </a>
              ) : sellerFallbackNavUrl ? (
                <a
                  href={sellerFallbackNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 min-h-[44px] px-3.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Navigation className="w-4 h-4" />
                  <span>Navigate to Store by Address (No Pin Saved)</span>
                </a>
              ) : null}

              <button
                type="button"
                disabled={!seller.completeAddress}
                onClick={() => void handleCopyAddress('seller', seller.completeAddress)}
                className="col-span-2 min-h-[40px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 border border-zinc-700 text-zinc-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedTarget === 'seller' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Store Address Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Store Address</span>
                  </>
                )}
              </button>

              {(order.status === 'ready_for_delivery' ||
                order.status === 'rider_assigned' ||
                order.status === 'out_for_delivery') && (
                <button
                  type="button"
                  disabled={isBusy || isPreLaunchMode}
                  onClick={onReportPackaging}
                  className="col-span-2 min-h-[40px] px-3 rounded-xl bg-red-950/50 hover:bg-red-900/50 disabled:opacity-45 border border-red-500/40 text-red-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-red-400" />
                  <span>Report Improper Packaging</span>
                </button>
              )}
            </div>
          )}
        </section>

        {/* 2. CUSTOMER / DELIVERY DETAILS CARD */}
        <section className="rounded-2xl bg-[#141416] border border-red-500/30 p-4 sm:p-5 space-y-3.5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-12 h-12 rounded-xl bg-red-950/70 border border-red-500/40 flex items-center justify-center shrink-0">
                <User className="w-5 h-5 text-red-300" />
              </div>
              <div className="min-w-0">
                <p className="text-[10px] font-extrabold uppercase tracking-wider text-red-300">
                  2. Customer / Delivery Details
                </p>
                <h3 className="text-base font-extrabold text-white truncate">
                  {customer.customerName}
                </h3>
                <p className="text-[11px] font-mono text-zinc-400 truncate">
                  Order: {customer.orderNumber}
                </p>
              </div>
            </div>
            {customer.barangay && (
              <span className="text-[10px] font-bold px-2 py-1 rounded-lg bg-red-950/60 border border-red-500/35 text-red-200 shrink-0">
                Brgy. {customer.barangay}
              </span>
            )}
          </div>

          <div className="space-y-2 text-xs">
            {/* Customer Registered Phone Number */}
            <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2">
              <span className="text-zinc-400">Registered Phone</span>
              {hideContact ? (
                <span className="text-zinc-500 italic">Hidden after completion</span>
              ) : customer.customerPhone ? (
                <span className="font-mono font-bold text-emerald-300">
                  {customer.customerPhone}
                </span>
              ) : (
                <span className="text-zinc-500">Not listed</span>
              )}
            </div>

            {/* Complete Customer Delivery Address + Barangay & Additional Details */}
            <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-1.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">
                Complete Delivery Address
              </p>
              <p className="text-zinc-100 leading-relaxed">
                {hideContact
                  ? `Brgy. ${customer.barangay || 'Bailen'}, Cavite (full address hidden after completion)`
                  : customer.completeAddress}
              </p>
              {!hideContact && (
                <div className="space-y-1 text-[11px] text-zinc-300 pt-1 border-t border-zinc-800/80">
                  <p>
                    <strong className="text-zinc-400">Barangay:</strong> Brgy. {customer.barangay || '—'}
                  </p>
                  {customer.houseNumber && (
                    <p>
                      <strong className="text-zinc-400">House / Unit:</strong> {customer.houseNumber}
                    </p>
                  )}
                  {customer.streetAddress && (
                    <p>
                      <strong className="text-zinc-400">Street / Sitio:</strong>{' '}
                      {customer.streetAddress}
                    </p>
                  )}
                  {customer.landmark && (
                    <p>
                      <strong className="text-zinc-400">Landmark:</strong> {customer.landmark}
                    </p>
                  )}
                </div>
              )}

              {!hideContact && (
                <div className="pt-1.5 border-t border-zinc-800/80 flex items-center justify-between gap-2 text-[11px]">
                  <span className="text-zinc-400">Customer Map Pin</span>
                  {customer.hasPin && customer.coordinates ? (
                    <span className="font-mono text-emerald-300 font-semibold">
                      {formatCoordinates(customer.coordinates.lat, customer.coordinates.lng)}
                    </span>
                  ) : (
                    <span className="text-amber-300 font-semibold">
                      Map pin unavailable — use address above
                    </span>
                  )}
                </div>
              )}
              {!hideContact && customer.mapAddress && (
                <p className="text-[11px] text-zinc-400">Pin Address: {customer.mapAddress}</p>
              )}
            </div>

            {/* Customer Delivery Instructions */}
            <div className="rounded-xl bg-red-950/30 border border-red-500/25 p-3 space-y-0.5">
              <p className="text-[10px] font-bold uppercase tracking-wider text-red-300">
                Customer Delivery Instructions
              </p>
              <p className="text-zinc-200 leading-relaxed">
                {customer.deliveryInstructions ||
                  'No special delivery instructions provided. Call customer upon arrival.'}
              </p>
            </div>
          </div>

          {/* Customer Action Buttons */}
          {!hideContact && (
            <div className="grid grid-cols-2 gap-2 pt-1">
              {customer.customerPhone ? (
                <a
                  href={`tel:${customer.customerPhone.replace(/\s+/g, '')}`}
                  className="min-h-[42px] px-3 rounded-xl bg-emerald-950/70 hover:bg-emerald-900/70 border border-emerald-600/45 text-emerald-300 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>Call Customer</span>
                </a>
              ) : (
                <button
                  type="button"
                  disabled
                  className="min-h-[42px] px-3 rounded-xl bg-zinc-900 border border-zinc-800 text-zinc-500 text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-not-allowed"
                >
                  <Phone className="w-3.5 h-3.5" />
                  <span>No Customer Phone</span>
                </button>
              )}

              <button
                type="button"
                disabled={!customer.hasPin}
                onClick={() => {
                  setMapFocus('delivery');
                  setFullMapModalFocus('delivery');
                }}
                className="min-h-[42px] px-3 rounded-xl bg-red-950/60 hover:bg-red-900/60 disabled:opacity-45 disabled:cursor-not-allowed border border-red-500/45 text-red-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <MapPin className="w-3.5 h-3.5" />
                <span>{customer.hasPin ? 'View Customer Location' : 'No Customer Pin'}</span>
              </button>

              {customerExactNavUrl ? (
                <a
                  href={customerExactNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 min-h-[44px] px-3.5 rounded-xl bg-gradient-to-r from-[#991B1B] to-[#B91C1C] hover:from-[#7F1D1D] hover:to-[#991B1B] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 shadow-md transition-all"
                >
                  <Navigation className="w-4 h-4" />
                  <span>Navigate to Customer (Google Maps)</span>
                </a>
              ) : customerFallbackNavUrl ? (
                <a
                  href={customerFallbackNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="col-span-2 min-h-[44px] px-3.5 rounded-xl bg-red-950/70 hover:bg-red-900/70 border border-red-500/50 text-red-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <Navigation className="w-4 h-4" />
                  <span>Navigate to Customer by Address (No Pin Saved)</span>
                </a>
              ) : null}

              <button
                type="button"
                disabled={!customer.completeAddress}
                onClick={() => void handleCopyAddress('customer', customer.completeAddress)}
                className="col-span-2 min-h-[40px] px-3 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-45 border border-zinc-700 text-zinc-200 text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {copiedTarget === 'customer' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Customer Address Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Customer Address</span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>
      </div>

      {/* === 3. DUAL-PIN INTERACTIVE MAP (SELLER PICKUP + CUSTOMER DELIVERY) === */}
      {!hideContact && (
        <>
          <RiderDualLocationMapCard
            orderNumber={order.orderNumber}
            focusTarget={mapFocus}
            onChangeFocus={setMapFocus}
            onOpenFullMap={(focus) => setFullMapModalFocus(focus)}
            pickup={{
              label: seller.storeName,
              address: seller.completeAddress,
              mapAddress: seller.mapAddress,
              latitude: seller.coordinates?.lat ?? null,
              longitude: seller.coordinates?.lng ?? null,
            }}
            delivery={{
              label: customer.customerName,
              address: customer.completeAddress,
              mapAddress: customer.mapAddress,
              latitude: customer.coordinates?.lat ?? null,
              longitude: customer.coordinates?.lng ?? null,
            }}
          />

          <RiderDualLocationMapModal
            open={fullMapModalFocus !== null}
            onClose={() => setFullMapModalFocus(null)}
            orderNumber={order.orderNumber}
            initialFocus={fullMapModalFocus || 'both'}
            pickup={{
              label: seller.storeName,
              sellerName: seller.sellerName,
              sellerPhone: seller.sellerPhone,
              address: seller.completeAddress,
              mapAddress: seller.mapAddress,
              pickupInstructions: seller.pickupInstructions,
              latitude: seller.coordinates?.lat ?? null,
              longitude: seller.coordinates?.lng ?? null,
            }}
            delivery={{
              label: customer.customerName,
              customerPhone: customer.customerPhone,
              barangay: customer.barangay,
              address: customer.completeAddress,
              mapAddress: customer.mapAddress,
              landmark: customer.landmark,
              instructions: customer.deliveryInstructions,
              latitude: customer.coordinates?.lat ?? null,
              longitude: customer.coordinates?.lng ?? null,
            }}
          />
        </>
      )}

      {/* === 4. COMPLETE ORDER DETAILS === */}
      <div className="rounded-2xl bg-[#141416] border border-zinc-800 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Order Details · {order.items.reduce((s, i) => s + i.quantity, 0)} Item
            {order.items.reduce((s, i) => s + i.quantity, 0) !== 1 ? 's' : ''}
          </p>
          <span className="text-[11px] font-mono text-zinc-400">
            {order.orderNumber}
          </span>
        </div>

        {/* Status Summary Grid */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-bold">
              Payment Method
            </p>
            <p className="text-zinc-100 font-bold mt-0.5">
              {order.paymentMethod === 'COD' ? 'Cash on Delivery (COD)' : order.paymentMethod}
            </p>
          </div>
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-bold">
              Preparation Status
            </p>
            <p className="text-zinc-100 font-bold mt-0.5">{stageInfo.preparationStatusLabel}</p>
          </div>
          <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-bold">
              Pickup &amp; Delivery Status
            </p>
            <p className="text-amber-300 font-bold mt-0.5">{stageInfo.pickupDeliveryStatusLabel}</p>
          </div>
        </div>

        {/* Ordered Food Items */}
        <div className="divide-y divide-zinc-800/80">
          {order.items.map((item, idx) => {
            const grouped = groupSelectedOptionsForDisplay(item.selectedOptions);
            const note = (item.specialInstructions || '').trim();
            const unitPrice = item.customizedUnitPrice ?? item.unitPrice;
            const basePrice = item.basePrice ?? unitPrice;
            const addOnTotal =
              item.addOnTotal ?? Math.max(0, Number((unitPrice - basePrice).toFixed(2)));

            return (
              <div key={`${item.menuItemId}_${idx}`} className="py-2.5 space-y-1.5 text-xs">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <span className="font-bold text-amber-300 mr-2 tabular-nums">
                      {item.quantity}×
                    </span>
                    <span className="text-zinc-100 font-semibold">
                      {item.productName || item.name}
                    </span>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <span className="font-bold text-zinc-100 block">
                      {formatPHP(item.lineTotal)}
                    </span>
                    {item.quantity > 1 && (
                      <span className="text-[10px] text-zinc-400">
                        {formatPHP(unitPrice)} ea
                      </span>
                    )}
                  </div>
                </div>

                {(grouped.length > 0 || note) && (
                  <div className="pl-3 border-l-2 border-amber-500/60 space-y-1 text-[11px]">
                    {grouped.map((g) => (
                      <p key={g.groupName} className="text-zinc-300">
                        <span className="font-semibold text-zinc-100">{g.groupName}:</span>{' '}
                        {g.items
                          .map((opt) => {
                            const qtyPrefix = opt.quantity > 1 ? `${opt.quantity}× ` : '';
                            const priceSuffix =
                              opt.totalPrice > 0 ? ` (+${formatPHP(opt.totalPrice)})` : '';
                            return `${qtyPrefix}${opt.optionName}${priceSuffix}`;
                          })
                          .join(', ')}
                      </p>
                    ))}
                    {note && (
                      <p className="text-amber-200 bg-amber-950/50 border border-amber-500/30 rounded-md px-2 py-1">
                        <strong className="font-semibold">Special Instructions:</strong> {note}
                      </p>
                    )}
                    {addOnTotal > 0 && (
                      <p className="text-[10px] text-zinc-400 tabular-nums">
                        Base {formatPHP(basePrice)} + Add-ons {formatPHP(addOnTotal)} ={' '}
                        {formatPHP(unitPrice)} / item
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Totals */}
        <div className="pt-2.5 border-t border-zinc-800 space-y-1 text-xs">
          <div className="flex justify-between text-zinc-400">
            <span>Food Subtotal</span>
            <span className="tabular-nums">{formatPHP(order.subtotal)}</span>
          </div>
          <div className="flex justify-between text-zinc-400">
            <span>
              Delivery Fee (Brgy. {order.deliveryAddress?.barangay}
              {typeof order.deliveryDistanceKm === 'number'
                ? ` · ${order.deliveryDistanceKm.toFixed(2)} km road`
                : ''}
              )
            </span>
            <span className="tabular-nums">{formatPHP(order.deliveryFee)}</span>
          </div>
          <div className="flex justify-between text-sm font-extrabold text-white pt-1">
            <span>Total Payable ({order.paymentMethod})</span>
            <span className="text-amber-300 tabular-nums">{formatPHP(order.totalAmount)}</span>
          </div>
        </div>
      </div>

      {/* Delivery Issue Banner if present */}
      {order.deliveryIssueReason && (
        <div className="rounded-xl bg-amber-950/50 border border-amber-500/40 p-4 text-xs space-y-1">
          <p className="font-bold text-amber-300 flex items-center gap-1.5">
            <AlertTriangle className="w-4 h-4" />
            <span>
              Delivery Issue Reported ({order.deliveryIssueReason.replace(/_/g, ' ')})
              {order.deliveryIssueResolved ? ' · Resolved by Admin' : ' · Pending Admin Review'}
            </span>
          </p>
          {order.deliveryIssueNote && <p className="text-amber-100">{order.deliveryIssueNote}</p>}
        </div>
      )}

      {/* COD Reconciliation Status if collected */}
      {order.paymentStatus === 'collected' && (
        <div className="rounded-xl bg-emerald-950/40 border border-emerald-700/50 p-4 text-xs flex items-start gap-2.5">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-emerald-200">
              COD Cash Collection Confirmed:{' '}
              {formatPHP(order.codCollectedAmount ?? order.totalAmount)}
            </p>
            <p className="text-emerald-300/80 mt-0.5">
              Reconciliation status:{' '}
              <strong className="uppercase">
                {(
                  codRecord?.reconciliationStatus ||
                  order.codReconciliationStatus ||
                  'pending_verification'
                ).replace(/_/g, ' ')}
              </strong>
              {codRecord?.reconciliationNote ? ` — ${codRecord.reconciliationNote}` : ''}
            </p>
          </div>
        </div>
      )}

      {/* COD Confirmation & Issue Reporting Bar */}
      {(actions.needsCod || actions.canReportIssue) && (
        <div className="flex flex-col sm:flex-row flex-wrap gap-2.5 pt-1">
          {actions.needsCod && (
            <button
              type="button"
              disabled={isBusy || isPreLaunchMode}
              onClick={onOpenCod}
              className="flex-1 min-h-[48px] px-4 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-[#141416] text-xs font-extrabold flex items-center justify-center gap-2"
            >
              <Banknote className="w-4 h-4" />
              <span>{isPreLaunchMode ? 'COD Collection Paused (Pre-Launch)' : 'Confirm COD Payment Collected'}</span>
            </button>
          )}

          {actions.canReportIssue && (
            <button
              type="button"
              disabled={isBusy || isPreLaunchMode}
              onClick={onOpenIssue}
              className="min-h-[48px] px-4 rounded-xl border border-amber-500/50 hover:bg-amber-950/50 disabled:opacity-50 disabled:cursor-not-allowed text-amber-300 text-xs font-bold flex items-center justify-center gap-2"
            >
              <AlertTriangle className="w-4 h-4" />
              <span>{isPreLaunchMode ? 'Pre-Launch Locked' : 'Report Delivery Issue'}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
