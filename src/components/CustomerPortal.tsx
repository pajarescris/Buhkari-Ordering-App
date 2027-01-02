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
  ExternalLink,
  FileText,
  Home,
  Loader2,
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
  Store,
  Tag,
  Trash2,
  Truck,
  User as UserIcon,
  UserPlus,
  X,
} from 'lucide-react';
import { collection, doc, getDoc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '../context/AuthContext';
import { AppVersionUpdateCard } from './AppUpdatePrompt';
import { LiveDeliveryTrackingMap } from './LiveDeliveryTrackingMap';
import {
  BRAND_LOGO_URL,
  FOOD_IMAGES,
  formatDateTime,
  formatPHP,
  generateSafeId,
  getOrderStageTimestamp,
  getRiderMilestoneTimestamps,
  getTimestampMs,
  ORDER_STATUS_META,
  sanitizeStr,
  TRACKING_STEPS,
} from '../lib/catalog';
import { apiRequest, isNativeBundledApp, isTransientNetworkError } from '../lib/api';
import { handleCardKeyDown } from '../lib/clickFeedback';
import {
  dishMatchesCategory,
  getDishDisplayCategoryName,
  isPermanentAllCategory,
  normalizeFirestoreMenuItem,
  PERMANENT_ALL_CATEGORY_ID,
} from '../lib/catalogSync';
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
import { resolveUnifiedOrderStage } from '../lib/riderWorkflow';
import {
  BAILEN_BARANGAY_ITEMS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  OUTSIDE_SERVICE_AREA_MESSAGE,
  formatBailenBarangayDisplay,
  formatCompleteDeliveryAddress,
  getBailenBarangayById,
  isApprovedBailenLocation,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from '../lib/bailen';
import {
  DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  formatDistanceKm,
  isPointInBailenPolygon,
  requestAuthoritativeDeliveryFee,
  subscribeToDeliveryCoverageSettings,
  type AuthoritativeDeliveryQuote,
} from '../lib/deliveryCoverage';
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
  type CustomerLegalAcceptance,
  type CustomerNotificationSettings,
  type DeliveryAddressFields,
  type DeliveryArea,
  type DeliveryCoverageSettings,
  type FeaturedDishListing,
  type RouteDistanceResult,
  FIELD_LIMITS,
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  type HomepageCategoryDisplaySettings,
  type MarketplaceStore,
  type MainProductCategory,
  type MainSubcategory,
  type MenuCategoryItem,
  type MenuItem,
  type Order,
  type OrderLineItem,
  type OrderStatus,
  type PromoCode,
  type Promotion,
  type SavedDeliveryAddress,
  type StoreAnnouncement,
  type StoreConversation,
  type VendorProduct,
} from '../types';
import {
  evaluatePromoAcrossStoreGroups,
  fetchSellerEarningBalanceOnce,
  formatPromoBadgeLabel,
  getStoreActivePromos,
  groupCartItemsByStore,
  isPromoCurrentlyValid,
  normalizePromoCode,
  recordPromoRedemptionAtomic,
  subscribeToCustomerPromoUsage,
  subscribeToPublicActivePromos,
} from '../lib/promoService';
import {
  createSellerNotification,
  normalizeFirestoreStore,
  normalizeFirestoreVendorProduct,
  subscribeToAllMarketplaceProducts,
  subscribeToApprovedStores,
} from '../lib/marketplace';
import {
  DEFAULT_HOMEPAGE_CATEGORY_SETTINGS,
  DEFAULT_MAIN_CATEGORIES,
  DEFAULT_SUBCATEGORIES,
  subscribeToHomepageCategorySettings,
  subscribeToMainCategories,
  subscribeToSubcategories,
} from '../lib/marketplaceCategories';
import { isListingCurrentlyExpired, subscribeToAllFeaturedDishes } from '../lib/featuredMenu';
import {
  buildStoreConversationId,
  computeTotalCustomerUnreadCount,
  formatUnreadBadgeCount,
  subscribeToCustomerConversations,
  subscribeToCustomerStoreReplyNotifications,
} from '../lib/storeMessaging';
import { navigateToPath } from '../lib/router';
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
import { CustomerMessagesView, type CustomerMessageTarget } from './CustomerMessagesView';
import { CustomerNotificationsView } from './CustomerNotificationsView';
import {
  CustomerAuthModal,
  type CustomerAuthMode,
} from './CustomerAuthModal';
import { CustomerStaySignedInModal } from './CustomerStaySignedInModal';
import { CustomerWelcomeModal } from './CustomerWelcomeModal';
import { CustomerPrivacyPolicyModal } from './CustomerPrivacyPolicyModal';
import { CustomerTermsAcceptanceModal } from './CustomerTermsAcceptanceModal';
import {
  CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
  CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE,
  CURRENT_CUSTOMER_TERMS_VERSION,
  detectLegalAcceptancePlatform,
  hasAcceptedCurrentCustomerLegal,
  saveCustomerLegalAcceptance,
  shouldRequireCustomerLegalGate,
  subscribeToCustomerLegalAcceptance,
} from '../lib/customerLegal';
import { shouldShowStaySignedInPrompt } from '../lib/customerPersistence';
import { PWAInstallButton } from './PWAInstallButton';
import { MarketplaceHome } from './MarketplaceHome';
import { ShopByCategorySection } from './ShopByCategorySection';
import { AllCategoriesPage } from './AllCategoriesPage';
import { CategoryListingPage } from './CategoryListingPage';
import { StorefrontPage } from './StorefrontPage';
import { StoreRegistrationModal } from './StoreRegistrationModal';
import { RiderRegistrationModal } from './RiderRegistrationModal';
import { PreLaunchAnnouncementBanner } from './PreLaunchAnnouncementBanner';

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
  const orderedActiveCategories = useMemo(() => {
    if (!Array.isArray(rawCategories)) return [];
    return rawCategories
      .filter(
        (c) =>
          c.isActive !== false &&
          !isPermanentAllCategory(c) &&
          c.name.trim().length >= 2
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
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
    isApprovedSeller,
    sellerApplications,
    riderApplications,
    isPreLaunchMode,
    hasPasswordProvider,
    isLegacyPhoneOnlyUser,
    authError,
    clearAuthError,
    signInWithGoogle,
    setCustomerAuthPersistence,
    signOut,
    updateProfileContact,
    acknowledgeWelcomeMessage,
    requestEmailChange,
    linkEmailPasswordToLegacyAccount,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<CustomerTab>('menu');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>(PERMANENT_ALL_CATEGORY_ID);
  const selectedCategoryObj = useMemo(
    () =>
      selectedCategoryId === PERMANENT_ALL_CATEGORY_ID
        ? null
        : orderedActiveCategories.find((c) => c.id === selectedCategoryId) || null,
    [orderedActiveCategories, selectedCategoryId]
  );
  const [searchQuery, setSearchQuery] = useState('');

  // Multi-Vendor Bailen Marketplace state
  const [approvedStores, setApprovedStores] = useState<MarketplaceStore[]>([]);
  const [vendorProducts, setVendorProducts] = useState<VendorProduct[]>([]);
  const [featuredDishes, setFeaturedDishes] = useState<FeaturedDishListing[]>([]);
  const [featuredLoading, setFeaturedLoading] = useState(true);
  const [featuredNowMs, setFeaturedNowMs] = useState<number>(() => Date.now());
  type FeaturedCatalogEntry = {
    key: string;
    source: 'admin' | 'seller';
    listing: FeaturedDishListing | null;
    product: MenuItem | VendorProduct;
    store: MarketplaceStore | null;
    enrichedItem: MenuItem;
    displayStoreName: string;
    isStoreOpen: boolean;
  };
  const [selectedFeaturedDish, setSelectedFeaturedDish] = useState<FeaturedCatalogEntry | null>(
    null
  );
  const [activeStorefrontId, setActiveStorefrontId] = useState<string | null>(null);
  const [mainCategories, setMainCategories] = useState<MainProductCategory[]>(DEFAULT_MAIN_CATEGORIES);
  const [mainCategoriesLoading, setMainCategoriesLoading] = useState(true);
  const [subcategories, setSubcategories] = useState<MainSubcategory[]>(DEFAULT_SUBCATEGORIES);
  const [homepageCategorySettings, setHomepageCategorySettings] =
    useState<HomepageCategoryDisplaySettings>(DEFAULT_HOMEPAGE_CATEGORY_SETTINGS);
  const [selectedMainCategoryId, setSelectedMainCategoryId] = useState<string | null>(null);
  const [viewAllCategoriesOpen, setViewAllCategoriesOpen] = useState(false);
  const [storeConversations, setStoreConversations] = useState<StoreConversation[]>([]);
  const [activeStoreChatTarget, setActiveStoreChatTarget] = useState<CustomerMessageTarget | null>(
    null
  );
  const storeReplyNotifsInitializedRef = useRef(false);
  const [storeRegModalOpen, setStoreRegModalOpen] = useState(false);
  const [storeRegInitialView, setStoreRegInitialView] = useState<'form' | 'tracking'>('form');
  const [riderRegModalOpen, setRiderRegModalOpen] = useState(false);
  const [riderRegInitialView, setRiderRegInitialView] = useState<'form' | 'tracking'>('form');
  const [pendingStoreSwitch, setPendingStoreSwitch] = useState<{
    nextStoreName: string;
    currentStoreName: string;
    onConfirm: () => void;
  } | null>(null);

  useEffect(() => {
    const unsubStores = subscribeToApprovedStores(setApprovedStores);
    const unsubProds = subscribeToAllMarketplaceProducts(setVendorProducts);
    const unsubMainCats = subscribeToMainCategories(
      (cats) => {
        setMainCategories(cats);
        setMainCategoriesLoading(false);
      },
      {
        activeOnly: true,
        onError: () => {
          setMainCategoriesLoading(false);
        },
      }
    );
    const unsubSubcats = subscribeToSubcategories(setSubcategories, {
      activeOnly: true,
    });
    const unsubHomepageCatSettings = subscribeToHomepageCategorySettings(
      setHomepageCategorySettings
    );
    const unsubFeatured = subscribeToAllFeaturedDishes(
      (items) => {
        setFeaturedDishes(items);
        setFeaturedLoading(false);
      },
      () => {
        setFeaturedLoading(false);
      }
    );
    const readyFallback = setTimeout(() => {
      setFeaturedLoading(false);
      setMainCategoriesLoading(false);
    }, 1800);
    const expiryClock = setInterval(() => setFeaturedNowMs(Date.now()), 30000);
    return () => {
      clearTimeout(readyFallback);
      clearInterval(expiryClock);
      unsubStores();
      unsubProds();
      unsubMainCats();
      unsubSubcats();
      unsubHomepageCatSettings();
      unsubFeatured();
    };
  }, []);

  const activeStorefront = useMemo(
    () => approvedStores.find((s) => s.storeId === activeStorefrontId) || null,
    [approvedStores, activeStorefrontId]
  );

  const activeMainCategory = useMemo(
    () => mainCategories.find((c) => c.categoryId === selectedMainCategoryId && c.isActive) || null,
    [mainCategories, selectedMainCategoryId]
  );

  useEffect(() => {
    if (selectedMainCategoryId && !mainCategoriesLoading && !activeMainCategory) {
      setSelectedMainCategoryId(null);
    }
  }, [selectedMainCategoryId, mainCategoriesLoading, activeMainCategory]);

  // Official BUHKARI HOUSE admin dishes: strictly published & available only
  const publishedAvailableAdminDishes = useMemo(() => {
    return menuItems
      .filter((item) => item.isPublished !== false && item.isAvailable === true)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      .map(
        (item): MenuItem => ({
          ...item,
          createdBy: 'admin',
          storeId: FLAGSHIP_STORE_ID,
          storeName: FLAGSHIP_STORE_NAME,
          ownerUid: '',
        })
      );
  }, [menuItems]);

  // Live combined Featured Menu: Official Admin Featured Dishes (ordered by featuredSortOrder)
  // + Approved Partner Store Featured Dishes (preserving existing free/paid slot & expiry rules)
  const liveFeaturedCatalog = useMemo(() => {
    const entries: FeaturedCatalogEntry[] = [];

    // 1. Official Admin Featured Dishes (published, available, featured, and visible)
    const adminFeatured = publishedAvailableAdminDishes
      .filter((item) => item.isFeatured === true && item.featuredVisible !== false)
      .sort(
        (a, b) =>
          (a.featuredSortOrder ?? a.sortOrder ?? 10) -
            (b.featuredSortOrder ?? b.sortOrder ?? 10) || a.name.localeCompare(b.name)
      );

    for (const item of adminFeatured) {
      entries.push({
        key: `admin_featured_${item.id}`,
        source: 'admin',
        listing: null,
        product: item,
        store: null,
        enrichedItem: item,
        displayStoreName: FLAGSHIP_STORE_NAME,
        isStoreOpen: true,
      });
    }

    // 2. Approved Partner Store Featured Dishes (seller slots untouched)
    const storeMap = new Map<string, MarketplaceStore>();
    for (const s of approvedStores) {
      if (s.approvalStatus === 'APPROVED' && s.isActive) {
        storeMap.set(s.storeId, s);
      }
    }
    const productMap = new Map<string, VendorProduct>();
    for (const p of vendorProducts) {
      productMap.set(p.id, p);
    }

    for (const listing of featuredDishes) {
      if (listing.status !== 'approved') continue;
      if (isListingCurrentlyExpired(listing, featuredNowMs)) continue;
      const store = storeMap.get(listing.storeId);
      if (!store) continue;
      const product = productMap.get(listing.productId);
      if (!product) continue;

      const enrichedItem: MenuItem = {
        ...product,
        storeId: store.storeId,
        storeName: store.name,
        ownerUid: store.ownerUid,
      };
      entries.push({
        key: listing.featuredId,
        source: 'seller',
        listing,
        product,
        store,
        enrichedItem,
        displayStoreName: store.name,
        isStoreOpen: store.isOpen && !store.temporaryClosure,
      });
    }

    return entries;
  }, [publishedAvailableAdminDishes, featuredDishes, approvedStores, vendorProducts, featuredNowMs]);

  const openStoreRegistrationModal = (initialView: 'form' | 'tracking' = 'form') => {
    setStoreRegInitialView(initialView);
    setStoreRegModalOpen(true);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('register') === 'rider') {
      setActiveTab('account');
      setRiderRegInitialView(riderApplications.length > 0 ? 'tracking' : 'form');
      setRiderRegModalOpen(true);
      window.history.replaceState({}, '', '/');
    }
  }, [riderApplications.length]);

  // Reset selectedCategoryId to All if the selected category is hidden or deleted by Admin
  useEffect(() => {
    if (
      selectedCategoryId !== PERMANENT_ALL_CATEGORY_ID &&
      !orderedActiveCategories.some((c) => c.id === selectedCategoryId)
    ) {
      setSelectedCategoryId(PERMANENT_ALL_CATEGORY_ID);
    }
  }, [orderedActiveCategories, selectedCategoryId]);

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
                storeId:
                  typeof entry.storeId === 'string' && entry.storeId.trim()
                    ? entry.storeId.trim()
                    : menuItem.storeId || FLAGSHIP_STORE_ID,
                storeName:
                  typeof entry.storeName === 'string' && entry.storeName.trim()
                    ? entry.storeName.trim()
                    : menuItem.storeName || FLAGSHIP_STORE_NAME,
                storeOwnerUid:
                  typeof entry.storeOwnerUid === 'string' && entry.storeOwnerUid.trim()
                    ? entry.storeOwnerUid.trim()
                    : menuItem.ownerUid || '',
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
  const [deletingAddressId, setDeletingAddressId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  // Strict 14-barangay delivery coverage & road-distance pricing settings
  const [coverageSettings, setCoverageSettings] = useState<DeliveryCoverageSettings>({
    ...DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  });
  const [storeRouteMap, setStoreRouteMap] = useState<
    Record<
      string,
      {
        status: 'loading' | 'ready' | 'error';
        quote?: AuthoritativeDeliveryQuote;
        error?: string;
        originLat: number;
        originLng: number;
      }
    >
  >({});
  const [routeRetryNonce, setRouteRetryNonce] = useState(0);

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
  const [showStaySignedInModal, setShowStaySignedInModal] = useState(false);

  // Customer Terms & Conditions + Privacy Policy live acceptance state (customer-only scope)
  const [customerLegalRecord, setCustomerLegalRecord] = useState<CustomerLegalAcceptance | null>(
    null
  );
  const [legalLoading, setLegalLoading] = useState(false);
  const [optimisticLegalKey, setOptimisticLegalKey] = useState<string | null>(null);
  const [savingLegalAcceptance, setSavingLegalAcceptance] = useState(false);
  const [legalGateError, setLegalGateError] = useState<string | null>(null);
  const [showReadOnlyTermsModal, setShowReadOnlyTermsModal] = useState(false);
  const [showReadOnlyPrivacyModal, setShowReadOnlyPrivacyModal] = useState(false);

  useEffect(() => {
    const uid = user?.uid;
    if (!uid || isAdmin || isRider) {
      setCustomerLegalRecord(null);
      setLegalLoading(false);
      setOptimisticLegalKey(null);
      setLegalGateError(null);
      return;
    }

    setLegalLoading(true);
    setLegalGateError(null);
    const unsub = subscribeToCustomerLegalAcceptance(
      uid,
      CURRENT_CUSTOMER_TERMS_VERSION,
      CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
      (record) => {
        setCustomerLegalRecord(record);
        setLegalLoading(false);
      },
      () => {
        setLegalLoading(false);
      }
    );
    return () => unsub();
  }, [user?.uid, isAdmin, isRider]);

  const showCustomerLegalGate = shouldRequireCustomerLegalGate({
    uid: user?.uid,
    isAdmin,
    isRider,
    authModalOpen: showAuthModal,
    acceptanceLoading: legalLoading,
    currentAcceptance: customerLegalRecord,
    optimisticAcceptedKey: optimisticLegalKey,
  });

  const openCustomerSignIn = useCallback(
    (context?: string, mode: CustomerAuthMode = 'login') => {
      setAuthModalContext(context);
      setAuthModalMode(mode);
      pushAndroidHistoryState('auth_modal');
      setShowAuthModal(true);
    },
    []
  );

  const handleDirectGoogleSignIn = useCallback(async () => {
    const res = await signInWithGoogle({ rememberMe: true });
    if (
      res.signedIn &&
      shouldShowStaySignedInPrompt({
        isNewRegistration: res.isNewUser,
        isAdmin,
        isRider,
      })
    ) {
      await setCustomerAuthPersistence('session').catch(() => undefined);
      setShowStaySignedInModal(true);
    }
  }, [signInWithGoogle, isAdmin, isRider, setCustomerAuthPersistence]);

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

  // Surface OAuth redirect or inline social sign-in errors clearly when modal is closed
  useEffect(() => {
    if (authError && !showAuthModal) {
      showToast('Sign-in Notice', authError, 'error');
      clearAuthError();
    }
  }, [authError, showAuthModal, showToast, clearAuthError]);

  // Keep cart synced with live flagship menu, vendor products, and store metadata
  useEffect(() => {
    if (menuItems.length === 0 && vendorProducts.length === 0 && approvedStores.length === 0) return;
    setCart((prev) => {
      if (prev.length === 0) return prev;
      const flagshipMap = new Map(menuItems.map((m) => [m.id, m]));
      const vendorMap = new Map(vendorProducts.map((p) => [p.id, p]));
      const storeMap = new Map(approvedStores.map((s) => [s.storeId, s]));

      let changed = false;
      const next = prev
        .map((entry) => {
          const entryStoreId = entry.storeId || entry.menuItem.storeId || FLAGSHIP_STORE_ID;
          const isVendor = entryStoreId !== FLAGSHIP_STORE_ID;
          const matchedStore = isVendor ? storeMap.get(entryStoreId) || null : null;
          const rawFresh = isVendor
            ? vendorMap.get(entry.menuItem.id)
            : flagshipMap.get(entry.menuItem.id);

          if (!rawFresh) {
            // If the relevant catalog hasn't loaded yet, keep the entry but still heal store metadata if available
            const catalogLoaded = isVendor ? vendorProducts.length > 0 : menuItems.length > 0;
            if (!catalogLoaded) {
              const healedOwnerUid =
                matchedStore?.ownerUid || entry.storeOwnerUid || entry.menuItem.ownerUid || '';
              const healedStoreName =
                matchedStore?.name || entry.storeName || entry.menuItem.storeName || FLAGSHIP_STORE_NAME;
              if (healedOwnerUid !== entry.storeOwnerUid || healedStoreName !== entry.storeName) {
                changed = true;
                return {
                  ...entry,
                  storeId: entryStoreId,
                  storeName: healedStoreName,
                  storeOwnerUid: healedOwnerUid,
                  menuItem: {
                    ...entry.menuItem,
                    storeId: entryStoreId,
                    storeName: healedStoreName,
                    ownerUid: healedOwnerUid,
                  },
                } satisfies CartItem;
              }
              return entry;
            }
            // Item was removed from its authoritative catalog
            changed = true;
            return null;
          }

          if (!rawFresh.isAvailable || (!isVendor && rawFresh.isPublished === false)) {
            changed = true;
            return null;
          }

          const resolvedStoreId = isVendor
            ? rawFresh.storeId || entryStoreId
            : FLAGSHIP_STORE_ID;
          const resolvedStoreName = isVendor
            ? matchedStore?.name || rawFresh.storeName || entry.storeName || FLAGSHIP_STORE_NAME
            : FLAGSHIP_STORE_NAME;
          const resolvedOwnerUid = isVendor
            ? matchedStore?.ownerUid || rawFresh.ownerUid || entry.storeOwnerUid || ''
            : '';

          const fresh: MenuItem = {
            ...rawFresh,
            storeId: resolvedStoreId,
            storeName: resolvedStoreName,
            ownerUid: resolvedOwnerUid,
          };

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
            const nextSig = buildCartItemSignature(fresh.id, nextSelected, nextNote);
            const nextBase = priced.lineItem.basePrice ?? fresh.price;
            const nextAddOn = priced.lineItem.addOnTotal ?? 0;
            const nextUnit = priced.lineItem.customizedUnitPrice ?? fresh.price;
            if (
              nextSig !== entry.cartItemId ||
              nextBase !== entry.basePrice ||
              nextAddOn !== entry.addOnTotal ||
              nextUnit !== entry.customizedUnitPrice ||
              resolvedStoreId !== entry.storeId ||
              resolvedStoreName !== entry.storeName ||
              resolvedOwnerUid !== entry.storeOwnerUid ||
              fresh.name !== entry.menuItem.name ||
              fresh.price !== entry.menuItem.price
            ) {
              changed = true;
            }
            return {
              cartItemId: nextSig,
              menuItem: fresh,
              quantity: entry.quantity,
              selectedOptions: nextSelected,
              specialInstructions: nextNote,
              basePrice: nextBase,
              addOnTotal: nextAddOn,
              customizedUnitPrice: nextUnit,
              storeId: resolvedStoreId,
              storeName: resolvedStoreName,
              storeOwnerUid: resolvedOwnerUid,
            } satisfies CartItem;
          }
          // Keep entry visible so customer can tap "Edit Options" if seller changed required options
          const fallbackBase = roundMoney(fresh.price);
          const fallbackAddOn = roundMoney(
            (entry.selectedOptions || []).reduce((sum, opt) => sum + opt.totalPrice, 0)
          );
          const fallbackUnit = roundMoney(fallbackBase + fallbackAddOn);
          if (
            fallbackBase !== entry.basePrice ||
            fallbackUnit !== entry.customizedUnitPrice ||
            resolvedStoreId !== entry.storeId ||
            resolvedStoreName !== entry.storeName ||
            resolvedOwnerUid !== entry.storeOwnerUid
          ) {
            changed = true;
          }
          return {
            ...entry,
            menuItem: fresh,
            basePrice: fallbackBase,
            addOnTotal: fallbackAddOn,
            customizedUnitPrice: fallbackUnit,
            storeId: resolvedStoreId,
            storeName: resolvedStoreName,
            storeOwnerUid: resolvedOwnerUid,
          };
        })
        .filter((x): x is CartItem => x !== null);

      return changed || next.length !== prev.length ? next : prev;
    });
  }, [menuItems, vendorProducts, approvedStores]);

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
    if (isPreLaunchMode) {
      setOrderSyncWarning(null);
      return;
    }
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
  }, [isPreLaunchMode, user, firestoreOrdersLoaded, sqlOrders, firestoreOrders]);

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

  // Real-time Firestore subscriptions for signed-in Customer: Conversation, Store Conversations, Notification Inbox, Announcements, and Settings
  useEffect(() => {
    if (!user) {
      setConversation(null);
      setStoreConversations([]);
      setNotifications([]);
      setAnnouncements([]);
      setNotifSettings(DEFAULT_NOTIFICATION_SETTINGS);
      notifInitializedRef.current = false;
      announcementsInitializedRef.current = false;
      storeReplyNotifsInitializedRef.current = false;
      return;
    }

    setNotificationsLoading(true);
    notifInitializedRef.current = false;
    announcementsInitializedRef.current = false;
    storeReplyNotifsInitializedRef.current = false;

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

    const unsubStoreConvs = subscribeToCustomerConversations(
      user.uid,
      (list) => setStoreConversations(list),
      (err) => console.warn('Store conversations listener note:', err)
    );

    const unsubStoreReplies = subscribeToCustomerStoreReplyNotifications(
      user.uid,
      (list) => {
        if (storeReplyNotifsInitializedRef.current) {
          for (const incoming of list) {
            if (!incoming.isRead && !markAlertSeen(`store_reply_${incoming.notificationId}`)) {
              const prefs = notifSettingsRef.current;
              if (prefs.messageNotifications !== false) {
                showToast(incoming.title, incoming.message, 'success');
                void showNativeDeviceNotification({
                  title: incoming.title,
                  body: incoming.message,
                  notificationId: incoming.notificationId,
                  actionTarget: 'messages',
                  conversationId: incoming.conversationId || '',
                  storeId: incoming.storeId || '',
                  portal: 'customer',
                });
              }
            }
          }
        } else {
          for (const item of list) {
            markAlertSeen(`store_reply_${item.notificationId}`);
          }
          storeReplyNotifsInitializedRef.current = true;
        }
      },
      (err) => console.warn('Store reply notifications listener note:', err)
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
      ({ tab, orderId, promotionId, conversationId, storeId, portal }) => {
        if (portal === 'seller') {
          const qs = new URLSearchParams();
          qs.set('tab', 'messages');
          if (conversationId) qs.set('conversationId', conversationId);
          navigateToPath(`/seller?${qs.toString()}`);
          return;
        }
        if (tab === 'orders') {
          setActiveTab('orders');
          if (orderId) setSelectedOrderId(orderId);
        } else if (tab === 'messages') {
          if (conversationId || storeId) {
            setActiveStorefrontId(null);
            setActiveStoreChatTarget({ conversationId, storeId });
          }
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
      unsubStoreConvs();
      unsubStoreReplies();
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
    const conversationId = params.get('conversationId') || '';
    const storeId = params.get('storeId') || '';
    if (tab === 'orders' || tab === 'messages' || tab === 'notifications' || tab === 'account') {
      setActiveTab(tab);
      if (tab === 'orders' && orderId) setSelectedOrderId(orderId);
      if (tab === 'messages' && (conversationId || storeId)) {
        setActiveStorefrontId(null);
        setActiveStoreChatTarget({
          conversationId: conversationId || undefined,
          storeId: storeId || undefined,
        });
      }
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
    if (showStaySignedInModal) {
      void setCustomerAuthPersistence('session').catch(() => undefined);
      setShowStaySignedInModal(false);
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
    if (activeStorefrontId) {
      setActiveStorefrontId(null);
      return true;
    }
    if (selectedMainCategoryId) {
      setSelectedMainCategoryId(null);
      return true;
    }
    if (viewAllCategoriesOpen) {
      setViewAllCategoriesOpen(false);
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
          `Order ${live.orderNumber} was just confirmed by Bailen Food Hub and can no longer be cancelled.`,
          'info'
        );
      }
    }
  }, [cancelOrderTarget, orders, showToast]);

  const openCancelOrderDialog = (order: Order) => {
    if (isPreLaunchMode) {
      showToast(
        'Coming Soon – Official Launch in January 2027',
        'Order modifications are disabled during Pre-Launch Mode.',
        'info'
      );
      return;
    }
    if (order.status !== 'placed') return;
    pushAndroidHistoryState(`cancel_order_${order.id}`);
    setCancelOrderTarget(order);
    setCancelOrderReason('');
  };

  const handleConfirmCustomerCancelOrder = async () => {
    if (!user || !cancelOrderTarget) return;
    if (isPreLaunchMode) {
      setCancelOrderTarget(null);
      setCancelOrderReason('');
      showToast(
        'Coming Soon – Official Launch in January 2027',
        'Order modifications are disabled during Pre-Launch Mode.',
        'error'
      );
      return;
    }
    const target = cancelOrderTarget;
    const live = orders.find((o) => o.id === target.id) || target;
    if (live.status !== 'placed') {
      setCancelOrderTarget(null);
      setCancelOrderReason('');
      showToast(
        'Cannot Cancel Order',
        'This order has already been confirmed by Bailen Food Hub and can no longer be cancelled.',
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

      if (updated.storeOwnerUid && updated.storeId && updated.storeId !== FLAGSHIP_STORE_ID) {
        void createSellerNotification({
          recipientUid: updated.storeOwnerUid,
          storeId: updated.storeId,
          storeName: updated.storeName || 'Your Store',
          type: 'order_cancelled',
          title: `Order Cancelled: ${updated.orderNumber}`,
          message: `${updated.customerName || 'Customer'} cancelled order ${updated.orderNumber}. Reason: ${reason}`,
          relatedOrderId: updated.id,
          orderNumber: updated.orderNumber,
        });
      }

      if (!isNativeBundledApp() && (!updated.storeId || updated.storeId === FLAGSHIP_STORE_ID)) {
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

  // Active official Bailen delivery barangays (coverage toggle ONLY — fees are road-distance based)
  const activeDeliveryAreas = useMemo(
    () =>
      deliveryAreas.filter(
        (a) =>
          a.isActive &&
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
    if (!area || !area.isActive) return null;
    return area;
  }, [selectedAddress, selectedAddressBailen, selectedCheckoutBarangayId, areaByBarangayId]);

  // Active barangay coverage reference for checkout display
  const previewDeliveryArea = useMemo(() => {
    if (matchedDeliveryArea) return matchedDeliveryArea;
    if (selectedBarangayArea && selectedBarangayArea.isActive) {
      return selectedBarangayArea;
    }
    return null;
  }, [matchedDeliveryArea, selectedBarangayArea]);

  const filteredFeaturedDishes = useMemo(() => {
    return liveFeaturedCatalog.filter(({ product, displayStoreName }) => {
      if (
        selectedCategoryObj &&
        !dishMatchesCategory(product, selectedCategoryObj, rawCategories)
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const catDisplay = getDishDisplayCategoryName(product, rawCategories).toLowerCase();
        return (
          product.name.toLowerCase().includes(q) ||
          product.description.toLowerCase().includes(q) ||
          catDisplay.includes(q) ||
          product.category.toLowerCase().includes(q) ||
          displayStoreName.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [liveFeaturedCatalog, selectedCategoryObj, rawCategories, searchQuery]);

  const filteredOfficialAdminDishes = useMemo(() => {
    return publishedAvailableAdminDishes.filter((item) => {
      if (
        selectedCategoryObj &&
        !dishMatchesCategory(item, selectedCategoryObj, rawCategories)
      ) {
        return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.trim().toLowerCase();
        const catDisplay = getDishDisplayCategoryName(item, rawCategories).toLowerCase();
        return (
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q) ||
          catDisplay.includes(q) ||
          item.category.toLowerCase().includes(q) ||
          FLAGSHIP_STORE_NAME.toLowerCase().includes(q) ||
          'official'.includes(q)
        );
      }
      return true;
    });
  }, [publishedAvailableAdminDishes, selectedCategoryObj, rawCategories, searchQuery]);

  // Live availability lookup so items that become sold out or unpublished while in the cart cannot be ordered
  const liveMenuById = useMemo(() => {
    const map = new Map<string, MenuItem>();
    for (const m of menuItems) map.set(m.id, m);
    for (const p of vendorProducts) map.set(p.id, p);
    return map;
  }, [menuItems, vendorProducts]);

  const isCartEntrySoldOut = useCallback(
    (entry: CartItem) => {
      const live = liveMenuById.get(entry.menuItem.id);
      if (live) return !live.isAvailable || live.isPublished === false;
      return !entry.menuItem.isAvailable || entry.menuItem.isPublished === false;
    },
    [liveMenuById]
  );

  const soldOutCartItems = useMemo(
    () => cart.filter((entry) => isCartEntrySoldOut(entry)),
    [cart, isCartEntrySoldOut]
  );

  const [activePromos, setActivePromos] = useState<PromoCode[]>([]);
  const [customerPromoUsage, setCustomerPromoUsage] = useState<Record<string, number>>({});
  const [sellerEarningBalances, setSellerEarningBalances] = useState<Record<string, number>>({});
  const [promoCodeInput, setPromoCodeInput] = useState('');
  const [appliedPromoCode, setAppliedPromoCode] = useState<string>('');
  const [promoError, setPromoError] = useState<string>('');

  useEffect(() => {
    const unsub = subscribeToPublicActivePromos(setActivePromos);
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!user?.uid) {
      setCustomerPromoUsage({});
      return;
    }
    const unsub = subscribeToCustomerPromoUsage(user.uid, setCustomerPromoUsage);
    return () => unsub();
  }, [user?.uid]);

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

  useEffect(() => {
    const unsub = subscribeToDeliveryCoverageSettings((live) => {
      setCoverageSettings(live);
    });
    return () => unsub();
  }, []);

  const selectedAddressPin = useMemo(
    () => (selectedAddress ? getAddressCoordinates(selectedAddress) : null),
    [selectedAddress]
  );

  const selectedAddressPinInsideBailen = useMemo(
    () =>
      selectedAddressPin
        ? isPointInBailenPolygon(selectedAddressPin.lat, selectedAddressPin.lng)
        : false,
    [selectedAddressPin]
  );

  const baseCartStoreIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of cart) {
      ids.add(entry.storeId || entry.menuItem.storeId || FLAGSHIP_STORE_ID);
    }
    return Array.from(ids);
  }, [cart]);

  // Resolve each store's registered GPS origin independently (fallback to flagship hub origin inside Bailen).
  const storeOriginsById = useMemo(() => {
    const map: Record<string, { lat: number; lng: number }> = {};
    for (const sId of baseCartStoreIds) {
      if (sId === FLAGSHIP_STORE_ID) {
        map[sId] = {
          lat: coverageSettings.flagshipStoreLat,
          lng: coverageSettings.flagshipStoreLng,
        };
      } else {
        const matched = approvedStores.find((s) => s.storeId === sId);
        if (
          matched &&
          typeof matched.latitude === 'number' &&
          typeof matched.longitude === 'number' &&
          Number.isFinite(matched.latitude) &&
          Number.isFinite(matched.longitude)
        ) {
          map[sId] = { lat: matched.latitude, lng: matched.longitude };
        } else {
          map[sId] = {
            lat: coverageSettings.flagshipStoreLat,
            lng: coverageSettings.flagshipStoreLng,
          };
        }
      }
    }
    return map;
  }, [baseCartStoreIds, approvedStores, coverageSettings.flagshipStoreLat, coverageSettings.flagshipStoreLng]);

  const activeRouteBarangay = selectedAddressBailen?.barangay || selectedCheckoutBarangayName;

  const routeBatchKey = useMemo(() => {
    if (
      !selectedAddressPin ||
      !selectedAddressPinInsideBailen ||
      !activeRouteBarangay ||
      baseCartStoreIds.length === 0
    ) {
      return '';
    }
    const bracketsKey = (coverageSettings.distanceBrackets || [])
      .map((b) => `${b.minKm}-${b.maxKm}:${b.fee}`)
      .join(',');
    const originsKey = baseCartStoreIds
      .map((id) => {
        const o = storeOriginsById[id];
        return `${id}:${o.lat.toFixed(5)},${o.lng.toFixed(5)}`;
      })
      .sort()
      .join(';');
    return `${activeRouteBarangay}|${selectedAddressPin.lat.toFixed(5)},${selectedAddressPin.lng.toFixed(5)}|${coverageSettings.useDistanceBrackets ? 1 : 0}|${coverageSettings.baseFee}|${coverageSettings.baseKmIncluded}|${coverageSettings.perKmRate}|${coverageSettings.minDeliveryFee}|${coverageSettings.maxDeliveryFee}|${coverageSettings.maxDeliveryDistanceKm}|${bracketsKey}|${originsKey}|r${routeRetryNonce}`;
  }, [
    activeRouteBarangay,
    selectedAddressPin,
    selectedAddressPinInsideBailen,
    baseCartStoreIds,
    storeOriginsById,
    coverageSettings,
    routeRetryNonce,
  ]);

  const routeInputsRef = useRef({
    activeRouteBarangay,
    selectedAddressPin,
    baseCartStoreIds,
    storeOriginsById,
    coverageSettings,
    routeRetryNonce,
  });
  routeInputsRef.current = {
    activeRouteBarangay,
    selectedAddressPin,
    baseCartStoreIds,
    storeOriginsById,
    coverageSettings,
    routeRetryNonce,
  };

  // Fetch AUTHORITATIVE server-validated road-distance fee per store whenever pin, barangay, rates, brackets, cart stores, or retry nonce change.
  // Keyed strictly on primitive routeBatchKey so unrelated object-reference updates never cancel an in-flight request into a permanent "Calculating..." state.
  useEffect(() => {
    if (!routeBatchKey) return;

    const {
      activeRouteBarangay: barangay,
      selectedAddressPin: pin,
      baseCartStoreIds: storeIds,
      storeOriginsById: origins,
      coverageSettings: settings,
      routeRetryNonce: retryNonce,
    } = routeInputsRef.current;

    if (!pin || !barangay || storeIds.length === 0) return;

    let cancelled = false;
    setStoreRouteMap((prev) => {
      const next = { ...prev };
      for (const sId of storeIds) {
        const o = origins[sId] || {
          lat: settings.flagshipStoreLat,
          lng: settings.flagshipStoreLng,
        };
        next[sId] = {
          status: 'loading',
          originLat: o.lat,
          originLng: o.lng,
        };
      }
      return next;
    });

    void Promise.all(
      storeIds.map(async (sId) => {
        const o = origins[sId] || {
          lat: settings.flagshipStoreLat,
          lng: settings.flagshipStoreLng,
        };
        try {
          const quote = await requestAuthoritativeDeliveryFee({
            storeId: sId,
            customerLat: pin.lat,
            customerLng: pin.lng,
            barangay,
            fallbackStoreOrigin: o,
            settings,
            forceRefresh: retryNonce > 0,
          });
          return {
            sId,
            ok: true as const,
            quote,
            originLat: quote.storeLatitude,
            originLng: quote.storeLongitude,
          };
        } catch (err) {
          return {
            sId,
            ok: false as const,
            error:
              err instanceof Error
                ? err.message
                : 'Unable to calculate road distance for this store.',
            originLat: o.lat,
            originLng: o.lng,
          };
        }
      })
    ).then((results) => {
      if (cancelled) return;
      setStoreRouteMap((prev) => {
        const next = { ...prev };
        for (const r of results) {
          next[r.sId] = r.ok
            ? { status: 'ready', quote: r.quote, originLat: r.originLat, originLng: r.originLng }
            : { status: 'error', error: r.error, originLat: r.originLat, originLng: r.originLng };
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [routeBatchKey]);

  const storeDeliveryCalcById = useMemo(() => {
    const out: Record<
      string,
      {
        allowed: boolean;
        loading: boolean;
        reason?: string;
        fee: number;
        feeSource: 'distance_bracket' | 'distance_formula';
        breakdown: string;
        distanceKm: number | null;
        distanceMeters: number | null;
        durationMinutes: number | null;
        routeSource?: RouteDistanceResult['source'];
        originLat: number;
        originLng: number;
      }
    > = {};

    for (const sId of baseCartStoreIds) {
      const origin = storeOriginsById[sId] || {
        lat: coverageSettings.flagshipStoreLat,
        lng: coverageSettings.flagshipStoreLng,
      };

      if (!selectedAddressPin) {
        out[sId] = {
          allowed: false,
          loading: false,
          reason: 'Pin your delivery location on the map to calculate road distance.',
          fee: 0,
          feeSource: 'distance_formula',
          breakdown: 'Awaiting delivery map pin',
          distanceKm: null,
          distanceMeters: null,
          durationMinutes: null,
          originLat: origin.lat,
          originLng: origin.lng,
        };
        continue;
      }

      if (!selectedAddressPinInsideBailen) {
        out[sId] = {
          allowed: false,
          loading: false,
          reason: OUTSIDE_SERVICE_AREA_MESSAGE,
          fee: 0,
          feeSource: 'distance_formula',
          breakdown: 'Outside General Emilio Aguinaldo boundary',
          distanceKm: null,
          distanceMeters: null,
          durationMinutes: null,
          originLat: origin.lat,
          originLng: origin.lng,
        };
        continue;
      }

      if (!activeRouteBarangay) {
        out[sId] = {
          allowed: false,
          loading: false,
          reason: 'Select your Bailen barangay to calculate the road-distance delivery fee.',
          fee: 0,
          feeSource: 'distance_formula',
          breakdown: 'Awaiting barangay selection',
          distanceKm: null,
          distanceMeters: null,
          durationMinutes: null,
          originLat: origin.lat,
          originLng: origin.lng,
        };
        continue;
      }

      const routeEntry = storeRouteMap[sId];
      if (!routeEntry || routeEntry.status === 'loading') {
        out[sId] = {
          allowed: false,
          loading: true,
          reason: 'Calculating actual road distance...',
          fee: 0,
          feeSource: 'distance_formula',
          breakdown: 'Calculating road route...',
          distanceKm: null,
          distanceMeters: null,
          durationMinutes: null,
          originLat: origin.lat,
          originLng: origin.lng,
        };
        continue;
      }

      if (routeEntry.status === 'error' || !routeEntry.quote) {
        out[sId] = {
          allowed: false,
          loading: false,
          reason:
            routeEntry.error ||
            'Unable to verify actual road distance for this store right now.',
          fee: 0,
          feeSource: 'distance_formula',
          breakdown: 'Road distance unavailable',
          distanceKm: null,
          distanceMeters: null,
          durationMinutes: null,
          originLat: origin.lat,
          originLng: origin.lng,
        };
        continue;
      }

      const quote = routeEntry.quote;
      out[sId] = {
        allowed: quote.allowed,
        loading: false,
        reason: quote.reason,
        fee: quote.fee,
        feeSource: quote.feeSource,
        breakdown: quote.breakdown,
        distanceKm: quote.distanceKm,
        distanceMeters: quote.distanceMeters,
        durationMinutes: quote.durationMinutes,
        routeSource: quote.routeSource,
        originLat: quote.storeLatitude,
        originLng: quote.storeLongitude,
      };
    }

    return out;
  }, [
    baseCartStoreIds,
    storeOriginsById,
    coverageSettings,
    selectedAddressPin,
    selectedAddressPinInsideBailen,
    activeRouteBarangay,
    storeRouteMap,
  ]);

  const anyStoreDistanceLoading = useMemo(
    () => Object.values(storeDeliveryCalcById).some((c) => c.loading),
    [storeDeliveryCalcById]
  );

  const firstDistanceBlockingError = useMemo(() => {
    for (const c of Object.values(storeDeliveryCalcById)) {
      if (!c.allowed && !c.loading && c.reason) return c.reason;
    }
    return '';
  }, [storeDeliveryCalcById]);

  const cartStoreGroups = useMemo(
    () =>
      groupCartItemsByStore(cart, (entry) => {
        const sId = entry.storeId || entry.menuItem.storeId || FLAGSHIP_STORE_ID;
        const matchedStore =
          sId !== FLAGSHIP_STORE_ID
            ? approvedStores.find((s) => s.storeId === sId) || null
            : null;
        const calc = storeDeliveryCalcById[sId];
        return {
          storeId: sId,
          storeName:
            matchedStore?.name ||
            entry.storeName ||
            entry.menuItem.storeName ||
            FLAGSHIP_STORE_NAME,
          storeOwnerUid:
            sId === FLAGSHIP_STORE_ID
              ? ''
              : matchedStore?.ownerUid || entry.storeOwnerUid || '',
          deliveryFee: calc && calc.allowed ? calc.fee : 0,
        };
      }),
    [cart, approvedStores, storeDeliveryCalcById]
  );

  const isMultiStoreCart = cartStoreGroups.length > 1;

  // Fetch earning balances ONLY for wallets the signed-in user is authorized to read (own store or admin).
  // For regular customers, seller-funded free shipping availability is strictly enforced atomically when the seller accepts the order.
  useEffect(() => {
    const ownerUids = Array.from(
      new Set(cartStoreGroups.map((g) => g.storeOwnerUid).filter(Boolean))
    ).filter((uid) => isAdmin || (user?.uid && uid === user.uid));
    if (ownerUids.length === 0) return;
    let cancelled = false;
    void Promise.all(
      ownerUids.map(async (uid) => ({ uid, bal: await fetchSellerEarningBalanceOnce(uid) }))
    ).then((results) => {
      if (cancelled) return;
      setSellerEarningBalances((prev) => {
        const next = { ...prev };
        for (const r of results) next[r.uid] = r.bal;
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [cartStoreGroups, isAdmin, user?.uid]);

  const appliedPromoObj = useMemo(
    () =>
      appliedPromoCode
        ? activePromos.find((p) => p.code === appliedPromoCode) || null
        : null,
    [activePromos, appliedPromoCode]
  );

  // Promo evaluation runs AFTER independent road-distance delivery fees are computed per store,
  // so seller-funded Free Shipping promos cover the EXACT calculated shipping fee!
  const promoEvaluation = useMemo(() => {
    if (!appliedPromoObj || cartStoreGroups.length === 0) return null;
    return evaluatePromoAcrossStoreGroups({
      promo: appliedPromoObj,
      storeGroups: cartStoreGroups,
      customerUsageMap: customerPromoUsage,
      sellerEarningBalances,
    });
  }, [appliedPromoObj, cartStoreGroups, customerPromoUsage, sellerEarningBalances]);

  const eligibleCartPromos = useMemo(() => {
    if (cartStoreGroups.length === 0) return [];
    const storeIds = new Set(cartStoreGroups.map((g) => g.storeId));
    return activePromos.filter((p) => {
      if (!isPromoCurrentlyValid(p).valid) return false;
      if (p.scope === 'platform') return true;
      for (const sid of storeIds) {
        if (getStoreActivePromos([p], sid).length > 0) return true;
      }
      return false;
    });
  }, [activePromos, cartStoreGroups]);

  const deliveryFee = previewDeliveryArea
    ? Number(cartStoreGroups.reduce((sum, g) => sum + g.deliveryFee, 0).toFixed(2))
    : 0;
  const promoFoodDiscount = promoEvaluation?.eligible ? promoEvaluation.totalFoodDiscount : 0;
  const promoShippingDiscount = promoEvaluation?.eligible
    ? promoEvaluation.totalShippingDiscount
    : 0;
  const totalAmount = Number(
    Math.max(0, subtotal - promoFoodDiscount + deliveryFee - promoShippingDiscount).toFixed(2)
  );
  const meetsMinimumOrder = cartStoreGroups.length > 0;

  const handleApplyPromoCode = (rawCode?: string) => {
    const normalized = normalizePromoCode(rawCode ?? promoCodeInput);
    setPromoError('');
    if (!normalized) {
      setPromoError('Please enter a promo code.');
      return;
    }
    const found = activePromos.find((p) => p.code === normalized);
    if (!found) {
      setPromoError(`Promo code "${normalized}" is invalid, inactive, or expired.`);
      setAppliedPromoCode('');
      return;
    }
    const check = evaluatePromoAcrossStoreGroups({
      promo: found,
      storeGroups: cartStoreGroups,
      customerUsageMap: customerPromoUsage,
      sellerEarningBalances,
    });
    if (!check.eligible) {
      setPromoError(check.reason || `Promo code "${normalized}" is not eligible for your cart.`);
      setAppliedPromoCode('');
      return;
    }
    setPromoCodeInput(normalized);
    setAppliedPromoCode(normalized);
    setPromoError('');
    showToast(
      `Promo ${normalized} Applied`,
      `You save ${formatPHP(check.totalSavings)} on this order!`,
      'success'
    );
  };

  const handleRemovePromoCode = () => {
    setAppliedPromoCode('');
    setPromoCodeInput('');
    setPromoError('');
  };

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => o.status !== 'delivered' && o.status !== 'cancelled').length,
    [orders]
  );

  const unreadMessagesCount = useMemo(
    () => computeTotalCustomerUnreadCount(storeConversations, conversation),
    [storeConversations, conversation]
  );
  const unreadMessagesBadgeLabel = formatUnreadBadgeCount(unreadMessagesCount);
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

  const activeCartStoreId = cart[0]?.storeId || FLAGSHIP_STORE_ID;
  const activeCartStoreName = cart[0]?.storeName || FLAGSHIP_STORE_NAME;
  const activeCartStoreOwnerUid = cart[0]?.storeOwnerUid || '';

  // Product details & customization modal opener
  const openProductCustomization = (item: MenuItem, editingCartItem?: CartItem | null) => {
    const resolvedStoreId =
      editingCartItem?.storeId || item.storeId || FLAGSHIP_STORE_ID;
    const isVendor = resolvedStoreId !== FLAGSHIP_STORE_ID;
    const liveBase =
      (isVendor
        ? vendorProducts.find((p) => p.id === item.id)
        : menuItems.find((m) => m.id === item.id)) || item;
    const matchedStore = isVendor
      ? approvedStores.find((s) => s.storeId === (liveBase.storeId || resolvedStoreId)) || null
      : null;
    const liveItem: MenuItem = {
      ...liveBase,
      storeId: liveBase.storeId || resolvedStoreId,
      storeName:
        matchedStore?.name ||
        liveBase.storeName ||
        editingCartItem?.storeName ||
        item.storeName ||
        FLAGSHIP_STORE_NAME,
      ownerUid:
        matchedStore?.ownerUid ||
        liveBase.ownerUid ||
        editingCartItem?.storeOwnerUid ||
        item.ownerUid ||
        '',
    };
    pushAndroidHistoryState('product_customization');
    setCustomizingProduct({ menuItem: liveItem, editingCartItem: editingCartItem ?? null });
  };

  // Cart manipulation handlers (strict single-store bag enforcement)
  const commitCustomizedCartItem = ({
    menuItem,
    pricedLineItem,
    editingCartItemId,
    replaceCart = false,
  }: {
    menuItem: MenuItem;
    pricedLineItem: OrderLineItem;
    editingCartItemId?: string;
    replaceCart?: boolean;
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
      storeId: menuItem.storeId || FLAGSHIP_STORE_ID,
      storeName: menuItem.storeName || FLAGSHIP_STORE_NAME,
      storeOwnerUid: menuItem.ownerUid || '',
    };

    let limitHit = false;
    setCart((prev) => {
      const baseCart = replaceCart ? [] : prev;
      if (editingCartItemId && !replaceCart) {
        const withoutEdited = baseCart.filter((c) => c.cartItemId !== editingCartItemId);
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
        const origIdx = baseCart.findIndex((c) => c.cartItemId === editingCartItemId);
        if (origIdx >= 0) {
          const copy = [...baseCart];
          copy[origIdx] = nextItem;
          return copy;
        }
        return [...withoutEdited, nextItem];
      }

      const existingSame = baseCart.find((c) => c.cartItemId === signature);
      if (existingSame) {
        return baseCart.map((c) =>
          c.cartItemId === signature
            ? {
                ...nextItem,
                quantity: Math.min(FIELD_LIMITS.maxItemQty, c.quantity + nextItem.quantity),
              }
            : c
        );
      }

      if (baseCart.length >= FIELD_LIMITS.maxDistinctCartItems) {
        limitHit = true;
        return baseCart;
      }

      return [...baseCart, nextItem];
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

  const handleConfirmCustomization = (payload: {
    menuItem: MenuItem;
    pricedLineItem: OrderLineItem;
    editingCartItemId?: string;
  }) => {
    if (isPreLaunchMode) {
      setCustomizingProduct(null);
      showToast(
        'Coming Soon – Official Launch in January 2027',
        'Customer ordering is disabled during Pre-Launch Mode. Feel free to keep browsing stores and menus.',
        'info'
      );
      return;
    }
    const liveItem = liveMenuById.get(payload.menuItem.id) || payload.menuItem;
    if (!liveItem.isAvailable) {
      setCustomizingProduct(null);
      showToast('Sold Out', `${liveItem.name} is currently sold out and cannot be added to your bag.`, 'error');
      return;
    }
    const incomingStoreId = payload.menuItem.storeId || FLAGSHIP_STORE_ID;
    const incomingStoreName = payload.menuItem.storeName || FLAGSHIP_STORE_NAME;
    if (cart.length > 0 && activeCartStoreId !== incomingStoreId && !payload.editingCartItemId) {
      setPendingStoreSwitch({
        currentStoreName: activeCartStoreName,
        nextStoreName: incomingStoreName,
        onConfirm: () => {
          commitCustomizedCartItem({ ...payload, replaceCart: true });
          setPendingStoreSwitch(null);
        },
      });
      return;
    }
    commitCustomizedCartItem(payload);
  };

  const commitPlainItemToCart = (item: MenuItem, replaceCart = false) => {
    const plainSignature = buildCartItemSignature(item.id, [], '');
    const storeId = item.storeId || FLAGSHIP_STORE_ID;
    const storeName = item.storeName || FLAGSHIP_STORE_NAME;
    const storeOwnerUid = item.ownerUid || '';

    setCart((prev) => {
      const baseCart = replaceCart ? [] : prev;
      const existing = baseCart.find((c) => c.cartItemId === plainSignature);
      if (existing) {
        if (existing.quantity >= FIELD_LIMITS.maxItemQty) return baseCart;
        return baseCart.map((c) =>
          c.cartItemId === plainSignature ? { ...c, quantity: c.quantity + 1 } : c
        );
      }
      if (baseCart.length >= FIELD_LIMITS.maxDistinctCartItems) {
        showToast(
          'Cart item limit reached',
          `Each delivery order supports up to ${FIELD_LIMITS.maxDistinctCartItems} items.`,
          'error'
        );
        return baseCart;
      }
      const price = roundMoney(item.price);
      return [
        ...baseCart,
        {
          cartItemId: plainSignature,
          menuItem: item,
          quantity: 1,
          selectedOptions: [],
          specialInstructions: '',
          basePrice: price,
          addOnTotal: 0,
          customizedUnitPrice: price,
          storeId,
          storeName,
          storeOwnerUid,
        },
      ];
    });
  };

  const addToCart = (item: MenuItem) => {
    if (isPreLaunchMode) {
      showToast(
        'Coming Soon – Official Launch in January 2027',
        'Ordering is currently disabled during Pre-Launch Mode. You can browse all Bailen stores and dishes anytime.',
        'info'
      );
      return;
    }
    if (!item.isAvailable) return;
    const incomingStoreId = item.storeId || FLAGSHIP_STORE_ID;
    const incomingStoreName = item.storeName || FLAGSHIP_STORE_NAME;

    if (productHasActiveCustomizations(item)) {
      openProductCustomization(item);
      return;
    }

    // Multi-seller cart enabled: allow items from multiple approved stores in one bag;
    // checkout automatically splits them into linked per-store orders with independent delivery fees & promos.
    commitPlainItemToCart(item, false);
  };

  const handleAddOfficialAdminDish = (item: MenuItem) => {
    if (isPreLaunchMode) {
      showToast(
        'Coming Soon – Official Launch in January 2027',
        'Ordering opens at Official Launch in January 2027. Keep exploring our Bailen menus!',
        'info'
      );
      return;
    }
    if (!item.isAvailable || item.isPublished === false) return;
    const enriched: MenuItem = {
      ...item,
      createdBy: 'admin',
      storeId: FLAGSHIP_STORE_ID,
      storeName: FLAGSHIP_STORE_NAME,
      ownerUid: '',
    };
    addToCart(enriched);
    if (
      !productHasActiveCustomizations(enriched) &&
      true
    ) {
      showToast('Added to Delivery Bag', `1× ${item.name} from ${FLAGSHIP_STORE_NAME}`, 'success');
    }
  };

  const handleAddVendorProduct = (product: VendorProduct, store: MarketplaceStore) => {
    if (isPreLaunchMode) {
      showToast(
        'Coming Soon – Official Launch in January 2027',
        'Ordering opens at Official Launch in January 2027. You can still browse stores and message sellers directly.',
        'info'
      );
      return;
    }
    const enriched: MenuItem = {
      ...product,
      storeId: store.storeId,
      storeName: store.name,
      ownerUid: store.ownerUid,
    };
    addToCart(enriched);
    if (!productHasActiveCustomizations(enriched)) {
      showToast('Added to Delivery Bag', `1× ${product.name} from ${store.name}`, 'success');
    }
  };

  const updateCartQty = (cartItemId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => {
          if (c.cartItemId !== cartItemId) return c;
          if (delta > 0 && isCartEntrySoldOut(c)) {
            return c;
          }
          return {
            ...c,
            quantity: Math.min(FIELD_LIMITS.maxItemQty, c.quantity + delta),
          };
        })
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
    if (!isPointInBailenPolygon(pinCoords.lat, pinCoords.lng)) {
      showToast('Outside Delivery Area', OUTSIDE_SERVICE_AREA_MESSAGE, 'error');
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
    if (!user || deletingAddressId === addr.id) return;
    setDeletingAddressId(addr.id);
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
    } finally {
      setDeletingAddressId(null);
    }
  };

  const handleCustomerSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      setShowStaySignedInModal(false);
      setShowAuthModal(false);
      await signOut();
      setSelectedOrderId(null);
      setActiveStoreChatTarget(null);
      setActiveStorefrontId(null);
      showToast('Signed Out', 'You have been signed out safely. Sign in again anytime.', 'info');
    } catch (err) {
      showToast('Could not sign out', formatUserFriendlyError(err), 'error');
    } finally {
      setSigningOut(false);
    }
  };

  // Place Delivery-Only Cash on Delivery Order (Server-Validated Bailen Location & Fee)
  const handleConfirmCodOrder = async () => {
    setCheckoutError(null);

    if (isPreLaunchMode) {
      setCheckoutError(
        'Coming Soon – Official Launch in January 2027. Placing orders is disabled during Pre-Launch Mode.'
      );
      return;
    }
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
    if (soldOutCartItems.length > 0) {
      const names = soldOutCartItems.map((entry) => entry.menuItem.name).join(', ');
      setCheckoutError(
        `Cannot place order because the following item(s) are SOLD OUT: ${names}. Please remove them from your bag to continue.`
      );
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
    const confirmedPinCoords = getAddressCoordinates(selectedAddress);
    if (!confirmedPinCoords || !isPointInBailenPolygon(confirmedPinCoords.lat, confirmedPinCoords.lng)) {
      setCheckoutError(OUTSIDE_SERVICE_AREA_MESSAGE);
      return;
    }
    if (anyStoreDistanceLoading) {
      setCheckoutError('Please wait while we calculate the actual road distance to your pin.');
      return;
    }
    if (firstDistanceBlockingError) {
      setCheckoutError(firstDistanceBlockingError);
      return;
    }
    if (!checkoutPinReviewed) {
      setCheckoutError(
        'Please review and confirm your pinned delivery location below before placing your order.'
      );
      return;
    }
    if (!matchedDeliveryArea) {
      setCheckoutError(
        `Brgy. ${formatBailenBarangayDisplay(selectedAddressBailen.barangay)}, ${BAILEN_MUNICIPALITY} is Currently Not Available for delivery. Please choose another available barangay.`
      );
      return;
    }
    if (submittingOrder) return;

    // Multi-seller cart path: split cleanly into linked per-store orders sharing checkoutGroupId
    if (cartStoreGroups.length > 1) {
      setSubmittingOrder(true);
      try {
        const checkoutGroupId = checkoutIdempotencyKey;
        const pinCoords = getAddressCoordinates(selectedAddress);
        const canonicalBarangay = selectedAddressBailen.barangay;

        const areaSnap = await getDoc(doc(db, 'deliveryAreas', selectedAddressBailen.barangayId));
        if (areaSnap.exists() && areaSnap.data()?.isActive !== true) {
          throw new Error(
            `Brgy. ${formatBailenBarangayDisplay(canonicalBarangay)}, ${BAILEN_MUNICIPALITY} is Currently Not Available for delivery.`
          );
        }

        const createdOrders: Order[] = [];
        for (const group of cartStoreGroups) {
          const isVendor = group.storeId !== FLAGSHIP_STORE_ID;
          const liveCatalogById = new Map<string, MenuItem>(
            (isVendor ? vendorProducts : menuItems).map((m) => [m.id, m])
          );
          const orderItems: OrderLineItem[] = group.items.map((entry) => {
            const authoritativeItem = liveCatalogById.get(entry.menuItem.id) || entry.menuItem;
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
                  `Please review your choices for "${authoritativeItem.name}" (${group.storeName}).`
              );
            }
            return priced.lineItem;
          });
          const orderSubtotal = Number(
            orderItems.reduce((s, it) => s + it.lineTotal, 0).toFixed(2)
          );

          const storeCalc = storeDeliveryCalcById[group.storeId];
          if (!storeCalc || !storeCalc.allowed || storeCalc.distanceKm === null) {
            throw new Error(
              storeCalc?.reason ||
                `Unable to verify road-distance delivery fee for ${group.storeName}.`
            );
          }
          const storeLiveDeliveryFee = storeCalc.fee;
          const storePromoEval =
            promoEvaluation?.eligible && promoEvaluation.byStoreId[group.storeId]?.eligible
              ? promoEvaluation.byStoreId[group.storeId]
              : null;
          const storeFoodDisc = storePromoEval ? storePromoEval.foodDiscount : 0;
          const storeShipDisc = storePromoEval
            ? Math.min(storeLiveDeliveryFee, storePromoEval.shippingDiscount)
            : 0;
          const storeOrderTotal = Number(
            Math.max(0, orderSubtotal - storeFoodDisc + storeLiveDeliveryFee - storeShipDisc).toFixed(2)
          );
          const now = new Date();
          const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
            now.getDate()
          ).padStart(2, '0')}`;
          const randCode = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
          const safeSuffix = group.storeId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 24);
          const perOrderId = `${checkoutGroupId}_${safeSuffix}`;

          const orderDoc: Order = {
            id: perOrderId,
            orderId: perOrderId,
            orderNumber: `BH-${ymd}-${randCode}`,
            idempotencyKey: perOrderId,
            checkoutGroupId,
            customerId: user.uid,
            customerName:
              selectedAddress.fullName || profile?.displayName || user.displayName || 'Customer',
            customerPhone: selectedAddress.mobileNumber || profile?.mobileNumber || '',
            customerEmail: (user.email || profile?.email || '').toLowerCase(),
            storeId: group.storeId,
            storeName: group.storeName,
            storeOwnerUid: group.storeOwnerUid,
            deliveryAddress: {
              fullName:
                selectedAddress.fullName || profile?.displayName || user.displayName || 'Customer',
              mobileNumber: selectedAddress.mobileNumber || profile?.mobileNumber || '',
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
            deliveryFee: storeLiveDeliveryFee,
            originalDeliveryFee: storeLiveDeliveryFee,
            deliveryDistanceKm: storeCalc.distanceKm,
            deliveryDistanceMeters: storeCalc.distanceMeters ?? undefined,
            deliveryDurationMinutes: storeCalc.durationMinutes ?? undefined,
            deliveryRouteSource: storeCalc.routeSource,
            deliveryFeeSource: storeCalc.feeSource,
            storeLatitude: storeCalc.originLat,
            storeLongitude: storeCalc.originLng,
            deliveryFeeBreakdown: storeCalc.breakdown,
            totalAmount: storeOrderTotal,
            promoCode: storePromoEval && appliedPromoObj ? appliedPromoObj.code : '',
            promoTitle: storePromoEval && appliedPromoObj ? appliedPromoObj.title : '',
            promoDiscount: storeFoodDisc,
            shippingPromoCode:
              storeShipDisc > 0 && appliedPromoObj ? appliedPromoObj.code : '',
            shippingDiscount: storeShipDisc,
            promoFundingSource: storePromoEval && appliedPromoObj ? appliedPromoObj.fundingSource : undefined,
            promoOwnerRole: storePromoEval && appliedPromoObj ? appliedPromoObj.ownerRole : undefined,
            promoScope: storePromoEval && appliedPromoObj ? appliedPromoObj.scope : undefined,
            sellerFundedDiscountAmount: storePromoEval ? storePromoEval.sellerFundedAmount : 0,
            platformFundedDiscountAmount: storePromoEval ? storePromoEval.platformFundedAmount : 0,
            sellerFundedShippingAmount: storePromoEval
              ? storePromoEval.sellerFundedShippingAmount
              : 0,
            shippingPromoStatus:
              storePromoEval && storePromoEval.sellerFundedShippingAmount > 0
                ? 'pending_acceptance'
                : 'none',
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
                note: `Order placed by customer for ${group.storeName} (Cash on Delivery)`,
                timestampMs: Date.now(),
                actorRole: 'customer',
              },
            ],
            cancelReason: '',
            codCollectedAtMs: 0,
            codCollectedBy: '',
            createdAt: Date.now(),
            updatedAt: Date.now(),
          };

          await syncNewCustomerOrderToFirestore(orderDoc);
          if (storePromoEval && appliedPromoObj) {
            await recordPromoRedemptionAtomic({
              order: orderDoc,
              promo: appliedPromoObj,
              customerId: user.uid,
              customerName: orderDoc.customerName || 'Customer',
              customerEmail: orderDoc.customerEmail || '',
              evaluation: storePromoEval,
            });
          }
          if (isVendor && group.storeOwnerUid && group.storeOwnerUid !== user.uid) {
            void createSellerNotification({
              recipientUid: group.storeOwnerUid,
              storeId: group.storeId,
              storeName: group.storeName,
              type: 'new_order',
              title: `New Order ${orderDoc.orderNumber}!`,
              message: `New COD order from ${orderDoc.customerName} (${formatPHP(orderDoc.subtotal)} food subtotal, Brgy. ${orderDoc.barangay}).`,
              relatedOrderId: orderDoc.id,
              orderNumber: orderDoc.orderNumber,
            });
          }
          await ensureOrderNotification(orderDoc, 'placed');
          createdOrders.push(orderDoc);
        }

        setCart([]);
        handleRemovePromoCode();
        setCheckoutIdempotencyKey(generateSafeId('ord'));
        await refreshOrders(true);
        if (createdOrders[0]) setSelectedOrderId(createdOrders[0].id);
        setActiveTab('orders');
        showToast(
          `${createdOrders.length} Orders Placed!`,
          `Split across ${createdOrders.length} stores with separate delivery fees. Total payable: ${formatPHP(
            createdOrders.reduce((s, o) => s + o.totalAmount, 0)
          )}.`,
          'success'
        );
      } catch (err) {
        setCheckoutError(formatUserFriendlyError(err));
      } finally {
        setSubmittingOrder(false);
      }
      return;
    }

    const isVendorStoreOrder = activeCartStoreId !== FLAGSHIP_STORE_ID;

    let matchedVendorStore = isVendorStoreOrder
      ? approvedStores.find((s) => s.storeId === activeCartStoreId) || null
      : null;
    const orderStoreId = activeCartStoreId;
    let orderStoreName = matchedVendorStore?.name || activeCartStoreName;
    let orderStoreOwnerUid = matchedVendorStore?.ownerUid || activeCartStoreOwnerUid;

    setSubmittingOrder(true);
    try {
      // Live Firestore pre-verification for partner store orders so closed stores, stale prices,
      // removed dishes, or unhydrated ownerUid never hit raw Firestore permission errors.
      const liveCatalogById = new Map<string, MenuItem>(
        (isVendorStoreOrder ? vendorProducts : menuItems).map((m) => [m.id, m])
      );

      if (isVendorStoreOrder) {
        try {
          const storeSnap = await getDoc(doc(db, 'stores', orderStoreId));
          if (!storeSnap.exists()) {
            throw new Error(
              `${orderStoreName || 'This partner store'} is currently unavailable and cannot accept new orders right now.`
            );
          }
          matchedVendorStore = normalizeFirestoreStore(
            storeSnap.id,
            storeSnap.data() as Record<string, unknown>
          );
        } catch (storeErr) {
          const msg = storeErr instanceof Error ? storeErr.message : String(storeErr);
          if (msg.includes('currently unavailable')) {
            throw storeErr;
          }
          if (!matchedVendorStore) {
            throw new Error(
              `${orderStoreName || 'This partner store'} could not be verified right now. Please try again in a moment.`
            );
          }
        }

        if (
          matchedVendorStore.approvalStatus !== 'APPROVED' ||
          !matchedVendorStore.isActive ||
          !matchedVendorStore.isOpen ||
          matchedVendorStore.temporaryClosure
        ) {
          throw new Error(
            `${matchedVendorStore.name} is currently closed or temporarily paused and cannot accept new orders right now.`
          );
        }
        if (!matchedVendorStore.ownerUid) {
          throw new Error(
            `${matchedVendorStore.name} is missing store owner configuration and cannot accept orders right now.`
          );
        }
        orderStoreName = matchedVendorStore.name;
        orderStoreOwnerUid = matchedVendorStore.ownerUid;

        // Live-fetch every unique product in the cart to guarantee availability, store match, and pricing
        const uniqueProdIds = Array.from(new Set(cart.map((c) => c.menuItem.id)));
        const prodSnaps = await Promise.all(
          uniqueProdIds.map((pid) =>
            getDoc(doc(db, 'products', pid)).catch(() => null)
          )
        );
        for (let i = 0; i < uniqueProdIds.length; i++) {
          const pid = uniqueProdIds[i];
          const snap = prodSnaps[i];
          if (snap) {
            if (!snap.exists()) {
              const label = cart.find((c) => c.menuItem.id === pid)?.menuItem.name || 'This item';
              throw new Error(
                `"${label}" is no longer available on ${orderStoreName}'s menu. Please remove it from your bag.`
              );
            }
            const liveProd = normalizeFirestoreVendorProduct(
              snap.id,
              snap.data() as Record<string, unknown>
            );
            if (liveProd.storeId !== orderStoreId) {
              throw new Error(
                `"${liveProd.name}" belongs to a different store. Please clear your bag and add items again.`
              );
            }
            if (!liveProd.isAvailable) {
              throw new Error(
                `"${liveProd.name}" was just marked SOLD OUT. Please remove it from your bag to continue.`
              );
            }
            liveCatalogById.set(liveProd.id, {
              ...liveProd,
              storeId: orderStoreId,
              storeName: orderStoreName,
              ownerUid: orderStoreOwnerUid,
            });
          }
        }
      } else {
        // Live-fetch official BUHKARI HOUSE dishes from Firestore so unpublished/unavailable
        // admin dishes or updated prices are verified before submitting the COD order.
        const uniqueDishIds = Array.from(new Set(cart.map((c) => c.menuItem.id)));
        const dishSnaps = await Promise.all(
          uniqueDishIds.map((did) =>
            getDoc(doc(db, 'menuItems', did)).catch(() => null)
          )
        );
        for (let i = 0; i < uniqueDishIds.length; i++) {
          const did = uniqueDishIds[i];
          const snap = dishSnaps[i];
          if (snap) {
            if (!snap.exists()) {
              const label = cart.find((c) => c.menuItem.id === did)?.menuItem.name || 'This dish';
              throw new Error(
                `"${label}" is no longer on ${FLAGSHIP_STORE_NAME}'s official menu. Please remove it from your bag.`
              );
            }
            const liveDish = normalizeFirestoreMenuItem(
              snap.id,
              snap.data() as Record<string, unknown>
            );
            if (liveDish.isPublished === false) {
              throw new Error(
                `"${liveDish.name}" was just unpublished. Please remove it from your bag to continue.`
              );
            }
            if (!liveDish.isAvailable) {
              throw new Error(
                `"${liveDish.name}" is currently unavailable. Please remove it from your bag to continue.`
              );
            }
            liveCatalogById.set(liveDish.id, {
              ...liveDish,
              createdBy: 'admin',
              storeId: FLAGSHIP_STORE_ID,
              storeName: FLAGSHIP_STORE_NAME,
              ownerUid: '',
            });
          }
        }
      }

      // Live-verify barangay coverage availability against Firestore (NO flat barangay fee override)
      try {
        const areaSnap = await getDoc(doc(db, 'deliveryAreas', selectedAddressBailen.barangayId));
        if (areaSnap.exists()) {
          const areaData = areaSnap.data() as Record<string, unknown>;
          if (areaData.isActive !== true) {
            throw new Error(
              `Brgy. ${selectedAddressBailen.barangay}, ${BAILEN_MUNICIPALITY} is Currently Not Available for delivery. Please choose another available barangay.`
            );
          }
        }
      } catch (areaErr) {
        const msg = areaErr instanceof Error ? areaErr.message : String(areaErr);
        if (msg.includes('Not Available for delivery')) {
          throw areaErr;
        }
      }

      const buildDirectFirestoreOrder = (): Order & { firestoreSynced?: boolean } => {
        const now = new Date();
        const ymd = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}${String(
          now.getDate()
        ).padStart(2, '0')}`;
        const randCode = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X');
        const orderItems: OrderLineItem[] = cart.map((entry) => {
          const authoritativeItem = liveCatalogById.get(entry.menuItem.id) || entry.menuItem;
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
        const singleStoreCalc = storeDeliveryCalcById[orderStoreId];
        if (!singleStoreCalc || !singleStoreCalc.allowed || singleStoreCalc.distanceKm === null) {
          throw new Error(
            singleStoreCalc?.reason ||
              'Unable to verify road-distance delivery fee. Please wait and try again.'
          );
        }
        const orderDeliveryFee = singleStoreCalc.fee;
        const singlePromoEval =
          promoEvaluation?.eligible && promoEvaluation.byStoreId[orderStoreId]?.eligible
            ? promoEvaluation.byStoreId[orderStoreId]
            : null;
        const singleFoodDisc = singlePromoEval ? singlePromoEval.foodDiscount : 0;
        const singleShipDisc = singlePromoEval
          ? Math.min(orderDeliveryFee, singlePromoEval.shippingDiscount)
          : 0;
        const orderTotal = Number(
          Math.max(0, orderSubtotal - singleFoodDisc + orderDeliveryFee - singleShipDisc).toFixed(2)
        );
        const pinCoords = getAddressCoordinates(selectedAddress);
        const canonicalBarangay = selectedAddressBailen.barangay;

        return {
          id: checkoutIdempotencyKey,
          orderId: checkoutIdempotencyKey,
          orderNumber: `BH-${ymd}-${randCode}`,
          idempotencyKey: checkoutIdempotencyKey,
          customerId: user.uid,
          customerName: selectedAddress.fullName || profile?.displayName || user.displayName || 'Customer',
          customerPhone: selectedAddress.mobileNumber || profile?.mobileNumber || '',
          customerEmail: (user.email || profile?.email || '').toLowerCase(),
          storeId: orderStoreId,
          storeName: orderStoreName,
          storeOwnerUid: orderStoreOwnerUid,
          deliveryAddress: {
            fullName: selectedAddress.fullName || profile?.displayName || user.displayName || 'Customer',
            mobileNumber: selectedAddress.mobileNumber || profile?.mobileNumber || '',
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
          originalDeliveryFee: orderDeliveryFee,
          deliveryDistanceKm: singleStoreCalc.distanceKm,
          deliveryDistanceMeters: singleStoreCalc.distanceMeters ?? undefined,
          deliveryDurationMinutes: singleStoreCalc.durationMinutes ?? undefined,
          deliveryRouteSource: singleStoreCalc.routeSource,
          deliveryFeeSource: singleStoreCalc.feeSource,
          storeLatitude: singleStoreCalc.originLat,
          storeLongitude: singleStoreCalc.originLng,
          deliveryFeeBreakdown: singleStoreCalc.breakdown,
          totalAmount: orderTotal,
          promoCode: singlePromoEval && appliedPromoObj ? appliedPromoObj.code : '',
          promoTitle: singlePromoEval && appliedPromoObj ? appliedPromoObj.title : '',
          promoDiscount: singleFoodDisc,
          shippingPromoCode:
            singleShipDisc > 0 && appliedPromoObj ? appliedPromoObj.code : '',
          shippingDiscount: singleShipDisc,
          promoFundingSource:
            singlePromoEval && appliedPromoObj ? appliedPromoObj.fundingSource : undefined,
          promoOwnerRole:
            singlePromoEval && appliedPromoObj ? appliedPromoObj.ownerRole : undefined,
          promoScope: singlePromoEval && appliedPromoObj ? appliedPromoObj.scope : undefined,
          sellerFundedDiscountAmount: singlePromoEval ? singlePromoEval.sellerFundedAmount : 0,
          platformFundedDiscountAmount: singlePromoEval ? singlePromoEval.platformFundedAmount : 0,
          sellerFundedShippingAmount: singlePromoEval
            ? singlePromoEval.sellerFundedShippingAmount
            : 0,
          shippingPromoStatus:
            singlePromoEval && singlePromoEval.sellerFundedShippingAmount > 0
              ? 'pending_acceptance'
              : 'none',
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
              note: `Order placed by customer for ${orderStoreName} (Cash on Delivery)`,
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
      };

      // All new single-store orders use the authoritative road-distance fee & GPS metadata
      const created: Order & { firestoreSynced?: boolean } = buildDirectFirestoreOrder();
      const usedDirectFirestoreOrder = true;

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
          if (usedDirectFirestoreOrder) {
            throw new Error(syncErrorMsg || `Could not submit order to ${orderStoreName}.`);
          }
          setOrderSyncWarning(syncErrorMsg);
        }
      }

      if (isVendorStoreOrder && orderStoreOwnerUid && orderStoreOwnerUid !== user.uid) {
        void createSellerNotification({
          recipientUid: orderStoreOwnerUid,
          storeId: orderStoreId,
          storeName: orderStoreName,
          type: 'new_order',
          title: `New Order ${created.orderNumber}!`,
          message: `New COD order from ${created.customerName} (${formatPHP(created.subtotal)} food subtotal, Brgy. ${created.barangay}).`,
          relatedOrderId: created.id,
          orderNumber: created.orderNumber,
        });
      }

      if (
        promoEvaluation?.eligible &&
        promoEvaluation.byStoreId[orderStoreId]?.eligible &&
        appliedPromoObj &&
        firestoreSynced
      ) {
        try {
          await recordPromoRedemptionAtomic({
            order: created,
            promo: appliedPromoObj,
            customerId: user.uid,
            customerName: created.customerName || 'Customer',
            customerEmail: created.customerEmail || '',
            evaluation: promoEvaluation.byStoreId[orderStoreId],
          });
        } catch (promoErr) {
          console.warn('Promo redemption record note:', promoErr);
        }
      }

      setCart([]);
      handleRemovePromoCode();
      setCheckoutIdempotencyKey(generateSafeId('ord'));
      await ensureOrderNotification(created, 'placed');
      await refreshOrders(true);
      setSelectedOrderId(created.id);
      setActiveTab('orders');
      showToast(
        firestoreSynced ? 'Order Received!' : 'Order Saved — Live Sync Needed',
        firestoreSynced
          ? `Order ${created.orderNumber} placed and sent to ${orderStoreName}. Pay ${formatPHP(created.totalAmount)} in cash upon delivery.`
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
              alt="Bailen Food Hub logo"
              className="w-8 h-8 sm:w-9 sm:h-9 rounded-full object-cover border border-amber-500/40 shrink-0"
            />
            <span className="font-display text-base sm:text-lg md:text-xl font-bold tracking-tight text-[#141416] whitespace-nowrap shrink-0">
              Bailen Food Hub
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
            {isApprovedSeller && (
              <button
                type="button"
                onClick={() => onSwitchPortal('seller')}
                className="py-1 text-emerald-700 font-semibold hover:text-emerald-800 transition-colors whitespace-nowrap shrink-0"
              >
                Seller
              </button>
            )}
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
              {unreadMessagesBadgeLabel && (
                <span
                  aria-label={`${unreadMessagesCount} unread message${unreadMessagesCount === 1 ? '' : 's'}`}
                  className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white ring-2 ring-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shadow-xs"
                >
                  {unreadMessagesBadgeLabel}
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
        <PreLaunchAnnouncementBanner variant="customer" className="mb-5" />

        {/* ================= MENU & MARKETPLACE VIEW ================= */}
        {activeTab === 'menu' && (
          activeStorefront ? (
            <StorefrontPage
              store={activeStorefront}
              customerOrders={orders}
              existingConversation={
                storeConversations.find((c) => c.storeId === activeStorefront.storeId) || null
              }
              onBack={() => setActiveStorefrontId(null)}
              onAddProduct={handleAddVendorProduct}
              onRequireAuth={() =>
                openCustomerSignIn('Sign in to review or message this Bailen food store.', 'login')
              }
              onMessageStore={(targetStore) => {
                if (!user) {
                  openCustomerSignIn(
                    `Sign in to message ${targetStore.name} directly.`,
                    'login'
                  );
                  return;
                }
                setActiveStorefrontId(null);
                setActiveStoreChatTarget({
                  storeId: targetStore.storeId,
                  conversationId: buildStoreConversationId(targetStore.storeId, user.uid),
                });
                setActiveTab('messages');
              }}
              onOpenSellerMessages={() => onSwitchPortal('seller')}
              onChatError={(title, body) => showToast(title, body, 'error')}
            />
          ) : activeMainCategory ? (
            <CategoryListingPage
              category={activeMainCategory}
              subcategories={subcategories}
              stores={approvedStores}
              vendorProducts={vendorProducts}
              loading={mainCategoriesLoading}
              backLabel={viewAllCategoriesOpen ? 'Back to All Categories' : 'Back to Home'}
              onBack={() => setSelectedMainCategoryId(null)}
              onSelectStore={(store) => {
                pushAndroidHistoryState('storefront');
                setActiveStorefrontId(store.storeId);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onAddVendorProduct={handleAddVendorProduct}
            />
          ) : viewAllCategoriesOpen ? (
            <AllCategoriesPage
              categories={mainCategories}
              subcategories={subcategories}
              stores={approvedStores}
              vendorProducts={vendorProducts}
              onBack={() => setViewAllCategoriesOpen(false)}
              onSelectCategory={(cat) => {
                pushAndroidHistoryState('category_listing');
                setSelectedMainCategoryId(cat.categoryId);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          ) : (
          <div className="space-y-6 md:space-y-8">
            {/* Ads Image & Video Slideshow + Delivery Information Card */}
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

            {/* Shop by Category — Admin-configured homepage categories + View All */}
            <ShopByCategorySection
              categories={mainCategories}
              homepageSettings={homepageCategorySettings}
              loading={mainCategoriesLoading}
              onSelectCategory={(cat) => {
                pushAndroidHistoryState('category_listing');
                setViewAllCategoriesOpen(false);
                setSelectedMainCategoryId(cat.categoryId);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onViewAllCategories={() => {
                pushAndroidHistoryState('all_categories');
                setSelectedMainCategoryId(null);
                setViewAllCategoriesOpen(true);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />

            {/* Bailen Multi-Vendor Food Marketplace */}
            <MarketplaceHome
              stores={approvedStores}
              vendorProducts={vendorProducts}
              onSelectStore={(store) => {
                pushAndroidHistoryState('storefront');
                setActiveStorefrontId(store.storeId);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
              onJumpToFlagshipMenu={() =>
                document.getElementById('menu-catalog')?.scrollIntoView({ behavior: 'smooth' })
              }
              onAddVendorProduct={handleAddVendorProduct}
              onOpenStoreRegistration={openStoreRegistrationModal}
              onOpenSellerDashboard={() => onSwitchPortal('seller')}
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
                  <span className="text-xs text-zinc-500">From Bailen Food Hub</span>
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
                            draggable={false}
                            referrerPolicy="no-referrer"
                            className="w-full h-full object-cover select-none"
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
                      Bailen Food Hub delivers exclusively to admin-approved service areas with transparent delivery fees.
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

            {/* Featured Menu Filter Bar & Search */}
            <section id="menu-catalog" className="space-y-5">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <h2 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
                    Featured Menu
                  </h2>
                  <p className="text-sm text-zinc-500 mt-1">
                    Official Bailen Food Hub &amp; approved Bailen partner store favorites · Cash on Delivery only
                  </p>
                </div>

                {/* Search Input */}
                <div className="relative w-full md:w-80">
                  <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search featured dishes, categories, or stores..."
                    className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-zinc-200 rounded-xl text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
                  />
                </div>
              </div>

              {/* Category Segmented Buttons (Live from Admin Featured Menu Category Management) */}
              <div className="flex items-center gap-2 carousel-scroll-x no-scrollbar pb-1 -mx-4 px-4 md:mx-0 md:px-0">
                <button
                  type="button"
                  onClick={() => setSelectedCategoryId(PERMANENT_ALL_CATEGORY_ID)}
                  className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    selectedCategoryId === PERMANENT_ALL_CATEGORY_ID
                      ? 'bg-[#141416] text-white'
                      : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-50'
                  }`}
                >
                  All
                </button>
                {orderedActiveCategories.map((cat) => {
                  const active = selectedCategoryId === cat.id;
                  return (
                    <button
                      key={cat.id}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.id)}
                      className={`min-h-[42px] px-4 py-2 rounded-xl text-sm font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-2 ${
                        active
                          ? 'bg-[#141416] text-white'
                          : 'bg-white text-zinc-700 border border-zinc-200 hover:bg-zinc-50'
                      }`}
                    >
                      {cat.imageUrl && (
                        <span className="w-5 h-5 rounded-md overflow-hidden shrink-0 inline-block">
                          <FoodImage
                            src={cat.imageUrl}
                            alt={cat.name}
                            aspectClass="w-full h-full"
                          />
                        </span>
                      )}
                      <span>{cat.name}</span>
                    </button>
                  );
                })}
              </div>

              {/* Featured Menu 2-Column Food Card Grid */}
              {featuredLoading && liveFeaturedCatalog.length === 0 ? (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
                  {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                    <div
                      key={n}
                      className="min-w-0 bg-white border border-zinc-200/90 rounded-2xl shadow-sm overflow-hidden animate-pulse flex flex-col"
                    >
                      <div className="aspect-square bg-zinc-200" />
                      <div className="p-3 sm:p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                        <div className="space-y-2">
                          <div className="h-2.5 w-20 bg-zinc-200 rounded" />
                          <div className="h-4 w-full bg-zinc-200 rounded" />
                          <div className="h-3 w-4/5 bg-zinc-100 rounded" />
                        </div>
                        <div className="pt-2.5 border-t border-zinc-100 space-y-2">
                          <div className="h-4 w-20 bg-zinc-200 rounded" />
                          <div className="h-9 w-full bg-zinc-200 rounded-xl" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              ) : filteredFeaturedDishes.length === 0 ? (
                <div className="bg-white border border-zinc-200 rounded-2xl p-10 text-center space-y-3">
                  <p className="font-display text-xl font-bold text-zinc-900">
                    {liveFeaturedCatalog.length === 0
                      ? 'Featured dishes are coming soon'
                      : 'No featured dishes match your search'}
                  </p>
                  <p className="text-sm text-zinc-500 max-w-md mx-auto">
                    {liveFeaturedCatalog.length === 0
                      ? 'Official Bailen Food Hub specialties and approved partner store favorites will appear here as soon as they are featured.'
                      : 'Try clearing your search or selecting another dish category.'}
                  </p>
                  {(searchQuery.trim() !== '' ||
                    selectedCategoryId !== PERMANENT_ALL_CATEGORY_ID) && (
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCategoryId(PERMANENT_ALL_CATEGORY_ID);
                      }}
                      className="min-h-[42px] px-5 py-2 rounded-xl bg-[#991B1B] text-white text-sm font-semibold hover:bg-[#7F1D1D] transition-colors"
                    >
                      Clear Filters
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
                  {filteredFeaturedDishes.map((entry) => {
                    const { key, source, product, store, enrichedItem, displayStoreName, isStoreOpen } =
                      entry;
                    const totalQtyInCart = getItemCartQty(product.id);
                    const hasCustomizations = productHasActiveCustomizations(enrichedItem);
                    const activeGroupCount = hasCustomizations
                      ? getActiveCustomizationGroups(enrichedItem).length
                      : 0;
                    const plainCartEntry = !hasCustomizations ? getPlainCartItem(product.id) : null;

                    const handleAddEntry = () => {
                      if (source === 'admin') {
                        handleAddOfficialAdminDish(enrichedItem);
                      } else if (store) {
                        handleAddVendorProduct(product as VendorProduct, store);
                      }
                    };

                    return (
                      <article
                        key={key}
                        className={`min-w-0 bg-white border rounded-2xl shadow-sm overflow-hidden flex flex-col transition-all duration-200 ${
                          !product.isAvailable
                            ? 'border-zinc-200/80'
                            : 'border-zinc-200/90 hover:-translate-y-0.5 hover:shadow-md'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => setSelectedFeaturedDish(entry)}
                          className="relative w-full text-left focus:outline-none group overflow-hidden bg-zinc-100"
                        >
                          <FoodImage
                            src={product.imageUrl}
                            alt={product.name}
                            aspectClass="aspect-square"
                            className={
                              !product.isAvailable
                                ? 'brightness-75 grayscale-[35%]'
                                : 'group-hover:scale-[1.03] transition-transform duration-300'
                            }
                          />
                          {!product.isAvailable && (
                            <div className="absolute inset-0 bg-black/45 flex items-center justify-center p-2 pointer-events-none">
                              <span className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg bg-[#991B1B] text-white text-[10px] sm:text-xs font-extrabold uppercase tracking-widest shadow-md border border-white/25">
                                SOLD OUT
                              </span>
                            </div>
                          )}
                        </button>

                        <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2.5 sm:gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() => setSelectedFeaturedDish(entry)}
                            className="space-y-1 text-left focus:outline-none group min-w-0"
                          >
                            {/* Seller / Official Kitchen Name */}
                            <div className="flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-[#991B1B] min-w-0">
                              <Store className="w-3 h-3 shrink-0" />
                              <span className="truncate">{displayStoreName}</span>
                              {source === 'admin' && (
                                <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-500 shrink-0">
                                  · Official
                                </span>
                              )}
                            </div>

                            {/* Category & Availability */}
                            <div className="flex items-center justify-between gap-1.5 text-[10px] sm:text-[11px] leading-tight">
                              <span className="font-semibold uppercase tracking-wide text-zinc-500 truncate">
                                {getDishDisplayCategoryName(product, rawCategories) || product.category}
                              </span>
                              <span
                                className={`font-bold shrink-0 ${
                                  product.isAvailable
                                    ? 'text-emerald-700'
                                    : 'text-[#991B1B] uppercase tracking-wide'
                                }`}
                              >
                                {product.isAvailable ? 'Available' : 'Sold Out'}
                              </span>
                            </div>

                            {/* Dish Name */}
                            <h3 className="text-[13px] sm:text-[15px] font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors leading-snug line-clamp-2">
                              {product.name}
                            </h3>

                            {/* Short Description */}
                            <p className="text-[11px] sm:text-xs text-zinc-500 leading-relaxed line-clamp-2">
                              {product.description ||
                                (source === 'admin'
                                  ? 'Official Bailen Food Hub house specialty, freshly prepared to order.'
                                  : 'Freshly prepared partner kitchen specialty.')}
                            </p>

                            {(product.servingSize || hasCustomizations) && (
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5 text-[10px] sm:text-[11px] text-zinc-400">
                                {product.servingSize && (
                                  <span className="truncate max-w-full">{product.servingSize}</span>
                                )}
                                {product.servingSize && hasCustomizations && (
                                  <span aria-hidden="true">·</span>
                                )}
                                {hasCustomizations && (
                                  <span className="text-amber-700 font-semibold truncate">
                                    Customizable ({activeGroupCount})
                                  </span>
                                )}
                              </div>
                            )}
                          </button>

                          <div className="pt-2.5 border-t border-zinc-100 flex flex-col gap-2 min-w-0">
                            <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                              <span className="font-mono-num text-sm sm:text-base font-bold text-zinc-900 truncate">
                                {formatPHP(product.price)}
                              </span>
                              {hasCustomizations && (
                                <span className="text-[10px] text-zinc-400 shrink-0">
                                  Base price
                                </span>
                              )}
                            </div>

                            {isPreLaunchMode ? (
                              <button
                                type="button"
                                disabled
                                className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-amber-100 border border-amber-200 text-amber-900 text-[11px] sm:text-xs font-bold cursor-not-allowed flex items-center justify-center"
                              >
                                Pre-Launch · Jan 2027
                              </button>
                            ) : !product.isAvailable ? (
                              <button
                                type="button"
                                disabled
                                className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-zinc-200 text-zinc-500 text-[11px] sm:text-xs font-extrabold uppercase tracking-wider cursor-not-allowed flex items-center justify-center"
                              >
                                SOLD OUT
                              </button>
                            ) : !isStoreOpen ? (
                              <button
                                type="button"
                                disabled
                                className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-zinc-100 text-zinc-500 text-[11px] sm:text-xs font-semibold cursor-not-allowed flex items-center justify-center"
                              >
                                Store Closed
                              </button>
                            ) : hasCustomizations ? (
                              <button
                                type="button"
                                onClick={handleAddEntry}
                                className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-[#141416] text-white text-xs sm:text-sm font-semibold hover:bg-[#991B1B] transition-colors flex items-center justify-center gap-1.5"
                              >
                                <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                <span className="truncate">
                                  {totalQtyInCart > 0
                                    ? `Customize (${totalQtyInCart})`
                                    : 'Customize'}
                                </span>
                              </button>
                            ) : !plainCartEntry ? (
                              <button
                                type="button"
                                onClick={handleAddEntry}
                                className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-[#141416] text-white text-xs sm:text-sm font-semibold hover:bg-[#991B1B] transition-colors flex items-center justify-center gap-1.5"
                              >
                                <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                                <span>Add to Cart</span>
                              </button>
                            ) : (
                              <div className="w-full flex items-center justify-between gap-1 bg-zinc-100 rounded-xl p-1">
                                <button
                                  type="button"
                                  aria-label={`Decrease ${product.name}`}
                                  onClick={() => updateCartQty(plainCartEntry.cartItemId, -1)}
                                  className="min-w-[34px] sm:min-w-[36px] min-h-[34px] sm:min-h-[36px] rounded-lg bg-white text-zinc-900 flex items-center justify-center border border-zinc-200 hover:bg-zinc-50 shrink-0"
                                >
                                  <Minus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                </button>
                                <span className="flex-1 text-center font-mono-num text-xs sm:text-sm font-bold text-zinc-900">
                                  {plainCartEntry.quantity}
                                </span>
                                <button
                                  type="button"
                                  aria-label={`Increase ${product.name}`}
                                  onClick={() => updateCartQty(plainCartEntry.cartItemId, 1)}
                                  className="min-w-[34px] sm:min-w-[36px] min-h-[34px] sm:min-h-[36px] rounded-lg bg-[#991B1B] text-white flex items-center justify-center hover:bg-[#7F1D1D] shrink-0"
                                >
                                  <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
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

            {/* Official Bailen Food Hub Menu (All Published & Available Admin Dishes) */}
            {publishedAvailableAdminDishes.length > 0 && (
              <section id="official-menu" className="space-y-5 pt-2">
                <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
                  <div>
                    <h2 className="font-display text-2xl md:text-3xl font-bold text-zinc-900">
                      Bailen Food Hub Official Menu
                    </h2>
                    <p className="text-sm text-zinc-500 mt-1">
                      All published official house dishes prepared directly by Bailen Food Hub · Cash on Delivery
                    </p>
                  </div>
                  <span className="text-xs font-semibold text-zinc-500 font-mono-num">
                    {filteredOfficialAdminDishes.length} dish
                    {filteredOfficialAdminDishes.length === 1 ? '' : 'es'}
                  </span>
                </div>

                {filteredOfficialAdminDishes.length === 0 ? (
                  <div className="bg-white border border-zinc-200 rounded-2xl p-6 text-center">
                    <p className="text-sm text-zinc-500">
                      No official Bailen Food Hub dishes match the active search or category filter.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
                    {filteredOfficialAdminDishes.map((item) => {
                      const totalQtyInCart = getItemCartQty(item.id);
                      const hasCustomizations = productHasActiveCustomizations(item);
                      const activeGroupCount = hasCustomizations
                        ? getActiveCustomizationGroups(item).length
                        : 0;
                      const plainCartEntry = !hasCustomizations ? getPlainCartItem(item.id) : null;
                      const modalEntry: FeaturedCatalogEntry = {
                        key: `admin_official_${item.id}`,
                        source: 'admin',
                        listing: null,
                        product: item,
                        store: null,
                        enrichedItem: item,
                        displayStoreName: FLAGSHIP_STORE_NAME,
                        isStoreOpen: true,
                      };

                      return (
                        <article
                          key={item.id}
                          className="min-w-0 bg-white border border-zinc-200/90 rounded-2xl shadow-sm overflow-hidden flex flex-col transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md"
                        >
                          <button
                            type="button"
                            onClick={() => setSelectedFeaturedDish(modalEntry)}
                            className="relative w-full text-left focus:outline-none group overflow-hidden bg-zinc-100"
                          >
                            <FoodImage
                              src={item.imageUrl}
                              alt={item.name}
                              aspectClass="aspect-square"
                              className="group-hover:scale-[1.03] transition-transform duration-300"
                            />
                          </button>

                          <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2.5 sm:gap-3 min-w-0">
                            <button
                              type="button"
                              onClick={() => setSelectedFeaturedDish(modalEntry)}
                              className="space-y-1 text-left focus:outline-none group min-w-0"
                            >
                              <div className="flex items-center gap-1 text-[10px] sm:text-[11px] font-semibold text-[#991B1B] min-w-0">
                                <Store className="w-3 h-3 shrink-0" />
                                <span className="truncate">{FLAGSHIP_STORE_NAME}</span>
                                <span className="text-[9px] font-bold uppercase tracking-wider text-zinc-500 shrink-0">
                                  · Official
                                </span>
                              </div>

                              <div className="flex items-center justify-between gap-1.5 text-[10px] sm:text-[11px] leading-tight">
                                <span className="font-semibold uppercase tracking-wide text-zinc-500 truncate">
                                  {getDishDisplayCategoryName(item, rawCategories) || item.category}
                                </span>
                                <span className="font-bold shrink-0 text-emerald-700">
                                  Available
                                </span>
                              </div>

                              <h3 className="text-[13px] sm:text-[15px] font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors leading-snug line-clamp-2">
                                {item.name}
                              </h3>

                              <p className="text-[11px] sm:text-xs text-zinc-500 leading-relaxed line-clamp-2">
                                {item.description ||
                                  'Official Bailen Food Hub specialty prepared fresh to order.'}
                              </p>

                              {(item.servingSize || hasCustomizations) && (
                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5 text-[10px] sm:text-[11px] text-zinc-400">
                                  {item.servingSize && (
                                    <span className="truncate max-w-full">{item.servingSize}</span>
                                  )}
                                  {item.servingSize && hasCustomizations && (
                                    <span aria-hidden="true">·</span>
                                  )}
                                  {hasCustomizations && (
                                    <span className="text-amber-700 font-semibold truncate">
                                      Customizable ({activeGroupCount})
                                    </span>
                                  )}
                                </div>
                              )}
                            </button>

                            <div className="pt-2.5 border-t border-zinc-100 flex flex-col gap-2 min-w-0">
                              <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                                <span className="font-mono-num text-sm sm:text-base font-bold text-zinc-900 truncate">
                                  {formatPHP(item.price)}
                                </span>
                                {hasCustomizations && (
                                  <span className="text-[10px] text-zinc-400 shrink-0">
                                    Base price
                                  </span>
                                )}
                              </div>

                              {isPreLaunchMode ? (
                                <button
                                  type="button"
                                  disabled
                                  className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-amber-100 border border-amber-200 text-amber-900 text-[11px] sm:text-xs font-bold cursor-not-allowed flex items-center justify-center"
                                >
                                  Pre-Launch · Jan 2027
                                </button>
                              ) : hasCustomizations ? (
                                <button
                                  type="button"
                                  onClick={() => handleAddOfficialAdminDish(item)}
                                  className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-[#141416] text-white text-xs sm:text-sm font-semibold hover:bg-[#991B1B] transition-colors flex items-center justify-center gap-1.5"
                                >
                                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                  <span className="truncate">
                                    {totalQtyInCart > 0
                                      ? `Customize (${totalQtyInCart})`
                                      : 'Customize'}
                                  </span>
                                </button>
                              ) : !plainCartEntry ? (
                                <button
                                  type="button"
                                  onClick={() => handleAddOfficialAdminDish(item)}
                                  className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-[#141416] text-white text-xs sm:text-sm font-semibold hover:bg-[#991B1B] transition-colors flex items-center justify-center gap-1.5"
                                >
                                  <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                                  <span>Add to Cart</span>
                                </button>
                              ) : (
                                <div className="w-full flex items-center justify-between gap-1 bg-zinc-100 rounded-xl p-1">
                                  <button
                                    type="button"
                                    aria-label={`Decrease ${item.name}`}
                                    onClick={() => updateCartQty(plainCartEntry.cartItemId, -1)}
                                    className="min-w-[34px] sm:min-w-[36px] min-h-[34px] sm:min-h-[36px] rounded-lg bg-white text-zinc-900 flex items-center justify-center border border-zinc-200 hover:bg-zinc-50 shrink-0"
                                  >
                                    <Minus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
                                  </button>
                                  <span className="flex-1 text-center font-mono-num text-xs sm:text-sm font-bold text-zinc-900">
                                    {plainCartEntry.quantity}
                                  </span>
                                  <button
                                    type="button"
                                    aria-label={`Increase ${item.name}`}
                                    onClick={() => updateCartQty(plainCartEntry.cartItemId, 1)}
                                    className="min-w-[34px] sm:min-w-[36px] min-h-[34px] sm:min-h-[36px] rounded-lg bg-[#991B1B] text-white flex items-center justify-center hover:bg-[#7F1D1D] shrink-0"
                                  >
                                    <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4" />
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
            )}

            {/* Dish Details & Kitchen / Seller Info Modal */}
            {selectedFeaturedDish && (
              <div
                className="fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
                onClick={() => setSelectedFeaturedDish(null)}
              >
                <div
                  className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl overflow-hidden shadow-2xl max-h-[90vh] flex flex-col"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="relative aspect-[4/3] w-full bg-zinc-100 shrink-0 overflow-hidden">
                    <FoodImage
                      src={selectedFeaturedDish.product.imageUrl}
                      alt={selectedFeaturedDish.product.name}
                      aspectClass="w-full h-full"
                      className={
                        !selectedFeaturedDish.product.isAvailable
                          ? 'brightness-75 grayscale-[35%]'
                          : ''
                      }
                    />
                    {!selectedFeaturedDish.product.isAvailable && (
                      <div className="absolute inset-0 bg-black/45 flex items-center justify-center">
                        <span className="px-4 py-1.5 rounded-lg bg-[#991B1B] text-white text-xs font-extrabold uppercase tracking-widest border border-white/25">
                          SOLD OUT
                        </span>
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setSelectedFeaturedDish(null)}
                      aria-label="Close dish details"
                      className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="p-5 overflow-y-auto space-y-4">
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold uppercase tracking-wide text-zinc-500">
                          {getDishDisplayCategoryName(selectedFeaturedDish.product, rawCategories) ||
                            selectedFeaturedDish.product.category}
                        </span>
                        <span
                          className={`font-bold ${
                            selectedFeaturedDish.product.isAvailable
                              ? 'text-emerald-700'
                              : 'text-[#991B1B] uppercase'
                          }`}
                        >
                          {selectedFeaturedDish.product.isAvailable ? 'Available' : 'Sold Out'}
                        </span>
                      </div>
                      <h3 className="font-display text-xl font-bold text-zinc-900">
                        {selectedFeaturedDish.product.name}
                      </h3>
                      <div className="flex items-baseline gap-2">
                        <span className="font-mono-num text-lg font-bold text-[#991B1B]">
                          {formatPHP(selectedFeaturedDish.product.price)}
                        </span>
                        {selectedFeaturedDish.product.servingSize && (
                          <span className="text-xs text-zinc-500">
                            · {selectedFeaturedDish.product.servingSize}
                          </span>
                        )}
                      </div>
                      <p className="text-sm text-zinc-600 leading-relaxed pt-1">
                        {selectedFeaturedDish.product.description ||
                          (selectedFeaturedDish.source === 'admin'
                            ? 'Freshly prepared to order by Bailen Food Hub Official Kitchen.'
                            : 'Freshly prepared to order by our approved Bailen partner store.')}
                      </p>
                    </div>

                    {/* Kitchen / Seller Information Card */}
                    {selectedFeaturedDish.source === 'admin' ? (
                      <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-11 h-11 rounded-xl overflow-hidden border border-zinc-200 bg-white shrink-0">
                            <img
                              src={BRAND_LOGO_URL}
                              alt={FLAGSHIP_STORE_NAME}
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="min-w-0">
                            <p className="text-sm font-bold text-zinc-900 truncate">
                              {FLAGSHIP_STORE_NAME}
                            </p>
                            <p className="text-xs text-zinc-500 truncate">
                              Official Kitchen · {BAILEN_MUNICIPALITY}, {BAILEN_PROVINCE}
                            </p>
                            <p className="text-[11px] font-semibold mt-0.5 text-emerald-700">
                              Open for Delivery · Cash on Delivery (COD)
                            </p>
                          </div>
                        </div>
                      </div>
                    ) : (
                      selectedFeaturedDish.store && (
                        <div className="rounded-xl border border-zinc-200 bg-zinc-50 p-3.5 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-11 h-11 rounded-xl overflow-hidden border border-zinc-200 bg-white shrink-0">
                              <FoodImage
                                src={selectedFeaturedDish.store.logoUrl}
                                alt={selectedFeaturedDish.store.name}
                                aspectClass="w-full h-full"
                              />
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-zinc-900 truncate">
                                {selectedFeaturedDish.store.name}
                              </p>
                              <p className="text-xs text-zinc-500 truncate">
                                Brgy. {selectedFeaturedDish.store.barangay}, Bailen
                                {selectedFeaturedDish.store.operatingHours
                                  ? ` · ${selectedFeaturedDish.store.operatingHours}`
                                  : ''}
                              </p>
                              <p
                                className={`text-[11px] font-semibold mt-0.5 ${
                                  selectedFeaturedDish.isStoreOpen
                                    ? 'text-emerald-700'
                                    : 'text-[#991B1B]'
                                }`}
                              >
                                {selectedFeaturedDish.isStoreOpen
                                  ? 'Open for Delivery'
                                  : 'Currently Closed'}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const targetStoreId = selectedFeaturedDish.store!.storeId;
                              setSelectedFeaturedDish(null);
                              setActiveStorefrontId(targetStoreId);
                            }}
                            className="px-3 py-2 rounded-xl bg-white hover:bg-zinc-100 border border-zinc-200 text-xs font-semibold text-zinc-900 whitespace-nowrap shrink-0"
                          >
                            Visit Store
                          </button>
                        </div>
                      )
                    )}

                    {/* Action Button */}
                    <div className="pt-1">
                      {isPreLaunchMode ? (
                        <button
                          type="button"
                          disabled
                          className="w-full min-h-[44px] rounded-xl bg-amber-100 border border-amber-200 text-amber-950 text-xs sm:text-sm font-bold cursor-not-allowed"
                        >
                          Coming Soon – Official Launch in January 2027
                        </button>
                      ) : !selectedFeaturedDish.product.isAvailable ? (
                        <button
                          type="button"
                          disabled
                          className="w-full min-h-[44px] rounded-xl bg-zinc-200 text-zinc-500 text-sm font-extrabold uppercase tracking-wider cursor-not-allowed"
                        >
                          SOLD OUT
                        </button>
                      ) : !selectedFeaturedDish.isStoreOpen ? (
                        <button
                          type="button"
                          disabled
                          className="w-full min-h-[44px] rounded-xl bg-zinc-200 text-zinc-500 text-sm font-semibold cursor-not-allowed"
                        >
                          Store Currently Closed
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const entry = selectedFeaturedDish;
                            setSelectedFeaturedDish(null);
                            if (entry.source === 'admin') {
                              handleAddOfficialAdminDish(entry.enrichedItem);
                            } else if (entry.store) {
                              handleAddVendorProduct(entry.product as VendorProduct, entry.store);
                            }
                          }}
                          className="w-full min-h-[44px] rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                        >
                          {productHasActiveCustomizations(selectedFeaturedDish.enrichedItem) ? (
                            <>
                              <SlidersHorizontal className="w-4 h-4 text-amber-300" />
                              <span>Customize &amp; Add to Cart</span>
                            </>
                          ) : (
                            <>
                              <Plus className="w-4 h-4" />
                              <span>
                                Add to Cart · {formatPHP(selectedFeaturedDish.product.price)}
                              </span>
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
          )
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
                  Ordering from <strong className="text-zinc-900">{activeCartStoreName}</strong> ·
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
                        const itemSoldOut = isCartEntrySoldOut(entry);
                        const unitPrice = entry.customizedUnitPrice ?? menuItem.price;
                        const basePrice = entry.basePrice ?? menuItem.price;
                        const addOnTotal = entry.addOnTotal ?? 0;
                        const lineTotal = roundMoney(unitPrice * quantity);

                        return (
                          <div key={cartItemId} className={`py-4 space-y-2.5 ${itemSoldOut ? 'opacity-75' : ''}`}>
                            <div className="flex items-start gap-3.5">
                              <FoodImage
                                src={menuItem.imageUrl}
                                alt={menuItem.name}
                                aspectClass="w-16 h-16 rounded-xl shrink-0"
                              />
                              <div className="flex-1 min-w-0">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <p className="text-sm font-bold text-zinc-900 leading-snug">
                                      {menuItem.name}
                                    </p>
                                    {itemSoldOut && (
                                      <p className="text-[11px] font-extrabold uppercase tracking-wide text-[#991B1B] mt-0.5">
                                        SOLD OUT · Remove to continue
                                      </p>
                                    )}
                                  </div>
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
                                  disabled={itemSoldOut}
                                  aria-label={`Add one ${menuItem.name}`}
                                  onClick={() => updateCartQty(cartItemId, 1)}
                                  className="min-w-[36px] min-h-[36px] rounded-lg border border-zinc-200 flex items-center justify-center hover:bg-zinc-50 disabled:opacity-35 disabled:cursor-not-allowed"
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
                          Bailen Food Hub delivers exclusively within the 14 barangays of General Emilio Aguinaldo (Bailen), Cavite.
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
                            const labelSuffix = isActive
                              ? ' — Available for Delivery (Distance-based fee)'
                              : ' — Currently Not Available';
                            return (
                              <option key={barangayId} value={barangayId}>
                                {formatBailenBarangayDisplay(barangayName)}
                                {labelSuffix}
                              </option>
                            );
                          })}
                        </select>
                      </label>

                      {/* Live Delivery Coverage Feedback for Selected Barangay */}
                      {selectedCheckoutBarangayId && (
                        <div
                          className={`rounded-xl px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                            selectedBarangayArea?.isActive
                              ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                              : 'bg-red-50 border border-red-200 text-[#991B1B]'
                          }`}
                        >
                          {selectedBarangayArea?.isActive ? (
                            <>
                              <span className="font-semibold flex items-center gap-1.5">
                                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                                <span>
                                  Available for Delivery · Brgy.{' '}
                                  {selectedBarangayArea.barangayName || selectedBarangayArea.barangay}{' '}
                                  · Distance-based road fee
                                </span>
                              </span>
                              <span className="text-emerald-800">
                                Est. {selectedBarangayArea.estimatedTime}
                              </span>
                            </>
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
                                'Create your Bailen Food Hub customer account to save delivery addresses and place COD orders.',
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
                            onClick={() => void handleDirectGoogleSignIn()}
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
                          const isServiceable = Boolean(areaMatch && areaMatch.isActive);
                          const addrCoords = getAddressCoordinates(addr);
                          const addrPinReady = isAddressPinConfirmed(addr);
                          const selectCheckoutAddress = () => {
                            if (addr.id !== selectedAddressId) {
                              setCheckoutPinReviewed(false);
                            }
                            setSelectedAddressId(addr.id);
                            if (approved) {
                              setSelectedCheckoutBarangayId(approved.barangayId);
                            }
                          };
                          return (
                            <div
                              key={addr.id}
                              role="button"
                              tabIndex={0}
                              aria-pressed={isSelected}
                              data-feedback-card="true"
                              onClick={selectCheckoutAddress}
                              onKeyDown={(e) => handleCardKeyDown(e, selectCheckoutAddress)}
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
                                      isServiceable ? 'text-emerald-700' : 'text-[#991B1B]'
                                    }`}
                                  >
                                    {isServiceable && areaMatch
                                      ? `Available for Delivery (Distance-based fee) · Est. ${areaMatch.estimatedTime}`
                                      : !approved
                                      ? 'Outside General Emilio Aguinaldo (Bailen), Cavite'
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
                                    exact house or delivery gate on the map so your Bailen Food Hub rider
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
                            Pay your Bailen Food Hub delivery rider directly in cash upon receiving your food. No online transfers or payment proofs needed.
                          </p>
                        </div>
                      </div>
                    </div>

                    {/* Promo Code Checkout Card */}
                    <div className="border-t border-zinc-100 pt-4 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <label className="flex items-center gap-1.5 text-xs font-bold text-zinc-900">
                          <Tag className="w-3.5 h-3.5 text-[#991B1B]" />
                          Promo Code &amp; Discounts
                        </label>
                        {appliedPromoCode && (
                          <button
                            type="button"
                            onClick={handleRemovePromoCode}
                            className="text-[11px] font-semibold text-red-600 hover:underline"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={promoCodeInput}
                          onChange={(e) => setPromoCodeInput(normalizePromoCode(e.target.value))}
                          placeholder="Enter promo code"
                          className="flex-1 rounded-xl border border-zinc-200 bg-white px-3 py-2 text-xs font-mono uppercase text-zinc-900 placeholder:text-zinc-400 focus:border-[#991B1B] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleApplyPromoCode()}
                          className="rounded-xl bg-zinc-900 px-4 py-2 text-xs font-bold text-white hover:bg-zinc-800 shrink-0"
                        >
                          Apply
                        </button>
                      </div>
                      {promoError && (
                        <p className="text-[11px] font-medium text-red-600">{promoError}</p>
                      )}
                      {promoEvaluation?.eligible && appliedPromoObj && (
                        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-[11px] text-emerald-900 flex items-center justify-between">
                          <span>
                            <strong className="font-mono">{appliedPromoObj.code}</strong> applied (
                            {formatPromoBadgeLabel(appliedPromoObj)})
                          </span>
                          <span className="font-mono-num font-bold text-emerald-700">
                            -{formatPHP(promoEvaluation.totalSavings)}
                          </span>
                        </div>
                      )}
                      {eligibleCartPromos.length > 0 && !appliedPromoCode && (
                        <div className="flex gap-1.5 overflow-x-auto pb-1">
                          {eligibleCartPromos.slice(0, 6).map((p) => (
                            <button
                              key={p.code}
                              type="button"
                              onClick={() => handleApplyPromoCode(p.code)}
                              className="shrink-0 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-left hover:bg-rose-100 transition-colors"
                            >
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-[10px] font-extrabold text-rose-800">
                                  {p.code}
                                </span>
                                <span className="text-[9.5px] font-bold text-rose-600">
                                  {formatPromoBadgeLabel(p)}
                                </span>
                              </div>
                              <div className="text-[9.5px] text-rose-700/80">
                                {p.minOrderAmount > 0 ? `Min ${formatPHP(p.minOrderAmount)}` : 'No min.'}
                              </div>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    {isMultiStoreCart && (
                      <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 text-[11px]">
                        <p className="font-bold text-amber-900">
                          Multi-Store Checkout ({cartStoreGroups.length} Separate Deliveries)
                        </p>
                        {cartStoreGroups.map((g) => {
                          const ev = promoEvaluation?.byStoreId[g.storeId];
                          const sDisc = ev?.eligible ? ev.foodDiscount : 0;
                          const shDisc = ev?.eligible ? ev.shippingDiscount : 0;
                          const storeCalc = storeDeliveryCalcById[g.storeId];
                          const gRawFee = g.deliveryFee;
                          const gShip = Math.max(0, gRawFee - shDisc);
                          return (
                            <div
                              key={g.storeId}
                              className="flex items-center justify-between gap-2 border-t border-amber-200/70 pt-1.5 text-amber-900"
                            >
                              <div className="min-w-0">
                                <p className="font-semibold truncate">{g.storeName}</p>
                                {storeCalc && (
                                  <p className="text-[10px] text-amber-800">
                                    {storeCalc.loading
                                      ? 'Calculating road distance...'
                                      : storeCalc.allowed
                                        ? `${formatDistanceKm(storeCalc.distanceKm)} road${storeCalc.durationMinutes ? ` · ~${storeCalc.durationMinutes} min` : ''}`
                                        : storeCalc.reason}
                                  </p>
                                )}
                                <p className="text-[10px] text-amber-800/80">
                                  Food {formatPHP(g.subtotal)} + Ship{' '}
                                  {shDisc > 0 ? (
                                    <>
                                      <span className="line-through">{formatPHP(gRawFee)}</span>{' '}
                                      <span className="font-bold text-emerald-700">{formatPHP(gShip)}</span>
                                    </>
                                  ) : (
                                    formatPHP(gRawFee)
                                  )}
                                  {sDisc > 0 ? ` - Promo ${formatPHP(sDisc)}` : ''}
                                </p>
                              </div>
                              <span className="font-mono-num font-bold shrink-0">
                                {formatPHP(Math.max(0, g.subtotal - sDisc + gShip))}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {!isMultiStoreCart &&
                      cartStoreGroups[0] &&
                      (() => {
                        const sc = storeDeliveryCalcById[cartStoreGroups[0].storeId];
                        if (!sc) return null;
                        return (
                          <div
                            className={`rounded-xl border px-3 py-2.5 text-[11px] ${
                              sc.loading
                                ? 'border-zinc-200 bg-zinc-50 text-zinc-600'
                                : sc.allowed
                                  ? 'border-emerald-200 bg-emerald-50/70 text-emerald-900'
                                  : 'border-red-200 bg-red-50 text-red-800'
                            }`}
                          >
                            {sc.loading ? (
                              <span>Calculating actual road distance from store...</span>
                            ) : sc.allowed ? (
                              <div className="space-y-0.5">
                                <p className="font-bold">
                                  Road Distance: {formatDistanceKm(sc.distanceKm)}
                                  {sc.durationMinutes ? ` · ~${sc.durationMinutes} mins drive` : ''}
                                </p>
                                <p className="text-[10px] opacity-85">{sc.breakdown}</p>
                              </div>
                            ) : (
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-medium">{sc.reason}</p>
                                {selectedAddressPin && selectedAddressPinInsideBailen && activeRouteBarangay && (
                                  <button
                                    type="button"
                                    onClick={() => setRouteRetryNonce((n) => n + 1)}
                                    className="shrink-0 rounded-lg border border-red-300 bg-white px-2.5 py-1 text-[10px] font-bold text-red-700 hover:bg-red-100"
                                  >
                                    Retry
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                    <div className="border-t border-zinc-100 pt-4 space-y-2.5 text-sm">
                      <div className="flex items-center justify-between text-zinc-600">
                        <span>Food Subtotal</span>
                        <span className="font-mono-num font-medium text-zinc-900">
                          {formatPHP(subtotal)}
                        </span>
                      </div>
                      {promoFoodDiscount > 0 && (
                        <div className="flex items-center justify-between text-emerald-700">
                          <span>Promo Discount ({appliedPromoCode})</span>
                          <span className="font-mono-num font-semibold">
                            -{formatPHP(promoFoodDiscount)}
                          </span>
                        </div>
                      )}
                      <div className="flex items-center justify-between text-zinc-600">
                        <span>
                          + Delivery Fee
                          {isMultiStoreCart ? ` (${cartStoreGroups.length} stores)` : ''}
                          {previewDeliveryArea
                            ? ` (Brgy. ${formatBailenBarangayDisplay(
                                previewDeliveryArea.barangayName || previewDeliveryArea.barangay
                              )})`
                            : ''}
                        </span>
                        <span className="font-mono-num font-medium text-zinc-900">
                          {previewDeliveryArea ? (
                            anyStoreDistanceLoading ? (
                              <span className="text-xs text-zinc-500">Calculating...</span>
                            ) : promoShippingDiscount > 0 ? (
                              <span>
                                <span className="mr-1.5 text-xs text-zinc-400 line-through">
                                  {formatPHP(deliveryFee)}
                                </span>
                                <span className="font-bold text-emerald-700">
                                  {formatPHP(Math.max(0, deliveryFee - promoShippingDiscount))}
                                </span>
                              </span>
                            ) : (
                              formatPHP(deliveryFee)
                            )
                          ) : selectedCheckoutBarangayId ? (
                            'Currently Not Available'
                          ) : (
                            'Select barangay'
                          )}
                        </span>
                      </div>
                      {promoShippingDiscount > 0 && (
                        <div className="flex items-center justify-between text-xs text-emerald-700">
                          <span>Free Shipping Promo ({appliedPromoCode})</span>
                          <span className="font-mono-num font-semibold">
                            -{formatPHP(promoShippingDiscount)}
                          </span>
                        </div>
                      )}
                      {previewDeliveryArea && (
                        <div className="flex items-center justify-between text-xs text-zinc-500">
                          <span>Estimated Delivery Time</span>
                          <span>{previewDeliveryArea.estimatedTime}</span>
                        </div>
                      )}
                      <div className="border-t border-zinc-200 pt-3 mt-2 flex items-center justify-between">
                        <span className="font-bold text-zinc-900">
                          Total Cash on Delivery Amount
                        </span>
                        <span className="font-mono-num text-xl font-bold text-[#991B1B]">
                          {previewDeliveryArea
                            ? formatPHP(totalAmount)
                            : formatPHP(Math.max(0, subtotal - promoFoodDiscount))}
                        </span>
                      </div>
                    </div>

                    {soldOutCartItems.length > 0 && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-[#991B1B] flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>
                          Remove sold-out item(s) ({soldOutCartItems.map((e) => e.menuItem.name).join(', ')}) from your bag before placing your order.
                        </span>
                      </div>
                    )}

                    {selectedAddressPin && !selectedAddressPinInsideBailen && (
                      <div className="bg-red-50 border border-red-200 rounded-xl p-3 text-xs text-[#991B1B] flex items-start gap-2">
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                        <span>{OUTSIDE_SERVICE_AREA_MESSAGE}</span>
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
                        isPreLaunchMode ||
                        submittingOrder ||
                        soldOutCartItems.length > 0 ||
                        !user ||
                        !selectedCheckoutBarangayId ||
                        !selectedAddress ||
                        !isAddressPinConfirmed(selectedAddress) ||
                        !selectedAddressPinInsideBailen ||
                        anyStoreDistanceLoading ||
                        Boolean(firstDistanceBlockingError) ||
                        !checkoutPinReviewed ||
                        !matchedDeliveryArea ||
                        !meetsMinimumOrder
                      }
                      onClick={handleConfirmCodOrder}
                      className="w-full min-h-[52px] px-5 py-3.5 rounded-xl bg-[#991B1B] text-white text-sm font-bold hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 transition-colors flex items-center justify-center gap-2"
                    >
                      {isPreLaunchMode ? (
                        <span>Coming Soon – Official Launch in January 2027</span>
                      ) : submittingOrder ? (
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
                        'Sign in with your email and password to track your Bailen Food Hub orders.',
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
                    onClick={() => void handleDirectGoogleSignIn()}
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
                    store={
                      approvedStores.find(
                        (s) => s.storeId === (selectedOrder.storeId || FLAGSHIP_STORE_ID)
                      ) || null
                    }
                    flagshipCoords={{
                      lat: coverageSettings.flagshipStoreLat,
                      lng: coverageSettings.flagshipStoreLng,
                    }}
                    isPreLaunchMode={isPreLaunchMode}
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
                      const unifiedStage = resolveUnifiedOrderStage(order);
                      const canCustomerCancel = order.status === 'placed' && !isPreLaunchMode;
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
                                  {order.storeName ? `${order.storeName} · ` : ''}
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
                                {unifiedStage.label}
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
                  Message Bailen Food Hub
                </h1>
                <p className="text-sm text-zinc-500 max-w-md mx-auto">
                  Sign in with your email and password or Google account to chat privately with Bailen Food Hub about dishes, pricing, special offers, and your delivery orders.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Sign in to message Bailen Food Hub directly.',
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
                        'Create a customer account to chat with Bailen Food Hub.',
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
                    onClick={() => void handleDirectGoogleSignIn()}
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
                customerEmail={user.email || profile?.email || ''}
                customerPhotoUrl={profile?.photoURL || user.photoURL || ''}
                conversation={conversation}
                storeConversations={storeConversations}
                approvedStores={approvedStores}
                orders={orders}
                initialTarget={activeStoreChatTarget}
                onClearInitialTarget={() => setActiveStoreChatTarget(null)}
                onOpenStore={(storeId) => {
                  setActiveStorefrontId(storeId);
                  setActiveTab('menu');
                }}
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
                  Sign in with your email and password or Google account to view real-time order updates, admin replies, and exclusive Bailen Food Hub announcements.
                </p>
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      openCustomerSignIn(
                        'Sign in to view your order alerts and Bailen Food Hub promotions.',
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
                    onClick={() => void handleDirectGoogleSignIn()}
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
                  Sign in or create a Bailen Food Hub customer account for persistent sessions, saved delivery addresses, and instant order tracking.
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
                    onClick={() => void handleDirectGoogleSignIn()}
                    className="min-h-[48px] px-6 py-3 rounded-xl bg-[#141416] text-white text-sm font-semibold hover:bg-zinc-800 transition-colors"
                  >
                    Continue with Google
                  </button>
                </div>
                <div className="pt-4 border-t border-zinc-100 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => openStoreRegistrationModal('form')}
                    className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold text-amber-800 hover:text-[#991B1B] hover:bg-amber-50/70 transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <Store className="w-3.5 h-3.5" />
                    <span>Register Your Store</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowReadOnlyTermsModal(true)}
                    className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Terms &amp; Conditions</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowReadOnlyPrivacyModal(true)}
                    className="min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100 transition-colors inline-flex items-center justify-center gap-1.5"
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    <span>Privacy Policy</span>
                  </button>
                </div>
              </div>
            ) : (
              <>
                {/* Role Portals & Bailen Store Partner Access */}
                <section className="bg-[#141416] text-white rounded-2xl p-5 space-y-3">
                  <div className="flex items-center gap-2 text-xs text-amber-300 font-medium">
                    <Store className="w-4 h-4" />
                    <span>Bailen Marketplace &amp; Operations</span>
                  </div>
                  <div
                    className={
                      isRider || isAdmin
                        ? 'grid grid-cols-1 sm:grid-cols-2 gap-3'
                        : 'grid grid-cols-1 max-w-md mx-auto w-full'
                    }
                  >
                    {isApprovedSeller ? (
                      <button
                        type="button"
                        onClick={() => onSwitchPortal('seller')}
                        className="min-h-[48px] px-4 py-3 rounded-xl bg-emerald-600 text-white text-sm font-bold hover:bg-emerald-500 transition-colors flex items-center justify-between"
                      >
                        <span>Open Seller Dashboard</span>
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() =>
                          openStoreRegistrationModal(
                            sellerApplications.length > 0 ? 'tracking' : 'form'
                          )
                        }
                        className="min-h-[48px] px-4 py-3 rounded-xl bg-amber-500 text-zinc-950 text-sm font-bold hover:bg-amber-400 transition-colors flex items-center justify-between"
                      >
                        <span>
                          {sellerApplications.length > 0
                            ? 'Track Store Application'
                            : 'Register Your Store'}
                        </span>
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
                  </div>
                </section>

                {/* Safe Migration Card for Existing Legacy Phone-Only Accounts */}
                {isLegacyPhoneOnlyUser && (
                  <section className="bg-amber-50 border border-amber-200 rounded-2xl p-5 space-y-4">
                    <div className="space-y-1">
                      <h2 className="text-base font-bold text-amber-950 flex items-center gap-2">
                        <Lock className="w-4 h-4 text-[#991B1B]" />
                        <span>Add Email &amp; Password to Your Account</span>
                      </h2>
                      <p className="text-xs text-amber-900/90 leading-relaxed">
                        Bailen Food Hub now uses Email &amp; Password sign-in instead of SMS OTP. Link an email address and password below to keep all your existing orders, saved addresses, and messages intact.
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
                            'Email & Password sign-in is now linked to your existing Bailen Food Hub account.',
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
                          profile?.email ||
                          (user.phoneNumber
                            ? formatPhoneDisplay(user.phoneNumber)
                            : profile?.mobileNumber || 'Signed-in Customer')}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={signingOut}
                      onClick={() => void handleCustomerSignOut()}
                      className="min-h-[40px] px-3.5 py-2 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-700 hover:bg-zinc-50 disabled:opacity-60 flex items-center gap-1.5"
                    >
                      {signingOut ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <LogOut className="w-3.5 h-3.5" />
                      )}
                      <span>{signingOut ? 'Signing Out...' : 'Sign Out'}</span>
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

                  <AppVersionUpdateCard />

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
                                disabled={deletingAddressId === addr.id}
                                aria-label="Delete saved address"
                                onClick={() => void handleDeleteAddress(addr)}
                                className="min-w-[40px] min-h-[40px] rounded-lg text-zinc-500 hover:text-[#991B1B] hover:bg-red-50 disabled:opacity-50 flex items-center justify-center"
                              >
                                {deletingAddressId === addr.id ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Trash2 className="w-4 h-4" />
                                )}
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
                          title: 'Messages from Bailen Food Hub',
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

                {/* Legal & Privacy Policy Review */}
                <section className="bg-white border border-zinc-200 rounded-2xl p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-base font-bold text-zinc-900 flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#991B1B]" />
                        <span>Legal &amp; Privacy Policies</span>
                      </h2>
                      <p className="text-xs text-zinc-500 mt-0.5">
                        Bailen Food Hub Customer Terms &amp; Conditions (v
                        {CURRENT_CUSTOMER_TERMS_VERSION}) and RA 10173 Privacy Policy · Effective{' '}
                        {CURRENT_CUSTOMER_TERMS_EFFECTIVE_DATE}
                      </p>
                    </div>
                    {hasAcceptedCurrentCustomerLegal(customerLegalRecord) && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-semibold text-emerald-800">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Accepted v{CURRENT_CUSTOMER_TERMS_VERSION}</span>
                      </span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setShowReadOnlyTermsModal(true)}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs sm:text-sm font-semibold text-zinc-800 flex items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#991B1B]" />
                        <span>Customer Terms &amp; Conditions</span>
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowReadOnlyPrivacyModal(true)}
                      className="min-h-[44px] px-4 py-2.5 rounded-xl border border-zinc-200 bg-zinc-50 hover:bg-zinc-100 text-xs sm:text-sm font-semibold text-zinc-800 flex items-center justify-between gap-2"
                    >
                      <span className="inline-flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-[#991B1B]" />
                        <span>Privacy Policy (RA 10173)</span>
                      </span>
                      <ExternalLink className="w-3.5 h-3.5 text-zinc-400" />
                    </button>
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
              {unreadMessagesBadgeLabel && (
                <span
                  aria-label={`${unreadMessagesCount} unread message${unreadMessagesCount === 1 ? '' : 's'}`}
                  className="absolute -top-1.5 -right-2.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white ring-2 ring-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shadow-xs"
                >
                  {unreadMessagesBadgeLabel}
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
                    <span>Bailen Food Hub Promotion</span>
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
                    <span>Bailen Food Hub Announcement</span>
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
                      return (
                        <option key={barangayId} value={barangayName}>
                          {formatBailenBarangayDisplay(barangayName)}
                          {active
                            ? ' — Available for Delivery (Distance-based fee)'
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
                  if (area.isActive) {
                    return (
                      <p className="text-xs text-emerald-700 font-medium">
                        Available for Delivery · Brgy. {area.barangayName || area.barangay}: Fee calculated by actual road distance · Est. {area.estimatedTime}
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
                      Help your Bailen Food Hub rider find your exact gate or house entrance.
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
        onLegalAccepted={(acceptance) => {
          setCustomerLegalRecord(acceptance);
          setOptimisticLegalKey(acceptance.acceptanceId);
        }}
        onAuthenticated={({ isNewRegistration, legalAccepted }) => {
          if (legalAccepted) {
            setCustomerLegalRecord(legalAccepted);
            setOptimisticLegalKey(legalAccepted.acceptanceId);
          }
          if (
            shouldShowStaySignedInPrompt({
              isNewRegistration,
              isAdmin,
              isRider,
            })
          ) {
            setShowStaySignedInModal(true);
          }
        }}
        contextMessage={authModalContext}
      />

      {/* Blocking Legal Acceptance Gate for Existing Customers & New Google Sign-Ups Without Current Version Acceptance */}
      <CustomerTermsAcceptanceModal
        open={showCustomerLegalGate}
        mode="accept"
        title="Customer Terms and Conditions"
        subtitle="Please review and accept our Customer Terms and Conditions and Privacy Policy to continue using your Bailen Food Hub customer account."
        busy={savingLegalAcceptance}
        errorMessage={legalGateError}
        onOpenPrivacyPolicy={() => setShowReadOnlyPrivacyModal(true)}
        onAgreeAndContinue={async () => {
          if (!user?.uid || savingLegalAcceptance) return;
          setSavingLegalAcceptance(true);
          setLegalGateError(null);
          try {
            const saved = await saveCustomerLegalAcceptance({
              uid: user.uid,
              termsVersion: CURRENT_CUSTOMER_TERMS_VERSION,
              privacyPolicyVersion: CURRENT_CUSTOMER_PRIVACY_POLICY_VERSION,
              platform: detectLegalAcceptancePlatform(),
            });
            setCustomerLegalRecord(saved);
            setOptimisticLegalKey(saved.acceptanceId);
            showToast(
              'Agreement Recorded',
              'Thank you for accepting the Bailen Food Hub Customer Terms and Conditions and Privacy Policy.',
              'success'
            );
          } catch (err) {
            setLegalGateError(
              `Could not save your acceptance (${formatUserFriendlyError(err)}). Please try again.`
            );
          } finally {
            setSavingLegalAcceptance(false);
          }
        }}
        onDecline={async () => {
          await handleCustomerSignOut();
          setActiveTab('menu');
        }}
        secondaryEscapeLabel={isApprovedSeller ? 'Open Seller Dashboard Instead' : undefined}
        onSecondaryEscape={
          isApprovedSeller ? () => onSwitchPortal('seller') : undefined
        }
      />

      {/* Read-Only Terms & Conditions Modal (Account / Guest Review) */}
      <CustomerTermsAcceptanceModal
        open={showReadOnlyTermsModal && !showCustomerLegalGate}
        mode="readonly"
        title="Customer Terms and Conditions"
        onCloseReadOnly={() => setShowReadOnlyTermsModal(false)}
        onOpenPrivacyPolicy={() => setShowReadOnlyPrivacyModal(true)}
      />

      {/* Dedicated Privacy Policy Modal */}
      <CustomerPrivacyPolicyModal
        open={showReadOnlyPrivacyModal}
        closeLabel={
          showReadOnlyTermsModal || showCustomerLegalGate
            ? 'Back to Terms & Conditions'
            : 'Close'
        }
        onClose={() => setShowReadOnlyPrivacyModal(false)}
      />

      {/* Post-Registration "Save Login for Next Time?" Confirmation Modal */}
      <CustomerStaySignedInModal
        open={Boolean(
          user &&
            !isAdmin &&
            !isRider &&
            !showAuthModal &&
            !showCustomerLegalGate &&
            showStaySignedInModal
        )}
        onStaySignedIn={async () => {
          await setCustomerAuthPersistence('local');
          setShowStaySignedInModal(false);
          setActiveStorefrontId(null);
          setActiveTab('menu');
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
          showToast(
            'Stay Signed In Enabled',
            'You will stay signed in on this device across app restarts.',
            'success'
          );
        }}
        onSessionOnly={async () => {
          await setCustomerAuthPersistence('session');
          setShowStaySignedInModal(false);
          setActiveStorefrontId(null);
          setActiveTab('menu');
          if (typeof window !== 'undefined') {
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }}
      />

      {/* One-Time Post-Registration Customer Welcome Modal (synced via Firestore welcome_message_shown) */}
      <CustomerWelcomeModal
        open={Boolean(
          user &&
            profile &&
            profile.welcome_message_shown === false &&
            !isAdmin &&
            !isRider &&
            !showAuthModal &&
            !showCustomerLegalGate &&
            !showStaySignedInModal
        )}
        customerName={profile?.displayName || user?.displayName}
        onStartOrdering={async () => {
          await acknowledgeWelcomeMessage();
          setSelectedCategoryId(PERMANENT_ALL_CATEGORY_ID);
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

      {/* Bailen Store Owner Registration & Application Tracking Modal */}
      <StoreRegistrationModal
        open={storeRegModalOpen}
        initialView={storeRegInitialView}
        onClose={() => setStoreRegModalOpen(false)}
        onRequireAuth={() =>
          openCustomerSignIn(
            'Sign in or create a customer account to register your Bailen food store.',
            'login'
          )
        }
        onOpenSellerDashboard={() => onSwitchPortal('seller')}
      />

      {/* Bailen Delivery Rider Registration & Application Tracking Modal */}
      <RiderRegistrationModal
        open={riderRegModalOpen}
        initialView={riderRegInitialView}
        onClose={() => setRiderRegModalOpen(false)}
        onRequireAuth={() =>
          openCustomerSignIn(
            'Sign in or create an Email & Password / Google account to apply as a Bailen Food Hub rider.',
            'signup'
          )
        }
        onOpenRiderPortal={() => onSwitchPortal('rider')}
      />

      {/* Single-Store Cart Enforcement Confirmation Modal */}
      {pendingStoreSwitch && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl bg-white border border-zinc-200 p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div className="space-y-1">
                <h3 className="font-display text-lg font-bold text-zinc-900">
                  Start a New Delivery Bag?
                </h3>
                <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed">
                  Your bag currently has items from{' '}
                  <strong>{pendingStoreSwitch.currentStoreName}</strong>. Orders can only contain
                  dishes from one Bailen store at a time. Replace your bag with{' '}
                  <strong>{pendingStoreSwitch.nextStoreName}</strong>?
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPendingStoreSwitch(null)}
                className="px-4 py-2 rounded-xl border border-zinc-300 text-xs sm:text-sm font-semibold text-zinc-700 hover:bg-zinc-50"
              >
                Keep Current Bag
              </button>
              <button
                type="button"
                onClick={pendingStoreSwitch.onConfirm}
                className="px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold"
              >
                Switch Store &amp; Add
              </button>
            </div>
          </div>
        </div>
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
              You can cancel this order while it is still waiting for confirmation from Bailen Food Hub. Once confirmed by the kitchen, cancellation is no longer available.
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
  store = null,
  flagshipCoords = null,
  isPreLaunchMode = false,
  onBack,
  onRequestCancel,
  cancelling,
}: {
  order: Order;
  store?: MarketplaceStore | null;
  flagshipCoords?: { lat: number; lng: number } | null;
  isPreLaunchMode?: boolean;
  onBack: () => void;
  onRequestCancel: (order: Order) => void;
  cancelling: boolean;
}) {
  const currentMeta = ORDER_STATUS_META[order.status];
  const unifiedStage = resolveUnifiedOrderStage(order);
  const isCancelled = order.status === 'cancelled';
  const canCustomerCancel = order.status === 'placed' && !isPreLaunchMode;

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
              {unifiedStage.label}
            </p>
            {order.riderDeliveryStage && order.status !== 'cancelled' && (
              <p className="text-xs text-zinc-500 mt-0.5">
                {unifiedStage.pickupDeliveryStatusLabel}
              </p>
            )}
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
              {order.cancelReason || 'This order was cancelled by Bailen Food Hub.'}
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

        {/* Live Rider Milestone Timestamps */}
        {!isCancelled && (() => {
          const milestones = getRiderMilestoneTimestamps(order);
          const items = [
            { label: 'Arrived at Store', ms: milestones.arrivedAtStoreMs },
            { label: 'Picked Up', ms: milestones.pickedUpMs },
            { label: 'On the Way', ms: milestones.onTheWayMs },
            { label: 'Arrived Nearby', ms: milestones.arrivedAtCustomerMs },
            { label: 'Delivered', ms: milestones.deliveredMs },
          ].filter((m) => m.ms > 0);
          if (items.length === 0) return null;
          return (
            <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3.5 space-y-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-amber-900">
                Delivery Progress Timestamps
              </p>
              <div className="flex flex-wrap gap-2">
                {items.map((m) => (
                  <span
                    key={m.label}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-200 text-[11px] text-zinc-800"
                  >
                    <span className="font-semibold text-amber-900">{m.label}:</span>
                    <span className="font-mono-num text-zinc-700">{formatDateTime(m.ms)}</span>
                  </span>
                ))}
              </div>
            </div>
          );
        })()}

        {/* Cancel Order Action — visible ONLY while order is pending ('placed') and unconfirmed */}
        {canCustomerCancel && (
          <div className="bg-red-50/60 border border-red-200/80 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="text-sm font-semibold text-zinc-900">Need to cancel this order?</p>
              <p className="text-xs text-zinc-600">
                Available only while your order is still pending confirmation from Bailen Food Hub.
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

        {/* Assigned Rider Contact (shown inside hero when terminal; active orders display this inside LiveDeliveryTrackingMap) */}
        {(order.assignedRiderId || order.riderId) &&
          (order.status === 'delivered' || order.status === 'cancelled') && (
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

      {/* Grab-style Live Rider Tracking Map & Dynamic Route ETA (active orders) */}
      {order.status !== 'delivered' && order.status !== 'cancelled' && (
        <LiveDeliveryTrackingMap
          order={order}
          store={store}
          flagshipCoords={flagshipCoords}
          viewerRole="customer"
        />
      )}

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
