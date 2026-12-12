import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Banknote,
  Bell,
  BellRing,
  Check,
  CheckCircle2,
  ChevronRight,
  Clock,
  Edit3,
  Home,
  Lock,
  LogOut,
  Mail,
  MapPin,
  Megaphone,
  MessageSquare,
  Minus,
  Package,
  Phone,
  Plus,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Truck,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import {
  BRAND_LOGO_URL,
  FOOD_IMAGES,
  formatDateTime,
  formatPHP,
  generateSafeId,
  getOrderStageTimestamp,
  getTimestampMs,
  ORDER_STATUS_META,
  sanitizeStr,
  TRACKING_STEPS,
} from '../lib/catalog';
import { apiRequest, isNativeBundledApp, isTransientNetworkError } from '../lib/api';
import {
  db,
  formatPhoneDisplay,
  formatUserFriendlyError,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  checkNativeNotificationPermission,
  markAlertSeen,
  registerDeviceForPush,
  showNativeDeviceNotification,
  subscribeToCustomerPushTokenRefresh,
  subscribeToForegroundPush,
} from '../lib/fcm';
import {
  buildOrderNotificationCopy,
  DEFAULT_NOTIFICATION_SETTINGS,
  ensureOrderNotification,
  isAnnouncementVisibleToCustomer,
  isCustomerRegistrationNotification,
  isPromotionVisibleToCustomer,
  isSafeImageUrl,
  markNotificationRead,
  normalizeNotificationOrderStatus,
  saveCustomerNotificationSettings,
} from '../lib/messaging';
import {
  customerCancelPendingOrderInFirestore,
  mergeOrdersWithFirestorePriority,
  reconcileCustomerPlacedOrdersToFirestore,
  subscribeToCustomerOrders,
  syncNewCustomerOrderToFirestore,
} from '../lib/ordersSync';
import {
  BAILEN_BARANGAY_ITEMS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  OUTSIDE_SERVICE_AREA_MESSAGE,
  formatCompleteDeliveryAddress,
  getBailenBarangayById,
  isApprovedBailenLocation,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from '../lib/bailen';
import {
  buildCartItemSignature,
  getActiveCustomizationGroups,
  normalizeSelectedOptionSnapshots,
  productHasActiveCustomizations,
  roundMoney,
  validateAndPriceCustomizedItem,
} from '../lib/customization';
import { pushAndroidHistoryState, useAndroidBack } from '../hooks/useAndroidBack';
import {
  type AdSlide,
  type AdSlideCtaTarget,
  type AppNotification,
  type AppPortal,
  type CartItem,
  type Conversation,
  type CustomerNotificationSettings,
  type DeliveryAddressFields,
  type DeliveryArea,
  FIELD_LIMITS,
  MENU_CATEGORIES,
  type MenuCategory,
  type MenuCategoryItem,
  type MenuItem,
  type Order,
  type OrderLineItem,
  type OrderStatus,
  type Promotion,
  type SavedDeliveryAddress,
  type StoreAnnouncement,
} from '../types';
import {
  deleteSavedAddressFromFirestore,
  formatCoordinates,
  getAddressCoordinates,
  listSavedAddressesFromFirestore,
  isAddressPinConfirmed,
  syncSavedAddressToFirestore,
} from '../lib/maps';
import { AdsSlideshow } from './AdsSlideshow';
import { DeliveryLocationPickerModal } from './DeliveryMapPicker';
import { FoodImage } from './FoodImage';
import {
  OrderItemCustomizationSummary,
  OrderLineItemRow,
} from './OrderItemCustomizationSummary';
import { ProductCustomizationModal } from './ProductCustomizationModal';
import { CustomerMessagesView } from './CustomerMessagesView';
import { CustomerNotificationsView } from './CustomerNotificationsView';
import { CustomerAuthModal, type CustomerAuthMode } from './CustomerAuthModal';
import { CustomerWelcomeModal } from './CustomerWelcomeModal';
import { PWAInstallButton } from './PWAInstallButton';

export type CustomerTab = 'menu' | 'cart' | 'orders' | 'messages' | 'notifications' | 'account';

interface CustomerPortalProps {
  menuItems: MenuItem[];
  categories: MenuCategoryItem[];
  deliveryAreas: DeliveryArea[];
  adSlides: AdSlide[];
  menuLoading: boolean;
  onSwitchPortal: (portal: AppPortal) => void;
}

const EMPTY_ADDRESS_FORM: DeliveryAddressFields & { label: string } = {
  label: 'Home',
  fullName: '',
  mobileNumber: '',
  province: BAILEN_PROVINCE,
  city: BAILEN_MUNICIPALITY,
  barangay: '',
  streetAddress: '',
  houseNumber: '',
  landmark: '',
  instructions: '',
  latitude: null,
  longitude: null,
  mapAddress: '',
  locationConfirmed: false,
  locationUpdatedAt: null,
};

export function CustomerPortal({
  menuItems: rawMenuItems,
  categories: rawCategories,
  deliveryAreas: rawDeliveryAreas,
  adSlides: rawAdSlides,
  menuLoading,
  onSwitchPortal,
}: CustomerPortalProps) {
  const menuItems = useMemo(
    () => (Array.isArray(rawMenuItems) ? rawMenuItems : []),
    [rawMenuItems]
  );
  const liveCategoryNames = useMemo(() => {
    const names = Array.isArray(rawCategories)
      ? rawCategories.filter((c) => c.isActive && c.name.trim().length >= 2).map((c) => c.name)
      : [];
    return names.length > 0 ? names : MENU_CATEGORIES;
  }, [rawCategories]);
  const deliveryAreas = useMemo(
    () => (Array.isArray(rawDeliveryAreas) ? rawDeliveryAreas : []),
    [rawDeliveryAreas]
  );
  const adSlides = useMemo(
    () => (Array.isArray(rawAdSlides) ? rawAdSlides : []),
    [rawAdSlides]
  );
  const {
    user,
    profile,
    isAdmin,
    isRider,
    hasPasswordProvider,
    isLegacyPhoneOnlyUser,
    signInWithGoogle,
    signOut,
    updateProfileContact,
    acknowledgeWelcomeMessage,
    requestEmailChange,
    linkEmailPasswordToLegacyAccount,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<CustomerTab>('menu');
  const [selectedCategory, setSelectedCategory] = useState<'All' | MenuCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');

  // Reset selectedCategory to All if Admin deletes the currently viewed category
  useEffect(() => {
    if (selectedCategory !== 'All' && !liveCategoryNames.includes(selectedCategory)) {
      setSelectedCategory('All');
    }
  }, [liveCategoryNames, selectedCategory]);

  // Cart state persisted in session/local storage for Android continuity (with safe legacy migration)
  const [cart, setCart] = useState<CartItem[]>(() => {
    try {
      const saved = localStorage.getItem('buhkari_cart_v1');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter((entry) => entry && entry.menuItem && entry.menuItem.id)
            .map((entry) => {
              const menuItem = entry.menuItem as MenuItem;
              const selectedOptions = normalizeSelectedOptionSnapshots(entry.selectedOptions);
              const specialInstructions =
                typeof entry.specialInstructions === 'string'
                  ? entry.specialInstructions.trim().slice(0, FIELD_LIMITS.itemSpecialInstructions)
                  : '';
              const basePrice = roundMoney(Number(entry.basePrice ?? menuItem.price ?? 0));
              const addOnTotal = roundMoney(
                selectedOptions.reduce((sum, opt) => sum + opt.totalPrice, 0)
              );
              const customizedUnitPrice = roundMoney(basePrice + addOnTotal);
              const cartItemId =
                typeof entry.cartItemId === 'string' && entry.cartItemId
                  ? entry.cartItemId
                  : buildCartItemSignature(menuItem.id, selectedOptions, specialInstructions);
              return {
                cartItemId,
                menuItem,
                quantity: Math.max(
                  1,
                  Math.min(FIELD_LIMITS.maxItemQty, Math.floor(Number(entry.quantity || 1)))
                ),
                selectedOptions,
                specialInstructions,
                basePrice,
                addOnTotal,
                customizedUnitPrice,
              } satisfies CartItem;
            });
        }
      }
    } catch {
      // Ignore storage failures
    }
    return [];
  });

  // Product Details & Food Customization modal state
  const [customizingProduct, setCustomizingProduct] = useState<{
    menuItem: MenuItem;
    editingCartItem?: CartItem | null;
  } | null>(null);

  // Saved delivery addresses & selected Bailen checkout barangay
  const [addresses, setAddresses] = useState<SavedDeliveryAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [selectedCheckoutBarangayId, setSelectedCheckoutBarangayId] = useState<string>('');
  const [editingAddress, setEditingAddress] = useState<SavedDeliveryAddress | null>(null);
  const [showAddressForm, setShowAddressForm] = useState(false);
  const [addressForm, setAddressForm] = useState(EMPTY_ADDRESS_FORM);
  const [addressSaving, setAddressSaving] = useState(false);

  // Customer orders (shared real-time Firestore primary + Cloud SQL fallback)
  const [firestoreOrders, setFirestoreOrders] = useState<Order[]>([]);
  const [sqlOrders, setSqlOrders] = useState<Order[]>([]);
  const orders = useMemo(
    () => mergeOrdersWithFirestorePriority(firestoreOrders, sqlOrders),
    [firestoreOrders, sqlOrders]
  );
  const [ordersLoading, setOrdersLoading] = useState(false);
  const [firestoreOrdersLoaded, setFirestoreOrdersLoaded] = useState(false);
  const [orderSyncWarning, setOrderSyncWarning] = useState<string | null>(null);
  const [retryingOrderSync, setRetryingOrderSync] = useState(false);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [cancelOrderTarget, setCancelOrderTarget] = useState<Order | null>(null);
  const [cancelOrderReason, setCancelOrderReason] = useState('');
  const [cancellingOrderId, setCancellingOrderId] = useState<string | null>(null);
  const prevStatusesRef = useRef<Record<string, OrderStatus>>({});
  const ordersBaselineLoadedRef = useRef(false);

  // Checkout state & duplicate order protection
  const [checkoutIdempotencyKey, setCheckoutIdempotencyKey] = useState<string>(() =>
    generateSafeId('ord')
  );
  const [submittingOrder, setSubmittingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [showMapPicker, setShowMapPicker] = useState(false);
  const [checkoutPinReviewed, setCheckoutPinReviewed] = useState(false);

  // Toast notifications
  const [toast, setToast] = useState<{ title: string; body: string; tone: 'info' | 'success' | 'error' } | null>(null);

  // Profile edit, secure email change & legacy SMS account migration state
  const [profileName, setProfileName] = useState('');
  const [profileMobile, setProfileMobile] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);

  const [showEmailChangeForm, setShowEmailChangeForm] = useState(false);
  const [newEmailInput, setNewEmailInput] = useState('');
  const [currentPasswordInput, setCurrentPasswordInput] = useState('');
  const [changingEmail, setChangingEmail] = useState(false);
  const [emailChangeSentTo, setEmailChangeSentTo] = useState<string | null>(null);

  const [legacyEmailInput, setLegacyEmailInput] = useState('');
  const [legacyPasswordInput, setLegacyPasswordInput] = useState('');
  const [legacyConfirmPasswordInput, setLegacyConfirmPasswordInput] = useState('');
  const [linkingLegacyAccount, setLinkingLegacyAccount] = useState(false);

  // Customer Sign-In & Manual Registration modal
  const [showAuthModal, setShowAuthModal] = useState(false);
  const [authModalMode, setAuthModalMode] = useState<CustomerAuthMode>('login');
  const [authModalContext, setAuthModalContext] = useState<string | undefined>(undefined);

  const openCustomerSignIn = useCallback(
    (context?: string, mode: CustomerAuthMode = 'login') => {
      setAuthModalContext(context);
      setAuthModalMode(mode);
      pushAndroidHistoryState('auth_modal');
      setShowAuthModal(true);
    },
    []
  );

  // Real-time Messaging, Notifications, Promotions, Announcements & Settings state
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [announcements, setAnnouncements] = useState<StoreAnnouncement[]>([]);
  const [selectedPromotion, setSelectedPromotion] = useState<Promotion | null>(null);
  const [selectedAnnouncement, setSelectedAnnouncement] = useState<AppNotification | null>(null);
  const [readBroadcastIds, setReadBroadcastIds] = useState<string[]>([]);
  const [dismissedBroadcastIds, setDismissedBroadcastIds] = useState<string[]>([]);
  const [notifSettings, setNotifSettings] = useState<
    Omit<CustomerNotificationSettings, 'customerId' | 'updatedAt'>
  >(DEFAULT_NOTIFICATION_SETTINGS);
  const [savingNotifSettings, setSavingNotifSettings] = useState(false);
  const [pushStatusText, setPushStatusText] = useState<string>('');
  const [enablingPush, setEnablingPush] = useState(false);
  const notifInitializedRef = useRef(false);
  const promosInitializedRef = useRef(false);
  const announcementsInitializedRef = useRef(false);
  const notifSettingsRef = useRef(notifSettings);

  useEffect(() => {
    notifSettingsRef.current = notifSettings;
  }, [notifSettings]);

  // Restore per-user read/dismissed state for broadcast-derived notifications
  useEffect(() => {
    if (!user?.uid) {
      setReadBroadcastIds([]);
      setDismissedBroadcastIds([]);
      return;
    }
    try {
      const savedRead = JSON.parse(
        window.localStorage.getItem(`buhkari_read_broadcasts_${user.uid}`) || '[]'
      );
      const savedDismissed = JSON.parse(
        window.localStorage.getItem(`buhkari_dismissed_broadcasts_${user.uid}`) || '[]'
      );
      setReadBroadcastIds(Array.isArray(savedRead) ? savedRead.map(String) : []);
      setDismissedBroadcastIds(Array.isArray(savedDismissed) ? savedDismissed.map(String) : []);
    } catch {
      setReadBroadcastIds([]);
      setDismissedBroadcastIds([]);
    }
  }, [user?.uid]);

  const persistReadBroadcastIds = useCallback(
    (nextIds: string[]) => {
      const deduped = Array.from(new Set(nextIds));
      setReadBroadcastIds(deduped);
      if (user?.uid) {
        try {
          window.localStorage.setItem(
            `buhkari_read_broadcasts_${user.uid}`,
            JSON.stringify(deduped)
          );
        } catch {
          // Ignore storage quota errors
        }
      }
    },
    [user?.uid]
  );

  const persistDismissedBroadcastIds = useCallback(
    (nextIds: string[]) => {
      const deduped = Array.from(new Set(nextIds));
      setDismissedBroadcastIds(deduped);
      if (user?.uid) {
        try {
          window.localStorage.setItem(
            `buhkari_dismissed_broadcasts_${user.uid}`,
            JSON.stringify(deduped)
          );
        } catch {
          // Ignore storage quota errors
        }
      }
    },
    [user?.uid]
  );

  const showToast = useCallback(
    (title: string, body: string, tone: 'info' | 'success' | 'error' = 'info') => {
      setToast({ title, body, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [toast]);

  // Keep cart synced with live menu prices, availability, and add-on configuration
  useEffect(() => {
    if (menuItems.length === 0) return;
    setCart((prev) => {
      const map = new Map(menuItems.map((m) => [m.id, m]));
      return prev
        .map((entry) => {
          const fresh = map.get(entry.menuItem.id);
          if (!fresh || !fresh.isAvailable) return null;
          const priced = validateAndPriceCustomizedItem({
            menuItem: fresh,
            quantity: entry.quantity,
            selections: (entry.selectedOptions || []).map((o) => ({
              groupId: o.groupId,
              optionId: o.optionId,
              quantity: o.quantity,
            })),
            specialInstructions: entry.specialInstructions,
          });
          if (priced.valid && priced.lineItem) {
            const nextSelected = priced.lineItem.selectedOptions || [];
            const nextNote = priced.lineItem.specialInstructions || '';
            return {
              cartItemId: buildCartItemSignature(fresh.id, nextSelected, nextNote),
              menuItem: fresh,
              quantity: entry.quantity,
              selectedOptions: nextSelected,
              specialInstructions: nextNote,
              basePrice: priced.lineItem.basePrice ?? fresh.price,
              addOnTotal: priced.lineItem.addOnTotal ?? 0,
              customizedUnitPrice: priced.lineItem.customizedUnitPrice ?? fresh.price,
            } satisfies CartItem;
          }
          // Keep entry visible so customer can tap "Edit Options" if admin changed required options
          const fallbackBase = roundMoney(fresh.price);
          const fallbackAddOn = roundMoney(
            (entry.selectedOptions || []).reduce((sum, opt) => sum + opt.totalPrice, 0)
          );
          return {
            ...entry,
            menuItem: fresh,
            basePrice: fallbackBase,
            addOnTotal: fallbackAddOn,
            customizedUnitPrice: roundMoney(fallbackBase + fallbackAddOn),
          };
        })
        .filter((x): x is CartItem => x !== null);
    });
  }, [menuItems]);

  useEffect(() => {
    try {
      localStorage.setItem('buhkari_cart_v1', JSON.stringify(cart));
    } catch {
      // Ignore storage quota errors
    }
    // Rotate checkout idempotency key whenever cart changes so a new distinct order can be submitted
    setCheckoutIdempotencyKey(generateSafeId('ord'));
  }, [cart]);

  useEffect(() => {
    if (profile) {
      setProfileName(profile.displayName || '');
      setProfileMobile(profile.mobileNumber || user?.phoneNumber || '');
    }
  }, [profile, user?.phoneNumber]);

  const refreshAddresses = useCallback(async () => {
    if (!user) {
      setAddresses([]);
      setSelectedAddressId('');
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    try {
      const rawList = isNativeBundledApp()
        ? await listSavedAddressesFromFirestore(user.uid)
        : await apiRequest<SavedDeliveryAddress[]>('/api/addresses', {
            requireAuth: true,
          }).catch(async (apiErr) => {
            try {
              return await listSavedAddressesFromFirestore(user.uid);
            } catch {
              throw apiErr;
            }
          });
      if (!Array.isArray(rawList)) return;
      setAddresses(rawList);
      setSelectedAddressId((curr) => {
        if (curr && rawList.some((a) => a.id === curr)) return curr;
        const def = rawList.find((a) => a.isDefault) || rawList[0];
        return def ? def.id : '';
      });
    } catch (err) {
      if (!isTransientNetworkError(err)) {
        console.warn('Failed to load addresses:', err);
      }
    }
  }, [user]);

  // Support notification deep links (e.g. /?tab=orders&orderId=ord_...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const tabParam = params.get('tab');
    const orderIdParam = params.get('orderId');
    if (
      tabParam === 'orders' ||
      tabParam === 'messages' ||
      tabParam === 'notifications' ||
      tabParam === 'account' ||
      tabParam === 'cart' ||
      tabParam === 'menu'
    ) {
      setActiveTab(tabParam);
    }
    if (orderIdParam) {
      setSelectedOrderId(orderIdParam);
      if (!tabParam) setActiveTab('orders');
    }
  }, []);

  // Real-time Firestore subscription to THIS customer's orders (`where('customerId', '==', user.uid)`)
  useEffect(() => {
    if (!user) {
      setFirestoreOrders([]);
      setSqlOrders([]);
      setFirestoreOrdersLoaded(false);
      setOrderSyncWarning(null);
      prevStatusesRef.current = {};
      ordersBaselineLoadedRef.current = false;
      setOrdersLoading(false);
      return;
    }

    setOrdersLoading(true);
    setFirestoreOrdersLoaded(false);
    ordersBaselineLoadedRef.current = false;
    prevStatusesRef.current = {};

    const unsubOrders = subscribeToCustomerOrders(
      user.uid,
      (list) => {
        setFirestoreOrders(list);
        setFirestoreOrdersLoaded(true);
        setOrdersLoading(false);
      },
      (err) => {
        console.error('Customer Firestore orders listener error:', err);
        setFirestoreOrdersLoaded(true);
        setOrdersLoading(false);
      }
    );

    return () => unsubOrders();
  }, [user]);

  // Self-healing reconciliation: once the Firestore listener has loaded, automatically publish
  // any newly placed SQL order missing from shared Firestore `/orders` so Admin Live Delivery Queue
  // always receives it. Tracks in-flight IDs only (so transient failures retry cleanly).
  const reconcilingOrderIdsRef = useRef<Set<string>>(new Set());
  const lastReconcileAttemptMsRef = useRef<Map<string, number>>(new Map());
  const runCustomerOrderReconcile = useCallback(async (force = false) => {
    if (!user || !firestoreOrdersLoaded || sqlOrders.length === 0) return;
    const now = Date.now();
    const fsIds = new Set(firestoreOrders.map((o) => o.id));
    const missingPlaced = sqlOrders.filter((o) => {
      if (o.customerId !== user.uid || o.status !== 'placed' || fsIds.has(o.id)) return false;
      if (reconcilingOrderIdsRef.current.has(o.id)) return false;
      if (!force) {
        const lastTry = lastReconcileAttemptMsRef.current.get(o.id) ?? 0;
        if (now - lastTry < 45_000) return false;
      }
      return true;
    });
    if (missingPlaced.length === 0) {
      if (
        sqlOrders.every(
          (o) => o.customerId !== user.uid || o.status !== 'placed' || fsIds.has(o.id)
        )
      ) {
        setOrderSyncWarning(null);
      }
      return;
    }
    for (const o of missingPlaced) {
      reconcilingOrderIdsRef.current.add(o.id);
      lastReconcileAttemptMsRef.current.set(o.id, now);
    }
    try {
      const result = await reconcileCustomerPlacedOrdersToFirestore(missingPlaced, firestoreOrders);
      if (result.failedIds.length > 0) {
        setOrderSyncWarning(
          result.lastError
            ? formatUserFriendlyError(result.lastError)
            : 'Some recent orders have not finished syncing to the live kitchen queue yet.'
        );
      } else {
        setOrderSyncWarning(null);
      }
    } finally {
      for (const o of missingPlaced) reconcilingOrderIdsRef.current.delete(o.id);
    }
  }, [user, firestoreOrdersLoaded, sqlOrders, firestoreOrders]);

  useEffect(() => {
    void runCustomerOrderReconcile(false);
  }, [runCustomerOrderReconcile]);

  // Emit deduplicated live toast whenever any customer order transitions status in real time
  useEffect(() => {
    if (!user) return;
    if (orders.length === 0) return;

    const prevMap = prevStatusesRef.current;
    if (ordersBaselineLoadedRef.current) {
      for (const ord of orders) {
        const oldStatus = prevMap[ord.id];
        const canonicalNext = normalizeNotificationOrderStatus(ord.status);
        const canonicalOld = oldStatus ? normalizeNotificationOrderStatus(oldStatus) : null;
        if (canonicalOld && canonicalOld !== canonicalNext) {
          if (
            notifSettingsRef.current.orderNotifications &&
            !markAlertSeen(`ord_${ord.id}_${canonicalNext}`)
          ) {
            const copy = buildOrderNotificationCopy(ord.orderNumber, canonicalNext);
            showToast(
              copy.title,
              copy.message,
              canonicalNext === 'cancelled' ? 'error' : 'success'
            );
          }
        }
      }
    } else {
      ordersBaselineLoadedRef.current = true;
    }

    const nextMap: Record<string, OrderStatus> = {};
    for (const ord of orders) {
      nextMap[ord.id] = ord.status;
    }
    prevStatusesRef.current = nextMap;
  }, [orders, user, showToast]);

  const refreshOrders = useCallback(
    async (silent = false) => {
      if (!user) {
        setSqlOrders([]);
        setOrdersLoading(false);
        return;
      }
      if (isNativeBundledApp()) {
        setOrdersLoading(false);
        return;
      }
      if (silent && typeof document !== 'undefined' && document.hidden) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setOrdersLoading(false);
        return;
      }
      if (!silent) setOrdersLoading(true);
      try {
        const rawOrders = await apiRequest<Order[]>('/api/orders', { requireAuth: true });
        if (!Array.isArray(rawOrders)) return;
        const list = rawOrders.sort(
          (a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt)
        );
        setSqlOrders(list);
      } catch (err) {
        if (!silent && !isTransientNetworkError(err)) {
          console.warn('Failed to load customer orders:', err);
        }
      } finally {
        setOrdersLoading(false);
      }
    },
    [user]
  );

  // Load saved delivery addresses
  useEffect(() => {
    void refreshAddresses();
  }, [refreshAddresses]);

  // Fallback SQL sync & reconnect refresh for historical orders
  useEffect(() => {
    void refreshOrders(false);
    if (!user) return;
    const interval = window.setInterval(() => {
      void refreshOrders(true);
    }, 15000);
    const handleReconnect = () => {
      if (!document.hidden) {
        void refreshOrders(true);
        void refreshAddresses();
      }
    };
    window.addEventListener('online', handleReconnect);
    document.addEventListener('visibilitychange', handleReconnect);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('online', handleReconnect);
      document.removeEventListener('visibilitychange', handleReconnect);
    };
  }, [user, refreshOrders, refreshAddresses]);

  // Real-time Firestore subscription: Active Promotions (publicly readable active campaigns)
  useEffect(() => {
    promosInitializedRef.current = false;
    const q = query(
      collection(db, 'PROMOTIONS'),
      where('isActive', '==', true),
      limit(20)
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as Promotion)
          .sort(
            (a, b) =>
              (getTimestampMs(b.createdAt) || Date.now()) -
              (getTimestampMs(a.createdAt) || Date.now())
          );

        if (promosInitializedRef.current) {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const incoming = change.doc.data() as Promotion;
              if (
                isPromotionVisibleToCustomer(incoming, user?.uid) &&
                notifSettingsRef.current.promotionalNotifications !== false &&
                !markAlertSeen(`promo_live_${incoming.promotionId}`)
              ) {
                showToast(incoming.title, incoming.description, 'success');
              }
            }
          }
        } else {
          for (const item of list) {
            markAlertSeen(`promo_live_${item.promotionId}`);
          }
          promosInitializedRef.current = true;
        }

        setPromotions(list);
      },
      (err) => {
        console.warn('Promotions listener note:', err);
      }
    );
    return () => unsub();
  }, [user?.uid, showToast]);

  // Real-time Firestore subscriptions for signed-in Customer: Conversation, Notification Inbox, Announcements, and Settings
  useEffect(() => {
    if (!user) {
      setConversation(null);
      setNotifications([]);
      setAnnouncements([]);
      setNotifSettings(DEFAULT_NOTIFICATION_SETTINGS);
      notifInitializedRef.current = false;
      announcementsInitializedRef.current = false;
      return;
    }

    setNotificationsLoading(true);
    notifInitializedRef.current = false;
    announcementsInitializedRef.current = false;

    const unsubConv = onSnapshot(
      doc(db, 'CONVERSATIONS', user.uid),
      (snap) => {
        setConversation(snap.exists() ? (snap.data() as Conversation) : null);
      },
      (err) => {
        try {
          handleFirestoreError(err, OperationType.GET, `CONVERSATIONS/${user.uid}`);
        } catch {
          // Non-fatal
        }
      }
    );

    const unsubNotifs = onSnapshot(
      query(
        collection(db, 'NOTIFICATIONS'),
        where('customerId', '==', user.uid),
        limit(60)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as AppNotification)
          .filter((item) => !isCustomerRegistrationNotification(item))
          .sort(
            (a, b) =>
              (getTimestampMs(b.createdAt) || Date.now()) -
              (getTimestampMs(a.createdAt) || Date.now())
          );

        // Emit live in-app toast for newly arriving notifications after initial baseline
        if (notifInitializedRef.current) {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const incoming = change.doc.data() as AppNotification;
              if (isCustomerRegistrationNotification(incoming)) continue;
              if (incoming.relatedPromotionId) {
                markAlertSeen(`promo_live_${incoming.relatedPromotionId}`);
              }
              const annMatch = /^acct_(ann_[a-zA-Z0-9_-]+)_/.exec(incoming.notificationId || '');
              if (annMatch) {
                markAlertSeen(`ann_live_${annMatch[1]}`);
              }
              if (!incoming.isRead && !markAlertSeen(incoming.notificationId)) {
                const prefs = notifSettingsRef.current;
                const allowed =
                  (incoming.notificationType === 'order' && prefs.orderNotifications) ||
                  (incoming.notificationType === 'message' && prefs.messageNotifications) ||
                  (incoming.notificationType === 'promotion' && prefs.promotionalNotifications) ||
                  (incoming.notificationType === 'account' && prefs.generalAnnouncements);
                if (allowed) {
                  showToast(incoming.title, incoming.message, 'success');
                  void showNativeDeviceNotification({
                    title: incoming.title,
                    body: incoming.message,
                    dedupeKey: incoming.notificationId,
                    actionTarget: incoming.actionTarget || 'notifications',
                    relatedOrderId: incoming.relatedOrderId,
                    relatedPromotionId: incoming.relatedPromotionId,
                  });
                }
              }
            }
          }
        } else {
          for (const item of list) {
            markAlertSeen(item.notificationId);
          }
          notifInitializedRef.current = true;
        }

        setNotifications(list);
        setNotificationsLoading(false);
      },
      (err) => {
        setNotificationsLoading(false);
        try {
          handleFirestoreError(err, OperationType.LIST, 'NOTIFICATIONS');
        } catch {
          // Non-fatal
        }
      }
    );

    const unsubAnnouncements = onSnapshot(
      query(
        collection(db, 'ANNOUNCEMENTS'),
        where('isActive', '==', true),
        limit(30)
      ),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as StoreAnnouncement)
          .sort(
            (a, b) =>
              (getTimestampMs(b.createdAt) || Date.now()) -
              (getTimestampMs(a.createdAt) || Date.now())
          );

        if (announcementsInitializedRef.current) {
          for (const change of snap.docChanges()) {
            if (change.type === 'added') {
              const incoming = change.doc.data() as StoreAnnouncement;
              if (
                isAnnouncementVisibleToCustomer(incoming, user.uid) &&
                notifSettingsRef.current.generalAnnouncements !== false &&
                !markAlertSeen(`ann_live_${incoming.announcementId}`)
              ) {
                showToast(incoming.title, incoming.message, 'success');
                void showNativeDeviceNotification({
                  title: incoming.title,
                  body: incoming.message,
                  dedupeKey: `ann_live_${incoming.announcementId}`,
                  actionTarget: 'notifications',
                });
              }
            }
          }
        } else {
          for (const item of list) {
            markAlertSeen(`ann_live_${item.announcementId}`);
          }
          announcementsInitializedRef.current = true;
        }

        setAnnouncements(list);
      },
      (err) => {
        console.warn('Announcements listener note:', err);
      }
    );

    const unsubSettings = onSnapshot(
      doc(db, 'CUSTOMER_NOTIFICATION_SETTINGS', user.uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as CustomerNotificationSettings;
          setNotifSettings({
            orderNotifications: d.orderNotifications !== false,
            messageNotifications: d.messageNotifications !== false,
            promotionalNotifications: d.promotionalNotifications !== false,
            generalAnnouncements: d.generalAnnouncements !== false,
          });
        } else {
          setNotifSettings(DEFAULT_NOTIFICATION_SETTINGS);
        }
      },
      (err) => {
        console.warn('Notification settings listener note:', err);
      }
    );

    // Subscribe to real FCM foreground push & Service Worker deep-link navigation
    const unsubPush = subscribeToForegroundPush(
      (payload) => {
        if (isCustomerRegistrationNotification(payload)) return;
        showToast(payload.title, payload.body, 'success');
      },
      ({ tab, orderId, promotionId }) => {
        if (tab === 'orders') {
          setActiveTab('orders');
          if (orderId) setSelectedOrderId(orderId);
        } else if (tab === 'messages') {
          setActiveTab('messages');
        } else if (tab === 'notifications') {
          setActiveTab('notifications');
        } else if (tab === 'promotions' && promotionId) {
          setActiveTab('menu');
        } else if (tab === 'account') {
          setActiveTab('account');
        }
      }
    );

    // Auto-sync Customer FCM token on Android APK (auto-requests permission on first launch)
    // and silently refresh on Web when browser notification permission was already granted.
    const unsubTokenRefresh = subscribeToCustomerPushTokenRefresh();
    const isNativeCustomerApk = isNativeBundledApp();
    void checkNativeNotificationPermission().then((perm) => {
      if (perm === 'granted' || (isNativeCustomerApk && perm === 'default')) {
        void registerDeviceForPush('customer').then((res) => {
          if (res.status === 'enabled') {
            setPushStatusText(res.message);
          }
        });
      }
    });

    return () => {
      unsubConv();
      unsubNotifs();
      unsubAnnouncements();
      unsubSettings();
      unsubPush();
      unsubTokenRefresh();
    };
  }, [user, showToast]);

  // Handle deep-link query params when opened from a background notification tap
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    const orderId = params.get('orderId');
    const promotionId = params.get('promotionId') || params.get('promoId');
    if (tab === 'orders' || tab === 'messages' || tab === 'notifications' || tab === 'account') {
      setActiveTab(tab);
      if (tab === 'orders' && orderId) setSelectedOrderId(orderId);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (tab === 'promotions' && promotionId) {
      const match = promotions.find((p) => p.promotionId === promotionId);
      if (match) {
        setSelectedPromotion(match);
        window.history.replaceState({}, '', window.location.pathname);
      }
    }
  }, [promotions]);

  // Android back-button handler
  useAndroidBack(() => {
    if (customizingProduct) {
      setCustomizingProduct(null);
      return true;
    }
    if (cancelOrderTarget) {
      if (!cancellingOrderId) {
        setCancelOrderTarget(null);
        setCancelOrderReason('');
      }
      return true;
    }
    if (showAuthModal) {
      setShowAuthModal(false);
      return true;
    }
    if (selectedAnnouncement) {
      setSelectedAnnouncement(null);
      return true;
    }
    if (selectedPromotion) {
      setSelectedPromotion(null);
      return true;
    }
    if (showAddressForm) {
      setShowAddressForm(false);
      setEditingAddress(null);
      return true;
    }
    if (selectedOrderId) {
      setSelectedOrderId(null);
      return true;
    }
    if (activeTab !== 'menu') {
      setActiveTab('menu');
      return true;
    }
    return false;
  });

  // Auto-close the Cancel Order dialog immediately if the Admin confirms the order in real time
  useEffect(() => {
    if (!cancelOrderTarget) return;
    const live = orders.find((o) => o.id === cancelOrderTarget.id);
    if (!live) return;
    if (live.status !== 'placed') {
      setCancelOrderTarget(null);
      setCancelOrderReason('');
      if (live.status !== 'cancelled') {
        showToast(
          'Order Already Confirmed',
          `Order ${live.orderNumber} was just confirmed by BUHKARI HOUSE and can no longer be cancelled.`,
          'info'
        );
      }
    }
  }, [cancelOrderTarget, orders, showToast]);

  const openCancelOrderDialog = (order: Order) => {
    if (order.status !== 'placed') return;
    pushAndroidHistoryState(`cancel_order_${order.id}`);
    setCancelOrderTarget(order);
    setCancelOrderReason('');
  };

  const handleConfirmCustomerCancelOrder = async () => {
    if (!user || !cancelOrderTarget) return;
    const target = cancelOrderTarget;
    const live = orders.find((o) => o.id === target.id) || target;
    if (live.status !== 'placed') {
      setCancelOrderTarget(null);
      setCancelOrderReason('');
      showToast(
        'Cannot Cancel Order',
        'This order has already been confirmed by BUHKARI HOUSE and can no longer be cancelled.',
        'error'
      );
      return;
    }

    const reason = sanitizeStr(
      cancelOrderReason.trim() || 'Cancelled by customer before confirmation',
      FIELD_LIMITS.cancelReason
    );
    setCancellingOrderId(target.id);
    try {
      const updated = await customerCancelPendingOrderInFirestore({
        order: live,
        customerUid: user.uid,
        cancelReason: reason,
      });

      setFirestoreOrders((prev) =>
        prev.some((o) => o.id === updated.id)
          ? prev.map((o) => (o.id === updated.id ? updated : o))
          : [updated, ...prev]
      );

      if (!isNativeBundledApp()) {
        void apiRequest<Order>(`/api/orders/${encodeURIComponent(target.id)}/cancel`, {
          method: 'POST',
          requireAuth: true,
          body: { cancelReason: reason },
        }).catch(() => {});
      }

      setCancelOrderTarget(null);
      setCancelOrderReason('');
      showToast(
        'Order Cancelled',
        `Order ${target.orderNumber} has been cancelled.`,
        'success'
      );
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      if (msg.toLowerCase().includes('already been confirmed')) {
        setCancelOrderTarget(null);
        setCancelOrderReason('');
      }
      showToast('Unable to Cancel Order', msg, 'error');
    } finally {
      setCancellingOrderId(null);
    }
  };

  const navigateTab = (tab: CustomerTab) => {
    if (tab !== activeTab) {
      pushAndroidHistoryState(`customer_${tab}`);
      setActiveTab(tab);
      setSelectedOrderId(null);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  // Map all 14 official Bailen barangays strictly by canonical barangayId (never brittle display text)
  const areaByBarangayId = useMemo(() => {
    const map = new Map<string, DeliveryArea>();
    for (const area of deliveryAreas) {
      const barangayId = resolveBailenBarangayId(
        area.barangayId || area.barangayName || area.barangay || area.id
      );
      if (barangayId) {
        map.set(barangayId, area);
      }
    }
    return map;
  }, [deliveryAreas]);

  // Active & fee-configured Bailen delivery barangays
  const activeDeliveryAreas = useMemo(
    () =>
      deliveryAreas.filter(
        (a) =>
          a.isActive &&
          a.feeConfigured &&
          Boolean(resolveBailenBarangayId(a.barangayId || a.barangayName || a.barangay || a.id))
      ),
    [deliveryAreas]
  );

  const selectedCheckoutBarangayName = useMemo(
    () => getBailenBarangayById(selectedCheckoutBarangayId) || '',
    [selectedCheckoutBarangayId]
  );

  const selectedAddress = useMemo(
    () => addresses.find((a) => a.id === selectedAddressId) || null,
    [addresses, selectedAddressId]
  );

  // Keep checkout barangay dropdown synchronized when a valid Bailen saved address is selected
  useEffect(() => {
    if (!selectedAddress) return;
    const approved = isApprovedBailenLocation(
      selectedAddress.province,
      selectedAddress.city,
      selectedAddress.barangay
    );
    if (approved) {
      setSelectedCheckoutBarangayId(approved.barangayId);
    }
  }, [selectedAddress]);

  const selectedBarangayArea = useMemo(() => {
    if (!selectedCheckoutBarangayId) return null;
    return areaByBarangayId.get(selectedCheckoutBarangayId) || null;
  }, [areaByBarangayId, selectedCheckoutBarangayId]);

  const selectedAddressBailen = useMemo(() => {
    if (!selectedAddress) return null;
    return isApprovedBailenLocation(
      selectedAddress.province,
      selectedAddress.city,
      selectedAddress.barangay
    );
  }, [selectedAddress]);

  // Authoritative active area match for checkout order placement (matched by canonical barangayId)
  const matchedDeliveryArea = useMemo(() => {
    if (!selectedAddress || !selectedAddressBailen) return null;
    if (
      selectedCheckoutBarangayId &&
      selectedAddressBailen.barangayId !== selectedCheckoutBarangayId
    ) {
      return null;
    }
    const area = areaByBarangayId.get(selectedAddressBailen.barangayId) || null;
    if (!area || !area.isActive || !area.feeConfigured) return null;
    return area;
  }, [selectedAddress, selectedAddressBailen, selectedCheckoutBarangayId, areaByBarangayId]);

  // Preview fee for whichever barangay is selected in the checkout dropdown (admin-configured only)
  const previewDeliveryArea = useMemo(() => {
    if (matchedDeliveryArea) return matchedDeliveryArea;
    if (selectedBarangayArea && selectedBarangayArea.feeConfigured && selectedBarangayArea.isActive) {
      return selectedBarangayArea;
    }
    return null;
  }, [matchedDeliveryArea, selectedBarangayArea]);

  const filteredMenu = useMemo(() => {
    return menuItems.filter((item) => {
      // Hide deactivated / sold-out dishes immediately when Admin marks them unavailable
      if (!item.isAvailable) return false;
      if (selectedCategory !== 'All' && item.category !== selectedCategory) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          item.category.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [menuItems, selectedCategory, searchQuery]);

  const cartCount = useMemo(() => cart.reduce((sum, item) => sum + item.quantity, 0), [cart]);
  const subtotal = useMemo(
    () =>
      Number(
        cart
          .reduce(
            (sum, entry) =>
              sum + Number(entry.customizedUnitPrice ?? entry.menuItem.price) * entry.quantity,
            0
          )
          .toFixed(2)
      ),
    [cart]
  );
  const deliveryFee = previewDeliveryArea ? previewDeliveryArea.deliveryFee : 0;
  const totalAmount = Number((subtotal + deliveryFee).toFixed(2));
  const meetsMinimumOrder = matchedDeliveryArea
    ? subtotal >= matchedDeliveryArea.minOrderAmount
    : false;

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => o.status !== 'delivered' && o.status !== 'cancelled').length,
    [orders]
  );

  const unreadMessagesCount = conversation?.unreadCustomerCount || 0;
  const visiblePromotions = useMemo(
    () => promotions.filter((p) => isPromotionVisibleToCustomer(p, user?.uid)),
    [promotions, user?.uid]
  );

  // Unified real-time notification feed: personal Firestore NOTIFICATIONS + active ANNOUNCEMENTS
  // & PROMOTIONS broadcasts (strictly deduplicated and respecting customer notification preferences).
  const mergedNotifications = useMemo(() => {
    if (!user?.uid) return [];
    const readSet = new Set(readBroadcastIds);
    const dismissedSet = new Set(dismissedBroadcastIds);

    const existingPromoIds = new Set<string>();
    const existingAccountSignatures = new Set<string>();
    const existingNotifIds = new Set<string>();

    for (const n of notifications) {
      existingNotifIds.add(n.notificationId);
      if (n.relatedPromotionId) {
        existingPromoIds.add(n.relatedPromotionId);
      }
      if ((n.type || n.notificationType) === 'account') {
        existingAccountSignatures.add(
          `${(n.title || '').trim().toLowerCase()}||${(n.message || '').trim().toLowerCase()}`
        );
      }
    }

    const derived: AppNotification[] = [];

    // 1. Live Store Announcements (visible even to newly registered or cross-environment customers)
    if (notifSettings.generalAnnouncements !== false) {
      for (const ann of announcements) {
        if (!isAnnouncementVisibleToCustomer(ann, user.uid)) continue;
        const broadcastKey = `ann:${ann.announcementId}`;
        if (dismissedSet.has(broadcastKey)) continue;

        const alreadyInInbox =
          Array.from(existingNotifIds).some((id) =>
            id.startsWith(`acct_${ann.announcementId}_`)
          ) ||
          existingAccountSignatures.has(
            `${ann.title.trim().toLowerCase()}||${ann.message.trim().toLowerCase()}`
          );
        if (alreadyInInbox) continue;

        derived.push({
          notificationId: `broadcast_ann_${ann.announcementId}`,
          customerId: user.uid,
          orderId: '',
          title: ann.title,
          message: ann.message,
          type: 'account',
          notificationType: 'account',
          orderStatus: '',
          relatedOrderId: '',
          relatedPromotionId: '',
          actionTarget: 'account',
          isRead: readSet.has(broadcastKey),
          createdAt: ann.createdAt,
          updatedAt: ann.updatedAt,
          broadcastSource: 'announcement',
          broadcastId: broadcastKey,
        });
      }
    }

    // 2. Live Active Promotions (visible in Notification Center even if saved without manual re-send
    //    or for newly registered customers)
    if (notifSettings.promotionalNotifications !== false) {
      for (const promo of visiblePromotions) {
        const broadcastKey = `promo:${promo.promotionId}`;
        if (dismissedSet.has(broadcastKey)) continue;
        if (existingPromoIds.has(promo.promotionId)) continue;

        derived.push({
          notificationId: `broadcast_promo_${promo.promotionId}`,
          customerId: user.uid,
          orderId: '',
          title: promo.title,
          message: promo.description,
          type: 'promotion',
          notificationType: 'promotion',
          orderStatus: '',
          relatedOrderId: '',
          relatedPromotionId: promo.promotionId,
          actionTarget: 'promotions',
          isRead: readSet.has(broadcastKey),
          createdAt: promo.createdAt,
          updatedAt: promo.updatedAt,
          broadcastSource: 'promotion',
          broadcastId: broadcastKey,
        });
      }
    }

    return [...notifications, ...derived].sort(
      (a, b) =>
        (getTimestampMs(b.createdAt) || Date.now()) -
        (getTimestampMs(a.createdAt) || Date.now())
    );
  }, [
    user?.uid,
    notifications,
    announcements,
    visiblePromotions,
    notifSettings.generalAnnouncements,
    notifSettings.promotionalNotifications,
    readBroadcastIds,
    dismissedBroadcastIds,
  ]);

  const unreadNotificationsCount = useMemo(
    () => mergedNotifications.filter((n) => !n.isRead).length,
    [mergedNotifications]
  );

  const handleMarkBroadcastRead = useCallback(
    (notif: AppNotification) => {
      if (!notif.broadcastId) return;
      persistReadBroadcastIds([...readBroadcastIds, notif.broadcastId]);
    },
    [readBroadcastIds, persistReadBroadcastIds]
  );

  const handleDismissBroadcast = useCallback(
    (notif: AppNotification) => {
      if (!notif.broadcastId) return;
      persistDismissedBroadcastIds([...dismissedBroadcastIds, notif.broadcastId]);
    },
    [dismissedBroadcastIds, persistDismissedBroadcastIds]
  );

  const handleMarkAllBroadcastsRead = useCallback(
    (broadcastNotifs: AppNotification[]) => {
      const keys = broadcastNotifs
        .map((n) => n.broadcastId)
        .filter((k): k is string => Boolean(k));
      if (keys.length === 0) return;
      persistReadBroadcastIds([...readBroadcastIds, ...keys]);
    },
    [readBroadcastIds, persistReadBroadcastIds]
  );

  const handleOpenNotification = async (notif: AppNotification) => {
    if (!notif.isRead) {
      if (notif.broadcastSource) {
        handleMarkBroadcastRead(notif);
      } else {
        void markNotificationRead(notif.notificationId).catch(() => {});
      }
    }
    const targetOrderId = notif.orderId || notif.relatedOrderId;
    if (notif.actionTarget === 'orders' || notif.notificationType === 'order' || notif.type === 'order') {
      navigateTab('orders');
      if (targetOrderId) {
        setSelectedOrderId(targetOrderId);
      }
      return;
    }
    if (notif.actionTarget === 'messages' || notif.notificationType === 'message' || notif.type === 'message') {
      navigateTab('messages');
      return;
    }
    if (
      notif.actionTarget === 'promotions' ||
      notif.notificationType === 'promotion' ||
      notif.type === 'promotion'
    ) {
      const matched = promotions.find((p) => p.promotionId === notif.relatedPromotionId);
      pushAndroidHistoryState('promo_detail');
      if (matched) {
        setSelectedPromotion(matched);
      } else {
        // Fallback promo modal from notification copy if the campaign was deactivated or expired
        setSelectedPromotion({
          promotionId: notif.relatedPromotionId || notif.notificationId,
          title: notif.title,
          description: notif.message,
          imageUrl: '',
          startDate: '',
          expirationDate: '',
          scheduledAt: '',
          targetAudience: 'all',
          targetCustomerIds: [],
          isActive: true,
          sentCount: 0,
          lastSentAtMs: 0,
          createdAt: notif.createdAt,
          updatedAt: notif.updatedAt || notif.createdAt,
        });
      }
      return;
    }
    if (
      notif.actionTarget === 'account' ||
      notif.notificationType === 'account' ||
      notif.type === 'account'
    ) {
      pushAndroidHistoryState('announcement_detail');
      setSelectedAnnouncement(notif);
      return;
    }
    navigateTab('menu');
  };

  const handleToggleNotifSetting = async (
    key: keyof Omit<CustomerNotificationSettings, 'customerId' | 'updatedAt'>
  ) => {
    if (!user || savingNotifSettings) return;
    const next = { ...notifSettings, [key]: !notifSettings[key] };
    setNotifSettings(next);
    setSavingNotifSettings(true);
    try {
      await saveCustomerNotificationSettings(user.uid, next);
      showToast('Preferences saved', 'Your notification settings were updated.', 'success');
    } catch (err) {
      setNotifSettings(notifSettings);
      showToast('Could not save settings', formatUserFriendlyError(err), 'error');
    } finally {
      setSavingNotifSettings(false);
    }
  };

  const handleEnablePushNotifications = async () => {
    if (!user || enablingPush) return;
    setEnablingPush(true);
    try {
      const result = await registerDeviceForPush('customer');
      setPushStatusText(result.message);
      showToast(
        result.status === 'enabled' ? 'Push Notifications Active' : 'Notification Setup Note',
        result.message,
        result.status === 'enabled' ? 'success' : 'info'
      );
    } finally {
      setEnablingPush(false);
    }
  };

  // Product details & customization modal opener
  const openProductCustomization = (item: MenuItem, editingCartItem?: CartItem | null) => {
    const liveItem = menuItems.find((m) => m.id === item.id) || item;
    pushAndroidHistoryState('product_customization');
    setCustomizingProduct({ menuItem: liveItem, editingCartItem: editingCartItem ?? null });
  };

  // Cart manipulation handlers
  const handleConfirmCustomization = ({
    menuItem,
    pricedLineItem,
    editingCartItemId,
  }: {
    menuItem: MenuItem;
    pricedLineItem: OrderLineItem;
    editingCartItemId?: string;
  }) => {
    const selectedOptions = pricedLineItem.selectedOptions || [];
    const specialInstructions = pricedLineItem.specialInstructions || '';
    const signature = buildCartItemSignature(menuItem.id, selectedOptions, specialInstructions);
    const nextItem: CartItem = {
      cartItemId: signature,
      menuItem,
      quantity: pricedLineItem.quantity,
      selectedOptions,
      specialInstructions,
      basePrice: pricedLineItem.basePrice ?? menuItem.price,
      addOnTotal: pricedLineItem.addOnTotal ?? 0,
      customizedUnitPrice: pricedLineItem.customizedUnitPrice ?? pricedLineItem.unitPrice,
    };

    let limitHit = false;
    setCart((prev) => {
      if (editingCartItemId) {
        const withoutEdited = prev.filter((c) => c.cartItemId !== editingCartItemId);
        const matchingOther = withoutEdited.find((c) => c.cartItemId === signature);
        if (matchingOther) {
          return withoutEdited.map((c) =>
            c.cartItemId === signature
              ? {
                  ...nextItem,
                  quantity: Math.min(FIELD_LIMITS.maxItemQty, c.quantity + nextItem.quantity),
                }
              : c
          );
        }
        // Preserve original slot position in cart
        const origIdx = prev.findIndex((c) => c.cartItemId === editingCartItemId);
        if (origIdx >= 0) {
          const copy = [...prev];
          copy[origIdx] = nextItem;
          return copy;
        }
        return [...withoutEdited, nextItem];
      }

      const existingSame = prev.find((c) => c.cartItemId === signature);
      if (existingSame) {
        return prev.map((c) =>
          c.cartItemId === signature
            ? {
                ...nextItem,
                quantity: Math.min(FIELD_LIMITS.maxItemQty, c.quantity + nextItem.quantity),
              }
            : c
        );
      }

      if (prev.length >= FIELD_LIMITS.maxDistinctCartItems) {
        limitHit = true;
        return prev;
      }

      return [...prev, nextItem];
    });

    if (limitHit) {
      showToast(
        'Cart item limit reached',
        `Each delivery order supports up to ${FIELD_LIMITS.maxDistinctCartItems} customized items.`,
        'error'
      );
      return;
    }

    setCustomizingProduct(null);
    showToast(
      editingCartItemId ? 'Cart Item Updated' : 'Added to Delivery Bag',
      `${pricedLineItem.quantity}× ${menuItem.name} (${formatPHP(pricedLineItem.lineTotal)})`,
      'success'
    );
  };

  const addToCart = (item: MenuItem) => {
    if (!item.isAvailable) return;
    if (productHasActiveCustomizations(item)) {
      openProductCustomization(item);
      return;
    }
    const plainSignature = buildCartItemSignature(item.id, [], '');
    setCart((prev) => {
      const existing = prev.find((c) => c.cartItemId === plainSignature);
      if (existing) {
        if (existing.quantity >= FIELD_LIMITS.maxItemQty) return prev;
        return prev.map((c) =>
          c.cartItemId === plainSignature ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      if (prev.length >= FIELD_LIMITS.maxDistinctCartItems) {
        showToast(
          'Cart item limit reached',
          `Each delivery order supports up to ${FIELD_LIMITS.maxDistinctCartItems} items.`,
          'error'
        );
        return prev;
      }
      const price = roundMoney(item.price);
      return [
        ...prev,
        {
          cartItemId: plainSignature,
          menuItem: item,
          quantity: 1,
          selectedOptions: [],
          specialInstructions: '',
          basePrice: price,
          addOnTotal: 0,
          customizedUnitPrice: price,
        },
      ];
    });
  };

  const updateCartQty = (cartItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) =>
          c.cartItemId === cartItemId
            ? {
                ...c,
                quantity: Math.min(FIELD_LIMITS.maxItemQty, c.quantity + delta),
              }
            : c
        )
        .filter((c) => c.quantity > 0)
    );
  };

  const removeCartItem = (cartItemId: string) => {
    setCart((prev) => prev.filter((c) => c.cartItemId !== cartItemId));
  };

  const getItemCartQty = (menuItemId: string) =>
    cart
      .filter((c) => c.menuItem.id === menuItemId)
      .reduce((sum, c) => sum + c.quantity, 0);

  const getPlainCartItem = (menuItemId: string) =>
    cart.find((c) => c.cartItemId === buildCartItemSignature(menuItemId, [], '')) || null;

  // Address CRUD handlers (Locked strictly to General Emilio Aguinaldo (Bailen), Cavite)
  const openNewAddressForm = (presetBarangayOrId?: string) => {
    setEditingAddress(null);
    const canonicalPreset =
      normalizeBailenBarangay(presetBarangayOrId || selectedCheckoutBarangayName) || '';
    setAddressForm({
      ...EMPTY_ADDRESS_FORM,
      province: BAILEN_PROVINCE,
      city: BAILEN_MUNICIPALITY,
      barangay: canonicalPreset,
      fullName: profile?.displayName || user?.displayName || '',
      mobileNumber: profile?.mobileNumber || user?.phoneNumber || '',
    });
    pushAndroidHistoryState('address_form');
    setShowAddressForm(true);
  };

  const openEditAddressForm = (addr: SavedDeliveryAddress, autoOpenMap = false) => {
    setEditingAddress(addr);
    const canonicalBarangay = normalizeBailenBarangay(addr.barangay) || '';
    const coords = getAddressCoordinates(addr);
    setAddressForm({
      label: addr.label,
      fullName: addr.fullName,
      mobileNumber: addr.mobileNumber,
      province: BAILEN_PROVINCE,
      city: BAILEN_MUNICIPALITY,
      barangay: canonicalBarangay,
      streetAddress: addr.streetAddress,
      houseNumber: addr.houseNumber || '',
      landmark: addr.landmark,
      instructions: addr.instructions,
      latitude: coords?.lat ?? null,
      longitude: coords?.lng ?? null,
      mapAddress: addr.mapAddress || '',
      locationConfirmed: isAddressPinConfirmed(addr),
      locationUpdatedAt: addr.locationUpdatedAt ?? null,
    });
    pushAndroidHistoryState('address_form');
    setShowAddressForm(true);
    if (autoOpenMap) {
      setShowMapPicker(true);
    }
  };

  const handleSelectCheckoutBarangay = (barangayIdOrName: string) => {
    const canonicalId = resolveBailenBarangayId(barangayIdOrName) || '';
    setSelectedCheckoutBarangayId(canonicalId);
    setCheckoutError(null);
    if (!canonicalId) return;

    // Auto-select a saved address matching the chosen canonical barangayId if one exists
    const matchingSaved = addresses.find((a) => {
      const loc = isApprovedBailenLocation(a.province, a.city, a.barangay);
      return loc?.barangayId === canonicalId;
    });
    if (matchingSaved) {
      setSelectedAddressId(matchingSaved.id);
    } else {
      setSelectedAddressId('');
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      openCustomerSignIn('Sign in or create an account to save your delivery address.', 'login');
      return;
    }

    const approvedLoc = isApprovedBailenLocation(
      BAILEN_PROVINCE,
      BAILEN_MUNICIPALITY,
      addressForm.barangay
    );
    if (!approvedLoc) {
      showToast('Delivery Area Restricted', OUTSIDE_SERVICE_AREA_MESSAGE, 'error');
      return;
    }

    const pinCoords = getAddressCoordinates(addressForm);
    const pinConfirmed = isAddressPinConfirmed(addressForm);
    if (!pinCoords || !pinConfirmed) {
      showToast(
        'Map Pin Required',
        'Please tap "Select Location on Map" and confirm your delivery pin so our rider can locate your address accurately.',
        'error'
      );
      return;
    }

    const cleaned = {
      label: sanitizeStr(addressForm.label || 'Home', FIELD_LIMITS.label),
      fullName: sanitizeStr(addressForm.fullName, FIELD_LIMITS.displayName),
      mobileNumber: sanitizeStr(addressForm.mobileNumber, FIELD_LIMITS.mobileNumber),
      province: approvedLoc.province,
      city: approvedLoc.city,
      barangay: approvedLoc.barangay,
      streetAddress: sanitizeStr(addressForm.streetAddress, FIELD_LIMITS.streetAddress),
      houseNumber: sanitizeStr(addressForm.houseNumber, FIELD_LIMITS.houseNumber),
      landmark: sanitizeStr(addressForm.landmark, FIELD_LIMITS.landmark),
      instructions: sanitizeStr(addressForm.instructions, FIELD_LIMITS.instructions),
      latitude: pinCoords.lat,
      longitude: pinCoords.lng,
      mapAddress: sanitizeStr(addressForm.mapAddress || '', FIELD_LIMITS.mapAddress),
      locationConfirmed: true,
    };

    if (
      cleaned.fullName.length < 2 ||
      cleaned.mobileNumber.length < 7 ||
      cleaned.streetAddress.length < 2 ||
      cleaned.houseNumber.length < 1 ||
      cleaned.landmark.length < 2
    ) {
      showToast(
        'Incomplete delivery address',
        'Please complete Full Name, Mobile Number, Barangay, Street / Sitio / Purok, House Number, and Landmark.',
        'error'
      );
      return;
    }

    setAddressSaving(true);
    try {
      let saved: SavedDeliveryAddress;
      if (isNativeBundledApp()) {
        const nowIso = new Date().toISOString();
        saved = {
          id: editingAddress ? editingAddress.id : generateSafeId('addr'),
          userId: user.uid,
          ...cleaned,
          locationUpdatedAt: nowIso,
          isDefault: editingAddress ? editingAddress.isDefault : addresses.length === 0,
          createdAt: editingAddress?.createdAt ?? nowIso,
          updatedAt: nowIso,
        };
        await syncSavedAddressToFirestore(user.uid, saved);
      } else {
        saved = editingAddress
          ? await apiRequest<SavedDeliveryAddress>(`/api/addresses/${editingAddress.id}`, {
              method: 'PUT',
              body: {
                ...cleaned,
                isDefault: editingAddress.isDefault,
              },
              requireAuth: true,
            })
          : await apiRequest<SavedDeliveryAddress>('/api/addresses', {
              method: 'POST',
              body: {
                ...cleaned,
                isDefault: addresses.length === 0,
              },
              requireAuth: true,
            });
        void syncSavedAddressToFirestore(user.uid, saved);
      }

      await refreshAddresses();
      setSelectedCheckoutBarangayId(approvedLoc.barangayId);
      setSelectedAddressId(saved.id);
      setCheckoutPinReviewed(true);
      setShowAddressForm(false);
      setEditingAddress(null);
      showToast(
        'Delivery address & pin saved',
        `Brgy. ${cleaned.barangay}, ${BAILEN_MUNICIPALITY}, ${BAILEN_PROVINCE}`,
        'success'
      );
    } catch (err) {
      showToast('Could not save address', formatUserFriendlyError(err), 'error');
    } finally {
      setAddressSaving(false);
    }
  };

  const handleDeleteAddress = async (addr: SavedDeliveryAddress) => {
    if (!user) return;
    try {
      if (isNativeBundledApp()) {
        await deleteSavedAddressFromFirestore(user.uid, addr.id);
      } else {
        await apiRequest<{ ok: boolean }>(`/api/addresses/${addr.id}`, {
          method: 'DELETE',
          requireAuth: true,
        });
        void deleteSavedAddressFromFirestore(user.uid, addr.id);
      }
      await refreshAddresses();
      showToast('Address removed', `${addr.label} was deleted from your saved addresses.`, 'info');
    } catch (err) {
      showToast('Unable to remove address', formatUserFriendlyError(err), 'error');
    }
  };

  // Place Delivery-Only Cash on Delivery Order (Server-Validated Bailen Location & Fee)
  const handleConfirmCodOrder = async () => {
    setCheckoutError(null);

    if (!user) {
      openCustomerSignIn(
        'Sign in or create a customer account to place your Cash on Delivery order.',
        'login'
      );
      return;
    }
    if (cart.length === 0) {
      setCheckoutError('Your cart is empty. Add food items from the menu first.');
      return;
    }
    if (!selectedCheckoutBarangayId) {
      setCheckoutError(
        'Please select one of the 14 barangays in General Emilio Aguinaldo (Bailen), Cavite.'
      );
      return;
    }
    if (!selectedAddress) {
      setCheckoutError(
        `Please select or add a complete delivery address in Brgy. ${selectedCheckoutBarangayName} before confirming.`
      );
      return;
    }
    if (!selectedAddressBailen) {
      setCheckoutError(OUTSIDE_SERVICE_AREA_MESSAGE);
      return;
    }
    if (!isAddressPinConfirmed(selectedAddress)) {
      setCheckoutError(
        'Map pin location is required before checkout. Tap "Pin Delivery Location on Map" to set your exact drop-off spot.'
      );
      return;
    }
    if (!checkoutPinReviewed) {
      setCheckoutError(
        'Please review and confirm your pinned delivery location below before placing your order.'
      );
      return;
    }
    if (!matchedDeliveryArea) {
      const rawArea = areaByBarangayId.get(selectedAddressBailen.barangayId) || null;
      if (rawArea && rawArea.isActive && !rawArea.feeConfigured) {
        setCheckoutError(
          `Admin Configuration Warning: Delivery fee for Brgy. ${selectedAddressBailen.barangay} has not been configured yet. Please contact BUHKARI HOUSE admin.`
        );
      } else {
        setCheckoutError(
          `Brgy. ${selectedAddressBailen.barangay}, ${BAILEN_MUNICIPALITY} is Currently Not Available for delivery. Please choose another available barangay.`
        );
      }
      return;
    }
    if (!meetsMinimumOrder) {
      setCheckoutError(
        `This barangay requires a minimum food order of ${formatPHP(matchedDeliveryArea.minOrderAmount)}.`
      );
      return;
    }
    if (submittingOrder) return;

    setSubmittingOrder(true);
    try {
      let created: Order & { firestoreSynced?: boolean };
      if (isNativeBundledApp()) {
        const now = new Date();
        const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
          now.getDate()
        ).padStart(2, '0')}`;
        const randCode = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
        const liveMenuById = new Map(menuItems.map((m) => [m.id, m]));
        const orderItems: OrderLineItem[] = cart.map((entry) => {
          const authoritativeItem = liveMenuById.get(entry.menuItem.id) || entry.menuItem;
          const priced = validateAndPriceCustomizedItem({
            menuItem: authoritativeItem,
            quantity: Math.max(1, Math.floor(entry.quantity)),
            selections: (entry.selectedOptions || []).map((opt) => ({
              groupId: opt.groupId,
              optionId: opt.optionId,
              quantity: opt.quantity,
            })),
            specialInstructions: entry.specialInstructions,
          });
          if (!priced.valid || !priced.lineItem) {
            throw new Error(
              priced.firstError ||
                `Please review your customization choices for "${authoritativeItem.name}".`
            );
          }
          return priced.lineItem;
        });
        const orderSubtotal = Number(
          orderItems.reduce((sum, item) => sum + item.lineTotal, 0).toFixed(2)
        );
        const orderDeliveryFee = Number(matchedDeliveryArea.deliveryFee);
        const orderTotal = Number((orderSubtotal + orderDeliveryFee).toFixed(2));
        const pinCoords = getAddressCoordinates(selectedAddress);
        const canonicalBarangay = selectedAddressBailen.barangay;

        created = {
          id: checkoutIdempotencyKey,
          orderId: checkoutIdempotencyKey,
          orderNumber: `BH-${ymd}-${randCode}`,
          idempotencyKey: checkoutIdempotencyKey,
          customerId: user.uid,
          customerName: selectedAddress.fullName || profile?.displayName || user.displayName || 'Customer',
          customerPhone: selectedAddress.mobileNumber || profile?.mobileNumber || '',
          customerEmail: (user.email || profile?.email || '').toLowerCase(),
          deliveryAddress: {
            fullName: selectedAddress.fullName,
            mobileNumber: selectedAddress.mobileNumber,
            province: BAILEN_PROVINCE,
            city: BAILEN_MUNICIPALITY,
            barangay: canonicalBarangay,
            streetAddress: selectedAddress.streetAddress,
            houseNumber: selectedAddress.houseNumber || '',
            landmark: selectedAddress.landmark,
            instructions: selectedAddress.instructions || '',
            latitude: pinCoords ? pinCoords.lat : null,
            longitude: pinCoords ? pinCoords.lng : null,
            mapAddress: selectedAddress.mapAddress || '',
            locationConfirmed: Boolean(pinCoords),
            locationUpdatedAt: new Date().toISOString(),
          },
          barangay: canonicalBarangay,
          latitude: pinCoords ? pinCoords.lat : null,
          longitude: pinCoords ? pinCoords.lng : null,
          mapAddress: selectedAddress.mapAddress || '',
          locationConfirmed: Boolean(pinCoords),
          locationUpdatedAt: new Date().toISOString(),
          deliveryAreaId: selectedAddressBailen.barangayId,
          estimatedDeliveryTime: matchedDeliveryArea.estimatedTime || '30–45 mins',
          items: orderItems,
          subtotal: orderSubtotal,
          deliveryFee: orderDeliveryFee,
          totalAmount: orderTotal,
          fulfillmentType: 'delivery',
          paymentMethod: 'COD',
          paymentStatus: 'pending_collection',
          status: 'placed',
          orderStatus: 'placed',
          riderId: '',
          assignedRiderId: '',
          riderName: '',
          riderPhone: '',
          riderAcknowledged: false,
          statusHistory: [
            {
              status: 'placed',
              note: 'Order placed by customer (Cash on Delivery)',
              timestampMs: Date.now(),
              actorRole: 'customer',
            },
          ],
          cancelReason: '',
          codCollectedAtMs: 0,
          codCollectedBy: '',
          createdAt: Date.now(),
          updatedAt: Date.now(),
          firestoreSynced: false,
        };
      } else {
        created = await apiRequest<Order & { firestoreSynced?: boolean }>('/api/orders', {
          method: 'POST',
          body: {
            idempotencyKey: checkoutIdempotencyKey,
            addressId: selectedAddress.id,
            items: cart.map((entry) => ({
              menuItemId: entry.menuItem.id,
              quantity: Math.floor(entry.quantity),
              selectedOptions: (entry.selectedOptions || []).map((opt) => ({
                groupId: opt.groupId,
                optionId: opt.optionId,
                quantity: opt.quantity,
              })),
              ...(entry.specialInstructions
                ? { specialInstructions: entry.specialInstructions }
                : {}),
            })),
          },
          requireAuth: true,
        });
      }

      // Publish validated order directly to shared Firestore `/orders/{orderId}`
      let firestoreSynced = Boolean(created.firestoreSynced);
      let syncErrorMsg = '';
      if (firestoreSynced) {
        setOrderSyncWarning(null);
      } else {
        try {
          await syncNewCustomerOrderToFirestore(created);
          firestoreSynced = true;
          setOrderSyncWarning(null);
        } catch (syncErr) {
          console.error('Shared Firestore order create sync failed:', syncErr);
          syncErrorMsg = formatUserFriendlyError(syncErr);
          if (isNativeBundledApp()) {
            throw new Error(syncErrorMsg || 'Could not submit order to BUHKARI HOUSE kitchen.');
          }
          setOrderSyncWarning(syncErrorMsg);
        }
      }

      setCart([]);
      setCheckoutIdempotencyKey(generateSafeId('ord'));
      await ensureOrderNotification(created, 'placed');
      await refreshOrders(true);
      setSelectedOrderId(created.id);
      setActiveTab('orders');
      showToast(
        firestoreSynced ? 'Order Received!' : 'Order Saved — Live Sync Needed',
        firestoreSynced
          ? `Order ${created.orderNumber} placed and sent to BUHKARI HOUSE kitchen. Pay ${formatPHP(created.totalAmount)} in cash upon delivery.`
          : `Order ${created.orderNumber} saved, but live kitchen sync reported: ${syncErrorMsg}. Tap Retry Sync in My Orders.`,
        firestoreSynced ? 'success' : 'error'
      );
    } catch (err) {
      setCheckoutError(formatUserFriendlyError(err));
    } finally {
      setSubmittingOrder(false);
    }
  };

  const selectedOrder = useMemo(
    () => orders.find((o) => o.id === selectedOrderId) || null,
    [orders, selectedOrderId]
  );

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-[#141416] flex flex-col">
      {/* Live Status Change Toast */}
      {toast && (
        <div
          role="status"
          className="fixed top-16 left-4 right-4 md:left-auto md:right-6 md:w-96 z-50 bg-[#141416] text-white rounded-2xl p-4 shadow-xl border border-zinc-800 flex items-start gap-3"
        >
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              toast.tone === 'error'
                ? 'bg-red-500/20 text-red-300'
                : toast.tone === 'success'
                ? 'bg-amber-500/20 text-amber-300'
                : 'bg-zinc-800 text-zinc-200'
            }`}
          >
            {toast.tone === 'error' ? (
              <AlertCircle className="w-5 h-5" />
            ) : (
              <CheckCircle2 className="w-5 h-5" />
            )}
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold text-white">{toast.title}</p>
            <p className="text-xs text-zinc-300 mt-0.5 leading-relaxed">{toast.body}</p>
          </div>
          <button
            type="button"
            onClick={() => setToast(null)}
            aria-label="Dismiss notification"
            className="p-1 text-zinc-400 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Bar — Clean 3-Zone Contract on Desktop, Compact 52px App Bar on Mobile */}
      <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-zinc-200 pt-safe">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 md:px-6 h-14 md:h-16 flex items-center justify-between gap-2 sm:gap-4 md:gap-8">
          {/* Zone 1: Brand Title */}
          <button
            type="button"
            onClick={() => navigateTab('menu')}
            className="flex items-center gap-2 sm:gap-2.5 text-left whitespace-nowrap shrink-0 min-w-0"
          >
            <img
              src={BRAND_LOGO_URL}
              alt="BUHKARI HOUSE crest"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover border border-amber-500/40 shrink-0"
            />
            <span className="font-display text-base sm:text-lg md:text-xl font-bold tracking-tight text-[#141416] whitespace-nowrap shrink-0">
              BUHKARI HOUSE
            </span>
          </button>

          {/* Zone 2: Desktop Single-Line Navigation Links */}
          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-zinc-600">
            <button
              type="button"
              onClick={() => navigateTab('menu')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'menu'
                  ? 'text-[#991B1B] font-semibold border-b-2 border-[#991B1B]'
                  : 'hover:text-zinc-900'
              }`}
            >
              Menu
            </button>
            <button
              type="button"
              onClick={() => navigateTab('orders')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'orders'
                  ? 'text-[#991B1B] font-semibold border-b-2 border-[#991B1B]'
                  : 'hover:text-zinc-900'
              }`}
            >
              Orders{activeOrdersCount > 0 ? ` (${activeOrdersCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => navigateTab('messages')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'messages'
                  ? 'text-[#991B1B] font-semibold border-b-2 border-[#991B1B]'
                  : 'hover:text-zinc-900'
              }`}
            >
              Messages{unreadMessagesCount > 0 ? ` (${unreadMessagesCount})` : ''}
            </button>
            <button
              type="button"
              onClick={() => navigateTab('account')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 ${
                activeTab === 'account'
                  ? 'text-[#991B1B] font-semibold border-b-2 border-[#991B1B]'
                  : 'hover:text-zinc-900'
              }`}
            >
              Account
            </button>
            {isAdmin && (
              <button
                type="button"
                onClick={() => onSwitchPortal('admin')}
                className="py-1 text-zinc-700 hover:text-[#991B1B] transition-colors whitespace-nowrap shrink-0"
              >
                Admin
              </button>
            )}
            {isRider && (
              <button
                type="button"
                onClick={() => onSwitchPortal('rider')}
                className="py-1 text-zinc-700 hover:text-[#991B1B] transition-colors whitespace-nowrap shrink-0"
              >
                Rider
              </button>
            )}
          </nav>

          {/* Zone 3: Install App, Messages Icon, Notification Bell & Primary Cart Action */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <PWAInstallButton variant="compact" />
            <button
              type="button"
              onClick={() => navigateTab('messages')}
              aria-label="Customer Messages"
              title="Messages"
              className={`relative min-w-[40px] min-h-[40px] rounded-xl border transition-colors flex items-center justify-center shrink-0 ${
                activeTab === 'messages'
                  ? 'bg-red-50 border-[#991B1B]/40 text-[#991B1B]'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              {unreadMessagesCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateTab('notifications')}
              aria-label="Notifications"
              title="Notifications"
              className={`relative min-w-[40px] min-h-[40px] rounded-xl border transition-colors flex items-center justify-center shrink-0 ${
                activeTab === 'notifications'
                  ? 'bg-red-50 border-[#991B1B]/40 text-[#991B1B]'
                  : 'bg-white border-zinc-200 text-zinc-700 hover:bg-zinc-50'
              }`}
            >
              <Bell className="w-4 h-4" />
              {unreadNotificationsCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {unreadNotificationsCount > 99 ? '99+' : unreadNotificationsCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigateTab('cart')}
              aria-label={`Cart${cartCount > 0 ? ` (${cartCount} items)` : ''}`}
              className="relative min-w-[40px] min-h-[40px] px-2.5 sm:px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs md:text-sm font-semibold hover:bg-[#7F1D1D] transition-colors flex items-center justify-center gap-1.5 sm:gap-2 whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Cart{cartCount > 0 ? ` (${cartCount})` : ''}</span>
              {cartCount > 0 && (
                <span className="sm:hidden font-mono-num text-xs font-bold">{cartCount}</span>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 md:px-6 pt-4 md:pt-5 pb-24 md:pb-12">
        {/* ================= MENU VIEW ================= */}
        {activeTab === 'menu' && (
          <div className="space-y-6 md:space-y-8">
            {/* Ads Image & Video Slideshow */}
            <AdsSlideshow
              slides={adSlides}
              activeDeliveryAreasCount={activeDeliveryAreas.length}
              onNavigateCta={(target: AdSlideCtaTarget) => {
                if (target === 'menu') {
                  document.getElementById('menu-catalog')?.scrollIntoView({ behavior: 'smooth' });
                } else if (target === 'messages') {
                  navigateTab('messages');
                } else if (target === 'orders') {
                  navigateTab('orders');
                }
              }}
            />

            {/* Admin-Published Active Promotions Strip (Shown only when Admin publishes active offers) */}
            {visiblePromotions.length > 0 && (
              <section className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-[#991B1B]" />
                    <h2 className="font-display text-xl font-bold text-zinc-900">
                      Special Offers & Updates
                    </h2>
                  </div>
                  <span className="text-xs text-zinc-500">From BUHKARI HOUSE</span>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                  {visiblePromotions.map((promo) => (
                    <button
                      key={promo.promotionId}
                      type="button"
                      onClick={() => {
                        pushAndroidHistoryState('promo_detail');
                        setSelectedPromotion(promo);
                      }}
                      className="text-left bg-white border border-zinc-200 rounded-2xl overflow-hidden hover:border-[#991B1B]/50 transition-colors flex flex-col"
                    >
                      {promo.imageUrl && isSafeImageUrl(promo.imageUrl) && (
                        <div className="aspect-[16/9] w-full bg-zinc-100 overflow-hidden">
                          <img
                            src={promo.imageUrl}
                            alt={promo.title}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover"
                          />
                        </div>
                      )}
                      <div className="p-4 flex-1 flex flex-col justify-between gap-2">
                        <div className="space-y-1">
                          <p className="text-sm font-bold text-zinc-900 leading-snug">
                            {promo.title}
                          </p>
                          <p className="text-xs text-zinc-600 line-clamp-2 leading-relaxed">
                            {promo.description}
                          </p>
                        </div>
                        <div className="flex items-center justify-between text-[11px] text-zinc-400 pt-2 border-t border-zinc-100">
                          <span>Valid until {promo.expirationDate.slice(0, 10)}</span>
                          <span className="text-[#991B1B] font-semibold inline-flex items-center gap-0.5">
                            View Offer <ChevronRight className="w-3.5 h-3.5" />
                          </span>
                        </div>
                      </div>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {/* Admin quick setup notice if delivery areas aren't set yet */}
            {activeDeliveryAreas.length === 0 && (
              <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <MapPin className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-amber-950">
                      Delivery service areas are currently being configured
                    </p>
                    <p className="text-xs text-amber-800 mt-0.5">
                      BUHKARI HOUSE delivers exclusively to admin-approved service areas with transparent delivery fees.
                    </p>
                  </div>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => onSwitchPortal('admin')}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950 transition-colors whitespace-nowrap shrink-0"
                  >
                    Configure Delivery Areas
                  </button>
                )}
              </div>
            )}

            {/* Menu Filter Bar & Search */}
            <section id="menu-catalog" className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
                    Royal Kitchen Menu
                  </h2>
                  <p className="text-sm text-zinc-500 mt-1">
                    Freshly prepared to order · Cash on Delivery only
                  </p>
                </div>

                {/* Search Input */}
                <div className="relative w-full md:w-72">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search Bukhari, Biryani, Kabsa..."
                    className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                  />
                </div>
              </div>

              {/* Category Segmented Buttons (Live from Firestore menuCategories) */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 -mx-4 px-4 md:mx-0 md:px-0">
                {['All', ...liveCategoryNames].map((cat) => {
                  const active = selectedCategory === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-[#141416] text-white'
                          : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-50'
                      }`}
                    >
                      {cat}
                    </button>
                  );
                })}
              </div>

              {/* Menu Grid */}
              {menuLoading ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {[1, 2, 3, 4, 5, 6].map((n) => (
                    <div
                      key={n}
                      className="bg-white border border-zinc-200 rounded-2xl overflow-hidden animate-pulse"
                    >
                      <div className="aspect-[4/3] bg-zinc-200" />
                      <div className="p-5 space-y-3">
                        <div className="h-3 w-24 bg-zinc-200 rounded" />
                        <div className="h-5 w-48 bg-zinc-200 rounded" />
                        <div className="h-4 w-full bg-zinc-100 rounded" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredMenu.length === 0 ? (
                <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-3">
                  <p className="font-display text-xl font-bold text-zinc-900">
                    {menuItems.length === 0
                      ? 'Menu items are being prepared'
                      : 'No dishes match your search'}
                  </p>
                  <p className="text-sm text-zinc-500 max-w-md mx-auto">
                    {menuItems.length === 0
                      ? 'Our restaurant admin has not published menu dishes yet. Please check back shortly.'
                      : 'Try clearing your search or selecting another dish category.'}
                  </p>
                  {menuItems.length === 0 && isAdmin && (
                    <button
                      type="button"
                      onClick={() => onSwitchPortal('admin')}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors"
                    >
                      Open Admin Menu Manager
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                  {filteredMenu.map((item) => {
                    const totalQtyInCart = getItemCartQty(item.id);
                    const hasCustomizations = productHasActiveCustomizations(item);
                    const activeGroupCount = hasCustomizations
                      ? getActiveCustomizationGroups(item).length
                      : 0;
                    const plainCartEntry = !hasCustomizations ? getPlainCartItem(item.id) : null;

                    return (
                      <article
                        key={item.id}
                        className={`bg-white border border-zinc-200 rounded-2xl overflow-hidden flex flex-col transition-transform duration-200 hover:-translate-y-0.5 ${
                          !item.isAvailable ? 'opacity-65' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => openProductCustomization(item)}
                          className="text-left focus:outline-none group"
                        >
                          <FoodImage
                            src={item.imageUrl}
                            alt={item.name}
                            aspectClass="aspect-[4/3]"
                          />
                        </button>
                        <div className="p-5 flex-1 flex flex-col justify-between gap-4">
                          <button
                            type="button"
                            onClick={() => openProductCustomization(item)}
                            className="space-y-1.5 text-left focus:outline-none group"
                          >
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-zinc-500">
                              <span>{item.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.servingSize}</span>
                              {hasCustomizations && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-amber-700 font-semibold">
                                    Customizable ({activeGroupCount})
                                  </span>
                                </>
                              )}
                              {!item.isAvailable && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="text-[#991B1B] font-semibold">Sold Out</span>
                                </>
                              )}
                            </div>
                            <h3 className="text-base font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors leading-snug">
                              {item.name}
                            </h3>
                            <p className="text-sm text-zinc-600 leading-relaxed line-clamp-2">
                              {item.description}
                            </p>
                          </button>

                          <div className="flex items-center justify-between gap-3 pt-3 border-t border-zinc-100">
                            <div>
                              <span className="font-mono-num text-lg font-semibold text-zinc-900">
                                {formatPHP(item.price)}
                              </span>
                              {hasCustomizations && (
                                <span className="block text-[11px] text-zinc-400">Base price</span>
                              )}
                            </div>

                            {hasCustomizations ? (
                              <button
                                type="button"
                                disabled={!item.isAvailable}
                                onClick={() => openProductCustomization(item)}
                                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-[#991B1B] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                                <span>
                                  {totalQtyInCart > 0
                                    ? `Customize (${totalQtyInCart})`
                                    : 'Customize'}
                                </span>
                              </button>
                            ) : !plainCartEntry ? (
                              <button
                                type="button"
                                disabled={!item.isAvailable}
                                onClick={() => addToCart(item)}
                                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-[#991B1B] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                              >
                                <Plus className="w-4 h-4" />
                                <span>Add</span>
                              </button>
                            ) : (
                              <div className="flex items-center gap-1 bg-zinc-100 rounded-xl p-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease ${item.name}`}
                                  onClick={() => updateCartQty(plainCartEntry.cartItemId, -1)}
                                  className="min-w-[38px] min-h-[38px] rounded-lg bg-white text-zinc-900 flex items-center justify-center border border-zinc-200 hover:bg-zinc-50"
                                >
                                  <Minus className="w-4 h-4" />
                                </button>
                                <span className="w-8 text-center font-mono-num text-sm font-semibold text-zinc-900">
                                  {plainCartEntry.quantity}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Increase ${item.name}`}
                                  onClick={() => updateCartQty(plainCartEntry.cartItemId, 1)}
                                  className="min-w-[38px] min-h-[38px] rounded-lg bg-[#991B1B] text-white flex items-center justify-center hover:bg-[#7F1D1D]"
                                >
                                  <Plus className="w-4 h-4" />
                                </button>
                              </div>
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

        {/* ================= CART & CHECKOUT VIEW (DELIVERY ONLY + COD ONLY) ================= */}
        {activeTab === 'cart' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
                  Delivery Checkout
                </h1>
                <p className="text-sm text-zinc-500 mt-1">
                  Delivery Only · Cash on Delivery (COD)
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigateTab('menu')}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-200 bg-white text-sm font-medium text-zinc-700 hover:bg-zinc-50 whitespace-nowrap shrink-0"
              >
                Add More Food
              </button>
            </div>

            {cart.length === 0 ? (
              <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-4">
                <ShoppingBag className="w-10 h-10 text-zinc-400 mx-auto" />
                <div className="space-y-1">
                  <h2 className="font-display text-xl font-bold text-zinc-900">
                    Your delivery bag is empty
                  </h2>
                  <p className="text-sm text-zinc-500">
                    Choose your favorite Bukhari, Biryani, or Kabsa dishes to get started.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => navigateTab('menu')}
                  className="min-h-[48px] px-6 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors"
                >
                  Explore Menu
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                {/* Left Column: Cart Items + Delivery Address */}
                <div className="lg:col-span-7 space-y-6">
                  {/* Cart Items */}
                  <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
                    <div className="flex items-center justify-between">
                      <h2 className="text-base font-bold text-zinc-900">
                        Order Items ({cartCount})
                      </h2>
                      <button
                        type="button"
                        onClick={() => setCart([])}
                        className="text-xs font-medium text-zinc-500 hover:text-[#991B1B]"
                      >
                        Clear Cart
                      </button>
                    </div>

                    <div className="divide-y divide-zinc-100">
                      {cart.map((entry) => {
                        const { menuItem, quantity, cartItemId } = entry;
                        const unitPrice = entry.customizedUnitPrice ?? menuItem.price;
                        const basePrice = entry.basePrice ?? menuItem.price;
                        const addOnTotal = entry.addOnTotal ?? 0;
                        const lineTotal = roundMoney(unitPrice * quantity);

                        return (
                          <div key={cartItemId} className="py-4 space-y-2.5">
                            <div className="flex items-start gap-3.5">
                              <FoodImage
                                src={menuItem.imageUrl}
                                alt={menuItem.name}
                                aspectClass="w-16 h-16 rounded-xl shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-start justify-between gap-2">
                                  <p className="text-sm font-bold text-zinc-900 leading-snug">
                                    {menuItem.name}
                                  </p>
                                  <span className="font-mono-num text-sm font-bold text-zinc-900 shrink-0">
                                    {formatPHP(lineTotal)}
                                  </span>
                                </div>

                                <p className="text-xs text-zinc-500 mt-0.5 font-mono-num">
                                  Base {formatPHP(basePrice)}
                                  {addOnTotal > 0 && (
                                    <span className="text-[#991B1B] font-semibold">
                                      {' '}
                                      + Add-ons {formatPHP(addOnTotal)} = {formatPHP(unitPrice)} ea
                                    </span>
                                  )}
                                  {addOnTotal === 0 && ' each'}
                                </p>

                                <OrderItemCustomizationSummary
                                  selectedOptions={entry.selectedOptions}
                                  specialInstructions={entry.specialInstructions}
                                  basePrice={basePrice}
                                  addOnTotal={addOnTotal}
                                  customizedUnitPrice={unitPrice}
                                  variant="cart"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2 pl-[78px]">
                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openProductCustomization(menuItem, entry)}
                                  className="min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-zinc-50 hover:border-[#991B1B] hover:text-[#991B1B] text-xs font-semibold text-zinc-700 inline-flex items-center gap-1 transition-colors"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                  <span>Edit Options</span>
                                </button>
                                <button
                                  type="button"
                                  aria-label={`Remove ${menuItem.name} from cart`}
                                  onClick={() => removeCartItem(cartItemId)}
                                  className="min-w-[34px] min-h-[34px] rounded-lg border border-zinc-200 text-zinc-400 hover:text-[#991B1B] hover:border-red-200 flex items-center justify-center transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  aria-label={`Remove one ${menuItem.name}`}
                                  onClick={() => updateCartQty(cartItemId, -1)}
                                  className="min-w-[36px] min-h-[36px] rounded-lg border border-zinc-200 flex items-center justify-center hover:bg-zinc-50"
                                >
                                  <Minus className="w-3.5 h-3.5" />
                                </button>
                                <span className="w-7 text-center font-mono-num text-sm font-semibold">
                                  {quantity}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Add one ${menuItem.name}`}
                                  onClick={() => updateCartQty(cartItemId, 1)}
                                  className="min-w-[36px] min-h-[36px] rounded-lg border border-zinc-200 flex items-center justify-center hover:bg-zinc-50"
                                >
                                  <Plus className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>

                  {/* Delivery Address Selector (Mandatory Delivery Only) */}
                  {/* Delivery Location & Saved Address Selector (Bailen Exclusive) */}
                  <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-5">
                    <div className="flex items-start justify-between gap-3">
                      <div className="space-y-1">
                        <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                          DELIVERY LOCATION
                        </p>
                        <h2 className="text-base sm:text-lg font-bold text-zinc-900">
                          {BAILEN_MUNICIPALITY}, {BAILEN_PROVINCE}
                        </h2>
                        <p className="text-xs text-zinc-500">
                          BUHKARI HOUSE delivers exclusively within the 14 barangays of General Emilio Aguinaldo (Bailen), Cavite.
                        </p>
                      </div>
                      {user && (
                        <button
                          type="button"
                          onClick={() => openNewAddressForm(selectedCheckoutBarangayName)}
                          className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-100 text-zinc-900 text-xs font-semibold hover:bg-zinc-200 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>New Address</span>
                        </button>
                      )}
                    </div>

                    {/* Mandatory Bailen 14-Barangay Dropdown */}
                    <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 space-y-3">
                      <div className="grid grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-zinc-500 block">Province</span>
                          <span className="font-semibold text-zinc-900">{BAILEN_PROVINCE}</span>
                        </div>
                        <div>
                          <span className="text-zinc-500 block">Municipality</span>
                          <span className="font-semibold text-zinc-900">{BAILEN_MUNICIPALITY}</span>
                        </div>
                      </div>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-semibold text-zinc-800">
                          Barangay (Required) *
                        </span>
                        <select
                          value={selectedCheckoutBarangayId}
                          onChange={(e) => handleSelectCheckoutBarangay(e.target.value)}
                          className="w-full min-h-[48px] px-3.5 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm font-medium text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                        >
                          <option value="">Select Barangay</option>
                          {BAILEN_BARANGAY_ITEMS.map(({ barangayId, barangayName }) => {
                            const area = areaByBarangayId.get(barangayId);
                            const isActive = Boolean(area?.isActive);
                            const feeConfigured = Boolean(area?.feeConfigured);
                            const labelSuffix =
                              isActive && feeConfigured && area
                                ? ` — Available for Delivery (Fee: ${formatPHP(area.deliveryFee)})`
                                : isActive && !feeConfigured
                                ? ' — Admin Fee Configuration Needed'
                                : ' — Currently Not Available';
                            return (
                              <option key={barangayId} value={barangayId}>
                                {barangayName}
                                {labelSuffix}
                              </option>
                            );
                          })}
                        </select>
                      </label>

                      {/* Live Delivery Availability & Fee Feedback for Selected Barangay */}
                      {selectedCheckoutBarangayId && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                            selectedBarangayArea?.isActive && selectedBarangayArea.feeConfigured
                              ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                              : selectedBarangayArea?.isActive && !selectedBarangayArea.feeConfigured
                              ? 'bg-amber-50 border border-amber-200 text-amber-900'
                              : 'bg-red-50 border border-red-200 text-[#991B1B]'
                          }`}
                        >
                          {selectedBarangayArea?.isActive && selectedBarangayArea.feeConfigured ? (
                            <>
                              <span className="font-semibold flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                                <span>
                                  Available for Delivery · Brgy.{' '}
                                  {selectedBarangayArea.barangayName || selectedBarangayArea.barangay}{' '}
                                  · Delivery Fee{' '}
                                  <span className="font-mono-num">
                                    {formatPHP(selectedBarangayArea.deliveryFee)}
                                  </span>
                                </span>
                              </span>
                              <span className="text-emerald-800">
                                Est. {selectedBarangayArea.estimatedTime}
                              </span>
                            </>
                          ) : selectedBarangayArea?.isActive && !selectedBarangayArea.feeConfigured ? (
                            <span className="font-medium flex items-start gap-1.5">
                              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                              <span>
                                Admin Configuration Warning: Brgy.{' '}
                                {selectedBarangayArea.barangayName || selectedBarangayArea.barangay}{' '}
                                is active, but its delivery fee has not been configured by BUHKARI HOUSE admin yet.
                              </span>
                            </span>
                          ) : (
                            <span className="font-medium flex items-start gap-1.5">
                              <AlertCircle className="w-4 h-4 text-[#991B1B] shrink-0 mt-0.5" />
                              <span>
                                Currently Not Available: Brgy. {selectedCheckoutBarangayName} is not currently accepting delivery orders.
                              </span>
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {!user ? (
                      <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-5 text-center space-y-3">
                        <p className="text-sm text-zinc-700 font-medium">
                          Sign in or create a customer account to save your delivery address and place your Cash on Delivery order.
                        </p>
                        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5">
                          <button
                            type="button"
                            onClick={() =>
                              openCustomerSignIn(
                                'Sign in with your email and password to save your Bailen delivery address and confirm your COD order.',
                                'login'
                              )
                            }
                            className="min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors inline-flex items-center justify-center gap-2"
                          >
                            <Mail className="w-4 h-4" />
                            <span>Sign In</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              openCustomerSignIn(
                                'Create your BUHKARI HOUSE customer account to save delivery addresses and place COD orders.',
                                'signup'
                              )
                            }
                            className="min-h-[48px] px-5 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-100 transition-colors inline-flex items-center justify-center gap-2"
                          >
                            <UserPlus className="w-4 h-4" />
                            <span>Create Account</span>
                          </button>
                          <button
                            type="button"
                            onClick={signInWithGoogle}
                            className="min-h-[48px] px-5 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                          >
                            Continue with Google
                          </button>
                        </div>
                      </div>
                    ) : addresses.length === 0 ? (
                      <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-5 text-center space-y-3">
                        <p className="text-sm text-zinc-700">
                          {selectedCheckoutBarangayName
                            ? `Add your complete delivery address in Brgy. ${selectedCheckoutBarangayName}, ${BAILEN_MUNICIPALITY}.`
                            : 'Add your complete Bailen delivery address (Barangay, Street / Sitio / Purok, House Number, and Landmark) to proceed.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => openNewAddressForm(selectedCheckoutBarangayName)}
                          className="min-h-[48px] px-5 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                        >
                          {selectedCheckoutBarangayName
                            ? `Add Address for Brgy. ${selectedCheckoutBarangayName}`
                            : 'Add Delivery Address'}
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {/* Prompt to add an address if customer picked a barangay with no saved address yet */}
                        {selectedCheckoutBarangayId &&
                          !addresses.some((a) => {
                            const loc = isApprovedBailenLocation(a.province, a.city, a.barangay);
                            return loc?.barangayId === selectedCheckoutBarangayId;
                          }) && (
                            <div className="bg-zinc-50 border border-dashed border-zinc-300 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                              <p className="text-xs text-zinc-700">
                                No saved address yet in <strong>Brgy. {selectedCheckoutBarangayName}</strong>. Add your Street / Sitio / Purok, House Number, and Landmark to deliver here.
                              </p>
                              <button
                                type="button"
                                onClick={() => openNewAddressForm(selectedCheckoutBarangayName)}
                                className="min-h-[42px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 whitespace-nowrap shrink-0"
                              >
                                Add Brgy. {selectedCheckoutBarangayName} Address
                              </button>
                            </div>
                          )}

                        {addresses.map((addr) => {
                          const isSelected = addr.id === selectedAddressId;
                          const approved = isApprovedBailenLocation(
                            addr.province,
                            addr.city,
                            addr.barangay
                          );
                          const areaMatch = approved
                            ? areaByBarangayId.get(approved.barangayId) || null
                            : null;
                          const isServiceable = Boolean(
                            areaMatch && areaMatch.isActive && areaMatch.feeConfigured
                          );
                          const addrCoords = getAddressCoordinates(addr);
                          const addrPinReady = isAddressPinConfirmed(addr);
                          return (
                            <div
                              key={addr.id}
                              onClick={() => {
                                if (addr.id !== selectedAddressId) {
                                  setCheckoutPinReviewed(false);
                                }
                                setSelectedAddressId(addr.id);
                                if (approved) {
                                  setSelectedCheckoutBarangayId(approved.barangayId);
                                }
                              }}
                              className={`p-4 rounded-xl border cursor-pointer transition-colors ${
                                isSelected
                                  ? 'border-[#991B1B] bg-red-50/30'
                                  : 'border-zinc-200 hover:border-zinc-300 bg-white'
                              }`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <div className="space-y-1 min-w-0">
                                  <div className="flex items-center gap-2 text-xs text-zinc-500">
                                    <span className="font-semibold text-zinc-900">
                                      {addr.label}
                                    </span>
                                    <span aria-hidden="true">·</span>
                                    <span>{addr.fullName}</span>
                                    <span aria-hidden="true">·</span>
                                    <span className="font-mono-num">{addr.mobileNumber}</span>
                                  </div>
                                  <p className="text-sm text-zinc-800 leading-snug">
                                    {formatCompleteDeliveryAddress(addr)}
                                  </p>
                                  <p className="text-xs text-zinc-500">
                                    Landmark: {addr.landmark}
                                    {addr.instructions ? ` · Note: ${addr.instructions}` : ''}
                                  </p>
                                  <div className="flex flex-wrap items-center gap-2 pt-1">
                                    {addrPinReady && addrCoords ? (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">
                                        <MapPin className="w-3 h-3 text-emerald-600" />
                                        Pin Confirmed · {formatCoordinates(addrCoords.lat, addrCoords.lng)}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-lg">
                                        <MapPin className="w-3 h-3 text-amber-600" />
                                        Map Pin Needed Before Checkout
                                      </span>
                                    )}
                                  </div>
                                  <p
                                    className={`text-xs font-medium pt-0.5 ${
                                      isServiceable
                                        ? 'text-emerald-700'
                                        : areaMatch?.isActive && !areaMatch.feeConfigured
                                        ? 'text-amber-800'
                                        : 'text-[#991B1B]'
                                    }`}
                                  >
                                    {isServiceable && areaMatch
                                      ? `Available for Delivery · Delivery Fee ${formatPHP(
                                          areaMatch.deliveryFee
                                        )} · Est. ${areaMatch.estimatedTime}`
                                      : !approved
                                      ? 'Outside General Emilio Aguinaldo (Bailen), Cavite'
                                      : areaMatch && areaMatch.isActive && !areaMatch.feeConfigured
                                      ? 'Admin Configuration Warning: Delivery fee not yet configured'
                                      : 'Currently Not Available'}
                                  </p>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    aria-label="Edit address"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      openEditAddressForm(addr);
                                    }}
                                    className="min-w-[40px] min-h-[40px] rounded-lg text-zinc-500 hover:text-zinc-900 hover:bg-zinc-100 flex items-center justify-center"
                                  >
                                    <Edit3 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Selected Address Pin Review & Confirmation Step */}
                    {selectedAddress && (() => {
                      const selCoords = getAddressCoordinates(selectedAddress);
                      const selPinReady = isAddressPinConfirmed(selectedAddress);
                      return (
                        <div
                          className={`rounded-xl border p-4 space-y-3 ${
                            selPinReady
                              ? 'bg-zinc-50 border-zinc-200'
                              : 'bg-amber-50 border-amber-300'
                          }`}
                        >
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                            <div className="flex items-start gap-2.5">
                              <MapPin
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  selPinReady ? 'text-[#991B1B]' : 'text-amber-700'
                                }`}
                              />
                              <div>
                                <p className="text-xs font-bold uppercase tracking-wider text-zinc-900">
                                  {selPinReady
                                    ? 'Pinned Delivery Location Ready'
                                    : 'Pin Your Delivery Location (Required)'}
                                </p>
                                {selPinReady && selCoords ? (
                                  <div className="mt-1 space-y-0.5 text-xs text-zinc-600">
                                    <p className="font-mono text-[11px] font-semibold text-zinc-900">
                                      GPS: {formatCoordinates(selCoords.lat, selCoords.lng)}
                                    </p>
                                    {selectedAddress.mapAddress && (
                                      <p className="text-zinc-600">{selectedAddress.mapAddress}</p>
                                    )}
                                  </div>
                                ) : (
                                  <p className="text-xs text-amber-900 mt-0.5">
                                    This saved address does not have a confirmed GPS pin yet. Pin your
                                    exact house or delivery gate on the map so your BUHKARI HOUSE rider
                                    can navigate straight to you.
                                  </p>
                                )}
                              </div>
                            </div>

                            <button
                              type="button"
                              onClick={() => openEditAddressForm(selectedAddress, true)}
                              className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#141416] hover:bg-zinc-800 text-amber-300 text-xs font-bold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1.5"
                            >
                              <MapPin className="w-3.5 h-3.5" />
                              {selPinReady ? 'Move / Edit Pin' : 'Select Location on Map'}
                            </button>
                          </div>

                          {selPinReady && (
                            <label className="flex items-start gap-2.5 cursor-pointer bg-white rounded-lg px-3 py-2.5 border border-zinc-200">
                              <input
                                type="checkbox"
                                checked={checkoutPinReviewed}
                                onChange={(e) => {
                                  setCheckoutPinReviewed(e.target.checked);
                                  setCheckoutError(null);
                                }}
                                className="mt-0.5 rounded border-zinc-300 text-[#991B1B] focus:ring-[#991B1B]"
                              />
                              <span className="text-xs text-zinc-800 leading-relaxed">
                                I have reviewed my pinned map location for{' '}
                                <strong>Brgy. {selectedAddress.barangay}</strong> and confirm it
                                points to my exact delivery drop-off spot.
                              </span>
                            </label>
                          )}
                        </div>
                      );
                    })()}

                    {/* Exact Out-of-Service-Area Restriction Notice */}
                    {selectedAddress && !selectedAddressBailen && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3">
                        <AlertCircle className="w-5 h-5 text-[#991B1B] shrink-0 mt-0.5" />
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-[#991B1B]">
                            Outside Bailen Delivery Area
                          </p>
                          <p className="text-xs text-red-900/90 leading-relaxed">
                            {OUTSIDE_SERVICE_AREA_MESSAGE}
                          </p>
                        </div>
                      </div>
                    )}
                  </section>
                </div>

                {/* Right Column: Payment Method (COD ONLY) & Order Summary */}
                <div className="lg:col-span-5 space-y-5 lg:sticky lg:top-20">
                  <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-5">
                    <div>
                      <h2 className="text-base font-bold text-zinc-900">
                        Payment Method
                      </h2>
                      <div className="mt-3 p-4 rounded-xl border border-zinc-900 bg-zinc-50 flex items-start gap-3">
                        <div className="w-10 h-10 rounded-xl bg-[#141416] text-amber-400 flex items-center justify-center shrink-0">
                          <Banknote className="w-5 h-5" />
                        </div>
                        <div className="space-y-0.5">
                          <p className="text-sm font-bold text-zinc-900">
                            Cash on Delivery (COD)
                          </p>
                          <p className="text-xs text-zinc-600 leading-relaxed">
                            Pay your BUHKARI HOUSE delivery rider directly in cash upon receiving your food. No online transfers or payment proofs needed.
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="border-t border-zinc-100 pt-4 space-y-2.5 text-sm">
                      <div className="flex items-center justify-between text-zinc-600">
                        <span>Food Subtotal</span>
                        <span className="font-mono-num font-medium text-zinc-900">
                          {formatPHP(subtotal)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-zinc-600">
                        <span>
                          + Delivery Fee
                          {previewDeliveryArea
                            ? ` (Brgy. ${
                                previewDeliveryArea.barangayName || previewDeliveryArea.barangay
                              })`
                            : ''}
                        </span>
                        <span className="font-mono-num font-medium text-zinc-900">
                          {previewDeliveryArea
                            ? formatPHP(previewDeliveryArea.deliveryFee)
                            : selectedCheckoutBarangayId &&
                              selectedBarangayArea?.isActive &&
                              !selectedBarangayArea.feeConfigured
                            ? 'Fee pending admin setup'
                            : selectedCheckoutBarangayId
                            ? 'Currently Not Available'
                            : 'Select barangay'}
                        </span>
                      </div>
                      {previewDeliveryArea && (
                        <div className="flex items-center justify-between text-xs text-zinc-500">
                          <span>Estimated Delivery Time</span>
                          <span>{previewDeliveryArea.estimatedTime}</span>
                        </div>
                      )}
                      {previewDeliveryArea && previewDeliveryArea.minOrderAmount > 0 && (
                        <div className="flex items-center justify-between text-xs text-zinc-500">
                          <span>Barangay Minimum Order</span>
                          <span
                            className={`font-mono-num font-medium ${
                              subtotal >= previewDeliveryArea.minOrderAmount
                                ? 'text-emerald-700'
                                : 'text-[#991B1B]'
                            }`}
                          >
                            {formatPHP(previewDeliveryArea.minOrderAmount)}
                          </span>
                        </div>
                      )}
                      <div className="border-t border-zinc-200 pt-3 mt-2 flex items-center justify-between">
                        <span className="font-bold text-zinc-900">
                          Total Cash on Delivery Amount
                        </span>
                        <span className="font-mono-num text-xl font-bold text-[#991B1B]">
                          {previewDeliveryArea ? formatPHP(totalAmount) : formatPHP(subtotal)}
                        </span>
                      </div>
                    </div>

                    {matchedDeliveryArea && !meetsMinimumOrder && (
                      <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 text-xs text-amber-900">
                        Add{' '}
                        <span className="font-mono-num font-semibold">
                          {formatPHP(matchedDeliveryArea.minOrderAmount - subtotal)}
                        </span>{' '}
                        more in food items to meet the minimum order for Brgy.{' '}
                        {matchedDeliveryArea.barangayName || matchedDeliveryArea.barangay}.
                      </div>
                    )}

                    {checkoutError && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-[#991B1B] flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{checkoutError}</span>
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={
                        submittingOrder ||
                        !user ||
                        !selectedCheckoutBarangayId ||
                        !selectedAddress ||
                        !isAddressPinConfirmed(selectedAddress) ||
                        !checkoutPinReviewed ||
                        !matchedDeliveryArea ||
                        !meetsMinimumOrder
                      }
                      onClick={handleConfirmCodOrder}
                      className="w-full min-h-[52px] px-5 py-3.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-2"
                    >
                      {submittingOrder ? (
                        <span>Confirming Order...</span>
                      ) : (
                        <>
                          <Check className="w-4 h-4" />
                          <span>
                            Confirm COD Order ·{' '}
                            {matchedDeliveryArea ? formatPHP(totalAmount) : 'Select Barangay'}
                          </span>
                        </>
                      )}
                    </button>
                  </section>
                </div>
              </div>
            )}
          </div>
        )}

        {/* ================= CUSTOMER ORDER TRACKING VIEW ================= */}
        {activeTab === 'orders' && (
          <div className="space-y-6">
            {!user ? (
              <div className="bg-white border border-zinc-200 rounded-2xl p-8 sm:p-10 text-center space-y-4">
                <Package className="w-10 h-10 text-zinc-400 mx-auto" />
                <h1 className="font-display text-2xl font-bold text-zinc-900">
                  Track Your Deliveries
                </h1>
                <p className="text-sm text-zinc-500 max-w-md mx-auto">
                  Sign in with your email and password or Google account to view real-time kitchen updates, rider assignments, and Cash on Delivery receipts.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Sign in with your email and password to track your BUHKARI HOUSE orders.',
                        'login'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Create a customer account to order and track your deliveries.',
                        'signup'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50 transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={signInWithGoogle}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                  >
                    Continue with Google
                  </button>
                </div>
              </div>
            ) : (
              <>
                {orderSyncWarning && (
                  <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-start gap-2.5 text-sm text-amber-950">
                      <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                      <div>
                        <p className="font-semibold">Live kitchen queue sync pending</p>
                        <p className="text-xs text-amber-900 mt-0.5">{orderSyncWarning}</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={retryingOrderSync}
                      onClick={async () => {
                        setRetryingOrderSync(true);
                        try {
                          await runCustomerOrderReconcile(true);
                        } finally {
                          setRetryingOrderSync(false);
                        }
                      }}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-60 shrink-0"
                    >
                      {retryingOrderSync ? 'Syncing...' : 'Retry Sync to Kitchen'}
                    </button>
                  </div>
                )}

                {selectedOrder ? (
                  <OrderDetailView
                    order={selectedOrder}
                    onBack={() => setSelectedOrderId(null)}
                    onRequestCancel={openCancelOrderDialog}
                    cancelling={cancellingOrderId === selectedOrder.id}
                  />
                ) : (
                  <>
                    <div>
                      <h1 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
                        My Delivery Orders
                      </h1>
                      <p className="text-sm text-zinc-500 mt-1">
                        Live updates synchronize automatically as your food is prepared and delivered.
                      </p>
                    </div>

                {ordersLoading ? (
                  <div className="space-y-4">
                    {[1, 2].map((n) => (
                      <div
                        key={n}
                        className="h-32 bg-white border border-zinc-200 rounded-2xl animate-pulse"
                      />
                    ))}
                  </div>
                ) : orders.length === 0 ? (
                  <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-4">
                    <Truck className="w-10 h-10 text-zinc-400 mx-auto" />
                    <div className="space-y-1">
                      <h2 className="font-display text-xl font-bold text-zinc-900">
                        No orders placed yet
                      </h2>
                      <p className="text-sm text-zinc-500">
                        Your confirmed Cash on Delivery orders and live tracker will appear here.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigateTab('menu')}
                      className="min-h-[48px] px-6 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D]"
                    >
                      Order Now
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {orders.map((order) => {
                      const meta = ORDER_STATUS_META[order.status];
                      const canCustomerCancel = order.status === 'placed';
                      return (
                        <div
                          key={order.id}
                          className="bg-white border border-zinc-200 rounded-2xl hover:border-zinc-400 transition-colors flex flex-col justify-between overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              pushAndroidHistoryState(`order_${order.id}`);
                              setSelectedOrderId(order.id);
                            }}
                            className="w-full text-left p-5 space-y-4"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <div>
                                <p className="font-mono-num text-sm font-bold text-zinc-900">
                                  {order.orderNumber}
                                </p>
                                <p className="text-xs text-zinc-500 mt-0.5">
                                  {formatDateTime(order.createdAt)} · Cash on Delivery
                                </p>
                              </div>
                              <span
                                className={`text-xs font-semibold ${
                                  order.status === 'cancelled'
                                    ? 'text-red-700'
                                    : order.status === 'delivered'
                                    ? 'text-emerald-700'
                                    : 'text-[#991B1B]'
                                }`}
                              >
                                {meta.label}
                              </span>
                            </div>

                            <div className="text-xs text-zinc-600 space-y-1">
                              <p className="truncate">
                                {order.items
                                  .map((i) => `${i.quantity}× ${i.name}`)
                                  .join(', ')}
                              </p>
                              <p className="text-zinc-500 truncate">
                                Deliver to: Brgy. {order.deliveryAddress.barangay},{' '}
                                {order.deliveryAddress.city}
                              </p>
                            </div>

                            <div className="flex items-center justify-between pt-3 border-t border-zinc-100">
                              <div className="text-xs text-zinc-500">
                                COD Status:{' '}
                                <span className="font-semibold text-zinc-800">
                                  {order.paymentStatus === 'collected'
                                    ? 'Payment Collected'
                                    : 'Pending Collection'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 font-mono-num text-base font-bold text-zinc-900">
                                <span>{formatPHP(order.totalAmount)}</span>
                                <ChevronRight className="w-4 h-4 text-zinc-400" />
                              </div>
                            </div>
                          </button>

                          {canCustomerCancel && (
                            <div className="px-5 pb-4 pt-0 flex items-center justify-between gap-3">
                              <span className="text-[11px] text-zinc-500">
                                Waiting for restaurant confirmation
                              </span>
                              <button
                                type="button"
                                disabled={cancellingOrderId === order.id}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openCancelOrderDialog(order);
                                }}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-red-200 bg-red-50/70 text-xs font-semibold text-[#991B1B] hover:bg-red-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
                              >
                                {cancellingOrderId === order.id ? 'Cancelling...' : 'Cancel Order'}
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* ================= CUSTOMER MESSAGES VIEW ================= */}
        {activeTab === 'messages' && (
          <div>
            {!user ? (
              <div className="max-w-xl mx-auto bg-white border border-zinc-200 rounded-2xl p-8 sm:p-10 text-center space-y-4">
                <MessageSquare className="w-10 h-10 text-zinc-400 mx-auto" />
                <h1 className="font-display text-2xl font-bold text-zinc-900">
                  Message BUHKARI HOUSE
                </h1>
                <p className="text-sm text-zinc-500 max-w-md mx-auto">
                  Sign in with your email and password or Google account to chat privately with BUHKARI HOUSE about dishes, pricing, special offers, and your delivery orders.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Sign in to message BUHKARI HOUSE directly.',
                        'login'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Create a customer account to chat with BUHKARI HOUSE.',
                        'signup'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50 transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={signInWithGoogle}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                  >
                    Continue with Google
                  </button>
                </div>
              </div>
            ) : (
              <CustomerMessagesView
                customerId={user.uid}
                customerName={profile?.displayName || user.displayName || 'Customer'}
                customerMobile={
                  profile?.mobileNumber || user.phoneNumber || selectedAddress?.mobileNumber || ''
                }
                customerEmail={user.email || ''}
                conversation={conversation}
                orders={orders}
                onError={(title, body) => showToast(title, body, 'error')}
              />
            )}
          </div>
        )}

        {/* ================= CUSTOMER NOTIFICATION CENTER VIEW ================= */}
        {activeTab === 'notifications' && (
          <div>
            {!user ? (
              <div className="max-w-xl mx-auto bg-white border border-zinc-200 rounded-2xl p-8 sm:p-10 text-center space-y-4">
                <Bell className="w-10 h-10 text-zinc-400 mx-auto" />
                <h1 className="font-display text-2xl font-bold text-zinc-900">
                  Notification Center
                </h1>
                <p className="text-sm text-zinc-500 max-w-md mx-auto">
                  Sign in with your email and password or Google account to view real-time order updates, admin replies, and exclusive BUHKARI HOUSE announcements.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Sign in to view your order alerts and BUHKARI HOUSE promotions.',
                        'login'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Create a customer account to receive delivery alerts and exclusive promos.',
                        'signup'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50 transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={signInWithGoogle}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                  >
                    Continue with Google
                  </button>
                </div>
              </div>
            ) : (
              <CustomerNotificationsView
                notifications={mergedNotifications}
                loading={notificationsLoading}
                onOpenNotification={handleOpenNotification}
                onMarkBroadcastRead={handleMarkBroadcastRead}
                onDismissBroadcast={handleDismissBroadcast}
                onMarkAllBroadcastsRead={handleMarkAllBroadcastsRead}
                onOpenSettings={() => navigateTab('account')}
                onToast={showToast}
              />
            )}
          </div>
        )}

        {/* ================= ACCOUNT & SAVED ADDRESSES VIEW ================= */}
        {activeTab === 'account' && (
          <div className="max-w-3xl mx-auto space-y-6">
            <div>
              <h1 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
                Account & Delivery Addresses
              </h1>
              <p className="text-sm text-zinc-500 mt-1">
                Manage your contact details and saved doorstep delivery locations.
              </p>
            </div>

            {!user ? (
              <div className="bg-white border border-zinc-200 rounded-2xl p-8 text-center space-y-4">
                <UserIcon className="w-10 h-10 text-zinc-400 mx-auto" />
                <p className="text-sm text-zinc-600 max-w-md mx-auto">
                  Sign in or create a BUHKARI HOUSE customer account for persistent sessions, saved delivery addresses, and instant order tracking.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Sign in with your registered email address and password.',
                        'login'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <Mail className="w-4 h-4" />
                    <span>Sign In</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Register manually with your name, mobile number, email address, and password.',
                        'signup'
                      )
                    }
                    className="min-h-[48px] px-6 py-3 rounded-xl border border-zinc-300 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50 transition-colors inline-flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4" />
                    <span>Create Account</span>
                  </button>
                  <button
                    type="button"
                    onClick={signInWithGoogle}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                  >
                    Continue with Google
                  </button>
                </div>
                <div className="max-w-md mx-auto pt-4 text-left">
                  <PWAInstallButton variant="card" />
                </div>
                <div className="pt-4 border-t border-zinc-100">
                  <button
                    type="button"
                    onClick={() => onSwitchPortal('rider')}
                    className="text-xs font-semibold text-zinc-500 hover:text-[#991B1B] inline-flex items-center gap-1.5"
                  >
                    <Truck className="w-3.5 h-3.5" />
                    <span>BUHKARI HOUSE Delivery Rider? Open Rider Portal (/rider/login)</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Install BUHKARI HOUSE App (Chrome PWA) */}
                <PWAInstallButton variant="card" />

                {/* Role Portals (Rendered strictly when authorized) */}
                {(isAdmin || isRider) && (
                  <section className="bg-[#141416] text-white rounded-2xl p-5 space-y-3">
                    <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
                      <ShieldCheck className="w-4 h-4" />
                      <span>Authorized Operations Access</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => onSwitchPortal('admin')}
                          className="min-h-[48px] px-4 py-3 rounded-xl bg-white text-[#141416] text-sm font-bold hover:bg-zinc-100 transition-colors flex items-center justify-between"
                        >
                          <span>Open Admin Dashboard</span>
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      )}
                      {isRider && (
                        <button
                          type="button"
                          onClick={() => onSwitchPortal('rider')}
                          className="min-h-[48px] px-4 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#B91C1C] transition-colors flex items-center justify-between"
                        >
                          <span>Open Rider Delivery Portal</span>
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </section>
                )}

                {/* Safe Migration Card for Existing Legacy Phone-Only Accounts */}
                {isLegacyPhoneOnlyUser && (
                  <section className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-4">
                    <div className="space-y-1">
                      <h2 className="text-base font-bold text-amber-950 flex items-center gap-2">
                        <Lock className="w-4 h-4 text-[#991B1B]" />
                        <span>Add Email &amp; Password to Your Account</span>
                      </h2>
                      <p className="text-xs text-amber-900/90 leading-relaxed">
                        BUHKARI HOUSE now uses Email &amp; Password sign-in instead of SMS OTP. Link an email address and password below to keep all your existing orders, saved addresses, and messages intact.
                      </p>
                    </div>
                    <form
                      onSubmit={async (e) => {
                        e.preventDefault();
                        if (legacyPasswordInput.length < 8) {
                          showToast(
                            'Password too short',
                            'Password must be at least 8 characters long.',
                            'error'
                          );
                          return;
                        }
                        if (legacyPasswordInput !== legacyConfirmPasswordInput) {
                          showToast(
                            'Passwords do not match',
                            'Password and Confirm Password must match.',
                            'error'
                          );
                          return;
                        }
                        setLinkingLegacyAccount(true);
                        try {
                          await linkEmailPasswordToLegacyAccount(
                            legacyEmailInput,
                            legacyPasswordInput,
                            profileName
                          );
                          setLegacyEmailInput('');
                          setLegacyPasswordInput('');
                          setLegacyConfirmPasswordInput('');
                          showToast(
                            'Account upgraded',
                            'Email & Password sign-in is now linked to your existing BUHKARI HOUSE account.',
                            'success'
                          );
                        } catch (err) {
                          showToast('Upgrade failed', formatUserFriendlyError(err), 'error');
                        } finally {
                          setLinkingLegacyAccount(false);
                        }
                      }}
                      className="grid grid-cols-1 sm:grid-cols-3 gap-3"
                    >
                      <input
                        type="email"
                        required
                        placeholder="Email address"
                        value={legacyEmailInput}
                        onChange={(e) => setLegacyEmailInput(e.target.value)}
                        className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-amber-300 bg-white text-sm focus:outline-none focus:border-[#991B1B]"
                      />
                      <input
                        type="password"
                        required
                        minLength={8}
                        placeholder="Password (min 8 chars)"
                        value={legacyPasswordInput}
                        onChange={(e) => setLegacyPasswordInput(e.target.value)}
                        className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-amber-300 bg-white text-sm focus:outline-none focus:border-[#991B1B]"
                      />
                      <input
                        type="password"
                        required
                        minLength={8}
                        placeholder="Confirm password"
                        value={legacyConfirmPasswordInput}
                        onChange={(e) => setLegacyConfirmPasswordInput(e.target.value)}
                        className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-amber-300 bg-white text-sm focus:outline-none focus:border-[#991B1B]"
                      />
                      <div className="sm:col-span-3">
                        <button
                          type="submit"
                          disabled={linkingLegacyAccount}
                          className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-300"
                        >
                          {linkingLegacyAccount
                            ? 'Linking Email & Password...'
                            : 'Link Email & Password to Keep Order History'}
                        </button>
                      </div>
                    </form>
                  </section>
                )}

                {/* Profile Form */}
                <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-zinc-900">
                        Customer Profile
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        {user.email ||
                          (user.phoneNumber
                            ? formatPhoneDisplay(user.phoneNumber)
                            : profile?.mobileNumber || 'Signed-in Customer')}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={signOut}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 flex items-center gap-1.5"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Sign Out</span>
                    </button>
                  </div>

                  {/* Account Metadata Summary */}
                  <div className="grid grid-cols-3 gap-2.5 bg-zinc-50 border border-zinc-100 rounded-xl p-3 text-xs">
                    <div>
                      <p className="text-[11px] text-zinc-500">Account Role</p>
                      <p className="font-semibold text-zinc-900 mt-0.5">
                        {isAdmin ? 'Admin' : isRider ? 'Rider' : 'Customer'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[11px] text-zinc-500">Account Status</p>
                      <p className="font-semibold text-emerald-700 mt-0.5">Active</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-zinc-500">Registered</p>
                      <p className="font-semibold text-zinc-900 mt-0.5 truncate">
                        {profile?.createdAt ? formatDateTime(profile.createdAt) : 'Active member'}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-zinc-700">Full Name</span>
                      <input
                        type="text"
                        maxLength={FIELD_LIMITS.displayName}
                        value={profileName}
                        onChange={(e) => setProfileName(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                      />
                    </label>
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-zinc-700">Mobile Number</span>
                      <input
                        type="tel"
                        maxLength={FIELD_LIMITS.mobileNumber}
                        placeholder="09XX XXX XXXX"
                        value={profileMobile}
                        onChange={(e) => setProfileMobile(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={savingProfile || profileName.trim().length < 2}
                      onClick={async () => {
                        setSavingProfile(true);
                        try {
                          await updateProfileContact(profileName, profileMobile);
                          showToast('Profile updated', 'Your contact details were saved.', 'success');
                        } catch (err) {
                          showToast('Update failed', formatUserFriendlyError(err), 'error');
                        } finally {
                          setSavingProfile(false);
                        }
                      }}
                      className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 disabled:bg-zinc-200 disabled:text-zinc-500"
                    >
                      {savingProfile ? 'Saving...' : 'Save Contact Details'}
                    </button>

                    {hasPasswordProvider && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowEmailChangeForm((v) => !v);
                          setEmailChangeSentTo(null);
                        }}
                        className="min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50"
                      >
                        {showEmailChangeForm ? 'Cancel Email Change' : 'Change Email Address'}
                      </button>
                    )}
                  </div>

                  {/* Secure Firebase Email Change Flow (verifyBeforeUpdateEmail) */}
                  {hasPasswordProvider && showEmailChangeForm && (
                    <div className="border-t border-zinc-100 pt-4 space-y-3">
                      <p className="text-xs text-zinc-600 leading-relaxed">
                        For your security, enter your new email address and current password. Firebase will send a confirmation link to your new email before applying the change.
                      </p>
                      {emailChangeSentTo && (
                        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 text-xs text-emerald-900">
                          Verification link sent to <strong>{emailChangeSentTo}</strong>. Open the email to confirm your new address, then sign in with it.
                        </div>
                      )}
                      <form
                        onSubmit={async (e) => {
                          e.preventDefault();
                          setChangingEmail(true);
                          setEmailChangeSentTo(null);
                          try {
                            const target = newEmailInput.trim().toLowerCase();
                            await requestEmailChange(target, currentPasswordInput);
                            setEmailChangeSentTo(target);
                            setNewEmailInput('');
                            setCurrentPasswordInput('');
                            showToast(
                              'Verification email sent',
                              `Confirm the link sent to ${target} to complete your email change.`,
                              'success'
                            );
                          } catch (err) {
                            showToast(
                              'Email change failed',
                              formatUserFriendlyError(err),
                              'error'
                            );
                          } finally {
                            setChangingEmail(false);
                          }
                        }}
                        className="grid grid-cols-1 sm:grid-cols-2 gap-3"
                      >
                        <input
                          type="email"
                          required
                          maxLength={FIELD_LIMITS.email}
                          placeholder="New email address"
                          value={newEmailInput}
                          onChange={(e) => setNewEmailInput(e.target.value)}
                          className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                        />
                        <input
                          type="password"
                          required
                          placeholder="Current password"
                          value={currentPasswordInput}
                          onChange={(e) => setCurrentPasswordInput(e.target.value)}
                          className="min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                        />
                        <div className="sm:col-span-2">
                          <button
                            type="submit"
                            disabled={changingEmail}
                            className="min-h-[42px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] disabled:bg-zinc-300"
                          >
                            {changingEmail ? 'Sending Verification...' : 'Send Email Change Verification'}
                          </button>
                        </div>
                      </form>
                    </div>
                  )}
                </section>

                {/* Saved Delivery Addresses */}
                <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
                  <div className="flex items-center justify-between gap-3">
                    <h2 className="text-base font-bold text-zinc-900">
                      Saved Delivery Addresses
                    </h2>
                    <button
                      type="button"
                      onClick={() => openNewAddressForm()}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] flex items-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Address</span>
                    </button>
                  </div>

                  {addresses.length === 0 ? (
                    <p className="text-sm text-zinc-500 py-4">
                      No saved delivery addresses yet. Add your General Emilio Aguinaldo (Bailen), Cavite address for faster checkout.
                    </p>
                  ) : (
                    <div className="divide-y divide-zinc-100">
                      {addresses.map((addr) => {
                        const addrCoords = getAddressCoordinates(addr);
                        const pinReady = isAddressPinConfirmed(addr);
                        return (
                          <div
                            key={addr.id}
                            className="py-4 flex items-start justify-between gap-4"
                          >
                            <div className="space-y-1 min-w-0">
                              <div className="flex items-center gap-2 text-xs text-zinc-500">
                                <span className="font-bold text-zinc-900">{addr.label}</span>
                                <span aria-hidden="true">·</span>
                                <span>{addr.fullName}</span>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono-num">{addr.mobileNumber}</span>
                              </div>
                              <p className="text-sm text-zinc-800">
                                {formatCompleteDeliveryAddress(addr)}
                              </p>
                              <p className="text-xs text-zinc-500">
                                Landmark: {addr.landmark}
                                {addr.instructions ? ` · ${addr.instructions}` : ''}
                              </p>
                              <div className="pt-1 flex flex-wrap items-center gap-2">
                                {pinReady && addrCoords ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-lg">
                                    <MapPin className="w-3 h-3 text-emerald-600" />
                                    Pin Confirmed · {formatCoordinates(addrCoords.lat, addrCoords.lng)}
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openEditAddressForm(addr, true)}
                                    className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 px-2 py-0.5 rounded-lg transition-colors"
                                  >
                                    <MapPin className="w-3 h-3 text-amber-700" />
                                    Add Map Pin
                                  </button>
                                )}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                aria-label="Edit saved address"
                                onClick={() => openEditAddressForm(addr)}
                                className="min-w-[40px] min-h-[40px] rounded-lg text-zinc-600 hover:bg-zinc-100 flex items-center justify-center"
                              >
                                <Edit3 className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                aria-label="Delete saved address"
                                onClick={() => handleDeleteAddress(addr)}
                                className="min-w-[40px] min-h-[40px] rounded-lg text-zinc-500 hover:text-[#991B1B] hover:bg-red-50 flex items-center justify-center"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
                {/* Notification Settings & Device Push Preferences */}
                <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                        <BellRing className="w-4 h-4 text-[#991B1B]" />
                        <span>Notification Settings</span>
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Choose which alerts you want to receive. Order delivery updates stay independent of promotional offers.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={enablingPush}
                      onClick={handleEnablePushNotifications}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 disabled:bg-zinc-300 flex items-center gap-1.5 whitespace-nowrap shrink-0"
                    >
                      <Bell className="w-3.5 h-3.5" />
                      <span>{enablingPush ? 'Enabling...' : 'Enable Device Push'}</span>
                    </button>
                  </div>

                  {pushStatusText && (
                    <p className="text-xs text-zinc-600 bg-zinc-50 border border-zinc-200 rounded-xl px-3.5 py-2.5">
                      {pushStatusText}
                    </p>
                  )}

                  <div className="divide-y divide-zinc-100">
                    {(
                      [
                        {
                          key: 'orderNotifications',
                          title: 'Order Status Notifications',
                          desc: 'Alerts when your order is confirmed, being prepared, assigned to a rider, out for delivery, or delivered.',
                        },
                        {
                          key: 'messageNotifications',
                          title: 'Messages from BUHKARI HOUSE',
                          desc: 'Instant alerts when restaurant admin replies to your questions.',
                        },
                        {
                          key: 'promotionalNotifications',
                          title: 'Promotional Offers & Special Deals',
                          desc: 'Receive special offers, seasonal combos, and new menu alerts.',
                        },
                        {
                          key: 'generalAnnouncements',
                          title: 'General Store Announcements',
                          desc: 'Service hours, new delivery areas, and important account updates.',
                        },
                      ] as const
                    ).map((item) => {
                      const checked = notifSettings[item.key];
                      return (
                        <div
                          key={item.key}
                          className="py-3.5 flex items-center justify-between gap-4"
                        >
                          <div className="space-y-0.5">
                            <p className="text-sm font-semibold text-zinc-900">{item.title}</p>
                            <p className="text-xs text-zinc-500 leading-relaxed">{item.desc}</p>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            disabled={savingNotifSettings}
                            onClick={() => handleToggleNotifSetting(item.key)}
                            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition-colors ${
                              checked ? 'bg-[#991B1B]' : 'bg-zinc-300'
                            }`}
                          >
                            <span
                              className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition-transform ${
                                checked ? 'translate-x-6' : 'translate-x-1'
                              }`}
                            />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </>
            )}
          </div>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar (5 Clean Thumb-Zone Buttons) */}
      <nav
        aria-label="Customer mobile navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-zinc-200 pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          <button
            type="button"
            onClick={() => navigateTab('menu')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
              activeTab === 'menu' ? 'text-[#991B1B]' : 'text-zinc-500'
            }`}
          >
            <Home className="w-5 h-5" />
            <span className="text-[11px] font-medium">Menu</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('cart')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 relative ${
              activeTab === 'cart' ? 'text-[#991B1B]' : 'text-zinc-500'
            }`}
          >
            <div className="relative">
              <ShoppingBag className="w-5 h-5" />
              {cartCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {cartCount}
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium">Cart</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('orders')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 relative ${
              activeTab === 'orders' ? 'text-[#991B1B]' : 'text-zinc-500'
            }`}
          >
            <div className="relative">
              <Truck className="w-5 h-5" />
              {activeOrdersCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-600 text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {activeOrdersCount}
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium">Orders</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('messages')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 relative ${
              activeTab === 'messages' ? 'text-[#991B1B]' : 'text-zinc-500'
            }`}
          >
            <div className="relative">
              <MessageSquare className="w-5 h-5" />
              {unreadMessagesCount > 0 && (
                <span className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                  {unreadMessagesCount > 99 ? '99+' : unreadMessagesCount}
                </span>
              )}
            </div>
            <span className="text-[11px] font-medium">Messages</span>
          </button>

          <button
            type="button"
            onClick={() => navigateTab('account')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 ${
              activeTab === 'account' ? 'text-[#991B1B]' : 'text-zinc-500'
            }`}
          >
            <UserIcon className="w-5 h-5" />
            <span className="text-[11px] font-medium">Account</span>
          </button>
        </div>
      </nav>

      {/* Promotion Detail Modal */}
      {selectedPromotion && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4">
          <div className="w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            {selectedPromotion.imageUrl && isSafeImageUrl(selectedPromotion.imageUrl) && (
              <div className="aspect-[16/9] w-full bg-zinc-100 relative shrink-0">
                <img
                  src={selectedPromotion.imageUrl}
                  alt={selectedPromotion.title}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  aria-label="Close offer"
                  onClick={() => setSelectedPromotion(null)}
                  className="absolute top-3 right-3 w-10 h-10 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            )}
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#991B1B] inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>BUHKARI HOUSE Promotion</span>
                  </p>
                  <h2 className="font-display text-xl font-bold text-zinc-900">
                    {selectedPromotion.title}
                  </h2>
                  {selectedPromotion.startDate && selectedPromotion.expirationDate && (
                    <p className="text-xs text-zinc-500">
                      Valid {selectedPromotion.startDate.slice(0, 10)} to{' '}
                      {selectedPromotion.expirationDate.slice(0, 10)}
                    </p>
                  )}
                </div>
                {(!selectedPromotion.imageUrl || !isSafeImageUrl(selectedPromotion.imageUrl)) && (
                  <button
                    type="button"
                    aria-label="Close offer"
                    onClick={() => setSelectedPromotion(null)}
                    className="w-10 h-10 rounded-xl text-zinc-500 hover:bg-zinc-100 flex items-center justify-center"
                  >
                    <X className="w-5 h-5" />
                  </button>
                )}
              </div>

              <p className="text-sm text-zinc-700 leading-relaxed whitespace-pre-wrap">
                {selectedPromotion.description}
              </p>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPromotion(null);
                    navigateTab('menu');
                  }}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D]"
                >
                  Browse Menu
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedPromotion(null);
                    navigateTab('messages');
                  }}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-200 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50"
                >
                  Ask About Offer
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Store Announcement Detail Modal */}
      {selectedAnnouncement && (
        <div className="fixed inset-0 z-50 bg-black/55 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4">
          <div className="w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="p-5 overflow-y-auto space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-[#991B1B] inline-flex items-center gap-1">
                    <Megaphone className="w-3.5 h-3.5" />
                    <span>BUHKARI HOUSE Announcement</span>
                  </p>
                  <h2 className="font-display text-xl font-bold text-zinc-900">
                    {selectedAnnouncement.title}
                  </h2>
                  <p className="text-xs text-zinc-500">
                    {formatDateTime(selectedAnnouncement.createdAt)}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close announcement"
                  onClick={() => setSelectedAnnouncement(null)}
                  className="w-10 h-10 rounded-xl text-zinc-500 hover:bg-zinc-100 flex items-center justify-center"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <p className="text-sm text-zinc-700 leading-relaxed whitespace-pre-wrap">
                {selectedAnnouncement.message}
              </p>

              <div className="grid grid-cols-2 gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAnnouncement(null);
                    navigateTab('menu');
                  }}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D]"
                >
                  Order Now
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAnnouncement(null);
                    navigateTab('messages');
                  }}
                  className="min-h-[46px] px-4 py-2.5 rounded-xl border border-zinc-200 bg-white text-zinc-900 text-sm font-semibold hover:bg-zinc-50"
                >
                  Message Store
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Delivery Address Bottom Sheet / Modal */}
      {showAddressForm && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-end md:items-center justify-center p-0 md:p-4">
          <div className="w-full md:max-w-xl bg-white rounded-t-3xl md:rounded-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-4 border-b border-zinc-200 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold text-zinc-900">
                {editingAddress ? 'Edit Delivery Address' : 'Add Delivery Address'}
              </h2>
              <button
                type="button"
                aria-label="Close address form"
                onClick={() => {
                  setShowAddressForm(false);
                  setEditingAddress(null);
                }}
                className="min-w-[40px] min-h-[40px] rounded-xl text-zinc-500 hover:bg-zinc-100 flex items-center justify-center"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form
              onSubmit={handleSaveAddress}
              className="p-5 overflow-y-auto space-y-4"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Address Label *</span>
                  <input
                    required
                    maxLength={FIELD_LIMITS.label}
                    placeholder="Home, Office, etc."
                    value={addressForm.label}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, label: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">Customer Full Name *</span>
                  <input
                    required
                    minLength={2}
                    maxLength={FIELD_LIMITS.displayName}
                    placeholder="Juan Dela Cruz"
                    value={addressForm.fullName}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, fullName: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Mobile Number *</span>
                <input
                  required
                  type="tel"
                  minLength={7}
                  maxLength={FIELD_LIMITS.mobileNumber}
                  placeholder="0917 123 4567"
                  value={addressForm.mobileNumber}
                  onChange={(e) =>
                    setAddressForm((f) => ({ ...f, mobileNumber: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                />
              </label>

              {/* Exclusive Location Hierarchy: Cavite -> General Emilio Aguinaldo (Bailen) -> 14 Barangays */}
              <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-3.5 space-y-3">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#991B1B]">
                  Exclusive Service Location
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">Province (Locked)</span>
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={BAILEN_PROVINCE}
                      className="w-full min-h-[44px] px-3 py-2.5 rounded-xl border border-zinc-200 bg-zinc-100 text-sm font-semibold text-zinc-700 cursor-not-allowed"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-zinc-700">Municipality (Locked)</span>
                    <input
                      type="text"
                      readOnly
                      disabled
                      value={BAILEN_MUNICIPALITY}
                      className="w-full min-h-[44px] px-3 py-2.5 rounded-xl border border-zinc-200 bg-zinc-100 text-sm font-semibold text-zinc-700 cursor-not-allowed"
                    />
                  </label>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">
                    Barangay (Select from 14 Approved Bailen Barangays) *
                  </span>
                  <select
                    required
                    value={addressForm.barangay}
                    onChange={(e) =>
                      setAddressForm((f) => ({
                        ...f,
                        province: BAILEN_PROVINCE,
                        city: BAILEN_MUNICIPALITY,
                        barangay: e.target.value,
                      }))
                    }
                    className="w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border border-zinc-300 bg-white text-sm font-medium text-zinc-900 focus:outline-none focus:border-[#991B1B]"
                  >
                    <option value="">Select Barangay</option>
                    {BAILEN_BARANGAY_ITEMS.map(({ barangayId, barangayName }) => {
                      const area = areaByBarangayId.get(barangayId);
                      const active = Boolean(area?.isActive);
                      const feeConfigured = Boolean(area?.feeConfigured);
                      return (
                        <option key={barangayId} value={barangayName}>
                          {barangayName}
                          {active && feeConfigured && area
                            ? ` — Available for Delivery (Fee: ${formatPHP(area.deliveryFee)})`
                            : active && !feeConfigured
                            ? ' — Admin Fee Configuration Needed'
                            : ' — Currently Not Available'}
                        </option>
                      );
                    })}
                  </select>
                </label>

                {addressForm.barangay && (() => {
                  const id = resolveBailenBarangayId(addressForm.barangay);
                  const area = id ? areaByBarangayId.get(id) : null;
                  if (!area) return null;
                  if (area.isActive && area.feeConfigured) {
                    return (
                      <p className="text-xs text-emerald-700 font-medium">
                        Available for Delivery · Brgy. {area.barangayName || area.barangay}: Delivery Fee{' '}
                        {formatPHP(area.deliveryFee)} · Est. {area.estimatedTime}
                      </p>
                    );
                  }
                  if (area.isActive && !area.feeConfigured) {
                    return (
                      <p className="text-xs text-amber-800 font-medium">
                        Admin Configuration Warning: Brgy. {area.barangayName || area.barangay} is active, but its delivery fee has not been configured by admin yet.
                      </p>
                    );
                  }
                  return (
                    <p className="text-xs text-[#991B1B] font-medium">
                      Currently Not Available: You can save this address, but Brgy.{' '}
                      {area.barangayName || area.barangay} is not currently accepting delivery orders.
                    </p>
                  );
                })()}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <label className="sm:col-span-8 block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">
                    Street / Sitio / Purok *
                  </span>
                  <input
                    required
                    minLength={2}
                    maxLength={FIELD_LIMITS.streetAddress}
                    placeholder="e.g., Sitio Maligaya, Purok 3, Rizal St."
                    value={addressForm.streetAddress}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, streetAddress: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>

                <label className="sm:col-span-4 block space-y-1">
                  <span className="text-xs font-medium text-zinc-700">House Number *</span>
                  <input
                    required
                    minLength={1}
                    maxLength={FIELD_LIMITS.houseNumber}
                    placeholder="e.g., #14, Blk 2 Lot 5"
                    value={addressForm.houseNumber}
                    onChange={(e) =>
                      setAddressForm((f) => ({ ...f, houseNumber: e.target.value }))
                    }
                    className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">Landmark *</span>
                <input
                  required
                  minLength={2}
                  maxLength={FIELD_LIMITS.landmark}
                  placeholder="Near Barangay Hall, blue gate, beside store"
                  value={addressForm.landmark}
                  onChange={(e) =>
                    setAddressForm((f) => ({ ...f, landmark: e.target.value }))
                  }
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-zinc-700">
                  Additional Delivery Instructions (Optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={FIELD_LIMITS.instructions}
                  placeholder="Call upon arrival at the gate, bring change for ₱1,000, etc."
                  value={addressForm.instructions}
                  onChange={(e) =>
                    setAddressForm((f) => ({ ...f, instructions: e.target.value }))
                  }
                  className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
                />
              </label>

              {/* PIN YOUR DELIVERY LOCATION Section */}
              <div className="rounded-2xl border border-amber-300/80 bg-gradient-to-br from-[#141416] to-[#1F1F24] text-white p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                  <div className="space-y-0.5">
                    <p className="text-[11px] font-bold uppercase tracking-widest text-amber-400 flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5" />
                      PIN YOUR DELIVERY LOCATION *
                    </p>
                    <p className="text-xs text-zinc-300">
                      Help your BUHKARI HOUSE rider find your exact gate or house entrance.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowMapPicker(true)}
                    className="min-h-[42px] px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#141416] text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 shadow-sm transition-colors"
                  >
                    <MapPin className="w-4 h-4" />
                    {isAddressPinConfirmed(addressForm)
                      ? 'Adjust Location on Map'
                      : 'Select Location on Map'}
                  </button>
                </div>

                {(() => {
                  const formCoords = getAddressCoordinates(addressForm);
                  const formPinConfirmed = isAddressPinConfirmed(addressForm);
                  if (formPinConfirmed && formCoords) {
                    return (
                      <div className="rounded-xl bg-white/10 border border-emerald-400/35 p-3 space-y-1.5 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-300">
                            <CheckCircle2 className="w-4 h-4" />
                            Location Confirmed
                          </span>
                          <span className="font-mono text-[11px] text-amber-200">
                            {formatCoordinates(formCoords.lat, formCoords.lng)}
                          </span>
                        </div>
                        {addressForm.mapAddress && (
                          <p className="text-zinc-200 leading-snug">
                            <span className="text-zinc-400">Map Address: </span>
                            {addressForm.mapAddress}
                          </p>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div className="rounded-xl bg-white/5 border border-white/15 px-3 py-2.5 text-xs text-amber-200/90 flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span>
                        No map pin confirmed yet. Tap <strong>Select Location on Map</strong> to use
                        GPS or manually drag the pin onto your delivery location.
                      </span>
                    </div>
                  );
                })()}
              </div>

              <button
                type="submit"
                disabled={addressSaving}
                className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-300 transition-colors"
              >
                {addressSaving ? 'Saving Address...' : 'Save Delivery Address'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* Interactive Google Maps Pin Location Picker */}
      <DeliveryLocationPickerModal
        open={showMapPicker}
        initialLat={addressForm.latitude}
        initialLng={addressForm.longitude}
        initialMapAddress={addressForm.mapAddress || ''}
        selectedBarangay={addressForm.barangay}
        onClose={() => setShowMapPicker(false)}
        onConfirm={(payload) => {
          setAddressForm((f) => ({
            ...f,
            latitude: payload.latitude,
            longitude: payload.longitude,
            mapAddress: payload.mapAddress,
            locationConfirmed: true,
            locationUpdatedAt: payload.locationUpdatedAt,
          }));
          setShowMapPicker(false);
          showToast(
            'Delivery Pin Confirmed',
            `Pinned at ${formatCoordinates(payload.latitude, payload.longitude)}.`,
            'success'
          );
        }}
      />

      {/* Customer Manual Sign-In, Registration & Password Recovery Modal */}
      <CustomerAuthModal
        open={showAuthModal}
        initialMode={authModalMode}
        onClose={() => setShowAuthModal(false)}
        contextMessage={authModalContext}
      />

      {/* One-Time Post-Registration Customer Welcome Modal (synced via Firestore welcome_message_shown) */}
      <CustomerWelcomeModal
        open={Boolean(
          user &&
            profile &&
            profile.welcome_message_shown === false &&
            !isAdmin &&
            !isRider &&
            !showAuthModal
        )}
        customerName={profile?.displayName || user?.displayName}
        onStartOrdering={async () => {
          await acknowledgeWelcomeMessage();
          setSelectedCategory('All');
          setSearchQuery('');
          setActiveTab('menu');
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
      />

      {/* Product Details & Food Customization Modal */}
      {customizingProduct && (
        <ProductCustomizationModal
          menuItem={customizingProduct.menuItem}
          editingCartItem={customizingProduct.editingCartItem}
          onClose={() => setCustomizingProduct(null)}
          onConfirm={handleConfirmCustomization}
        />
      )}

      {/* Customer Pending Order Cancellation Modal */}
      {cancelOrderTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cancel-order-modal-title"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-zinc-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="cancel-order-modal-title"
                  className="font-display text-xl font-bold text-zinc-900"
                >
                  Cancel Pending Order?
                </h2>
                <p className="text-xs text-zinc-500 mt-1">
                  Order <span className="font-mono-num font-semibold text-zinc-800">{cancelOrderTarget.orderNumber}</span> · {formatPHP(cancelOrderTarget.totalAmount)}
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(cancellingOrderId)}
                onClick={() => {
                  setCancelOrderTarget(null);
                  setCancelOrderReason('');
                }}
                aria-label="Close cancel order dialog"
                className="w-9 h-9 rounded-xl border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-zinc-800 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-sm text-zinc-600 leading-relaxed">
              You can cancel this order while it is still waiting for confirmation from BUHKARI HOUSE. Once confirmed by the kitchen, cancellation is no longer available.
            </p>

            <label className="block space-y-1.5">
              <span className="text-xs font-semibold text-zinc-700">
                Reason for cancellation (optional)
              </span>
              <input
                type="text"
                maxLength={180}
                value={cancelOrderReason}
                onChange={(e) => setCancelOrderReason(e.target.value)}
                placeholder="e.g., Changed my mind or need to edit items"
                disabled={Boolean(cancellingOrderId)}
                className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B] disabled:bg-zinc-50"
              />
            </label>

            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5 pt-1">
              <button
                type="button"
                disabled={Boolean(cancellingOrderId)}
                onClick={() => {
                  setCancelOrderTarget(null);
                  setCancelOrderReason('');
                }}
                className="min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-200 text-sm font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-50"
              >
                Keep Order
              </button>
              <button
                type="button"
                disabled={Boolean(cancellingOrderId)}
                onClick={() => void handleConfirmCustomerCancelOrder()}
                className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] disabled:opacity-50"
              >
                {cancellingOrderId === cancelOrderTarget.id
                  ? 'Cancelling Order...'
                  : 'Confirm Cancel Order'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function OrderDetailView({
  order,
  onBack,
  onRequestCancel,
  cancelling,
}: {
  order: Order;
  onBack: () => void;
  onRequestCancel: (order: Order) => void;
  cancelling: boolean;
}) {
  const currentMeta = ORDER_STATUS_META[order.status];
  const isCancelled = order.status === 'cancelled';
  const canCustomerCancel = order.status === 'placed';

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <button
        type="button"
        onClick={onBack}
        className="min-h-[44px] inline-flex items-center gap-2 text-sm font-semibold text-zinc-700 hover:text-zinc-900"
      >
        <ArrowLeft className="w-4 h-4" />
        <span>Back to My Orders</span>
      </button>

      {/* Order Status Hero Card */}
      <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-5 border-b border-zinc-100">
          <div>
            <p className="text-xs text-zinc-500">Order Number</p>
            <h1 className="font-mono-num text-xl md:text-2xl font-bold text-zinc-900 mt-0.5">
              {order.orderNumber}
            </h1>
            <p className="text-xs text-zinc-500 mt-1">
              Placed {formatDateTime(order.createdAt)} · Est. {order.estimatedDeliveryTime}
            </p>
          </div>
          <div className="sm:text-right">
            <p className="text-xs text-zinc-500">Current Status</p>
            <p
              className={`text-lg font-bold mt-0.5 ${
                isCancelled
                  ? 'text-red-700'
                  : order.status === 'delivered'
                  ? 'text-emerald-700'
                  : 'text-[#991B1B]'
              }`}
            >
              {currentMeta.label}
            </p>
          </div>
        </div>

        {/* Status Timeline */}
        {isCancelled ? (
          <div className="bg-red-50 border border-red-200 rounded-xl p-4 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-bold text-[#991B1B]">Order Cancelled</p>
              {getOrderStageTimestamp(order, 'cancelled') > 0 && (
                <span className="font-mono-num text-[11px] text-red-700/80">
                  {formatDateTime(getOrderStageTimestamp(order, 'cancelled'))}
                </span>
              )}
            </div>
            <p className="text-xs text-red-900/85">
              {order.cancelReason || 'This order was cancelled by BUHKARI HOUSE.'}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            {TRACKING_STEPS.map((stepStatus, idx) => {
              const stepMeta = ORDER_STATUS_META[stepStatus];
              const isCompleted = currentMeta.stepIndex >= idx;
              const isCurrent = currentMeta.stepIndex === idx;
              const stageTs = getOrderStageTimestamp(order, stepStatus);
              return (
                <div key={stepStatus} className="flex items-start gap-3.5">
                  <div className="flex flex-col items-center">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
                        isCurrent
                          ? 'bg-[#991B1B] text-white ring-4 ring-red-100'
                          : isCompleted
                          ? 'bg-emerald-700 text-white'
                          : 'bg-zinc-100 text-zinc-400 border border-zinc-200'
                      }`}
                    >
                      {isCompleted ? <Check className="w-4 h-4" /> : idx + 1}
                    </div>
                    {idx < TRACKING_STEPS.length - 1 && (
                      <div
                        className={`w-0.5 h-7 mt-1 ${
                          currentMeta.stepIndex > idx ? 'bg-emerald-600' : 'bg-zinc-200'
                        }`}
                      />
                    )}
                  </div>
                  <div className="flex-1 min-w-0 pt-0.5">
                    <div className="flex items-baseline justify-between gap-2">
                      <p
                        className={`text-sm font-semibold ${
                          isCurrent
                            ? 'text-[#991B1B]'
                            : isCompleted
                            ? 'text-zinc-900'
                            : 'text-zinc-400'
                        }`}
                      >
                        {stepMeta.label}
                      </p>
                      {isCompleted && stageTs > 0 && (
                        <span className="font-mono-num text-[11px] text-zinc-500 whitespace-nowrap shrink-0">
                          {formatDateTime(stageTs)}
                        </span>
                      )}
                    </div>
                    {isCurrent && (
                      <p className="text-xs text-zinc-600 mt-0.5 leading-relaxed">
                        {stepMeta.description}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Cancel Order Action — visible ONLY while order is pending ('placed') and unconfirmed */}
        {canCustomerCancel && (
          <div className="bg-red-50/60 border border-red-200/80 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-zinc-900">Need to cancel this order?</p>
              <p className="text-xs text-zinc-600">
                Available only while your order is still pending confirmation from BUHKARI HOUSE.
              </p>
            </div>
            <button
              type="button"
              disabled={cancelling}
              onClick={() => onRequestCancel(order)}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-red-300 bg-white text-xs font-bold text-[#991B1B] hover:bg-red-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {cancelling ? 'Cancelling...' : 'Cancel Order'}
            </button>
          </div>
        )}

        {/* Assigned Rider Contact */}
        {(order.assignedRiderId || order.riderId) && (
          <div className="bg-zinc-50 border border-zinc-200 rounded-xl p-4 flex items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-xs text-zinc-500">Assigned Delivery Rider</p>
              <p className="text-sm font-bold text-zinc-900">{order.riderName}</p>
              <p className="text-xs text-zinc-600 font-mono-num">{order.riderPhone}</p>
            </div>
            {order.riderPhone && (
              <a
                href={`tel:${order.riderPhone}`}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-semibold flex items-center gap-2 hover:bg-zinc-800 whitespace-nowrap shrink-0"
              >
                <Phone className="w-4 h-4" />
                <span>Call Rider</span>
              </a>
            )}
          </div>
        )}
      </section>

      {/* Receipt & Delivery Details */}
      <section className="bg-white border border-zinc-200 rounded-2xl p-6 space-y-5">
        <div className="space-y-1">
          <h2 className="text-base font-bold text-zinc-900">Delivery Address</h2>
          <p className="text-sm text-zinc-800">
            {order.deliveryAddress.fullName} ·{' '}
            <span className="font-mono-num">{order.deliveryAddress.mobileNumber}</span>
          </p>
          <p className="text-sm text-zinc-600">
            {formatCompleteDeliveryAddress(order.deliveryAddress)}
          </p>
          <p className="text-xs text-zinc-500">
            Landmark: {order.deliveryAddress.landmark}
            {order.deliveryAddress.instructions
              ? ` · Instructions: ${order.deliveryAddress.instructions}`
              : ''}
          </p>
        </div>

        <div className="border-t border-zinc-100 pt-4 space-y-3">
          <h2 className="text-base font-bold text-zinc-900">Ordered Products</h2>
          <div className="divide-y divide-zinc-100">
            {order.items.map((item, idx) => (
              <OrderLineItemRow
                key={`${item.menuItemId}_${idx}`}
                item={item}
                variant="order"
                showPriceBreakdown
              />
            ))}
          </div>
        </div>

        <div className="border-t border-zinc-200 pt-4 space-y-2 text-sm">
          <div className="flex justify-between text-zinc-600">
            <span>Subtotal</span>
            <span className="font-mono-num">{formatPHP(order.subtotal)}</span>
          </div>
          <div className="flex justify-between text-zinc-600">
            <span>Delivery Fee</span>
            <span className="font-mono-num">{formatPHP(order.deliveryFee)}</span>
          </div>
          <div className="flex justify-between font-bold text-base text-zinc-900 pt-2 border-t border-zinc-100">
            <span>Total Amount Due</span>
            <span className="font-mono-num text-[#991B1B]">
              {formatPHP(order.totalAmount)}
            </span>
          </div>
          <div className="flex justify-between text-xs text-zinc-600 pt-2">
            <span>Payment Method</span>
            <span className="font-semibold text-zinc-900">Cash on Delivery (COD)</span>
          </div>
          <div className="flex justify-between text-xs text-zinc-600">
            <span>Payment Collection Status</span>
            <span
              className={`font-semibold ${
                order.paymentStatus === 'collected' ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {order.paymentStatus === 'collected'
                ? `Collected (${formatDateTime(order.codCollectedAtMs)})`
                : 'Pending Collection by Rider'}
            </span>
          </div>
        </div>

        {/* Status Audit Log */}
        <div className="border-t border-zinc-100 pt-4 space-y-2">
          <h3 className="text-xs font-semibold text-zinc-500 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5" />
            <span>Status History</span>
          </h3>
          <div className="space-y-1.5">
            {order.statusHistory.map((entry, idx) => (
              <div
                key={`${entry.timestampMs}_${idx}`}
                className="flex items-start justify-between gap-3 text-xs"
              >
                <span className="text-zinc-700">{entry.note}</span>
                <span className="font-mono-num text-zinc-400 whitespace-nowrap shrink-0">
                  {formatDateTime(entry.timestampMs)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
