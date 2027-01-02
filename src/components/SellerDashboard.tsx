import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Bell,
  BookOpen,
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Edit3,
  Gavel,
  HelpCircle,
  Image as ImageIcon,
  Loader2,
  Lock,
  LogOut,
  MapPin,
  MessageSquare,
  MoreVertical,
  Package,
  Plus,
  Power,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Store,
  Tag,
  Trash2,
  TrendingUp,
  Upload,
  UtensilsCrossed,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isNativeBundledApp } from '../lib/api';
import { BAILEN_BARANGAYS, formatCompleteDeliveryAddress } from '../lib/bailen';
import { getRiderMilestoneTimestamps, ORDER_STATUS_META } from '../lib/catalog';
import {
  checkNativeNotificationPermission,
  markAlertSeen,
  registerDeviceForPush,
  showNativeDeviceNotification,
  subscribeToForegroundPush,
} from '../lib/fcm';
import {
  getDishDisplayCategoryName,
  isPermanentAllCategory,
  resolveDishCategory,
  resolveDishCategoryId,
  subscribeToLiveCategories,
} from '../lib/catalogSync';
import {
  markSellerNotificationRead,
  sellerDeleteProduct,
  sellerSaveProduct,
  sellerUpdateStoreProfile,
  subscribeToSellerNotifications,
  subscribeToStoreProducts,
  uploadMarketplaceImage,
} from '../lib/marketplace';
import {
  DEFAULT_MAIN_CATEGORIES,
  DEFAULT_SUBCATEGORIES,
  MAIN_CATEGORY_IDS,
  filterSubcategoriesByParent,
  getMainCategoryById,
  getSubcategoryById,
  getSubcategoryLabel,
  resolveStoreBusinessCategories,
  sellerRequestCategoryChange,
  subscribeToMainCategories,
  subscribeToSubcategories,
  validateSellerProductCategories,
} from '../lib/marketplaceCategories';
import {
  reconcileSellerFeaturedSubscriptions,
  subscribeToSellerFeaturedSubscriptions,
  syncFeaturedDishesForProductChange,
} from '../lib/featuredMenu';
import { ensureOrderNotification } from '../lib/messaging';
import { sellerUpdateOrderInFirestore, subscribeToSellerOrders } from '../lib/ordersSync';
import {
  computeTotalSellerUnreadCount,
  formatUnreadBadgeCount,
  subscribeToSellerConversations,
} from '../lib/storeMessaging';
import {
  getSellerAdminConversationId,
  markSellerAdminConversationRead,
  sendSellerMessageToAdmin,
  subscribeToSellerAdminConversation,
  subscribeToSellerAdminMessages,
} from '../lib/sellerAdminMessaging';
import { subscribeToUserSupportTickets } from '../lib/bailenAssistant';
import { resolveUnifiedOrderStage } from '../lib/riderWorkflow';
import { subscribeToStoreDispatches } from '../lib/dispatchService';
import {
  STORE_CATEGORIES,
  type AppPortal,
  type DeliveryDispatch,
  type MainProductCategory,
  type MainSubcategory,
  type MenuCategoryItem,
  type Order,
  type ProductCustomizationGroup,
  type SellerAdminConversation,
  type SellerAdminMessage,
  type SellerNotification,
  type SellerPackagingChecklistPayload,
  type SellerTermsVersion,
  type StoreConversation,
  type SupportTicket,
  type VendorProduct,
} from '../types';
import { DeliveryLocationPickerModal, type ConfirmedPinPayload } from './DeliveryMapPicker';
import { FoodImage } from './FoodImage';
import { PreLaunchAnnouncementBanner } from './PreLaunchAnnouncementBanner';
import { ProductCustomizationEditor } from './ProductCustomizationEditor';
import { SellerFeaturedMenuView } from './SellerFeaturedMenuView';
import { SellerGovernancePanel } from './SellerGovernancePanel';
import { SellerMessagesView } from './SellerMessagesView';
import { SellerPackagingChecklistModal } from './SellerPackagingChecklistModal';
import { SellerPromotionsPanel } from './SellerPromotionsPanel';
import { SellerTermsReacceptanceModal } from './SellerTermsReacceptanceModal';
import { SellerWalletView } from './SellerWalletView';
import { SellerOnboardingTutorial } from './SellerOnboardingTutorial';
import {
  DEFAULT_SELLER_TERMS_DOC,
  hasSellerAcceptedLatestTerms,
  subscribeToPublishedSellerTerms,
} from '../lib/sellerLegal';
import {
  SELLER_TUTORIAL_STEPS,
  completeSellerTutorial,
  getResumeStepIndex,
  saveSellerTutorialProgress,
  shouldAutoStartSellerTutorial,
  type SellerTutorialPhase,
  type SellerTutorialTabKey,
} from '../lib/sellerTutorial';
import {
  reserveSellerShippingPromoAtomic,
  reverseSellerShippingPromoAtomic,
} from '../lib/promoService';

interface SellerDashboardProps {
  onSwitchPortal: (portal: AppPortal) => void;
}

type SellerTab =
  | 'orders'
  | 'menu'
  | 'featured'
  | 'promotions'
  | 'wallet'
  | 'messages'
  | 'sales'
  | 'store'
  | 'governance'
  | 'inbox';
type OrderTabFilter = 'new' | 'active' | 'completed' | 'cancelled' | 'all';

function formatPeso(amount: number): string {
  return `₱${Number(amount || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function getOrderMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const t = Date.parse(value);
    return Number.isNaN(t) ? 0 : t;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis: () => number }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function formatDateTime(value: unknown): string {
  const ms = getOrderMs(value);
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function SellerDashboard({ onSwitchPortal }: SellerDashboardProps) {
  const {
    user,
    sellerStore,
    sellerApplications,
    sellerLoading,
    isApprovedSeller,
    isPreLaunchMode,
    signOut,
  } = useAuth();

  const [activeTab, setActiveTab] = useState<SellerTab>('orders');
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Store-scoped live data
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<VendorProduct[]>([]);
  const [officialCategories, setOfficialCategories] = useState<MenuCategoryItem[]>([]);
  const [mainCategories, setMainCategories] = useState<MainProductCategory[]>(DEFAULT_MAIN_CATEGORIES);
  const [notifications, setNotifications] = useState<SellerNotification[]>([]);
  const [storeConversations, setStoreConversations] = useState<StoreConversation[]>([]);
  const [sellerTickets, setSellerTickets] = useState<SupportTicket[]>([]);
  const [adminConversation, setAdminConversation] = useState<SellerAdminConversation | null>(null);
  const [adminChatMessages, setAdminChatMessages] = useState<SellerAdminMessage[]>([]);
  const [messagesChannelTab, setMessagesChannelTab] = useState<'customers' | 'admin'>('customers');
  const [adminChatDraft, setAdminChatDraft] = useState('');
  const [sendingAdminChat, setSendingAdminChat] = useState(false);
  const adminChatBottomRef = useRef<HTMLDivElement | null>(null);
  const [deepLinkConversationId, setDeepLinkConversationId] = useState<string | null>(null);
  const [deepLinkRenewFeaturedId, setDeepLinkRenewFeaturedId] = useState<string | null>(null);
  const [openWalletCashIn, setOpenWalletCashIn] = useState(false);
  const sellerNotifsInitializedRef = useRef(false);

  // Seller Onboarding Tutorial state
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialPhase, setTutorialPhase] = useState<SellerTutorialPhase>('welcome');
  const [tutorialStepIndex, setTutorialStepIndex] = useState(0);
  const [tutorialSkippedSession, setTutorialSkippedSession] = useState(false);
  const [savingTutorialCompletion, setSavingTutorialCompletion] = useState(false);
  const [helpMenuOpen, setHelpMenuOpen] = useState(false);
  const tutorialAutoEvaluatedStoreRef = useRef<string | null>(null);

  // Orders state
  const [orderFilter, setOrderFilter] = useState<OrderTabFilter>('new');
  const [busyOrderId, setBusyOrderId] = useState<string | null>(null);
  const [rejectOrderTarget, setRejectOrderTarget] = useState<Order | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [checklistOrderTarget, setChecklistOrderTarget] = useState<Order | null>(null);
  const [checklistSubmitting, setChecklistSubmitting] = useState(false);
  const [publishedSellerTerms, setPublishedSellerTerms] = useState<SellerTermsVersion>(
    DEFAULT_SELLER_TERMS_DOC
  );
  const [termsReacceptedSession, setTermsReacceptedSession] = useState(false);
  const [storeDispatches, setStoreDispatches] = useState<DeliveryDispatch[]>([]);
  const [dispatchNowTickMs, setDispatchNowTickMs] = useState(() => Date.now());

  useEffect(() => {
    const unsubTerms = subscribeToPublishedSellerTerms((doc) => {
      setPublishedSellerTerms(doc);
    });
    return () => unsubTerms();
  }, []);

  // Menu & Categories state
  const [togglingOpenStatus, setTogglingOpenStatus] = useState(false);
  const [markingNotifId, setMarkingNotifId] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProduct, setEditingProduct] = useState<VendorProduct | null>(null);
  const [prodName, setProdName] = useState('');
  const [prodCategory, setProdCategory] = useState('Bukhari');
  const [prodCategoryId, setProdCategoryId] = useState('');
  const [prodMainCategoryId, setProdMainCategoryId] = useState<string>(MAIN_CATEGORY_IDS.FOOD_RESTAURANT);
  const [subcategories, setSubcategories] = useState<MainSubcategory[]>(DEFAULT_SUBCATEGORIES);
  const [prodSubcategoryId, setProdSubcategoryId] = useState<string>('');
  const [prodDesc, setProdDesc] = useState('');
  const [prodPrice, setProdPrice] = useState('');
  const [prodServing, setProdServing] = useState('Good for 1');
  const [prodImageUrl, setProdImageUrl] = useState('');
  const [prodAvailable, setProdAvailable] = useState(true);
  const [prodFeatured, setProdFeatured] = useState(false);
  const [prodCustEnabled, setProdCustEnabled] = useState(false);
  const [prodCustGroups, setProdCustGroups] = useState<ProductCustomizationGroup[]>([]);
  const [uploadingProdPhoto, setUploadingProdPhoto] = useState(false);
  const [savingProduct, setSavingProduct] = useState(false);
  const [openMenuCardId, setOpenMenuCardId] = useState<string | null>(null);
  const [togglingProductId, setTogglingProductId] = useState<string | null>(null);
  const [deleteProductTarget, setDeleteProductTarget] = useState<VendorProduct | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);

  // Store Profile state
  const [storeName, setStoreName] = useState('');
  const [storeDesc, setStoreDesc] = useState('');
  const [storeCategory, setStoreCategory] = useState<string>(STORE_CATEGORIES[0]);
  const [storeSpecialties, setStoreSpecialties] = useState('');
  const [storeHours, setStoreHours] = useState('');
  const [storePhone, setStorePhone] = useState('');
  const [storePickupInstructions, setStorePickupInstructions] = useState('');
  const [storeBarangay, setStoreBarangay] = useState<string>(BAILEN_BARANGAYS[0]);
  const [storeStreet, setStoreStreet] = useState('');
  const [storeLogoUrl, setStoreLogoUrl] = useState('');
  const [storeCoverUrl, setStoreCoverUrl] = useState('');
  const [storeLat, setStoreLat] = useState<number | null>(null);
  const [storeLng, setStoreLng] = useState<number | null>(null);
  const [storeMapAddress, setStoreMapAddress] = useState('');
  const [storeTempClosure, setStoreTempClosure] = useState(false);
  const [storeTempReason, setStoreTempReason] = useState('');
  const [pinPickerOpen, setPinPickerOpen] = useState(false);
  const [uploadingStoreImg, setUploadingStoreImg] = useState<'logo' | 'cover' | null>(null);
  const [savingStore, setSavingStore] = useState(false);
  const [requestedCategories, setRequestedCategories] = useState<string[]>([]);
  const [categoryChangeReason, setCategoryChangeReason] = useState('');
  const [submittingCategoryRequest, setSubmittingCategoryRequest] = useState(false);
  const [categoryRequestOpen, setCategoryRequestOpen] = useState(false);

  const activeMainCategories = useMemo(
    () => mainCategories.filter((c) => c.isActive),
    [mainCategories]
  );

  // Sync store profile form whenever sellerStore loads/updates
  useEffect(() => {
    if (!sellerStore) return;
    setStoreName(sellerStore.name);
    setStoreDesc(sellerStore.description);
    setStoreCategory(sellerStore.category || STORE_CATEGORIES[0]);
    setStoreSpecialties(sellerStore.specialties);
    setStoreHours(sellerStore.operatingHours);
    setStorePhone(sellerStore.ownerPhone || '');
    setStorePickupInstructions(sellerStore.pickupInstructions || '');
    setStoreBarangay(sellerStore.barangay || BAILEN_BARANGAYS[0]);
    setStoreStreet(sellerStore.streetAddress);
    setStoreLogoUrl(sellerStore.logoUrl);
    setStoreCoverUrl(sellerStore.coverPhotoUrl);
    setStoreLat(sellerStore.latitude);
    setStoreLng(sellerStore.longitude);
    setStoreMapAddress(sellerStore.mapAddress);
    setStoreTempClosure(sellerStore.temporaryClosure);
    setStoreTempReason(sellerStore.temporaryClosureReason);
    const currentApproved = resolveStoreBusinessCategories(sellerStore);
    if (sellerStore.pendingCategoryRequest?.status === 'PENDING') {
      setRequestedCategories(sellerStore.pendingCategoryRequest.requestedCategories);
    } else {
      setRequestedCategories(currentApproved);
    }
  }, [sellerStore]);

  // Close open food card action menu on outside click or Escape
  useEffect(() => {
    if (!openMenuCardId) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-seller-dish-menu="true"]')) return;
      setOpenMenuCardId(null);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpenMenuCardId(null);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuCardId]);

  // Close Help/Tutorial header menu on outside click or Escape
  useEffect(() => {
    if (!helpMenuOpen) return;
    const handlePointerDown = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-seller-help-menu="true"]')) return;
      setHelpMenuOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setHelpMenuOpen(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [helpMenuOpen]);

  // Auto-open Seller Onboarding Tutorial strictly for newly approved stores that have not completed it
  useEffect(() => {
    if (!sellerStore || !isApprovedSeller) return;
    if (sellerStore.tutorialCompleted === true) {
      tutorialAutoEvaluatedStoreRef.current = sellerStore.storeId;
      return;
    }
    if (tutorialAutoEvaluatedStoreRef.current === sellerStore.storeId) return;
    tutorialAutoEvaluatedStoreRef.current = sellerStore.storeId;

    if (shouldAutoStartSellerTutorial(sellerStore, tutorialSkippedSession)) {
      setTutorialPhase('welcome');
      setTutorialStepIndex(getResumeStepIndex(sellerStore));
      setTutorialOpen(true);
    }
  }, [sellerStore, isApprovedSeller, tutorialSkippedSession]);

  const notify = useCallback((text: string, kind: 'ok' | 'err' = 'ok') => {
    setFeedback({ kind, text });
  }, []);

  const handleOpenManualTutorial = useCallback(() => {
    setHelpMenuOpen(false);
    setTutorialPhase('welcome');
    setTutorialStepIndex(
      sellerStore && sellerStore.tutorialCompleted !== true ? getResumeStepIndex(sellerStore) : 0
    );
    setTutorialOpen(true);
  }, [sellerStore]);

  const handleStartTutorialSteps = useCallback(() => {
    const startIndex =
      sellerStore && sellerStore.tutorialCompleted !== true ? getResumeStepIndex(sellerStore) : 0;
    const targetStep = SELLER_TUTORIAL_STEPS[startIndex];
    setTutorialStepIndex(startIndex);
    setActiveTab(targetStep.id);
    setTutorialPhase('tour');
    if (sellerStore) {
      void saveSellerTutorialProgress({
        store: sellerStore,
        lastStepNumber: targetStep.stepNumber,
      }).catch((err) => console.warn('[SellerTutorial] Failed to persist step progress:', err));
    }
  }, [sellerStore]);

  const handleSelectTutorialStep = useCallback(
    (nextIndex: number, tab: SellerTutorialTabKey) => {
      setTutorialStepIndex(nextIndex);
      setActiveTab(tab);
      setTutorialPhase('tour');
      if (sellerStore) {
        const stepNum = SELLER_TUTORIAL_STEPS[nextIndex]?.stepNumber ?? nextIndex + 1;
        void saveSellerTutorialProgress({
          store: sellerStore,
          lastStepNumber: stepNum,
        }).catch((err) => console.warn('[SellerTutorial] Failed to persist step progress:', err));
      }
    },
    [sellerStore]
  );

  const handleFinishTutorialSteps = useCallback(() => {
    setTutorialPhase('completed');
    if (sellerStore) {
      void saveSellerTutorialProgress({
        store: sellerStore,
        lastStepNumber: SELLER_TUTORIAL_STEPS.length,
      }).catch((err) => console.warn('[SellerTutorial] Failed to persist final step:', err));
    }
  }, [sellerStore]);

  const handleSkipTutorial = useCallback(() => {
    setTutorialOpen(false);
    setTutorialSkippedSession(true);
    if (sellerStore && sellerStore.tutorialCompleted !== true) {
      const currentStepNum =
        tutorialPhase === 'welcome'
          ? sellerStore.tutorialLastStep ?? 0
          : SELLER_TUTORIAL_STEPS[tutorialStepIndex]?.stepNumber ?? tutorialStepIndex + 1;
      void saveSellerTutorialProgress({
        store: sellerStore,
        lastStepNumber: currentStepNum,
      }).catch((err) => console.warn('[SellerTutorial] Failed to persist skip progress:', err));
    }
  }, [sellerStore, tutorialPhase, tutorialStepIndex]);

  const handleCompleteTutorial = useCallback(async () => {
    if (!sellerStore || savingTutorialCompletion) return;
    setSavingTutorialCompletion(true);
    try {
      await completeSellerTutorial(sellerStore);
      setTutorialOpen(false);
      setTutorialSkippedSession(true);
      setActiveTab('orders');
      notify('Seller Dashboard Tutorial completed! Your store is ready to manage.', 'ok');
    } catch (error) {
      notify(
        error instanceof Error
          ? error.message
          : 'Failed to save tutorial completion. Please try again.',
        'err'
      );
    } finally {
      setSavingTutorialCompletion(false);
    }
  }, [sellerStore, savingTutorialCompletion, notify]);

  // Subscribe strictly to THIS seller's own store collections + FCM push notifications
  useEffect(() => {
    if (!user || !sellerStore || !isApprovedSeller) return;
    sellerNotifsInitializedRef.current = false;

    const unsubOrders = subscribeToSellerOrders(user.uid, sellerStore.storeId, setOrders);
    const unsubStoreDispatches = subscribeToStoreDispatches(user.uid, setStoreDispatches);
    const unsubProducts = subscribeToStoreProducts(sellerStore.storeId, setProducts);
    const unsubCategories = subscribeToLiveCategories((cats) =>
      setOfficialCategories(cats.filter((c) => !isPermanentAllCategory(c)))
    );
    const unsubMainCategories = subscribeToMainCategories((cats) => {
      if (cats.length > 0) setMainCategories(cats);
    });
    const unsubSubcategories = subscribeToSubcategories(
      (subs) => {
        setSubcategories(subs);
      },
      { activeOnly: false }
    );
    const unsubConvs = subscribeToSellerConversations(
      user.uid,
      sellerStore.storeId,
      setStoreConversations
    );
    const unsubSellerTickets = subscribeToUserSupportTickets(
      user.uid,
      'seller',
      setSellerTickets
    );
    const adminConvId = getSellerAdminConversationId(sellerStore.storeId);
    const unsubAdminConv = subscribeToSellerAdminConversation(
      sellerStore.storeId,
      user.uid,
      setAdminConversation
    );
    const unsubAdminChatMsgs = subscribeToSellerAdminMessages(
      adminConvId,
      setAdminChatMessages
    );
    const unsubNotifs = subscribeToSellerNotifications(user.uid, (list) => {
      if (sellerNotifsInitializedRef.current) {
        for (const incoming of list) {
          if (!incoming.isRead && !markAlertSeen(`seller_notif_${incoming.notificationId}`)) {
            notify(`${incoming.title}: ${incoming.message}`, 'ok');
            if (
              incoming.type === 'new_order' ||
              incoming.type === 'order_status' ||
              incoming.type === 'customer_message' ||
              (incoming.type === 'seller_message' && incoming.senderRole === 'admin') ||
              incoming.type === 'featured_expiring_24h' ||
              incoming.type === 'featured_expiring_1h' ||
              incoming.type === 'featured_expired'
            ) {
              void showNativeDeviceNotification({
                title: incoming.title,
                body: incoming.message,
                notificationId: incoming.notificationId,
                actionTarget:
                  incoming.type === 'customer_message' || incoming.type === 'seller_message'
                    ? 'messages'
                    : 'seller',
                conversationId: incoming.conversationId || '',
                storeId: incoming.storeId || sellerStore.storeId,
                portal: 'seller',
              });
            }
          }
        }
      } else {
        for (const item of list) {
          markAlertSeen(`seller_notif_${item.notificationId}`);
        }
        sellerNotifsInitializedRef.current = true;
      }
      setNotifications(list);
    });

    // Background subscription reconciliation for automatic expiration & 24h/1h alerts
    const unsubFeaturedSubs = subscribeToSellerFeaturedSubscriptions(user.uid, (subs) => {
      if (subs.length > 0) {
        void reconcileSellerFeaturedSubscriptions({
          store: sellerStore,
          subscriptions: subs,
        });
      }
    });

    // Register seller device for real-time FCM push notifications
    const isNativeApk = isNativeBundledApp();
    void checkNativeNotificationPermission().then((perm) => {
      if (perm === 'granted' || (isNativeApk && perm === 'default')) {
        void registerDeviceForPush('seller');
      }
    });

    // Foreground push & deep-link tap navigation for seller chats / wallet / featured menu
    const unsubPush = subscribeToForegroundPush(
      (payload) => {
        notify(`${payload.title}: ${payload.body}`, 'ok');
      },
      ({ tab, conversationId }) => {
        if (tab === 'wallet') {
          setActiveTab('wallet');
        } else if (tab === 'featured') {
          setActiveTab('featured');
        } else if (tab === 'messages' || tab === 'seller_messages' || conversationId) {
          setActiveTab('messages');
          if (conversationId?.startsWith('conv_seller_')) {
            setMessagesChannelTab('admin');
          } else if (conversationId) {
            setMessagesChannelTab('customers');
            setDeepLinkConversationId(conversationId);
          }
        }
      }
    );

    return () => {
      unsubOrders();
      unsubStoreDispatches();
      unsubProducts();
      unsubCategories();
      unsubMainCategories();
      unsubSubcategories();
      unsubConvs();
      unsubSellerTickets();
      unsubAdminConv();
      unsubAdminChatMsgs();
      unsubNotifs();
      unsubFeaturedSubs();
      unsubPush();
    };
  }, [user, sellerStore, isApprovedSeller, notify]);

  useEffect(() => {
    if (storeDispatches.length === 0) return;
    const t = window.setInterval(() => setDispatchNowTickMs(Date.now()), 30000);
    return () => window.clearInterval(t);
  }, [storeDispatches.length]);

  // Mark Seller-Admin chat read when viewing Admin Support Chat
  useEffect(() => {
    if (
      activeTab !== 'messages' ||
      messagesChannelTab !== 'admin' ||
      !sellerStore?.storeId
    ) {
      return;
    }
    const convId = getSellerAdminConversationId(sellerStore.storeId);
    const hasUnread =
      (adminConversation?.unreadSellerCount || 0) > 0 ||
      adminChatMessages.some((m) => m.senderRole === 'admin' && m.readStatus !== 'read');
    if (hasUnread) {
      void markSellerAdminConversationRead({
        conversationId: convId,
        readerRole: 'seller',
        messages: adminChatMessages,
      });
    }
    adminChatBottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeTab, messagesChannelTab, sellerStore?.storeId, adminConversation?.unreadSellerCount, adminChatMessages]);

  // Honor URL deep-links (e.g. /seller?tab=messages&conversationId=... or /seller?tab=wallet)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const tab = params.get('tab');
    const conversationId = params.get('conversationId');
    if (tab === 'wallet') {
      setActiveTab('wallet');
      window.history.replaceState({}, '', window.location.pathname);
    } else if (tab === 'messages' || conversationId) {
      setActiveTab('messages');
      if (conversationId) setDeepLinkConversationId(conversationId);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Order counts & filtering
  const orderCounts = useMemo(() => {
    let placed = 0;
    let active = 0;
    let completed = 0;
    let cancelled = 0;
    for (const o of orders) {
      if (o.status === 'placed') placed += 1;
      else if (o.status === 'delivered') completed += 1;
      else if (o.status === 'cancelled') cancelled += 1;
      else active += 1;
    }
    return { placed, active, completed, cancelled };
  }, [orders]);

  const filteredOrders = useMemo(() => {
    return orders.filter((o) => {
      if (orderFilter === 'new') return o.status === 'placed';
      if (orderFilter === 'active') {
        return (
          o.status === 'confirmed' ||
          o.status === 'preparing' ||
          o.status === 'ready_for_delivery' ||
          o.status === 'rider_assigned' ||
          o.status === 'out_for_delivery'
        );
      }
      if (orderFilter === 'completed') return o.status === 'delivered';
      if (orderFilter === 'cancelled') return o.status === 'cancelled';
      return true;
    });
  }, [orders, orderFilter]);

  // Sales analytics (strictly computed from this store's own non-cancelled orders)
  const salesMetrics = useMemo(() => {
    const now = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const weekMs = now - 7 * 24 * 60 * 60 * 1000;
    const monthMs = now - 30 * 24 * 60 * 60 * 1000;

    let totalSales = 0;
    let dailySales = 0;
    let weeklySales = 0;
    let monthlySales = 0;
    let validOrdersCount = 0;
    let completedOrdersCount = 0;

    const productSalesMap = new Map<string, { name: string; qty: number; revenue: number }>();

    for (const o of orders) {
      if (o.status === 'cancelled') continue;
      validOrdersCount += 1;
      if (o.status === 'delivered') completedOrdersCount += 1;
      // Store earnings = food subtotal (delivery fee goes to delivery operations)
      const foodAmount = Number(o.subtotal || o.totalAmount || 0);
      const ms = getOrderMs(o.createdAt);
      totalSales += foodAmount;
      if (ms >= todayMs) dailySales += foodAmount;
      if (ms >= weekMs) weeklySales += foodAmount;
      if (ms >= monthMs) monthlySales += foodAmount;

      for (const item of o.items || []) {
        const key = item.menuItemId || item.name;
        const prev = productSalesMap.get(key) || { name: item.name, qty: 0, revenue: 0 };
        prev.qty += Number(item.quantity || 0);
        prev.revenue += Number(item.lineTotal || item.unitPrice * item.quantity || 0);
        productSalesMap.set(key, prev);
      }
    }

    const bestSellers = Array.from(productSalesMap.values())
      .sort((a, b) => b.qty - a.qty || b.revenue - a.revenue)
      .slice(0, 8);

    return {
      totalSales,
      dailySales,
      weeklySales,
      monthlySales,
      validOrdersCount,
      completedOrdersCount,
      bestSellers,
    };
  }, [orders]);

  const unreadSellerTicketCount = useMemo(
    () => sellerTickets.filter((t) => t.unreadByUser).length,
    [sellerTickets]
  );

  const unreadCustomerMessagesCount = useMemo(
    () => computeTotalSellerUnreadCount(storeConversations) + unreadSellerTicketCount,
    [storeConversations, unreadSellerTicketCount]
  );

  const unreadAdminChatCount = adminConversation?.unreadSellerCount || 0;

  const unreadStoreMessagesCount = unreadCustomerMessagesCount + unreadAdminChatCount;

  const unreadNotifsCount = useMemo(
    () => notifications.filter((n) => !n.isRead).length,
    [notifications]
  );

  const activeOfficialCategories = useMemo(() => {
    return officialCategories
      .filter((c) => c.isActive !== false && !isPermanentAllCategory(c))
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [officialCategories]);

  // === Strict Seller Access Guard ===
  if (sellerLoading) {
    return (
      <div className="min-h-screen bg-[#0D0D0F] text-zinc-100 flex items-center justify-center p-6">
        <div className="flex items-center gap-3 text-sm text-zinc-300">
          <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
          Loading Seller Dashboard...
        </div>
      </div>
    );
  }

  const isSuspendedStore = sellerStore?.approvalStatus === 'SUSPENDED';

  if (!user || !sellerStore || (!isApprovedSeller && !isSuspendedStore)) {
    const latestApp = sellerApplications[0] || null;
    const statusLabel = sellerStore?.approvalStatus || latestApp?.status || 'NOT REGISTERED';

    return (
      <div className="min-h-screen bg-[#0D0D0F] text-zinc-100 flex items-center justify-center p-4">
        <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#141416] p-6 sm:p-8 text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-[#991B1B]/20 border border-[#991B1B]/40 flex items-center justify-center">
            <Lock className="w-7 h-7 text-amber-400" />
          </div>
          <div className="space-y-2">
            <h1 className="font-serif text-2xl font-bold text-white">Seller Dashboard Locked</h1>
            <p className="text-xs font-semibold uppercase tracking-wider text-amber-400">
              Current Store Status: {statusLabel.replace('_', ' ')}
            </p>
            <p className="text-sm text-zinc-400 leading-relaxed">
              {!user
                ? 'Please sign in with your approved store owner account to access your private Seller Dashboard.'
                : statusLabel === 'PENDING' || statusLabel === 'DOCS_REQUESTED'
                ? 'Your store application is still under review by Bailen Food Hub Admin. You will be able to open your Seller Dashboard immediately after approval.'
                : statusLabel === 'INACTIVE' || statusLabel === 'REJECTED'
                ? 'Your store is currently inactive or not approved. Contact Bailen Food Hub Admin for assistance.'
                : 'Register your local Bailen food business from the Customer Portal and wait for Admin approval to unlock your Seller Dashboard.'}
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <button
              type="button"
              onClick={() => onSwitchPortal('customer')}
              className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back to Marketplace
            </button>
          </div>
        </div>
      </div>
    );
  }

  const requiresTermsReacceptance =
    !termsReacceptedSession &&
    !hasSellerAcceptedLatestTerms({
      store: sellerStore,
      acceptances: [],
      publishedTerms: publishedSellerTerms,
    });

  // === Handlers ===

  const handleOrderAction = async (
    order: Order,
    action: 'accept' | 'preparing' | 'ready' | 'reject',
    reason?: string,
    packagingChecklist?: SellerPackagingChecklistPayload
  ) => {
    if (isPreLaunchMode) {
      notify(
        'Order management is disabled during Pre-Launch Mode. Official Launch begins in January 2027.',
        'err'
      );
      return;
    }
    if (action === 'accept' && isSuspendedStore) {
      notify(
        'Suspended stores cannot accept new incoming orders. Your existing active orders, earnings, and Appeal tools remain accessible.',
        'err'
      );
      return;
    }
    if (action === 'accept' && requiresTermsReacceptance) {
      notify(
        'Please review and accept the updated Seller Terms and Conditions before accepting new orders.',
        'err'
      );
      return;
    }
    setBusyOrderId(order.id);
    setFeedback(null);
    let reservedShippingPromo = false;
    try {
      const hasSellerFreeShip =
        Number(order.sellerFundedShippingAmount || 0) > 0 &&
        order.shippingPromoStatus !== 'reserved' &&
        order.shippingPromoStatus !== 'settled';

      if (action === 'accept' && hasSellerFreeShip) {
        await reserveSellerShippingPromoAtomic({
          order,
          actorUid: user.uid,
        });
        reservedShippingPromo = true;
      }

      const res = await sellerUpdateOrderInFirestore({
        order,
        sellerUid: user.uid,
        storeName: sellerStore.name,
        action,
        cancelReason: reason,
        packagingChecklist,
        storeApprovalStatus: sellerStore.approvalStatus,
        requiresTermsReacceptance,
        storeMeta: {
          storeCategory: sellerStore.category || 'Marketplace Store',
          pickupBarangay: sellerStore.barangay || 'Bailen, Cavite',
        },
        shippingPromoStatus:
          action === 'accept' && hasSellerFreeShip
            ? 'reserved'
            : action === 'reject' && Number(order.sellerFundedShippingAmount || 0) > 0
              ? 'reversed'
              : undefined,
      });

      if (action === 'reject' && Number(order.sellerFundedShippingAmount || 0) > 0) {
        await reverseSellerShippingPromoAtomic({
          order,
          actorUid: user.uid,
          reason: reason || 'Rejected by store',
        });
      }

      void ensureOrderNotification(
        res.updatedOrder,
        res.updatedOrder.status,
        res.previousStatus
      );
      setRejectOrderTarget(null);
      setRejectReason('');
      notify(
        action === 'accept'
          ? reservedShippingPromo
            ? `Order ${order.orderNumber} accepted. Free shipping (${formatPeso(order.sellerFundedShippingAmount || 0)}) reserved from Earning Balance.`
            : `Order ${order.orderNumber} accepted.`
          : action === 'preparing'
          ? `Order ${order.orderNumber} moved to Preparing.`
          : action === 'ready'
          ? `Order ${order.orderNumber} checklist confirmed, marked Ready for Pickup, and published to Online Riders!`
          : `Order ${order.orderNumber} rejected.`
      );
    } catch (err) {
      if (reservedShippingPromo) {
        await reverseSellerShippingPromoAtomic({
          order,
          actorUid: user.uid,
          reason: 'Order acceptance rolled back',
        });
      }
      notify(err instanceof Error ? err.message : 'Unable to update order.', 'err');
    } finally {
      setBusyOrderId(null);
    }
  };

  const handleConfirmPackagingChecklist = async (
    order: Order,
    checklist: SellerPackagingChecklistPayload
  ) => {
    setChecklistSubmitting(true);
    try {
      await handleOrderAction(order, 'ready', undefined, checklist);
      setChecklistOrderTarget(null);
    } finally {
      setChecklistSubmitting(false);
    }
  };

  const handleToggleOpenQuick = async () => {
    if (isSuspendedStore) {
      notify(
        'Suspended stores cannot reopen for new orders until reinstated by Admin. Submit an appeal in Policy & Appeals.',
        'err'
      );
      return;
    }
    if (togglingOpenStatus) return;
    setTogglingOpenStatus(true);
    try {
      await sellerUpdateStoreProfile(sellerStore, { isOpen: !sellerStore.isOpen });
      notify(
        !sellerStore.isOpen
          ? `${sellerStore.name} is now OPEN and accepting Bailen orders.`
          : `${sellerStore.name} is now CLOSED.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to toggle store status.', 'err');
    } finally {
      setTogglingOpenStatus(false);
    }
  };

  const handleMarkNotificationRead = async (notificationId: string) => {
    if (markingNotifId === notificationId) return;
    setMarkingNotifId(notificationId);
    try {
      await markSellerNotificationRead(notificationId);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to mark notification as read.', 'err');
    } finally {
      setMarkingNotifId(null);
    }
  };

  const handleSellerSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await signOut();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to sign out.', 'err');
    } finally {
      setSigningOut(false);
    }
  };

  const activeSubcategoriesForModalMain = useMemo(
    () =>
      filterSubcategoriesByParent(subcategories, prodMainCategoryId, {
        activeOnly: true,
      }),
    [subcategories, prodMainCategoryId]
  );

  const openAddProduct = () => {
    const defaultCat = activeOfficialCategories[0] || null;
    const approvedStoreCats = resolveStoreBusinessCategories(sellerStore);
    const defaultMainCat =
      approvedStoreCats.find((id) => activeMainCategories.some((c) => c.categoryId === id)) ||
      activeMainCategories[0]?.categoryId ||
      MAIN_CATEGORY_IDS.FOOD_RESTAURANT;
    const firstActiveSub =
      filterSubcategoriesByParent(subcategories, defaultMainCat, { activeOnly: true })[0]
        ?.subcategoryId || '';
    setEditingProduct(null);
    setProdName('');
    setProdCategory(defaultCat ? defaultCat.name : 'Bukhari');
    setProdCategoryId(defaultCat ? defaultCat.id : '');
    setProdMainCategoryId(defaultMainCat);
    setProdSubcategoryId(firstActiveSub);
    setProdDesc('');
    setProdPrice('');
    setProdServing('Good for 1');
    setProdImageUrl('');
    setProdAvailable(true);
    setProdFeatured(false);
    setProdCustEnabled(false);
    setProdCustGroups([]);
    setProductModalOpen(true);
  };

  const openEditProduct = (product: VendorProduct) => {
    const matched = resolveDishCategory(product, activeOfficialCategories);
    const defaultCat = activeOfficialCategories[0] || null;
    const approvedStoreCats = resolveStoreBusinessCategories(sellerStore);
    const defaultMainCat =
      product.productCategoryId ||
      approvedStoreCats.find((id) => activeMainCategories.some((c) => c.categoryId === id)) ||
      activeMainCategories[0]?.categoryId ||
      MAIN_CATEGORY_IDS.FOOD_RESTAURANT;
    const existingSub = getSubcategoryById(subcategories, product.subcategoryId);
    const preservedSubId =
      existingSub && existingSub.parentCategoryId === defaultMainCat
        ? existingSub.subcategoryId
        : '';
    const firstActiveSub =
      filterSubcategoriesByParent(subcategories, defaultMainCat, { activeOnly: true })[0]
        ?.subcategoryId || '';
    setEditingProduct(product);
    setProdName(product.name);
    setProdCategory(matched ? matched.name : product.category || defaultCat?.name || 'Bukhari');
    setProdCategoryId(matched ? matched.id : product.categoryId || defaultCat?.id || '');
    setProdMainCategoryId(defaultMainCat);
    setProdSubcategoryId(preservedSubId || firstActiveSub);
    setProdDesc(product.description);
    setProdPrice(String(product.price));
    setProdServing(product.servingSize || 'Good for 1');
    setProdImageUrl(product.imageUrl || '');
    setProdAvailable(product.isAvailable);
    setProdFeatured(product.isFeatured);
    setProdCustEnabled(Boolean(product.customizationEnabled));
    setProdCustGroups(Array.isArray(product.customizationGroups) ? product.customizationGroups : []);
    setProductModalOpen(true);
  };

  const handleUploadProductPhoto = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingProdPhoto(true);
    try {
      const url = await uploadMarketplaceImage(file, 'product');
      setProdImageUrl(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Photo upload failed.', 'err');
    } finally {
      setUploadingProdPhoto(false);
    }
  };

  const handleSaveProductSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const categoryError = validateSellerProductCategories({
      mainCategoryId: prodMainCategoryId,
      subcategoryId: prodSubcategoryId,
      mainCategories,
      subcategories:
        activeSubcategoriesForModalMain.length > 0
          ? subcategories.filter((s) => s.parentCategoryId === prodMainCategoryId)
          : [],
    });
    if (categoryError) {
      notify(categoryError, 'err');
      return;
    }
    setSavingProduct(true);
    try {
      const matched = resolveDishCategory(
        { categoryId: prodCategoryId, category: prodCategory },
        activeOfficialCategories
      );
      const finalCategory = matched ? matched.name : prodCategory;
      const finalCategoryId = matched
        ? matched.id
        : prodCategoryId || resolveDishCategoryId({ category: finalCategory }, activeOfficialCategories);
      await sellerSaveProduct({
        store: sellerStore,
        existingId: editingProduct?.id,
        name: prodName,
        category: finalCategory,
        categoryId: finalCategoryId,
        productCategoryId: prodMainCategoryId,
        subcategoryId: prodSubcategoryId || undefined,
        description: prodDesc,
        price: Number(prodPrice),
        servingSize: prodServing,
        imageUrl: prodImageUrl,
        isAvailable: prodAvailable,
        isFeatured: prodFeatured,
        sortOrder: editingProduct?.sortOrder ?? (products.length + 1) * 10,
        customizationEnabled: prodCustEnabled,
        customizationGroups: prodCustGroups,
      });
      if (editingProduct?.id) {
        void syncFeaturedDishesForProductChange({
          sellerUid: user.uid,
          storeName: sellerStore.name,
          productId: editingProduct.id,
          updates: {
            name: prodName,
            category: finalCategory,
            categoryId: finalCategoryId,
            description: prodDesc,
            price: Number(prodPrice),
            servingSize: prodServing,
            imageUrl: prodImageUrl,
            isAvailable: prodAvailable,
          },
        });
      }
      setProductModalOpen(false);
      notify(editingProduct ? `Updated "${prodName}".` : `Added "${prodName}" to your store menu.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save product.', 'err');
    } finally {
      setSavingProduct(false);
    }
  };

  const handleQuickToggleProductAvailability = async (product: VendorProduct) => {
    if (togglingProductId === product.id) return;
    setTogglingProductId(product.id);
    setOpenMenuCardId(null);
    try {
      await sellerSaveProduct({
        store: sellerStore,
        existingId: product.id,
        name: product.name,
        category: product.category,
        categoryId: product.categoryId,
        productCategoryId: product.productCategoryId,
        subcategoryId: product.subcategoryId,
        description: product.description,
        price: product.price,
        servingSize: product.servingSize,
        imageUrl: product.imageUrl,
        isAvailable: !product.isAvailable,
        isFeatured: product.isFeatured,
        sortOrder: product.sortOrder,
        customizationEnabled: Boolean(product.customizationEnabled),
        customizationGroups: product.customizationGroups || [],
      });
      void syncFeaturedDishesForProductChange({
        sellerUid: user.uid,
        storeName: sellerStore.name,
        productId: product.id,
        updates: {
          isAvailable: !product.isAvailable,
        },
      });
      notify(
        !product.isAvailable
          ? `"${product.name}" marked Available.`
          : `"${product.name}" marked Sold Out / Unavailable.`
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to update availability.', 'err');
    } finally {
      setTogglingProductId(null);
    }
  };

  const handleConfirmDeleteProduct = async () => {
    if (!deleteProductTarget || deletingProduct) return;
    setDeletingProduct(true);
    try {
      const targetId = deleteProductTarget.id;
      const targetName = deleteProductTarget.name;
      await sellerDeleteProduct(targetId);
      void syncFeaturedDishesForProductChange({
        sellerUid: user.uid,
        productId: targetId,
        deleted: true,
      });
      setDeleteProductTarget(null);
      notify(`Deleted "${targetName}".`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete dish.', 'err');
    } finally {
      setDeletingProduct(false);
    }
  };

  const handleUploadStoreImage = async (
    e: ChangeEvent<HTMLInputElement>,
    kind: 'logo' | 'cover'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingStoreImg(kind);
    try {
      const url = await uploadMarketplaceImage(file, kind);
      if (kind === 'logo') setStoreLogoUrl(url);
      else setStoreCoverUrl(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Image upload failed.', 'err');
    } finally {
      setUploadingStoreImg(null);
    }
  };

  const handleSaveStoreProfile = async (e: FormEvent) => {
    e.preventDefault();
    setSavingStore(true);
    try {
      await sellerUpdateStoreProfile(sellerStore, {
        name: storeName,
        description: storeDesc,
        category: storeCategory,
        specialties: storeSpecialties,
        operatingHours: storeHours,
        ownerPhone: storePhone,
        pickupInstructions: storePickupInstructions,
        barangay: storeBarangay,
        streetAddress: storeStreet,
        logoUrl: storeLogoUrl,
        coverPhotoUrl: storeCoverUrl,
        latitude: storeLat,
        longitude: storeLng,
        mapAddress: storeMapAddress,
        temporaryClosure: storeTempClosure,
        temporaryClosureReason: storeTempClosure ? storeTempReason : '',
      });
      notify('Store profile updated and synced live to the Bailen Marketplace.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not update store profile.', 'err');
    } finally {
      setSavingStore(false);
    }
  };

  const handleConfirmStorePin = (payload: ConfirmedPinPayload) => {
    setStoreLat(payload.latitude);
    setStoreLng(payload.longitude);
    setStoreMapAddress(payload.mapAddress);
    setPinPickerOpen(false);
  };

  const toggleRequestedBusinessCategory = (categoryId: string) => {
    setRequestedCategories((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId]
    );
  };

  const handleSubmitCategoryChangeRequest = async () => {
    if (!sellerStore || submittingCategoryRequest) return;
    if (requestedCategories.length === 0) {
      notify('Select at least one business category for your request.', 'err');
      return;
    }
    setSubmittingCategoryRequest(true);
    try {
      await sellerRequestCategoryChange({
        store: sellerStore,
        requestedCategories,
        reason: categoryChangeReason,
      });
      setCategoryRequestOpen(false);
      setCategoryChangeReason('');
      notify('Category change request submitted for Admin review.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to submit category change request.', 'err');
    } finally {
      setSubmittingCategoryRequest(false);
    }
  };

  const storeLiveOpen = sellerStore.isOpen && !sellerStore.temporaryClosure;

  return (
    <div className="min-h-screen bg-[#0D0D0F] text-zinc-100 flex flex-col">
      {/* Header */}
      <header className="sticky top-0 z-30 border-b border-zinc-800/90 bg-[#141416]/95 backdrop-blur">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-900 shrink-0">
              <FoodImage
                src={sellerStore.logoUrl}
                alt={sellerStore.name}
                aspectClass="w-full h-full"
              />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-serif text-base sm:text-lg font-bold text-white truncate">
                  {sellerStore.name}
                </h1>
                <span
                  className={`hidden sm:inline-block px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${
                    storeLiveOpen
                      ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                      : 'bg-red-500/20 text-red-300 border border-red-500/40'
                  }`}
                >
                  {sellerStore.temporaryClosure
                    ? 'Temp Closed'
                    : sellerStore.isOpen
                    ? 'Open'
                    : 'Closed'}
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 truncate">
                Seller Dashboard · Brgy. {sellerStore.barangay}, Bailen
              </p>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-1">
            {(
              [
                ['orders', 'Orders', ShoppingBag, orderCounts.placed],
                ['menu', 'Food Menu', UtensilsCrossed, 0],
                ['featured', 'Featured Menu', Sparkles, 0],
                ['promotions', 'Promotions', Tag, 0],
                ['wallet', 'Wallet', Wallet, 0],
                ['messages', 'Messages', MessageSquare, unreadStoreMessagesCount],
                ['sales', 'Sales', BarChart3, 0],
                ['store', 'Store Profile', Store, 0],
                ['governance', 'Policy & Appeals', Gavel, Number(sellerStore.strikeCount || 0)],
                ['inbox', 'Alerts', Bell, unreadNotifsCount],
              ] as const
            ).map(([key, label, Icon, badge]) => (
              <button
                key={key}
                type="button"
                data-tutorial-target={`seller-tab-${key}`}
                onClick={() => setActiveTab(key)}
                className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors ${
                  activeTab === key
                    ? 'bg-[#991B1B] text-white'
                    : 'text-zinc-400 hover:text-white hover:bg-zinc-800/80'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{label}</span>
                {badge > 0 && (
                  <span
                    aria-label={
                      key === 'messages'
                        ? `${badge} unread customer message${badge === 1 ? '' : 's'}`
                        : undefined
                    }
                    className={`min-w-[18px] h-[18px] px-1 rounded-full font-mono-num text-[10px] font-bold leading-none flex items-center justify-center ${
                      key === 'messages'
                        ? activeTab === 'messages'
                          ? 'bg-red-600 text-white ring-1 ring-white/40 shadow-xs'
                          : 'bg-red-600 text-white shadow-xs'
                        : 'bg-amber-400 text-zinc-950'
                    }`}
                  >
                    {formatUnreadBadgeCount(badge)}
                  </span>
                )}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('messages')}
              aria-label={
                unreadStoreMessagesCount > 0
                  ? `Messages (${unreadStoreMessagesCount} unread)`
                  : 'Messages'
              }
              title="Customer Messages"
              className={`md:hidden relative p-2 rounded-xl border transition-colors flex items-center justify-center ${
                activeTab === 'messages'
                  ? 'bg-[#991B1B] border-[#991B1B] text-white'
                  : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-zinc-800'
              }`}
            >
              <MessageSquare className="w-4 h-4" />
              {unreadStoreMessagesCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white ring-2 ring-[#141416] font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shadow-xs">
                  {formatUnreadBadgeCount(unreadStoreMessagesCount)}
                </span>
              )}
            </button>

            <button
              type="button"
              disabled={togglingOpenStatus || isSuspendedStore}
              onClick={() => void handleToggleOpenQuick()}
              title={
                isSuspendedStore
                  ? 'Store suspended — opening blocked'
                  : 'Toggle Store Open / Closed'
              }
              className={`px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors disabled:opacity-50 ${
                sellerStore.isOpen && !isSuspendedStore
                  ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300 hover:bg-emerald-950'
                  : 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              {togglingOpenStatus ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Power className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {togglingOpenStatus ? 'Saving...' : sellerStore.isOpen ? 'Open' : 'Closed'}
              </span>
            </button>

            <div className="relative" data-seller-help-menu="true">
              <button
                type="button"
                onClick={() => setHelpMenuOpen((prev) => !prev)}
                aria-expanded={helpMenuOpen}
                aria-haspopup="menu"
                title="Help & Seller Tutorial"
                className={`px-2.5 sm:px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 border transition-colors ${
                  helpMenuOpen
                    ? 'bg-amber-500/15 border-amber-400/50 text-amber-300'
                    : 'bg-zinc-900 hover:bg-zinc-800 text-zinc-200 border-zinc-800'
                }`}
              >
                <HelpCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="hidden sm:inline">Help</span>
                {sellerStore.tutorialCompleted !== true && (
                  <span
                    aria-hidden="true"
                    className="w-2 h-2 rounded-full bg-amber-400 shrink-0"
                  />
                )}
              </button>

              {helpMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-2 w-60 rounded-2xl border border-zinc-800 bg-[#141416] shadow-2xl overflow-hidden z-50"
                >
                  <div className="px-3.5 py-2.5 border-b border-zinc-800 bg-zinc-950/70">
                    <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                      Seller Help &amp; Guide
                    </p>
                  </div>
                  <div className="p-1.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={handleOpenManualTutorial}
                      className="w-full px-3 py-2.5 rounded-xl hover:bg-zinc-800/80 text-left flex items-center justify-between gap-2 transition-colors"
                    >
                      <span className="flex items-center gap-2 text-xs font-semibold text-white">
                        <BookOpen className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Seller Tutorial</span>
                      </span>
                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
                          sellerStore.tutorialCompleted
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-400/15 text-amber-300'
                        }`}
                      >
                        {sellerStore.tutorialCompleted ? 'Replay' : '9 Steps'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onSwitchPortal('customer')}
              className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-100 flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Marketplace</span>
            </button>

            <button
              type="button"
              disabled={signingOut}
              onClick={() => void handleSellerSignOut()}
              aria-label="Sign out"
              className="p-2 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 text-zinc-400 hover:text-white border border-zinc-800"
            >
              {signingOut ? <Loader2 className="w-4 h-4 animate-spin" /> : <LogOut className="w-4 h-4" />}
            </button>
          </div>
        </div>

        {/* Mobile Tab Strip */}
        <div className="md:hidden border-t border-zinc-800/80 px-3 py-2 flex items-center gap-1.5 overflow-x-auto">
          {(
            [
              ['orders', 'Orders', ShoppingBag, orderCounts.placed],
              ['menu', 'Food Menu', UtensilsCrossed, 0],
              ['featured', 'Featured Menu', Sparkles, 0],
              ['promotions', 'Promotions', Tag, 0],
              ['messages', 'Messages', MessageSquare, unreadStoreMessagesCount],
              ['wallet', 'Wallet', Wallet, 0],
              ['sales', 'Sales', BarChart3, 0],
              ['store', 'Store Profile', Store, 0],
              ['governance', 'Policy & Appeals', Gavel, Number(sellerStore.strikeCount || 0)],
              ['inbox', 'Alerts', Bell, unreadNotifsCount],
            ] as const
          ).map(([key, label, Icon, badge]) => (
            <button
              key={key}
              type="button"
              data-tutorial-target={`seller-tab-${key}`}
              onClick={() => setActiveTab(key)}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 ${
                activeTab === key ? 'bg-[#991B1B] text-white' : 'bg-zinc-900 text-zinc-400'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{label}</span>
              {badge > 0 && (
                <span
                  aria-label={
                    key === 'messages'
                      ? `${badge} unread customer message${badge === 1 ? '' : 's'}`
                      : undefined
                  }
                  className={`min-w-[18px] h-[18px] px-1 rounded-full font-mono-num text-[10px] font-bold leading-none flex items-center justify-center ${
                    key === 'messages'
                      ? activeTab === 'messages'
                        ? 'bg-red-600 text-white ring-1 ring-white/40 shadow-xs'
                        : 'bg-red-600 text-white shadow-xs'
                      : 'bg-amber-400 text-zinc-950'
                  }`}
                >
                  {formatUnreadBadgeCount(badge)}
                </span>
              )}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 space-y-6">
        <PreLaunchAnnouncementBanner variant="seller" />
        {isSuspendedStore && (
          <div className="rounded-2xl border border-amber-500/45 bg-gradient-to-r from-amber-950/45 via-[#1B1410] to-[#141416] p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
              <div className="space-y-1 text-xs">
                <p className="text-sm font-bold text-amber-200">
                  Store Temporarily Suspended — Restricted Protection Mode
                </p>
                <p className="text-amber-100/90 leading-relaxed">
                  {sellerStore.suspensionReason ||
                    'Your store is temporarily restricted from appearing in the Customer Marketplace, accepting new orders, or purchasing promotions.'}{' '}
                  Your legitimate <strong>Earning Balance</strong>,{' '}
                  <strong>Top-Up records</strong>, <strong>order history</strong>, and{' '}
                  <strong>KYC-verified withdrawals</strong> remain protected.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab('governance')}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold"
              >
                View Strikes &amp; Submit Appeal
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('wallet')}
                className="px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-semibold border border-zinc-700"
              >
                Wallet &amp; Withdraw
              </button>
            </div>
          </div>
        )}
        {feedback && (
          <div
            className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 ${
              feedback.kind === 'ok'
                ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                : 'border-red-500/40 bg-red-950/40 text-red-200'
            }`}
          >
            <span>{feedback.text}</span>
            <button type="button" onClick={() => setFeedback(null)}>
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* ==================== 1. ORDERS TAB ==================== */}
        {activeTab === 'orders' && (
          <div className="space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-white">
                  Store Order Management
                </h2>
                <p className="text-xs text-zinc-400">
                  Live orders placed exclusively for {sellerStore.name}. Riders are dispatched by
                  Bailen Food Hub once you mark orders Ready for Pickup.
                </p>
              </div>
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    ['new', `New (${orderCounts.placed})`],
                    ['active', `In Progress (${orderCounts.active})`],
                    ['completed', `Completed (${orderCounts.completed})`],
                    ['cancelled', `Cancelled (${orderCounts.cancelled})`],
                    ['all', `All (${orders.length})`],
                  ] as [OrderTabFilter, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setOrderFilter(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors ${
                      orderFilter === key
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {filteredOrders.length === 0 ? (
              <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-12 text-center space-y-2">
                <ShoppingBag className="w-9 h-9 text-zinc-600 mx-auto" />
                <p className="text-sm font-medium text-zinc-300">No orders in this queue yet.</p>
                <p className="text-xs text-zinc-500">
                  Make sure your store is Open and your food menu items are marked Available.
                </p>
              </div>
            ) : (
              <div className="grid gap-4">
                {filteredOrders.map((order) => {
                  const unifiedStage = resolveUnifiedOrderStage(order);
                  const isBusy = busyOrderId === order.id;

                  return (
                    <div
                      key={order.id}
                      className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono-num text-sm font-bold text-white">
                              {order.orderNumber}
                            </span>
                            <span className="text-zinc-600">·</span>
                            <span className="text-xs font-semibold text-amber-400">
                              {unifiedStage.label}
                            </span>
                            <span className="text-zinc-600">·</span>
                            <span className="text-xs text-zinc-400">
                              {formatDateTime(order.createdAt)}
                            </span>
                          </div>
                          <p className="text-xs sm:text-sm text-zinc-200 mt-1">
                            {order.customerName || order.deliveryAddress.fullName} ·{' '}
                            <span className="font-mono-num text-zinc-400">
                              {order.customerPhone || order.deliveryAddress.mobileNumber}
                            </span>
                          </p>
                          <p className="text-xs text-zinc-400 mt-0.5">
                            Brgy. {order.barangay || order.deliveryAddress.barangay} ·{' '}
                            {formatCompleteDeliveryAddress(order.deliveryAddress)}
                          </p>
                        </div>

                        <div className="text-right">
                          <p className="text-xs text-zinc-400">Food Subtotal</p>
                          <p className="text-lg font-bold text-amber-300 tabular-nums">
                            {formatPeso(order.subtotal)}
                          </p>
                          <p className="text-[11px] text-zinc-500 tabular-nums">
                            Customer COD Total: {formatPeso(order.totalAmount)}
                          </p>
                        </div>
                      </div>

                      {/* Ordered Items */}
                      <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/70 divide-y divide-zinc-800/70">
                        {order.items.map((item, idx) => (
                          <div key={`${item.menuItemId}_${idx}`} className="px-3.5 py-2.5 flex justify-between gap-3 text-xs">
                            <div className="space-y-0.5">
                              <p className="font-semibold text-zinc-100">
                                {item.quantity}× {item.name}
                              </p>
                              {item.selectedOptions && item.selectedOptions.length > 0 && (
                                <p className="text-[11px] text-amber-300/90">
                                  {item.selectedOptions
                                    .map((opt) =>
                                      opt.quantity > 1
                                        ? `${opt.quantity}× ${opt.optionName}`
                                        : opt.optionName
                                    )
                                    .join(', ')}
                                </p>
                              )}
                              {item.specialInstructions && (
                                <p className="text-[11px] text-zinc-400 italic">
                                  Note: {item.specialInstructions}
                                </p>
                              )}
                            </div>
                            <span className="font-mono-num text-zinc-200 shrink-0">
                              {formatPeso(item.lineTotal || item.unitPrice * item.quantity)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {order.riderName && (
                        <div className="text-xs text-emerald-300 flex items-center gap-2">
                          <Package className="w-4 h-4" />
                          <span>
                            Assigned Rider: <strong>{order.riderName}</strong> ({order.riderPhone})
                          </span>
                        </div>
                      )}

                      {(() => {
                        const disp = storeDispatches.find((d) => d.orderId === order.id);
                        if (!disp && order.status !== 'ready_for_delivery') return null;
                        if (disp?.status === 'release_requested') {
                          return (
                            <div className="rounded-xl border border-amber-500/40 bg-amber-950/35 px-3 py-2 text-xs text-amber-200">
                              Rider Release Requested — Awaiting Admin Dispatch review
                            </div>
                          );
                        }
                        if (
                          (order.status === 'ready_for_delivery' && !order.riderId && !order.assignedRiderId) ||
                          disp?.status === 'available' ||
                          disp?.status === 'reopened'
                        ) {
                          const readyAt = disp?.readyAtMs || getOrderMs(order.readyForDeliveryAt) || dispatchNowTickMs;
                          const mins = Math.max(0, Math.floor((dispatchNowTickMs - readyAt) / 60000));
                          return (
                            <div className="rounded-xl border border-amber-500/35 bg-amber-950/30 px-3 py-2 text-xs text-amber-300 flex items-center justify-between gap-2 tabular-nums">
                              <span>Open Rider Dispatch · Broadcast to Online Riders</span>
                              <span className="font-bold">Waiting {mins}m</span>
                            </div>
                          );
                        }
                        return null;
                      })()}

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
                          <div className="flex flex-wrap gap-1.5">
                            {items.map((m) => (
                              <span
                                key={m.label}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-[11px] text-zinc-300"
                              >
                                <span className="font-semibold text-amber-300">{m.label}:</span>
                                <span className="font-mono-num text-zinc-100">{formatDateTime(m.ms)}</span>
                              </span>
                            ))}
                          </div>
                        );
                      })()}

                      {order.status === 'cancelled' && order.cancelReason && (
                        <p className="text-xs text-red-300">Reason: {order.cancelReason}</p>
                      )}

                      {/* Seller Workflow Buttons */}
                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        {order.status === 'placed' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode || isSuspendedStore || requiresTermsReacceptance}
                              onClick={() => void handleOrderAction(order, 'accept')}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              {isPreLaunchMode
                                ? 'Pre-Launch Locked'
                                : isSuspendedStore
                                ? 'Suspended (Blocked)'
                                : 'Accept Order'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => {
                                setRejectOrderTarget(order);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-300 text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              Reject Order
                            </button>
                          </>
                        )}

                        {order.status === 'confirmed' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => void handleOrderAction(order, 'preparing')}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <ChefHat className="w-3.5 h-3.5" />
                              {isPreLaunchMode ? 'Pre-Launch Locked' : 'Mark Preparing'}
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => setChecklistOrderTarget(order)}
                              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              <Package className="w-3.5 h-3.5" />
                              Ready for Pickup
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => {
                                setRejectOrderTarget(order);
                                setRejectReason('');
                              }}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-300 text-xs font-medium disabled:opacity-50 disabled:cursor-not-allowed"
                            >
                              Cancel
                            </button>
                          </>
                        )}

                        {order.status === 'preparing' && (
                          <button
                            type="button"
                            disabled={isBusy || isPreLaunchMode}
                            onClick={() => setChecklistOrderTarget(order)}
                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50 disabled:cursor-not-allowed"
                          >
                            {isBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Package className="w-3.5 h-3.5" />
                            )}
                            {isPreLaunchMode ? 'Pre-Launch Locked' : 'Mark Ready for Pickup'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== 2. FOOD MENU & CATEGORIES TAB ==================== */}
        {activeTab === 'menu' && (
          <div className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-white">
                  Food Menu &amp; Categories
                </h2>
                <p className="text-xs text-zinc-400">
                  Manage {sellerStore.name}&apos;s dishes, pricing, photos, availability, and
                  add-on options.
                </p>
              </div>
              <button
                type="button"
                onClick={openAddProduct}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold"
              >
                <Plus className="w-4 h-4" />
                Add Food Product
              </button>
            </div>

            {/* Official Menu Categories (Managed by Admin) */}
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Tag className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-semibold text-white">
                    Official Food Categories (Managed by Admin)
                  </h3>
                </div>
                <span className="inline-flex items-center gap-1.5 text-[11px] text-zinc-400">
                  <Lock className="w-3 h-3 text-amber-400" />
                  Select from Admin&apos;s approved categories when adding or editing dishes
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeOfficialCategories.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    No active food categories configured yet by the administrator.
                  </p>
                ) : (
                  activeOfficialCategories.map((cat) => (
                    <span
                      key={cat.id}
                      className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-zinc-200"
                    >
                      {cat.name}
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Products Grid */}
            {products.length === 0 ? (
              <div className="rounded-2xl border border-zinc-200 bg-white p-10 sm:p-12 text-center space-y-3 shadow-sm">
                <UtensilsCrossed className="w-9 h-9 text-[#991B1B]/70 mx-auto" />
                <p className="text-base font-bold text-zinc-900">Your menu is empty</p>
                <p className="text-xs sm:text-sm text-zinc-500 max-w-md mx-auto">
                  Add your first dish so Bailen customers can start ordering from {sellerStore.name}.
                </p>
                <button
                  type="button"
                  onClick={openAddProduct}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  Add First Food Product
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
                {products.map((product) => {
                  const isMenuOpen = openMenuCardId === product.id;
                  const isToggling = togglingProductId === product.id;
                  const activeCustomizationCount =
                    product.customizationEnabled && product.customizationGroups
                      ? product.customizationGroups.length
                      : 0;

                  return (
                    <article
                      key={product.id}
                      className={`min-w-0 relative bg-white border rounded-2xl shadow-sm flex flex-col transition-all duration-200 ${
                        !product.isAvailable
                          ? 'border-zinc-200/80'
                          : 'border-zinc-200/90 hover:-translate-y-0.5 hover:shadow-md'
                      }`}
                    >
                      {/* Square 1:1 Food Image Container */}
                      <div className="relative rounded-t-2xl overflow-hidden bg-zinc-100">
                        <button
                          type="button"
                          onClick={() => openEditProduct(product)}
                          className="relative block w-full text-left focus:outline-none group overflow-hidden"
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

                        {product.isFeatured && (
                          <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-amber-500 text-zinc-950 text-[10px] font-extrabold uppercase tracking-wide shadow-sm pointer-events-none">
                            Popular
                          </span>
                        )}

                        {/* Three-Dot Seller Controls Trigger */}
                        <div
                          data-seller-dish-menu="true"
                          className="absolute top-2 right-2 z-20"
                        >
                          <button
                            type="button"
                            aria-label={`Manage ${product.name}`}
                            aria-expanded={isMenuOpen}
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenMenuCardId(isMenuOpen ? null : product.id);
                            }}
                            className="w-8 h-8 sm:w-9 sm:h-9 rounded-xl bg-white/95 hover:bg-white text-zinc-800 border border-zinc-200/90 shadow-sm flex items-center justify-center transition-colors"
                          >
                            <MoreVertical className="w-4 h-4" />
                          </button>

                          {isMenuOpen && (
                            <div className="absolute right-0 mt-1.5 w-40 rounded-xl bg-white border border-zinc-200 shadow-lg py-1.5 z-30">
                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuCardId(null);
                                  openEditProduct(product);
                                }}
                                className="w-full px-3 py-2 text-left text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center gap-2 transition-colors"
                              >
                                <Edit3 className="w-3.5 h-3.5 text-zinc-500 shrink-0" />
                                <span>Edit Dish</span>
                              </button>

                              <button
                                type="button"
                                disabled={isToggling}
                                onClick={() => void handleQuickToggleProductAvailability(product)}
                                className="w-full px-3 py-2 text-left text-xs font-semibold text-zinc-800 hover:bg-zinc-50 flex items-center gap-2 transition-colors disabled:opacity-50"
                              >
                                {product.isAvailable ? (
                                  <>
                                    <XCircle className="w-3.5 h-3.5 text-[#991B1B] shrink-0" />
                                    <span className="text-[#991B1B]">Mark as Sold Out</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span className="text-emerald-700">Mark as Available</span>
                                  </>
                                )}
                              </button>

                              <div className="my-1 border-t border-zinc-100" />

                              <button
                                type="button"
                                onClick={() => {
                                  setOpenMenuCardId(null);
                                  setDeleteProductTarget(product);
                                }}
                                className="w-full px-3 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50 flex items-center gap-2 transition-colors"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Delete Dish</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Clean White Card Body */}
                      <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2.5 sm:gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={() => openEditProduct(product)}
                          className="space-y-1 text-left focus:outline-none group min-w-0"
                        >
                          <div className="flex items-center justify-between gap-1.5 text-[10px] sm:text-[11px] leading-tight">
                            <span className="font-semibold uppercase tracking-wide text-zinc-500 truncate">
                              {getDishDisplayCategoryName(product, officialCategories) ||
                                product.category}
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

                          <h3 className="text-[13px] sm:text-[15px] font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors leading-snug line-clamp-2">
                            {product.name}
                          </h3>

                          <p className="text-[11px] sm:text-xs text-zinc-500 leading-relaxed line-clamp-2">
                            {product.description}
                          </p>

                          {(product.servingSize || activeCustomizationCount > 0 || product.productCategoryId) && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px] sm:text-[11px] text-zinc-400">
                              {product.productCategoryId && (
                                <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-100 text-zinc-700 font-semibold truncate max-w-full">
                                  <span>
                                    {getMainCategoryById(mainCategories, product.productCategoryId)?.categoryIcon || '🏷️'}
                                  </span>
                                  <span className="truncate">
                                    {getMainCategoryById(mainCategories, product.productCategoryId)?.categoryName || product.productCategoryId}
                                    {getSubcategoryLabel(subcategories, product.subcategoryId)
                                      ? ` · ${getSubcategoryLabel(subcategories, product.subcategoryId)}`
                                      : ''}
                                  </span>
                                </span>
                              )}
                              {product.servingSize && (
                                <span className="truncate max-w-full">{product.servingSize}</span>
                              )}
                              {product.servingSize && activeCustomizationCount > 0 && (
                                <span aria-hidden="true">·</span>
                              )}
                              {activeCustomizationCount > 0 && (
                                <span className="text-amber-700 font-semibold truncate">
                                  Add-ons ({activeCustomizationCount})
                                </span>
                              )}
                            </div>
                          )}
                        </button>

                        {/* Price & Seller Quick Controls Footer */}
                        <div className="pt-2.5 border-t border-zinc-100 flex flex-col gap-2 min-w-0">
                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <span className="font-mono-num text-sm sm:text-base font-bold text-zinc-900 tabular-nums truncate">
                              {formatPeso(product.price)}
                            </span>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openEditProduct(product)}
                                title="Edit Dish"
                                aria-label={`Edit ${product.name}`}
                                className="h-7 px-2 rounded-lg bg-zinc-100 hover:bg-zinc-200 text-zinc-700 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                              >
                                <Edit3 className="w-3 h-3 shrink-0" />
                                <span className="hidden sm:inline">Edit</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setDeleteProductTarget(product)}
                                title="Delete Dish"
                                aria-label={`Delete ${product.name}`}
                                className="h-7 w-7 rounded-lg bg-red-50 hover:bg-red-100 text-[#991B1B] inline-flex items-center justify-center transition-colors"
                              >
                                <Trash2 className="w-3 h-3 shrink-0" />
                              </button>
                            </div>
                          </div>

                          <button
                            type="button"
                            disabled={isToggling}
                            onClick={() => void handleQuickToggleProductAvailability(product)}
                            className={`w-full min-h-[36px] sm:min-h-[38px] px-2.5 py-1.5 rounded-xl text-[11px] sm:text-xs font-semibold transition-colors flex items-center justify-center gap-1.5 disabled:opacity-60 ${
                              product.isAvailable
                                ? 'bg-red-50 hover:bg-[#991B1B] text-[#991B1B] hover:text-white border border-[#991B1B]/25'
                                : 'bg-[#991B1B] hover:bg-[#7F1D1D] text-white'
                            }`}
                          >
                            {isToggling ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                            ) : product.isAvailable ? (
                              <XCircle className="w-3.5 h-3.5 shrink-0" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="truncate">
                              {product.isAvailable ? 'Mark Sold Out' : 'Mark Available'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* ==================== 2B. FEATURED MENU MANAGEMENT TAB ==================== */}
        {activeTab === 'featured' && (
          <SellerFeaturedMenuView
            sellerUid={user.uid}
            sellerName={user.displayName || sellerStore.ownerName || sellerStore.name}
            store={sellerStore}
            products={products}
            onNotify={notify}
            onOpenWallet={() => setActiveTab('wallet')}
            onOpenCashIn={() => {
              setOpenWalletCashIn(true);
              setActiveTab('wallet');
            }}
            initialRenewFeaturedId={deepLinkRenewFeaturedId}
            onConsumeRenewDeepLink={() => setDeepLinkRenewFeaturedId(null)}
          />
        )}

        {/* ==================== 2C. PROMOTIONS & DISCOUNTS TAB ==================== */}
        {activeTab === 'promotions' && (
          <SellerPromotionsPanel
            sellerUid={user.uid}
            store={sellerStore}
            products={products}
            onNotify={(title, message, type) =>
              notify(`${title}: ${message}`, type === 'error' ? 'err' : 'ok')
            }
          />
        )}

        {/* ==================== 3. SALES DASHBOARD TAB ==================== */}
        {activeTab === 'sales' && (
          <div className="space-y-6">
            <div>
              <h2 className="font-serif text-xl sm:text-2xl font-bold text-white">
                Sales &amp; Performance Dashboard
              </h2>
              <p className="text-xs text-zinc-400">
                Real-time food revenue and best-selling dish analytics exclusively for{' '}
                {sellerStore.name}.
              </p>
            </div>

            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="rounded-xl border border-zinc-800 bg-[#141416] p-4">
                <span className="text-xs text-zinc-400">Daily Sales (Today)</span>
                <p className="mt-2 text-xl font-bold text-emerald-300 tabular-nums">
                  {formatPeso(salesMetrics.dailySales)}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#141416] p-4">
                <span className="text-xs text-zinc-400">Weekly Sales (7d)</span>
                <p className="mt-2 text-xl font-bold text-white tabular-nums">
                  {formatPeso(salesMetrics.weeklySales)}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#141416] p-4">
                <span className="text-xs text-zinc-400">Monthly Sales (30d)</span>
                <p className="mt-2 text-xl font-bold text-white tabular-nums">
                  {formatPeso(salesMetrics.monthlySales)}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#141416] p-4">
                <span className="text-xs text-zinc-400">Total Sales</span>
                <p className="mt-2 text-xl font-bold text-amber-300 tabular-nums">
                  {formatPeso(salesMetrics.totalSales)}
                </p>
              </div>
              <div className="rounded-xl border border-zinc-800 bg-[#141416] p-4 col-span-2 lg:col-span-1">
                <span className="text-xs text-zinc-400">Total Orders</span>
                <p className="mt-2 text-xl font-bold text-white tabular-nums">
                  {salesMetrics.validOrdersCount}{' '}
                  <span className="text-xs font-normal text-zinc-400">
                    ({salesMetrics.completedOrdersCount} delivered)
                  </span>
                </p>
              </div>
            </div>

            <div className="grid lg:grid-cols-12 gap-5">
              {/* Best-Selling Products */}
              <div className="lg:col-span-5 rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-amber-400" />
                  <h3 className="text-sm font-bold text-white">Best-Selling Products</h3>
                </div>
                {salesMetrics.bestSellers.length === 0 ? (
                  <p className="text-xs text-zinc-500">
                    Sales rankings will populate automatically as customers order your dishes.
                  </p>
                ) : (
                  <div className="divide-y divide-zinc-800/80">
                    {salesMetrics.bestSellers.map((item, index) => (
                      <div key={item.name} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span className="w-5 h-5 rounded-md bg-zinc-800 text-amber-300 font-mono-num font-bold flex items-center justify-center shrink-0">
                            {index + 1}
                          </span>
                          <span className="text-zinc-100 font-medium truncate">{item.name}</span>
                        </div>
                        <div className="text-right shrink-0 tabular-nums">
                          <span className="text-amber-300 font-semibold block">
                            {formatPeso(item.revenue)}
                          </span>
                          <span className="text-[11px] text-zinc-400">{item.qty} sold</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Order History */}
              <div className="lg:col-span-7 rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 overflow-hidden">
                <h3 className="text-sm font-bold text-white">Recent Order History</h3>
                {orders.length === 0 ? (
                  <p className="text-xs text-zinc-500">No store orders recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-zinc-800 text-zinc-400">
                          <th className="pb-2 font-medium">Order</th>
                          <th className="pb-2 font-medium">Customer</th>
                          <th className="pb-2 font-medium">Status</th>
                          <th className="pb-2 font-medium text-right">Food Sales</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-800/70">
                        {orders.slice(0, 20).map((ord) => (
                          <tr key={ord.id}>
                            <td className="py-2.5 font-mono-num text-zinc-200">
                              {ord.orderNumber}
                              <span className="block text-[10px] text-zinc-500">
                                {formatDateTime(ord.createdAt)}
                              </span>
                            </td>
                            <td className="py-2.5 text-zinc-300">{ord.customerName}</td>
                            <td className="py-2.5 text-amber-300">
                              {ORDER_STATUS_META[ord.status].label}
                            </td>
                            <td className="py-2.5 text-right font-mono-num font-semibold text-white">
                              {formatPeso(ord.subtotal)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* ==================== 4. STORE PROFILE TAB ==================== */}
        {activeTab === 'store' && (
          <div className="space-y-6 max-w-4xl">
            <form onSubmit={handleSaveStoreProfile} className="space-y-6">
              <div>
                <h2 className="font-serif text-xl sm:text-2xl font-bold text-white">
                  Storefront Settings &amp; Availability
                </h2>
                <p className="text-xs text-zinc-400">
                  Keep your store details, operating hours, Bailen GPS pin, and open/closed status up
                  to date.
                </p>
              </div>

              {/* Seller Help & Tutorial Card */}
              <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 flex flex-wrap items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 text-amber-300 flex items-center justify-center shrink-0">
                    <BookOpen className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-bold text-white">Seller Dashboard Tutorial</h3>
                      <span
                        className={`text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md ${
                          sellerStore.tutorialCompleted
                            ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                            : 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                        }`}
                      >
                        {sellerStore.tutorialCompleted ? 'Completed' : 'Pending'}
                      </span>
                    </div>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Review the interactive 9-step walkthrough of Orders, Menu, Featured Dishes,
                      Promotions, Messages, Wallet, Sales, Store Profile, and Alerts anytime.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOpenManualTutorial}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white border border-zinc-700 transition-colors"
                >
                  <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>Seller Tutorial</span>
                </button>
              </div>

              {/* Temporary Closure Notice Card */}
              <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Temporary Closure Mode</h3>
                    <p className="text-xs text-zinc-400">
                      Pause incoming orders temporarily (e.g., holiday break or restocking) with a
                      custom notice on your storefront.
                    </p>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer text-xs font-semibold">
                    <input
                      type="checkbox"
                      checked={storeTempClosure}
                      onChange={(e) => setStoreTempClosure(e.target.checked)}
                      className="w-4 h-4 accent-[#991B1B]"
                    />
                    <span>{storeTempClosure ? 'Temporarily Closed' : 'Normal Schedule'}</span>
                  </label>
                </div>

                {storeTempClosure && (
                  <input
                    type="text"
                    maxLength={200}
                    value={storeTempReason}
                    onChange={(e) => setStoreTempReason(e.target.value)}
                    placeholder="e.g., Closed today for ingredients restocking. Back tomorrow at 8 AM!"
                    className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-amber-500/40 text-sm text-white"
                  />
                )}
              </div>

              {/* Store Branding & Info */}
              <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-300">Store Logo</label>
                    <div className="h-32 rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
                      <FoodImage src={storeLogoUrl} alt="Logo" aspectClass="w-full h-full" />
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-white cursor-pointer">
                      {uploadingStoreImg === 'logo' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      Replace Logo
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleUploadStoreImage(e, 'logo')}
                      />
                    </label>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-medium text-zinc-300">
                      Store Cover Photo
                    </label>
                    <div className="h-32 rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
                      <FoodImage src={storeCoverUrl} alt="Cover" aspectClass="w-full h-full" />
                    </div>
                    <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-medium text-white cursor-pointer">
                      {uploadingStoreImg === 'cover' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      Replace Cover
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleUploadStoreImage(e, 'cover')}
                      />
                    </label>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">Store Name</label>
                    <input
                      type="text"
                      required
                      maxLength={100}
                      value={storeName}
                      onChange={(e) => setStoreName(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">Category</label>
                    <select
                      value={storeCategory}
                      onChange={(e) => setStoreCategory(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    >
                      {STORE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Description
                    </label>
                    <textarea
                      rows={3}
                      required
                      maxLength={400}
                      value={storeDesc}
                      onChange={(e) => setStoreDesc(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white resize-none"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Operating Hours
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={storeHours}
                      onChange={(e) => setStoreHours(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Specialties
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={240}
                      value={storeSpecialties}
                      onChange={(e) => setStoreSpecialties(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Bailen Barangay
                    </label>
                    <select
                      value={storeBarangay}
                      onChange={(e) => setStoreBarangay(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    >
                      {BAILEN_BARANGAYS.map((b) => (
                        <option key={b} value={b}>
                          Brgy. {b}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Street Address
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={160}
                      value={storeStreet}
                      onChange={(e) => setStoreStreet(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Seller Contact Number (Shown to Assigned Rider)
                    </label>
                    <input
                      type="tel"
                      maxLength={30}
                      value={storePhone}
                      onChange={(e) => setStorePhone(e.target.value)}
                      placeholder="e.g., 0917 123 4567"
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white font-mono-num"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Rider Pickup Instructions
                    </label>
                    <textarea
                      rows={2}
                      maxLength={240}
                      value={storePickupInstructions}
                      onChange={(e) => setStorePickupInstructions(e.target.value)}
                      placeholder="e.g., Park by the side gate, show Order ID at the pickup window, call if gate is closed."
                      className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white resize-none"
                    />
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5">
                    <div className="flex items-center gap-2 text-xs text-zinc-300">
                      <MapPin className="w-4 h-4 text-amber-400" />
                      {storeLat !== null && storeLng !== null
                        ? `GPS Pin: ${storeLat.toFixed(5)}, ${storeLng.toFixed(5)}`
                        : 'No GPS pin set yet'}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPinPickerOpen(true)}
                      className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white"
                    >
                      Update Map Pin
                    </button>
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <button
                    type="submit"
                    disabled={savingStore || uploadingStoreImg !== null}
                    className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold disabled:opacity-60"
                  >
                    {savingStore && <Loader2 className="w-4 h-4 animate-spin" />}
                    Save Store Profile
                  </button>
                </div>
              </div>
            </form>

            {/* Business Categories & Admin-Approval Change Request Card */}
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <Tag className="w-4 h-4 text-amber-400" />
                    Marketplace Business Categories
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Approved homepage categories where your store appears. Adding or removing
                    store categories requires Admin approval.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setCategoryRequestOpen((prev) => !prev)}
                  className="px-3.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-amber-300 border border-zinc-700 transition-colors"
                >
                  {categoryRequestOpen ? 'Hide Request Editor' : 'Request Category Change'}
                </button>
              </div>

              {/* Approved Categories Badges */}
              <div className="flex flex-wrap gap-2">
                {resolveStoreBusinessCategories(sellerStore).map((catId) => {
                  const cat = getMainCategoryById(mainCategories, catId);
                  return (
                    <span
                      key={catId}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-950 border border-zinc-700 text-xs font-semibold text-zinc-100"
                    >
                      <span>{cat?.categoryIcon || '🏷️'}</span>
                      <span>{cat?.categoryName || catId}</span>
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    </span>
                  );
                })}
              </div>

              {/* Pending / Rejected Request Status Banner */}
              {sellerStore.pendingCategoryRequest?.status === 'PENDING' && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-3.5 text-xs space-y-1.5">
                  <p className="font-bold text-amber-200 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Category Change Request Pending Admin Review
                  </p>
                  <p className="text-amber-100/80">
                    Requested:{' '}
                    {sellerStore.pendingCategoryRequest.requestedCategories
                      .map((id) => getMainCategoryById(mainCategories, id)?.categoryName || id)
                      .join(', ')}
                  </p>
                </div>
              )}

              {sellerStore.pendingCategoryRequest?.status === 'REJECTED' && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/25 p-3.5 text-xs space-y-1">
                  <p className="font-bold text-red-200">
                    Previous Category Request Not Approved
                  </p>
                  {sellerStore.pendingCategoryRequest.rejectionReason && (
                    <p className="text-red-100/80">
                      Reason: {sellerStore.pendingCategoryRequest.rejectionReason}
                    </p>
                  )}
                </div>
              )}

              {categoryRequestOpen && (
                <div className="pt-2 border-t border-zinc-800 space-y-3">
                  <p className="text-xs font-semibold text-zinc-200">
                    Select categories you want your store approved for:
                  </p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {activeMainCategories.map((cat) => {
                      const checked = requestedCategories.includes(cat.categoryId);
                      return (
                        <button
                          key={cat.categoryId}
                          type="button"
                          onClick={() => toggleRequestedBusinessCategory(cat.categoryId)}
                          className={`flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors ${
                            checked
                              ? 'border-amber-400 bg-amber-500/15 text-white'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-300 hover:border-zinc-700'
                          }`}
                        >
                          <span className="flex items-center gap-2 text-xs font-semibold min-w-0 truncate">
                            <span>{cat.categoryIcon}</span>
                            <span className="truncate">{cat.categoryName}</span>
                          </span>
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-amber-400 border-amber-400 text-zinc-950'
                                : 'border-zinc-700 bg-zinc-900 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-zinc-300 mb-1">
                      Note / Reason for Admin (Optional)
                    </label>
                    <input
                      type="text"
                      maxLength={240}
                      value={categoryChangeReason}
                      onChange={(e) => setCategoryChangeReason(e.target.value)}
                      placeholder="e.g., Added fresh seafood section to our store"
                      className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white"
                    />
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setCategoryRequestOpen(false)}
                      className="px-3.5 py-2 rounded-xl border border-zinc-700 text-xs font-medium text-zinc-300 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={submittingCategoryRequest || requestedCategories.length === 0}
                      onClick={() => void handleSubmitCategoryChangeRequest()}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {submittingCategoryRequest && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      Submit Category Change Request
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ==================== 5. DEDICATED SELLER MESSAGES TAB ==================== */}
        {activeTab === 'messages' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="inline-flex rounded-xl border border-zinc-800 bg-[#141416] p-1">
                <button
                  type="button"
                  onClick={() => setMessagesChannelTab('customers')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                    messagesChannelTab === 'customers'
                      ? 'bg-[#991B1B] text-white'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  <span>Customer Messages</span>
                  {unreadCustomerMessagesCount > 0 && (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-400 text-zinc-950 font-mono-num text-[10px] font-bold flex items-center justify-center">
                      {formatUnreadBadgeCount(unreadCustomerMessagesCount)}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setMessagesChannelTab('admin')}
                  className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-2 transition-colors ${
                    messagesChannelTab === 'admin'
                      ? 'bg-amber-500 text-zinc-950'
                      : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Admin Support Chat</span>
                  {unreadAdminChatCount > 0 && (
                    <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono-num text-[10px] font-bold flex items-center justify-center">
                      {formatUnreadBadgeCount(unreadAdminChatCount)}
                    </span>
                  )}
                </button>
              </div>
              <p className="text-xs text-zinc-400">
                {messagesChannelTab === 'admin'
                  ? 'Message Bailen Food Hub Admin directly about payouts, cash-ins, or store support.'
                  : 'Respond directly to customer inquiries about your menu and orders.'}
              </p>
            </div>

            {messagesChannelTab === 'customers' ? (
              <SellerMessagesView
                store={sellerStore}
                sellerUid={user.uid}
                sellerName={sellerStore.ownerName || user.displayName || 'Partner Seller'}
                sellerEmail={sellerStore.ownerEmail || user.email || ''}
                conversations={storeConversations}
                orders={orders}
                initialConversationId={deepLinkConversationId}
                onClearInitialConversation={() => setDeepLinkConversationId(null)}
                onNotify={notify}
              />
            ) : (
              <section className="rounded-2xl border border-zinc-800 bg-[#141416] flex flex-col h-[580px] overflow-hidden">
                <div className="px-5 py-4 border-b border-zinc-800 flex items-center justify-between gap-3 bg-zinc-950/60">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div>
                      <h3 className="text-sm font-bold text-white">
                        Bailen Food Hub Admin Support
                      </h3>
                      <p className="text-[11px] text-zinc-400">
                        {sellerStore.name} · Real-time direct admin messaging
                      </p>
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[10px] font-semibold">
                    Live Support
                  </span>
                </div>

                <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 bg-[#0D0D0F]">
                  {adminChatMessages.length === 0 ? (
                    <div className="h-full flex flex-col items-center justify-center text-center p-6 space-y-2">
                      <ShieldCheck className="w-9 h-9 text-zinc-600" />
                      <p className="text-sm font-semibold text-zinc-200">
                        Start a conversation with Admin
                      </p>
                      <p className="text-xs text-zinc-400 max-w-sm">
                        Send a question regarding withdrawals, GCash cash-in verification, store approval, or delivery operations. Admin receives a real-time push alert immediately.
                      </p>
                    </div>
                  ) : (
                    adminChatMessages.map((msg) => {
                      const isSeller = msg.senderRole === 'seller';
                      return (
                        <div
                          key={msg.messageId}
                          className={`flex ${isSeller ? 'justify-end' : 'justify-start'}`}
                        >
                          <div
                            className={`max-w-[82%] rounded-2xl px-4 py-2.5 space-y-1 ${
                              isSeller
                                ? 'bg-[#991B1B] text-white rounded-br-sm'
                                : 'bg-zinc-900 border border-zinc-800 text-zinc-100 rounded-bl-sm'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-3 text-[10px] opacity-80">
                              <span className="font-semibold">
                                {isSeller ? sellerStore.name : msg.senderName || 'Bailen Food Hub Admin'}
                              </span>
                              <span>{formatDateTime(msg.createdAt || msg.createdAtMs)}</span>
                            </div>
                            <p className="text-xs sm:text-sm leading-relaxed whitespace-pre-wrap">
                              {msg.messageText}
                            </p>
                            {isSeller && (
                              <p className="text-[10px] text-right opacity-75">
                                {msg.readStatus === 'read' ? 'Seen by Admin' : 'Sent'}
                              </p>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                  <div ref={adminChatBottomRef} />
                </div>

                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (sendingAdminChat || !adminChatDraft.trim()) return;
                    setSendingAdminChat(true);
                    try {
                      await sendSellerMessageToAdmin({
                        storeId: sellerStore.storeId,
                        storeName: sellerStore.name,
                        storeLogoUrl: sellerStore.logoUrl,
                        sellerUid: user.uid,
                        sellerName: sellerStore.ownerName || user.displayName || 'Partner Seller',
                        sellerEmail: sellerStore.ownerEmail || user.email || '',
                        messageText: adminChatDraft,
                      });
                      setAdminChatDraft('');
                    } catch (err) {
                      notify(
                        err instanceof Error ? err.message : 'Could not send message to Admin.',
                        'err'
                      );
                    } finally {
                      setSendingAdminChat(false);
                    }
                  }}
                  className="p-3 sm:p-4 border-t border-zinc-800 bg-[#141416] flex items-end gap-2"
                >
                  <textarea
                    rows={2}
                    maxLength={1500}
                    value={adminChatDraft}
                    onChange={(e) => setAdminChatDraft(e.target.value)}
                    placeholder="Write a message to Bailen Food Hub Admin..."
                    className="flex-1 px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white placeholder:text-zinc-500 resize-none focus:outline-none focus:border-amber-500"
                  />
                  <button
                    type="submit"
                    disabled={sendingAdminChat || !adminChatDraft.trim()}
                    className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
                  >
                    {sendingAdminChat ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>{sendingAdminChat ? 'Sending...' : 'Send'}</span>
                  </button>
                </form>
              </section>
            )}
          </div>
        )}

        {/* ==================== 5B. SELLER WALLET & WITHDRAWALS TAB ==================== */}
        {activeTab === 'wallet' && (
          <SellerWalletView
            sellerUid={user.uid}
            store={sellerStore}
            orders={orders}
            onNotify={notify}
            initialOpenCashIn={openWalletCashIn}
            onConsumeOpenCashIn={() => setOpenWalletCashIn(false)}
          />
        )}

        {/* ==================== 6. STORE ALERTS / NOTIFICATIONS TAB ==================== */}
        {activeTab === 'inbox' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Bell className="w-5 h-5 text-amber-400" />
                <div>
                  <h2 className="font-serif text-lg font-bold text-white">Store Alerts</h2>
                  <p className="text-xs text-zinc-400">
                    {unreadNotifsCount} unread notification{unreadNotifsCount === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab('messages')}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Open Customer Messages</span>
                {unreadStoreMessagesCount > 0 && (
                  <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white ring-1 ring-white/40 font-mono-num text-[10px] font-bold leading-none flex items-center justify-center">
                    {formatUnreadBadgeCount(unreadStoreMessagesCount)}
                  </span>
                )}
              </button>
            </div>

            <div className="rounded-2xl border border-zinc-800 bg-[#141416] divide-y divide-zinc-800/80 overflow-hidden">
              {notifications.length === 0 ? (
                <div className="p-10 text-center text-xs text-zinc-500">
                  No store notifications yet. New orders, cancellations, customer messages, and
                  Admin announcements will appear here in real time.
                </div>
              ) : (
                notifications.map((n) => (
                  <div
                    key={n.notificationId}
                    className={`p-4 flex items-start justify-between gap-3 ${
                      n.isRead ? 'opacity-70' : 'bg-amber-500/[0.04]'
                    }`}
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-xs font-bold text-white">{n.title}</span>
                        <span className="text-[10px] uppercase tracking-wide text-amber-400">
                          · {n.type.replace(/_/g, ' ')}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300 leading-relaxed">{n.message}</p>
                      <p className="text-[11px] text-zinc-500 flex items-center gap-1">
                        <Clock className="w-3 h-3" />
                        {formatDateTime(n.createdAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {(n.type === 'customer_message' || n.type === 'seller_message') && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) void markSellerNotificationRead(n.notificationId);
                            if (n.type === 'seller_message' && n.senderRole === 'admin') {
                              setMessagesChannelTab('admin');
                            } else {
                              setMessagesChannelTab('customers');
                              if (n.conversationId) setDeepLinkConversationId(n.conversationId);
                            }
                            setActiveTab('messages');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-[11px] font-semibold text-white"
                        >
                          <MessageSquare className="w-3 h-3" />
                          {n.type === 'seller_message' && n.senderRole === 'admin'
                            ? 'Open Admin Chat'
                            : 'Reply'}
                        </button>
                      )}
                      {(n.actionTarget === 'featured_menu' ||
                        n.type === 'featured_expiring_24h' ||
                        n.type === 'featured_expiring_1h' ||
                        n.type === 'featured_expired' ||
                        n.type === 'featured_renewed' ||
                        n.type === 'featured_activated') && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) void markSellerNotificationRead(n.notificationId);
                            if (
                              (n.type === 'featured_expiring_24h' ||
                                n.type === 'featured_expiring_1h' ||
                                n.type === 'featured_expired') &&
                              n.relatedOrderId
                            ) {
                              setDeepLinkRenewFeaturedId(n.relatedOrderId);
                            }
                            setActiveTab('featured');
                          }}
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold ${
                            n.type === 'featured_expiring_24h' ||
                            n.type === 'featured_expiring_1h' ||
                            n.type === 'featured_expired'
                              ? 'bg-[#991B1B] hover:bg-[#7F1D1D] text-white'
                              : 'bg-amber-500 hover:bg-amber-400 text-zinc-950'
                          }`}
                        >
                          <Sparkles className="w-3 h-3" />
                          {n.type === 'featured_expiring_24h' ||
                          n.type === 'featured_expiring_1h' ||
                          n.type === 'featured_expired'
                            ? 'Renew Now'
                            : 'Featured Menu'}
                        </button>
                      )}
                      {(n.actionTarget === 'wallet' ||
                        n.type === 'wallet_earnings' ||
                        n.type === 'withdrawal_submitted' ||
                        n.type === 'withdrawal_approved' ||
                        n.type === 'withdrawal_rejected' ||
                        n.type === 'withdrawal_paid' ||
                        n.type === 'wallet_suspended') && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) void markSellerNotificationRead(n.notificationId);
                            setActiveTab('wallet');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[11px] font-bold text-zinc-950"
                        >
                          <Wallet className="w-3 h-3" />
                          Open Wallet
                        </button>
                      )}
                      {(n.actionTarget === 'orders' || n.type === 'order_status') && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) void markSellerNotificationRead(n.notificationId);
                            setActiveTab('orders');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[11px] font-bold text-zinc-950"
                        >
                          <ShoppingBag className="w-3 h-3" />
                          View Orders
                        </button>
                      )}
                      {(n.actionTarget === 'governance' ||
                        n.type === 'seller_violation' ||
                        n.type === 'seller_appeal_update' ||
                        n.type === 'refund_dispute_update') && (
                        <button
                          type="button"
                          onClick={() => {
                            if (!n.isRead) void markSellerNotificationRead(n.notificationId);
                            setActiveTab('governance');
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-[11px] font-bold text-white"
                        >
                          <Gavel className="w-3 h-3" />
                          Review Case
                        </button>
                      )}
                      {!n.isRead && (
                        <button
                          type="button"
                          disabled={markingNotifId === n.notificationId}
                          onClick={() => void handleMarkNotificationRead(n.notificationId)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-[11px] text-zinc-200"
                        >
                          {markingNotifId === n.notificationId ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Check className="w-3 h-3" />
                          )}
                          {markingNotifId === n.notificationId ? 'Saving...' : 'Read'}
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        {/* ==================== 7. POLICY, STRIKES & APPEALS TAB ==================== */}
        {activeTab === 'governance' && (
          <SellerGovernancePanel
            store={sellerStore}
            onNotify={notify}
            onOpenWallet={() => setActiveTab('wallet')}
          />
        )}
      </main>

      {/* Reject Order Modal */}
      {rejectOrderTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4">
            <div className="flex items-center gap-2 text-red-300 font-bold text-sm">
              <AlertTriangle className="w-4 h-4" />
              Reject Order {rejectOrderTarget.orderNumber}
            </div>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder="Explain why the order cannot be fulfilled (e.g., item sold out)..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectOrderTarget(null)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isPreLaunchMode || busyOrderId === rejectOrderTarget.id}
                onClick={() =>
                  void handleOrderAction(
                    rejectOrderTarget,
                    'reject',
                    rejectReason || 'Item currently unavailable'
                  )
                }
                className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-semibold"
              >
                Confirm Rejection
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add / Edit Food Product Modal */}
      {productModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
          <form
            onSubmit={handleSaveProductSubmit}
            className="w-full max-w-2xl max-h-[92vh] flex flex-col rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800 bg-zinc-950">
              <h3 className="font-serif text-lg font-bold text-white">
                {editingProduct ? `Edit "${editingProduct.name}"` : 'Add Food Product'}
              </h3>
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="grid sm:grid-cols-2 gap-4">
                <div className="sm:col-span-2 flex items-center gap-4">
                  <div className="w-24 h-20 rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 shrink-0 flex items-center justify-center">
                    {prodImageUrl ? (
                      <FoodImage src={prodImageUrl} alt={prodName || 'Dish'} aspectClass="w-full h-full" />
                    ) : (
                      <ImageIcon className="w-6 h-6 text-zinc-600" />
                    )}
                  </div>
                  <div className="space-y-1.5">
                    <label className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white cursor-pointer">
                      {uploadingProdPhoto ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Upload className="w-3.5 h-3.5" />
                      )}
                      {prodImageUrl ? 'Replace Food Photo' : 'Upload Food Photo'}
                      <input
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={(e) => void handleUploadProductPhoto(e)}
                      />
                    </label>
                    <p className="text-[11px] text-zinc-500">
                      Clear horizontal dish photos help customers order faster.
                    </p>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Food Product Name *
                  </label>
                  <input
                    type="text"
                    required
                    maxLength={100}
                    value={prodName}
                    onChange={(e) => setProdName(e.target.value)}
                    placeholder="e.g., Pork Sisig Silog"
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Dish / Menu Category (Storefront Filter) *
                  </label>
                  <select
                    required
                    value={prodCategoryId || ''}
                    onChange={(e) => {
                      const chosen = activeOfficialCategories.find(
                        (c) => c.id === e.target.value
                      );
                      if (chosen) {
                        setProdCategoryId(chosen.id);
                        setProdCategory(chosen.name);
                      }
                    }}
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                  >
                    {!activeOfficialCategories.some((c) => c.id === prodCategoryId) &&
                      prodCategory && (
                        <option value={prodCategoryId || ''}>
                          {prodCategory} (Legacy — select official category)
                        </option>
                      )}
                    {activeOfficialCategories.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Main Product Category *
                  </label>
                  <select
                    required
                    value={prodMainCategoryId}
                    onChange={(e) => {
                      const nextMain = e.target.value;
                      setProdMainCategoryId(nextMain);
                      const nextSubs = filterSubcategoriesByParent(subcategories, nextMain, {
                        activeOnly: true,
                      });
                      setProdSubcategoryId(nextSubs[0]?.subcategoryId || '');
                    }}
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                  >
                    {!activeMainCategories.some((c) => c.categoryId === prodMainCategoryId) &&
                      prodMainCategoryId && (
                        <option value={prodMainCategoryId}>
                          {getMainCategoryById(mainCategories, prodMainCategoryId)?.categoryName ||
                            prodMainCategoryId}{' '}
                          (Inactive)
                        </option>
                      )}
                    {activeMainCategories.map((c) => (
                      <option key={c.categoryId} value={c.categoryId}>
                        {c.categoryIcon} {c.categoryName}
                      </option>
                    ))}
                  </select>
                  <p className="text-[10px] text-zinc-500 mt-1">
                    Places this product inside the matching Homepage Shop-by-Category listing.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Subcategory {activeSubcategoriesForModalMain.length > 0 ? '*' : '(Optional)'}
                  </label>
                  <select
                    required={activeSubcategoriesForModalMain.length > 0}
                    disabled={activeSubcategoriesForModalMain.length === 0 && !prodSubcategoryId}
                    value={prodSubcategoryId}
                    onChange={(e) => setProdSubcategoryId(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white disabled:opacity-60"
                  >
                    {activeSubcategoriesForModalMain.length === 0 && !prodSubcategoryId ? (
                      <option value="">No subcategories configured for this category</option>
                    ) : (
                      <>
                        {!activeSubcategoriesForModalMain.some(
                          (s) => s.subcategoryId === prodSubcategoryId
                        ) &&
                          prodSubcategoryId && (
                            <option value={prodSubcategoryId}>
                              {getSubcategoryLabel(subcategories, prodSubcategoryId) ||
                                prodSubcategoryId}{' '}
                              (Inactive)
                            </option>
                          )}
                        {activeSubcategoriesForModalMain.map((sub) => (
                          <option key={sub.subcategoryId} value={sub.subcategoryId}>
                            {sub.subcategoryName}
                          </option>
                        ))}
                      </>
                    )}
                  </select>
                  <p className="text-[10px] text-zinc-500 mt-1">
                    Filtered automatically by Main Product Category for easier customer discovery.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Price (₱) *
                  </label>
                  <input
                    type="number"
                    required
                    min="1"
                    step="0.01"
                    value={prodPrice}
                    onChange={(e) => setProdPrice(e.target.value)}
                    placeholder="120.00"
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white tabular-nums"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Serving Size
                  </label>
                  <input
                    type="text"
                    maxLength={60}
                    value={prodServing}
                    onChange={(e) => setProdServing(e.target.value)}
                    placeholder="Good for 1"
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-zinc-300 mb-1">
                    Description *
                  </label>
                  <textarea
                    rows={2}
                    required
                    maxLength={300}
                    value={prodDesc}
                    onChange={(e) => setProdDesc(e.target.value)}
                    placeholder="Describe ingredients, taste, and inclusions..."
                    className="w-full px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white resize-none"
                  />
                </div>

                <div className="sm:col-span-2 flex flex-wrap items-center gap-5 text-xs">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prodAvailable}
                      onChange={(e) => setProdAvailable(e.target.checked)}
                      className="w-4 h-4 accent-[#991B1B]"
                    />
                    <span>Available for Ordering</span>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={prodFeatured}
                      onChange={(e) => setProdFeatured(e.target.checked)}
                      className="w-4 h-4 accent-amber-500"
                    />
                    <span>Highlight in Popular Food</span>
                  </label>
                </div>
              </div>

              {/* Variations & Add-Ons Editor (light card wrapper matching editor styles) */}
              <div className="rounded-xl bg-white text-zinc-900 p-3">
                <ProductCustomizationEditor
                  enabled={prodCustEnabled}
                  groups={prodCustGroups}
                  onEnabledChange={setProdCustEnabled}
                  onGroupsChange={setProdCustGroups}
                />
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-zinc-800 bg-zinc-950 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setProductModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingProduct || uploadingProdPhoto}
                className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold disabled:opacity-60"
              >
                {savingProduct && <Loader2 className="w-4 h-4 animate-spin" />}
                {editingProduct ? 'Save Changes' : 'Add Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Dish Confirmation Modal */}
      {deleteProductTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => {
            if (!deletingProduct) setDeleteProductTarget(null);
          }}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-zinc-200 bg-white text-zinc-900 shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-5 space-y-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-red-50 text-[#991B1B] flex items-center justify-center shrink-0">
                  <Trash2 className="w-4 h-4" />
                </div>
                <h3 className="text-base font-bold text-zinc-900">Delete Dish?</h3>
              </div>
              <p className="text-xs sm:text-sm text-zinc-600 leading-relaxed">
                Are you sure you want to permanently remove{' '}
                <strong className="text-zinc-900">{deleteProductTarget.name}</strong> from your
                menu? Customers will no longer see it in your storefront.
              </p>
            </div>
            <div className="px-5 py-3.5 bg-zinc-50 border-t border-zinc-200 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deletingProduct}
                onClick={() => setDeleteProductTarget(null)}
                className="px-4 py-2 rounded-xl border border-zinc-300 bg-white hover:bg-zinc-100 text-xs font-semibold text-zinc-700 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingProduct}
                onClick={() => void handleConfirmDeleteProduct()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold transition-colors disabled:opacity-60"
              >
                {deletingProduct && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Delete Dish
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GPS Pin Picker for Store Location */}
      <DeliveryLocationPickerModal
        open={pinPickerOpen}
        initialLat={storeLat}
        initialLng={storeLng}
        initialMapAddress={storeMapAddress}
        selectedBarangay={storeBarangay}
        onClose={() => setPinPickerOpen(false)}
        onConfirm={handleConfirmStorePin}
      />

      {/* Interactive Seller Onboarding Tutorial */}
      <SellerOnboardingTutorial
        open={tutorialOpen}
        store={sellerStore}
        phase={tutorialPhase}
        stepIndex={tutorialStepIndex}
        savingCompletion={savingTutorialCompletion}
        onStartTutorial={handleStartTutorialSteps}
        onSelectStep={handleSelectTutorialStep}
        onFinishSteps={handleFinishTutorialSteps}
        onSkip={handleSkipTutorial}
        onComplete={handleCompleteTutorial}
      />

      {/* Mandatory 5-Item Ready-for-Pickup Packaging Checklist Modal */}
      <SellerPackagingChecklistModal
        order={checklistOrderTarget}
        submitting={checklistSubmitting}
        onClose={() => {
          if (!checklistSubmitting) setChecklistOrderTarget(null);
        }}
        onConfirm={handleConfirmPackagingChecklist}
      />

      {/* Seller Terms Re-acceptance Gate (when Admin publishes a newer version) */}
      <SellerTermsReacceptanceModal
        open={requiresTermsReacceptance && !tutorialOpen}
        store={sellerStore}
        latestTerms={publishedSellerTerms}
        onAccepted={() => {
          setTermsReacceptedSession(true);
          notify(
            `Updated Seller Terms (${publishedSellerTerms.version}) accepted and recorded.`,
            'ok'
          );
        }}
      />
    </div>
  );
}
