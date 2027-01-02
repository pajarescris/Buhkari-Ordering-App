export type TimestampLike = string | number | { toMillis?: () => number } | null;

export type MenuCategory = string;

export const MENU_CATEGORIES: string[] = [
  'Bukhari',
  'Biryani',
  'Kabsa',
  'Mandi',
  'Platters',
  'Sides & Drinks',
];

export interface MenuCategoryItem {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  imageUrl?: string;
  isPermanent?: boolean;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export type OrderStatus =
  | 'placed'
  | 'confirmed'
  | 'preparing'
  | 'ready_for_delivery'
  | 'rider_assigned'
  | 'out_for_delivery'
  | 'delivered'
  | 'cancelled';

export type RiderDeliveryStage =
  | 'assigned'
  | 'arrived_at_store'
  | 'picked_up'
  | 'on_the_way'
  | 'arrived_at_customer'
  | 'delivered';

export type PaymentStatus = 'pending_collection' | 'collected';

export type ActorRole = 'customer' | 'admin' | 'rider' | 'seller';

export type AppPortal = 'customer' | 'admin' | 'rider' | 'seller';

export const FLAGSHIP_STORE_ID = 'buhkari_house';
export const FLAGSHIP_STORE_NAME = 'Bailen Food Hub';

// Synced verbatim with firebase-blueprint.json maxLength boundaries
export const FIELD_LIMITS = {
  id: 128,
  displayName: 100,
  email: 160,
  mobileNumber: 20,
  label: 40,
  province: 80,
  city: 80,
  barangay: 80,
  streetAddress: 160,
  houseNumber: 60,
  landmark: 140,
  instructions: 240,
  mapAddress: 240,
  menuName: 100,
  menuDescription: 300,
  servingSize: 60,
  imageUrl: 500,
  estimatedTime: 60,
  vehicleType: 40,
  plateNumber: 30,
  cancelReason: 200,
  historyNote: 200,
  maxDistinctCartItems: 20,
  maxItemQty: 50,
  maxCustomizationGroups: 12,
  maxOptionsPerGroup: 24,
  customizationGroupName: 60,
  customizationOptionName: 80,
  itemSpecialInstructions: 200,
  messageText: 1000,
  lastMessage: 500,
  notificationTitle: 140,
  notificationMessage: 600,
  promotionTitle: 140,
  promotionDescription: 800,
  maxTargetCustomers: 100,
} as const;

// === Food Customization & Product Add-On System ===

export type CustomizationGroupCategory =
  | 'rice'
  | 'drinks'
  | 'sauce'
  | 'utensils'
  | 'addons'
  | 'custom';

export type CustomizationSelectionType = 'single' | 'multiple';

export interface ProductCustomizationOption {
  id: string;
  name: string;
  price: number;
  isPaid: boolean;
  isActive: boolean;
  allowQuantity: boolean;
  maxQuantity: number;
  sortOrder: number;
}

export interface ProductCustomizationGroup {
  id: string;
  name: string;
  categoryType: CustomizationGroupCategory;
  selectionType: CustomizationSelectionType;
  isRequired: boolean;
  minSelections: number;
  maxSelections: number;
  isActive: boolean;
  sortOrder: number;
  options: ProductCustomizationOption[];
}

export interface SelectedCustomizationInput {
  groupId: string;
  optionId: string;
  quantity?: number;
}

export interface SelectedCustomizationOptionSnapshot {
  groupId: string;
  groupName: string;
  categoryType: CustomizationGroupCategory;
  optionId: string;
  optionName: string;
  unitPrice: number;
  quantity: number;
  totalPrice: number;
  isPaid: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  mobileNumber: string;
  role?: ActorRole;
  accountStatus?: 'active' | 'suspended';
  storeId?: string;
  sellerStatus?: StoreApprovalStatus | '';
  photoURL?: string;
  defaultAddressId?: string;
  welcome_message_shown?: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface DeliveryAddressFields {
  fullName: string;
  mobileNumber: string;
  province: string;
  city: string;
  barangay: string;
  streetAddress: string;
  houseNumber: string;
  landmark: string;
  instructions: string;
  latitude?: number | null;
  longitude?: number | null;
  mapAddress?: string;
  locationConfirmed?: boolean;
  locationUpdatedAt?: TimestampLike;
}

export interface SavedDeliveryAddress extends DeliveryAddressFields {
  id: string;
  userId: string;
  label: string;
  isDefault: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface MenuItem {
  id: string;
  createdBy?: 'admin';
  storeId?: string;
  storeName?: string;
  ownerUid?: string;
  name: string;
  category: MenuCategory;
  categoryId?: string;
  description: string;
  price: number;
  servingSize: string;
  imageUrl: string;
  isAvailable: boolean;
  isPublished?: boolean;
  isFeatured: boolean;
  featuredVisible?: boolean;
  featuredSortOrder?: number;
  sortOrder: number;
  customizationEnabled?: boolean;
  customizationGroups?: ProductCustomizationGroup[];
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface DeliveryArea {
  id: string;
  barangayId?: string;
  barangayName?: string;
  municipality?: string;
  province: string;
  city: string;
  barangay: string;
  deliveryFee: number;
  feeConfigured: boolean;
  minOrderAmount: number;
  estimatedTime: string;
  isActive: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type RiderAccountStatus = 'active' | 'inactive';
export type RiderAvailabilityStatus = 'online' | 'offline';
export type RiderRoute =
  | 'login'
  | 'dashboard'
  | 'orders'
  | 'history'
  | 'profile'
  | 'notifications';

export type DeliveryIssueReason =
  | 'customer_unavailable'
  | 'incorrect_address'
  | 'reschedule_requested'
  | 'other';

export interface Rider {
  /** Canonical Firestore doc ID (emailToId(email)) matching orders.riderId / assignedRiderId */
  id: string;
  /** Unique human-readable Rider ID e.g. RDR-1001 */
  riderId?: string;
  fullName: string;
  email: string;
  phone: string;
  mobileNumber?: string;
  profileImage?: string;
  vehicleType: string;
  plateNumber: string;
  role?: 'rider';
  isActive: boolean;
  accountStatus?: RiderAccountStatus;
  isAvailable: boolean;
  availability?: RiderAvailabilityStatus;
  /** Non-empty when rider currently owns an active delivery; empty '' when free for dispatch */
  activeDispatchId?: string;
  uid: string;
  authUid?: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type RiderNotificationType =
  | 'dispatch_available'
  | 'dispatch_released'
  | 'assignment'
  | 'reassignment'
  | 'cancellation'
  | 'announcement'
  | 'cod';

export interface RiderNotification {
  notificationId: string;
  riderDocId: string;
  riderId: string;
  riderAuthUid: string;
  type: RiderNotificationType;
  title: string;
  message: string;
  relatedOrderId: string;
  orderNumber: string;
  isRead: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface RiderFcmToken {
  tokenId: string;
  riderDocId: string;
  riderAuthUid: string;
  token: string;
  platform: 'android' | 'web';
  deviceLabel: string;
  appPackage: string;
  isActive: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type DeliveryDispatchStatus =
  | 'available'
  | 'accepted'
  | 'release_requested'
  | 'reopened'
  | 'completed'
  | 'cancelled';

/**
 * STRICTLY PII-FREE pre-acceptance dispatch document under /deliveryDispatches/{orderId}.
 * Must NEVER store customerPhone, customer street/house address, customer GPS, or seller phone.
 */
export interface DeliveryDispatch {
  dispatchId: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  storeCategory: string;
  storeOwnerUid: string;
  pickupArea: string;
  deliveryBarangay: string;
  deliveryDistanceKm: number | null;
  estimatedDurationMinutes: number | null;
  deliveryFee: number;
  riderEarningsEstimate: number;
  platformCommissionEstimate: number;
  orderTotalAmount: number;
  paymentMethod: 'COD';
  itemCount: number;
  itemSummaryPreview: string;
  preparationStatus: 'ready_for_pickup';
  status: DeliveryDispatchStatus;
  assignedRiderDocId: string;
  assignedRiderId: string;
  assignedRiderName: string;
  assignedRiderAuthUid: string;
  acceptedAtMs: number;
  reopenCount: number;
  releaseRequestReason: string;
  releaseRequestedByRiderDocId: string;
  releaseRequestedAtMs: number;
  overdueAlertCount: number;
  lastOverdueAlertAtMs: number;
  lastPushSentVersion: number;
  publishVersion: number;
  readyAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type DispatchEventType =
  | 'published'
  | 'push_sent'
  | 'accepted'
  | 'rejected_race'
  | 'release_requested'
  | 'reopened'
  | 'admin_reassigned'
  | 'overdue_alert'
  | 'completed'
  | 'cancelled';

export interface DispatchEvent {
  eventId: string;
  dispatchId: string;
  orderId: string;
  orderNumber: string;
  eventType: DispatchEventType;
  actorRole: ActorRole;
  actorId: string;
  actorName: string;
  riderDocId: string;
  riderName: string;
  previousRiderDocId: string;
  note: string;
  createdAt: TimestampLike;
  createdAtMs: number;
}

export interface DispatchSettings {
  settingId: 'default';
  unassignedAlertThresholdMinutes: number;
  repeatAlertIntervalMinutes: number;
  enableOverdueAdminAlerts: boolean;
  autoPublishOnReady: boolean;
  updatedByAdminUid: string;
  updatedAt: TimestampLike;
  updatedAtMs: number;
}

export type CodReconciliationStatus = 'pending_verification' | 'verified' | 'discrepancy';

export interface RiderCollectionSellerAllocation {
  sellerUid: string;
  storeId: string;
  storeName: string;
  grossSubtotal: number;
  commissionRatePercent: number;
  commissionAmount: number;
  netEarnings: number;
}

export interface RiderCodCollection {
  collectionId: string;
  orderId: string;
  orderNumber: string;
  riderDocId: string;
  riderId: string;
  riderAuthUid: string;
  riderName: string;
  customerName: string;
  barangay: string;
  storeId?: string;
  storeName?: string;
  sellerUid?: string;
  paymentMethod?: string;
  foodSubtotal?: number;
  expectedAmount: number;
  collectedAmount: number;
  deliveryFee: number;
  collectionStatus: 'pending' | 'collected';
  reconciliationStatus: CodReconciliationStatus;
  reconciliationNote: string;
  collectedAt: TimestampLike;
  collectedAtMs: number;
  verifiedAt?: TimestampLike;
  verifiedByAdminUid?: string;
  walletSettled?: boolean;
  walletSettledAtMs?: number;
  commissionRatePercent?: number;
  commissionAmount?: number;
  netSellerAmount?: number;
  sellerAllocations?: RiderCollectionSellerAllocation[];
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type RiderCommissionMethod = 'percentage' | 'fixed';

export interface RiderCommissionSetting {
  settingId: string; // 'default' or riderDocId
  scope: 'default' | 'rider';
  riderDocId: string; // '' for default, riderDocId for individual override
  riderId: string;
  riderName: string;
  useDefault: boolean; // false for default doc or active individual override; true to inherit default
  commissionMethod: RiderCommissionMethod;
  riderCommissionPercent: number; // 0..100
  platformCommissionPercent: number; // 0..100
  fixedRiderCommission: number; // >= 0 PHP per delivery
  updatedByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface RiderCommissionCalculationResult {
  deliveryFee: number;
  commissionMethod: RiderCommissionMethod;
  rateSource: 'default' | 'rider_override';
  riderCommissionPercent: number;
  platformCommissionPercent: number;
  fixedRiderCommission: number;
  riderEarnings: number;
  platformCommission: number;
  netDeliveryFeeAfterCommission: number;
  calculationDetails: string;
  calculatedBy: 'backend' | 'verified_rules';
}

export interface RiderDeliveryFeeTransaction {
  transactionId: string; // equals orderId (1-to-1 idempotency)
  orderId: string;
  orderNumber: string;
  riderDocId: string;
  riderId: string;
  riderAuthUid: string;
  riderName: string;
  customerName: string;
  barangay: string;
  storeName: string;
  deliveryFee: number;
  totalOrderAmount: number;
  totalAmountCollected: number;
  commissionMethod: RiderCommissionMethod;
  rateSource: 'default' | 'rider_override';
  riderCommissionPercent: number;
  platformCommissionPercent: number;
  fixedRiderCommission: number;
  riderEarnings: number;
  platformCommission: number;
  netDeliveryFeeAfterCommission: number;
  calculationDetails: string;
  collectionStatus: 'collected';
  orderStatus: 'delivered';
  deliveredAtMs: number;
  collectedAtMs: number;
  collectedAt: TimestampLike;
  calculatedBy: 'backend' | 'verified_rules';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface OrderLineItem {
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  lineTotal: number;
  productId?: string;
  productName?: string;
  basePrice?: number;
  selectedOptions?: SelectedCustomizationOptionSnapshot[];
  addOns?: string[];
  addOnPrices?: Record<string, number>;
  addOnTotal?: number;
  customizedUnitPrice?: number;
  specialInstructions?: string;
  storeId?: string;
  storeName?: string;
}

export interface StatusHistoryEntry {
  status: OrderStatus;
  note: string;
  timestampMs: number;
  actorRole: ActorRole;
  previousStatus?: OrderStatus;
  newStatus?: string;
  actorUid?: string;
  actorName?: string;
}

export interface Order {
  id: string;
  orderId?: string;
  orderNumber: string;
  idempotencyKey: string;
  storeId?: string;
  storeName?: string;
  storeOwnerUid?: string;
  sellerUid?: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail: string;
  deliveryAddress: DeliveryAddressFields;
  barangay?: string;
  latitude?: number | null;
  longitude?: number | null;
  mapAddress?: string;
  locationConfirmed?: boolean;
  locationUpdatedAt?: TimestampLike;
  deliveryAreaId: string;
  estimatedDeliveryTime: string;
  items: OrderLineItem[];
  subtotal: number;
  deliveryFee: number;
  originalDeliveryFee?: number;
  deliveryDistanceKm?: number | null;
  deliveryDistanceMeters?: number | null;
  deliveryDurationMinutes?: number | null;
  deliveryRouteSource?: 'google_routes' | 'osrm_road' | 'barangay_flat' | '';
  deliveryFeeSource?: 'distance_based' | 'distance_bracket' | 'distance_formula' | 'barangay_flat' | '';
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  deliveryFeeBreakdown?: string;
  promoId?: string;
  promoCode?: string;
  promoTitle?: string;
  promoDiscount?: number;
  shippingPromoCode?: string;
  shippingDiscount?: number;
  promoFundingSource?: PromoFundingSource | '';
  promoOwnerRole?: PromoOwnerRole | '';
  promoScope?: PromoScope | '';
  sellerFundedPromoAmount?: number;
  platformFundedPromoAmount?: number;
  sellerFundedDiscountAmount?: number;
  platformFundedDiscountAmount?: number;
  sellerFundedShippingAmount?: number;
  shippingPromoStatus?: ShippingPromoStatus;
  checkoutGroupId?: string;
  totalAmount: number;
  fulfillmentType: 'delivery';
  paymentMethod: 'COD';
  paymentStatus: PaymentStatus;
  status: OrderStatus;
  orderStatus?: OrderStatus;
  riderId: string;
  assignedRiderId?: string;
  riderName: string;
  riderPhone: string;
  riderAcknowledged: boolean;
  riderDeliveryStage?: RiderDeliveryStage | '';
  dispatchStatus?: DeliveryDispatchStatus | '';
  assignedAtMs?: number;
  releaseRequested?: boolean;
  releaseRequestReason?: string;
  releaseRequestedAtMs?: number;
  statusHistory: StatusHistoryEntry[];
  cancelReason: string;
  codCollectedAtMs: number;
  codCollectedBy: string;
  codCollectedAmount?: number;
  codCollectionStatus?: 'pending' | 'collected';
  codReconciliationStatus?: CodReconciliationStatus;
  codReconciliationNote?: string;
  deliveryIssueReason?: DeliveryIssueReason | '';
  deliveryIssueNote?: string;
  deliveryIssueReportedAtMs?: number;
  deliveryIssueReportedBy?: string;
  deliveryIssueResolved?: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  confirmedAt?: TimestampLike;
  preparingAt?: TimestampLike;
  readyForDeliveryAt?: TimestampLike;
  arrivedAtStoreAt?: TimestampLike;
  pickedUpAt?: TimestampLike;
  onTheWayAt?: TimestampLike;
  arrivedAtCustomerAt?: TimestampLike;
  deliveredAt?: TimestampLike;
  cancelledAt?: TimestampLike;
}

export interface CartItem {
  cartItemId: string;
  storeId?: string;
  storeName?: string;
  storeOwnerUid?: string;
  menuItem: MenuItem;
  quantity: number;
  selectedOptions: SelectedCustomizationOptionSnapshot[];
  specialInstructions: string;
  basePrice: number;
  addOnTotal: number;
  customizedUnitPrice: number;
}

// === Messaging, Promotions & Notification Center ===

export type MessageCategory = 'general' | 'product' | 'order' | 'promotion' | 'announcement';
export type ConversationStatus = 'open' | 'resolved';
export type NotificationType = 'order' | 'message' | 'promotion' | 'account';
export type NotificationActionTarget = 'orders' | 'messages' | 'promotions' | 'account' | 'menu';
export type PromotionTargetAudience = 'all' | 'selected';

export interface Conversation {
  conversationId: string;
  customerId: string;
  customerName: string;
  customerMobile: string;
  customerEmail: string;
  lastMessage: string;
  lastMessageTimestamp: TimestampLike;
  lastSenderRole: 'customer' | 'admin';
  unreadCustomerCount: number;
  unreadAdminCount: number;
  conversationStatus: ConversationStatus;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface CustomerMessage {
  conversationId: string;
  customerId: string;
  adminId: string;
  messageId: string;
  senderRole: 'customer' | 'admin';
  messageText: string;
  messageCategory: MessageCategory;
  relatedOrderId: string;
  timestamp: TimestampLike;
  readStatus: 'unread' | 'read';
}

export interface AppNotification {
  notificationId: string;
  customerId: string;
  orderId?: string;
  title: string;
  message: string;
  type?: NotificationType;
  notificationType: NotificationType;
  orderStatus?: OrderStatus | '';
  relatedOrderId: string;
  relatedPromotionId: string;
  actionTarget: NotificationActionTarget;
  isRead: boolean;
  createdAt: TimestampLike;
  updatedAt?: TimestampLike;
  /** Client-only marker for broadcast-derived fallback items (from ANNOUNCEMENTS / PROMOTIONS) */
  broadcastSource?: 'announcement' | 'promotion';
  broadcastId?: string;
}

export interface StoreAnnouncement {
  announcementId: string;
  title: string;
  message: string;
  targetAudience: PromotionTargetAudience;
  targetCustomerIds: string[];
  isActive: boolean;
  sentCount: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface Promotion {
  promotionId: string;
  title: string;
  description: string;
  imageUrl: string;
  startDate: string;
  expirationDate: string;
  scheduledAt: string;
  targetAudience: PromotionTargetAudience;
  targetCustomerIds: string[];
  isActive: boolean;
  sentCount: number;
  lastSentAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface CustomerNotificationSettings {
  customerId: string;
  orderNotifications: boolean;
  messageNotifications: boolean;
  promotionalNotifications: boolean;
  generalAnnouncements: boolean;
  updatedAt?: TimestampLike;
}

export interface AdminCustomerRecord {
  uid: string;
  displayName: string;
  email: string;
  mobileNumber: string;
  isAdmin: boolean;
  createdAt: string;
  preferences: {
    orderNotifications: boolean;
    messageNotifications: boolean;
    promotionalNotifications: boolean;
    generalAnnouncements: boolean;
  };
  pushTokenCount: number;
}

export interface PushDispatchLog {
  dedupeKey: string;
  notificationType: NotificationType;
  recipientUserId: string;
  title: string;
  body: string;
  targetCount: number;
  sentCount: number;
  failedCount: number;
  deliveryStatus: string;
  createdAt: string;
}

export type AdSlideMediaType = 'image' | 'video';
export type AdSlideCtaTarget = 'menu' | 'messages' | 'orders' | 'none';
export type AdSlideFitMode = 'auto' | 'cover' | 'contain';

export interface AdSlide {
  id: string;
  title: string;
  subtitle: string;
  mediaType: AdSlideMediaType;
  mediaUrl: string;
  originalMediaUrl?: string;
  storagePath?: string;
  videoMimeType?: string;
  videoFileName?: string;
  videoSizeBytes?: number;
  imageFitMode?: AdSlideFitMode;
  focalPointX?: number;
  focalPointY?: number;
  mediaWidth?: number;
  mediaHeight?: number;
  ctaLabel: string;
  ctaTarget: AdSlideCtaTarget;
  durationSeconds: number;
  sortOrder: number;
  isActive: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type AdminNotificationCategory =
  | 'new_order'
  | 'order_status'
  | 'rider_update'
  | 'customer_message'
  | 'store_registration'
  | 'withdrawal_request'
  | 'cash_in_verification'
  | 'seller_message'
  | 'dispatch_unassigned_alert'
  | 'rider_release_request'
  | 'support_ticket'
  | 'packaging_report'
  | 'seller_appeal';

export type AdminNotificationActionTarget =
  | 'order'
  | 'conversation'
  | 'customer_conversation'
  | 'store_registration'
  | 'withdrawal_request'
  | 'cash_in_verification'
  | 'seller_conversation'
  | 'dispatch'
  | 'support_ticket'
  | 'seller_governance';

export interface AdminFcmToken {
  tokenId: string;
  adminUid: string;
  adminEmail: string;
  token: string;
  platform: 'android' | 'web';
  deviceLabel: string;
  appPackage: string;
  isActive: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface AdminNotification {
  notificationId: string;
  dedupeKey: string;
  category: AdminNotificationCategory;
  title: string;
  message: string;
  customerName: string;
  customerId: string;
  orderId: string;
  orderNumber: string;
  riderName: string;
  previousStatus: string;
  newStatus: string;
  totalAmount: number;
  storeId?: string;
  storeName?: string;
  sellerName?: string;
  sellerUid?: string;
  applicationId?: string;
  requestId?: string;
  referenceNumber?: string;
  conversationId?: string;
  paymentMethod?: string;
  messagePreview?: string;
  recordStatus?: string;
  eventTimestampMs?: number;
  actionTarget: AdminNotificationActionTarget;
  isRead: boolean;
  source: 'cloud_function' | 'client_sync';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface AdminNotificationLog {
  logId: string;
  notificationId: string;
  dedupeKey: string;
  category: AdminNotificationCategory;
  actionTarget: AdminNotificationActionTarget;
  recipientCount: number;
  successCount: number;
  failureCount: number;
  staleTokensRemoved: number;
  channel: 'fcm' | 'in_app_only';
  createdAt: TimestampLike;
  createdAtMs: number;
}

export interface SellerAdminConversation {
  conversationId: string;
  storeId: string;
  storeName: string;
  storeLogoUrl: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail: string;
  lastMessage: string;
  lastMessageSenderUid: string;
  lastMessageSenderRole: 'seller' | 'admin';
  lastMessageAt: TimestampLike;
  lastMessageAtMs: number;
  unreadAdminCount: number;
  unreadSellerCount: number;
  status: 'open' | 'resolved';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface SellerAdminMessage {
  messageId: string;
  conversationId: string;
  storeId: string;
  storeName: string;
  sellerUid: string;
  sellerName: string;
  senderUid: string;
  senderName: string;
  senderRole: 'seller' | 'admin';
  messageText: string;
  readStatus: 'sent' | 'read';
  createdAt: TimestampLike;
  createdAtMs: number;
}

export type ReceiptPaperSize = 'a4' | '80mm' | '58mm';

export interface OrderReceipt {
  /** Canonical doc ID matching order.id so every order has strictly one permanent receipt */
  receiptId: string;
  orderId: string;
  receiptNumber: string;
  sequenceNumber: number;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerPhone: string;
  customerEmail: string;
  deliveryAddressSummary: string;
  deliveryLocationText: string;
  paymentMethod: 'COD';
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  subtotal: number;
  addOnCharges: number;
  deliveryFee: number;
  discountAmount: number;
  otherCharges: number;
  totalAmount: number;
  orderCreatedAtMs: number;
  printCount: number;
  lastPrintedAtMs: number;
  issuedByAdminUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

// === Multi-Vendor Marketplace System (General Emilio Aguinaldo / Bailen, Cavite) ===

export type StoreApprovalStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'SUSPENDED'
  | 'INACTIVE';

export type StoreApplicationStatus =
  | 'PENDING'
  | 'APPROVED'
  | 'REJECTED'
  | 'DOCS_REQUESTED';

export type CategoryApprovalStatus = 'APPROVED' | 'PENDING' | 'REJECTED';

export interface MainProductCategory {
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  isActive: boolean;
  displayOrder: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface MainSubcategory {
  subcategoryId: string;
  parentCategoryId: string;
  subcategoryName: string;
  isActive: boolean;
  displayOrder: number;
  createdAt?: TimestampLike;
  updatedAt?: TimestampLike;
}

export interface HomepageCategoryDisplaySettings {
  settingId: 'homepage_categories';
  maxHomepageCategories: number;
  hiddenHomepageCategoryIds: string[];
  homepageCategoryOrder: string[];
  showViewAllButton: boolean;
  seeded12DefaultsAtMs: number;
  updatedByAdminUid: string;
  updatedAt?: TimestampLike;
}

export interface StoreCategoryChangeRequest {
  requestedCategories: string[];
  reason: string;
  status: CategoryApprovalStatus;
  requestedAtMs: number;
  reviewedAtMs?: number | null;
  reviewedByAdminUid?: string;
  rejectionReason?: string;
}

export const STORE_CATEGORIES: string[] = [
  'Arabic & Biryani',
  'Filipino Cuisine',
  'Fast Food & Burgers',
  'Milk Tea & Cafe',
  'Bakery & Pastries',
  'BBQ & Grill',
  'Snacks & Street Food',
  'Seafood & Silog',
  'Desserts & Halo-Halo',
  'Home-Cooked Meals',
];

export interface MarketplaceStore {
  storeId: string;
  ownerUid: string;
  ownerName: string;
  ownerEmail: string;
  ownerPhone: string;
  name: string;
  description: string;
  category: string;
  businessCategories?: string[];
  categoryApprovalStatus?: CategoryApprovalStatus;
  pendingCategoryRequest?: StoreCategoryChangeRequest | null;
  specialties: string;
  province: string;
  city: string;
  barangay: string;
  streetAddress: string;
  completeAddress: string;
  latitude: number | null;
  longitude: number | null;
  mapAddress: string;
  logoUrl: string;
  coverPhotoUrl: string;
  businessPermitUrl: string;
  operatingHours: string;
  pickupInstructions?: string;
  approvalStatus: StoreApprovalStatus;
  isActive: boolean;
  isOpen: boolean;
  temporaryClosure: boolean;
  temporaryClosureReason: string;
  isFeatured: boolean;
  featuredActive: boolean;
  featuredPriority: number;
  ratingAverage: number;
  ratingCount: number;
  rejectionReason: string;
  additionalDocsNote: string;
  approvedAt?: TimestampLike;
  approvedByAdminUid?: string;
  tutorialCompleted?: boolean;
  tutorialCompletedAt?: TimestampLike;
  tutorialVersion?: string;
  tutorialLastStep?: number;
  termsAccepted?: boolean;
  acceptedTermsVersion?: string;
  acceptedTermsVersionId?: string;
  acceptedTermsAt?: TimestampLike;
  strikeCount?: number;
  activeSuspensionUntilMs?: number | null;
  suspensionReason?: string;
  featuredStoreAdExpiresAtMs?: number | null;
  featuredStoreAdPlanKey?: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface StoreApplication {
  applicationId: string;
  storeId: string;
  ownerUid: string;
  ownerName: string;
  mobileNumber: string;
  email: string;
  storeName: string;
  storeDescription: string;
  storeCategory: string;
  businessCategories?: string[];
  categoryApprovalStatus?: CategoryApprovalStatus;
  barangay: string;
  streetAddress: string;
  completeAddress: string;
  latitude: number | null;
  longitude: number | null;
  mapAddress: string;
  logoUrl: string;
  coverPhotoUrl: string;
  businessPermitUrl: string;
  operatingHours: string;
  specialties: string;
  status: StoreApplicationStatus;
  rejectionReason: string;
  adminNotes: string;
  additionalDocsRequest: string;
  additionalDocsResponseNote: string;
  reviewedByAdminUid: string;
  reviewedAt?: TimestampLike;
  termsAccepted?: boolean;
  acceptedTermsVersion?: string;
  acceptedTermsVersionId?: string;
  acceptedTermsAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface VendorProduct extends MenuItem {
  storeId: string;
  storeName: string;
  ownerUid: string;
  productCategoryId?: string;
  subcategoryId?: string;
  orderCount?: number;
  isHidden?: boolean;
  isDeleted?: boolean;
}

export interface VendorCategory {
  id: string;
  storeId: string;
  ownerUid: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface StoreReview {
  reviewId: string;
  storeId: string;
  customerId: string;
  customerName: string;
  orderId: string;
  rating: number;
  comment: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type SellerNotificationType =
  | 'new_order'
  | 'order_cancelled'
  | 'order_status'
  | 'customer_message'
  | 'seller_message'
  | 'store_status'
  | 'admin_announcement'
  | 'wallet_earnings'
  | 'withdrawal_submitted'
  | 'withdrawal_approved'
  | 'withdrawal_rejected'
  | 'withdrawal_paid'
  | 'wallet_suspended'
  | 'featured_activated'
  | 'featured_expiring_24h'
  | 'featured_expiring_1h'
  | 'featured_expired'
  | 'featured_renewed'
  | 'cashin_submitted'
  | 'cashin_approved'
  | 'cashin_rejected'
  | 'wallet_transfer_completed'
  | 'insufficient_topup'
  | 'promo_redeemed'
  | 'promo_expiring'
  | 'support_ticket'
  | 'seller_violation'
  | 'seller_appeal_update'
  | 'store_featured_activated'
  | 'store_featured_expired'
  | 'refund_dispute_update';

export interface SellerNotification {
  notificationId: string;
  recipientUid: string;
  storeId: string;
  storeName: string;
  type: SellerNotificationType;
  title: string;
  message: string;
  relatedOrderId: string;
  orderNumber: string;
  conversationId?: string;
  senderUid?: string;
  senderName?: string;
  senderRole?: 'customer' | 'seller' | 'admin' | 'rider' | '';
  actionTarget?:
    | 'seller'
    | 'seller_messages'
    | 'customer_messages'
    | 'orders'
    | 'wallet'
    | 'featured_menu'
    | 'support'
    | 'governance'
    | '';
  isRead: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface StoreCustomerMessage {
  messageId: string;
  storeId: string;
  storeName: string;
  storeOwnerUid: string;
  customerId: string;
  customerName: string;
  senderRole: 'customer' | 'seller';
  messageText: string;
  relatedOrderId: string;
  isRead: boolean;
  createdAt: TimestampLike;
}

// === Customer-to-Seller Real-Time Messaging System ===

export type StoreMessageTopic = 'general' | 'availability' | 'ingredients' | 'order' | 'menu';
export type MessageDeliveryStatus = 'sent' | 'delivered' | 'read';

export interface StoreConversation {
  conversationId: string;
  storeId: string;
  storeName: string;
  storeLogoUrl: string;
  storeOwnerUid: string;
  customerId: string;
  customerName: string;
  customerPhotoUrl: string;
  lastMessage: string;
  lastMessageSenderUid: string;
  lastMessageSenderRole: 'customer' | 'seller';
  lastMessageAt: TimestampLike;
  unreadCustomerCount: number;
  unreadSellerCount: number;
  relatedOrderId: string;
  status: 'open' | 'archived';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface StoreMessage {
  messageId: string;
  conversationId: string;
  storeId: string;
  storeOwnerUid: string;
  customerId: string;
  senderUid: string;
  recipientUid: string;
  senderRole: 'customer' | 'seller';
  senderName: string;
  content: string;
  topic: StoreMessageTopic;
  relatedOrderId: string;
  deliveryStatus: MessageDeliveryStatus;
  isRead: boolean;
  deliveredAtMs: number;
  readAtMs: number;
  createdAt: TimestampLike;
}

export interface MessageParticipant {
  participantId: string;
  conversationId: string;
  storeId: string;
  storeOwnerUid: string;
  customerId: string;
  userUid: string;
  role: 'customer' | 'seller';
  displayName: string;
  avatarUrl: string;
  unreadCount: number;
  lastReadAtMs: number;
  joinedAt: TimestampLike;
  updatedAt: TimestampLike;
}

// === Seller Wallet & Withdrawal Management System ===

export type SellerWalletStatus = 'active' | 'suspended' | 'inactive';

export type KycVerificationStatus = 'not_submitted' | 'pending' | 'verified' | 'rejected';

export type WithdrawalMethod = 'gcash' | 'bank_transfer';

export type WithdrawalStatus = 'pending' | 'processing' | 'paid' | 'rejected';

export type WalletTransactionType =
  | 'order_earnings'
  | 'commission_deduction'
  | 'commission_refund'
  | 'withdrawal_reservation'
  | 'withdrawal_refund'
  | 'withdrawal_payment'
  | 'admin_adjustment'
  | 'featured_menu_fee'
  | 'cash_in_credit'
  | 'earning_to_topup_out'
  | 'earning_to_topup_in'
  | 'topup_adjustment'
  | 'promo_shipping_reserve'
  | 'promo_shipping_refund'
  | 'promo_shipping_settled'
  | 'store_featured_fee'
  | 'refund_dispute_deduction';

export type WalletTransactionStatus = 'completed' | 'reserved' | 'refunded' | 'reversed';

export type WalletAuthorizedSource =
  | 'rider_cod_collection'
  | 'rider_remittance_reconciliation'
  | 'admin_withdrawal_approval'
  | 'admin_withdrawal_payment'
  | 'admin_withdrawal_rejection'
  | 'admin_manual_adjustment'
  | 'admin_commission_reversal'
  | 'featured_menu_payment'
  | 'featured_store_payment'
  | 'refund_dispute_resolution'
  | 'admin_cashin_approval'
  | 'seller_earning_transfer'
  | 'promo_shipping_reserve'
  | 'promo_shipping_refund'
  | 'promo_shipping_settlement'
  | 'cloud_function';

export interface WalletSettings {
  settingId: 'default';
  commissionRatePercent: number;
  minWithdrawalAmount: number;
  maxWithdrawalAmount: number;
  requireKycForWithdrawal: boolean;
  updatedByAdminUid: string;
  updatedAt: TimestampLike;
}

export interface SellerCommissionConfig {
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  commissionEnabled: boolean;
  useDefaultRate: boolean;
  customCommissionRatePercent: number;
  notes: string;
  updatedByAdminUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type CommissionEntryType = 'deduction' | 'reversal';
export type CommissionTransactionStatus = 'paid' | 'pending' | 'reversed';

export interface CommissionTransaction {
  commissionId: string;
  orderId: string;
  orderNumber: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  entryType: CommissionEntryType;
  grossFoodSubtotal: number;
  deliveryFeeExcluded: number;
  commissionRatePercent: number;
  commissionAmount: number;
  sellerNetEarnings: number;
  status: CommissionTransactionStatus;
  walletTransactionId: string;
  authorizedSource: WalletAuthorizedSource;
  authorizedByUid: string;
  reason: string;
  createdAt: TimestampLike;
  createdAtMs: number;
}

export interface SellerWallet {
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  sellerEmail: string;
  /** Earning Balance — withdrawable via payout requests or transferable to Top-Up Balance */
  availableBalance: number;
  /** Top-Up Balance — non-withdrawable, strictly for Featured Menu promotions & authorized in-app promos */
  topUpBalance: number;
  /** Reserved Payout Balance — held for pending/processing withdrawal requests */
  pendingBalance: number;
  /** Reserved Promo Balance — held for accepted orders with seller-funded free shipping */
  reservedPromoBalance?: number;
  totalEarnings: number;
  totalWithdrawals: number;
  totalCommissionPaid: number;
  totalTopUps: number;
  totalPromoSpent: number;
  /** Cumulative settled seller-funded free shipping promotional expenses */
  totalPromoShippingSpent?: number;
  walletStatus: SellerWalletStatus;
  suspensionReason: string;
  lastTransactionId: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface SellerPayoutAccount {
  sellerUid: string;
  storeId: string;
  storeName: string;
  defaultMethod: WithdrawalMethod;
  gcashNumber: string;
  gcashAccountName: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  kycStatus: KycVerificationStatus;
  kycDocumentType: string;
  kycDocumentUrl: string;
  kycRejectionReason: string;
  kycSubmittedAt?: TimestampLike;
  kycReviewedAt?: TimestampLike;
  kycReviewedByAdminUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface WalletTransaction {
  transactionId: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  orderId: string;
  orderNumber: string;
  withdrawalRequestId: string;
  type: WalletTransactionType;
  amount: number;
  grossAmount: number;
  commissionDeduction: number;
  previousBalance: number;
  newBalance: number;
  status: WalletTransactionStatus;
  authorizedSource: WalletAuthorizedSource;
  authorizedByUid: string;
  description: string;
  payoutReference: string;
  walletBucket?: 'earning' | 'topup';
  sourceWallet?: string;
  destinationWallet?: string;
  cashInRequestId?: string;
  promoCode?: string;
  originalDeliveryFee?: number;
  idempotencyKey?: string;
  createdAt: TimestampLike;
  createdAtMs: number;
}

export interface WithdrawalRequest {
  requestId: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail: string;
  storeId: string;
  storeName: string;
  requestedAmount: number;
  withdrawalMethod: WithdrawalMethod;
  accountNumber: string;
  accountHolderName: string;
  bankName: string;
  kycStatusSnapshot: KycVerificationStatus;
  status: WithdrawalStatus;
  payoutReference: string;
  rejectionReason: string;
  adminNote: string;
  processedByAdminUid: string;
  paidByAdminUid: string;
  approvedAt?: TimestampLike;
  paidAt?: TimestampLike;
  rejectedAt?: TimestampLike;
  requestedAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface WalletAuditLog {
  logId: string;
  action:
    | 'wallet_created'
    | 'wallet_suspended'
    | 'wallet_reactivated'
    | 'remittance_settled'
    | 'withdrawal_approved'
    | 'withdrawal_paid'
    | 'withdrawal_rejected'
    | 'manual_adjustment'
    | 'kyc_verified'
    | 'kyc_rejected'
    | 'settings_updated'
    | 'commission_settings_updated'
    | 'commission_reversed'
    | 'featured_menu_settings_updated'
    | 'featured_dish_moderated'
    | 'cashin_approved'
    | 'cashin_rejected'
    | 'gcash_settings_updated'
    | 'reconciliation_run'
    | 'security_alert';
  adminUid: string;
  sellerUid: string;
  storeId: string;
  relatedId: string;
  amount: number;
  previousBalance: number;
  newBalance: number;
  reason: string;
  createdAt: TimestampLike;
  createdAtMs: number;
}

// === Featured Menu Subscription, Duration Plans & Auto-Notification System ===

export type FeaturedDishSlotType = 'free' | 'paid';
export type FeaturedDishStatus = 'approved' | 'suspended' | 'removed';
export type FeaturedPlanKey = '1d' | '3d' | '7d' | '14d' | '15d' | '30d';
export type FeaturedSubscriptionStatus = 'active' | 'expired' | 'renewed' | 'cancelled';
export type FeaturedDishSubscriptionState = 'free' | 'active' | 'expired' | 'renewed';

export interface FeaturedDurationPlan {
  planKey: FeaturedPlanKey;
  durationDays: 1 | 3 | 7 | 14 | 15 | 30;
  label: string;
  price: number;
  enabled: boolean;
}

export type FeaturedDurationPlansMap = Record<FeaturedPlanKey, FeaturedDurationPlan>;

export interface FeaturedMenuSettings {
  settingId: 'default';
  freeSlotsPerSeller: number;
  paidSlotPrice: number;
  paidSlotsEnabled: boolean;
  maxFeaturedPerSeller: number;
  maxPaidFeaturedPerSeller: number;
  plans: FeaturedDurationPlansMap;
  updatedByAdminUid: string;
  updatedAt: TimestampLike;
}

export interface FeaturedDishListing {
  featuredId: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  productId: string;
  dishName: string;
  category: string;
  categoryId?: string;
  description: string;
  price: number;
  servingSize: string;
  imageUrl: string;
  isAvailable: boolean;
  slotType: FeaturedDishSlotType;
  status: FeaturedDishStatus;
  feePaid: number;
  paymentId: string;
  moderationReason: string;
  moderatedByAdminUid: string;
  // Independent per-dish subscription tracking (empty/zero for permanent free slot)
  activeSubscriptionId?: string;
  planKey?: FeaturedPlanKey | '';
  durationDays?: number;
  planLabel?: string;
  purchasedAt?: TimestampLike | null;
  purchasedAtMs?: number;
  activatedAtMs?: number;
  expiresAt?: TimestampLike | null;
  expiresAtMs?: number;
  subscriptionStatus?: FeaturedDishSubscriptionState;
  isRenewed?: boolean;
  renewalCount?: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  createdAtMs: number;
}

export interface FeaturedDishSubscription {
  subscriptionId: string;
  featuredId: string;
  sellerUid: string;
  sellerName: string;
  storeId: string;
  storeName: string;
  productId: string;
  dishName: string;
  planKey: FeaturedPlanKey;
  durationDays: 1 | 3 | 7 | 14 | 15 | 30;
  planLabel: string;
  amountPaid: number;
  paymentId: string;
  walletTransactionId: string;
  idempotencyKey: string;
  isRenewal: boolean;
  previousSubscriptionId: string;
  purchasedAt: TimestampLike;
  activatedAt: TimestampLike;
  expiresAt: TimestampLike;
  purchasedAtMs: number;
  activatedAtMs: number;
  expiresAtMs: number;
  status: FeaturedSubscriptionStatus;
  notified24hSent: boolean;
  notified1hSent: boolean;
  notifiedExpiredSent: boolean;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface FeaturedMenuPayment {
  paymentId: string;
  featuredId: string;
  subscriptionId?: string;
  sellerUid: string;
  sellerName: string;
  storeId: string;
  storeName: string;
  productId: string;
  dishName: string;
  planKey?: FeaturedPlanKey | '';
  durationDays?: number;
  planLabel?: string;
  paymentType?: 'initial' | 'renewal';
  isRenewal?: boolean;
  extendedExisting?: boolean;
  expiresAtMs?: number;
  idempotencyKey?: string;
  amount: number;
  previousBalance: number;
  newBalance: number;
  walletTransactionId: string;
  status: 'completed';
  authorizedSource: 'featured_menu_payment' | 'cloud_function';
  createdAt: TimestampLike;
  createdAtMs: number;
}

// === Seller Wallet Manual Cash-In / Top-Up & Security Audit System ===

export type CashInRequestStatus = 'pending_verification' | 'approved' | 'rejected';

export interface GcashPaymentSettings {
  settingId: 'default';
  gcashAccountName: string;
  gcashNumber: string;
  gcashQrImageUrl: string;
  paymentInstructions: string;
  minCashInAmount: number;
  maxCashInAmount: number;
  enabled: boolean;
  updatedByAdminUid: string;
  updatedAt: TimestampLike;
}

export interface CashInRequest {
  requestId: string;
  referenceNumber: string;
  sellerUid: string;
  sellerName: string;
  sellerEmail: string;
  storeId: string;
  storeName: string;
  requestedAmount: number;
  gcashReferenceNumber: string;
  paymentDate: string;
  proofImageUrl: string;
  gcashRecipientNameSnapshot: string;
  gcashRecipientNumberSnapshot: string;
  status: CashInRequestStatus;
  rejectionReason: string;
  adminNote: string;
  verifiedByAdminUid: string;
  walletTransactionId: string;
  verifiedAt?: TimestampLike | null;
  verifiedAtMs?: number;
  submittedAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface WalletReconciliationDiscrepancy {
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  walletBucket: 'earning' | 'topup';
  recordedBalance: number;
  ledgerExpectedBalance: number;
  difference: number;
  issueType:
    | 'balance_mismatch'
    | 'duplicate_credit'
    | 'missing_transaction'
    | 'negative_balance';
  details: string;
}

export interface WalletReconciliationReport {
  reportId: string;
  triggeredByUid: string;
  triggerSource: 'admin_manual' | 'scheduled_function';
  walletsChecked: number;
  transactionsChecked: number;
  discrepancyCount: number;
  status: 'healthy' | 'discrepancies_found';
  summary: string;
  discrepancies: WalletReconciliationDiscrepancy[];
  createdAt: TimestampLike;
  createdAtMs: number;
}

export interface WalletSecurityLog {
  logId: string;
  eventType:
    | 'unauthorized_attempt'
    | 'suspicious_transfer'
    | 'duplicate_cashin_blocked'
    | 'cashin_submitted'
    | 'cashin_approved'
    | 'cashin_rejected'
    | 'earning_to_topup_transfer'
    | 'featured_promo_debit'
    | 'reconciliation_alert';
  severity: 'info' | 'warning' | 'critical';
  actorUid: string;
  sellerUid: string;
  storeId: string;
  relatedId: string;
  amount: number;
  message: string;
  createdAt: TimestampLike;
  createdAtMs: number;
}

// === Android APK Auto-Update System ===

export type AndroidAppTarget = 'customer' | 'rider' | 'admin';

export interface AppReleaseInfo {
  target: AndroidAppTarget;
  packageName: string;
  appName: string;
  latestVersionCode: number;
  latestVersionName: string;
  minSupportedVersionCode: number;
  forceUpdate: boolean;
  apkUrl: string;
  apkFileName: string;
  apkSizeBytes: number;
  apkSha256: string;
  signingCertSha256: string;
  releaseNotes: string;
  githubRepo: string;
  githubReleaseTag: string;
  autoCheckEnabled: boolean;
  updatedByAdminUid: string;
  publishedAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

// === Platform Launch Mode & Rider Self-Registration Types ===

export type PlatformLaunchMode = 'pre_launch' | 'official_launch';

export interface PlatformLaunchSettings {
  settingId: 'launch';
  mode: PlatformLaunchMode;
  announcementTitle: string;
  announcementSubtitle: string;
  targetLaunchLabel: string;
  updatedByAdminUid: string;
  updatedByEmail: string;
  updatedAt: TimestampLike;
  updatedAtMs: number;
}

export type RiderApplicationStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface RiderApplication {
  applicationId: string;
  applicantUid: string;
  email: string;
  fullName: string;
  phone: string;
  barangay: string;
  completeAddress: string;
  vehicleType: string;
  plateNumber: string;
  driversLicenseUrl: string;
  notes: string;
  status: RiderApplicationStatus;
  assignedRiderId: string;
  rejectionReason: string;
  adminNotes: string;
  reviewedByAdminUid: string;
  reviewedAt?: TimestampLike;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

// === Promo Code, Store Discount, Dish Discount & Seller-Funded Free Shipping System ===

export type PromoDiscountType = 'fixed' | 'percentage' | 'free_shipping';
export type PromoScope = 'platform' | 'store' | 'dish';
export type PromoFundingSource = 'platform' | 'seller';
export type PromoOwnerRole = 'admin' | 'seller';
export type ShippingPromoStatus =
  | 'none'
  | 'pending_acceptance'
  | 'reserved'
  | 'settled'
  | 'reversed';
export type PromoWalletDeductionStatus =
  | 'not_applicable'
  | 'pending_acceptance'
  | 'reserved'
  | 'settled'
  | 'reversed'
  | 'blocked_insufficient_balance';

export interface PromoCode {
  promoId: string;
  code: string;
  title: string;
  description: string;
  ownerRole: PromoOwnerRole;
  fundingSource: PromoFundingSource;
  ownerUid: string;
  storeId: string;
  storeName: string;
  scope: PromoScope;
  applicableStoreIds: string[];
  applicableDishIds: string[];
  discountType: PromoDiscountType;
  discountValue: number;
  minOrderAmount: number;
  maxDiscountAmount: number;
  allowStacking: boolean;
  startAtMs: number;
  expiresAtMs: number;
  maxTotalRedemptions: number;
  maxRedemptionsPerCustomer: number;
  usedCount: number;
  totalDiscountGranted: number;
  totalShippingDiscountGranted: number;
  isActive: boolean;
  isPaused: boolean;
  createdByUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface PromoRedemption {
  redemptionId: string;
  promoId: string;
  promoCode: string;
  promoTitle: string;
  discountType: PromoDiscountType;
  fundingSource: PromoFundingSource;
  scope: PromoScope;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  customerEmail: string;
  storeId: string;
  storeName: string;
  sellerUid: string;
  foodSubtotal: number;
  originalDeliveryFee: number;
  foodDiscountAmount: number;
  shippingDiscountAmount: number;
  totalDiscountAmount: number;
  sellerFundedAmount: number;
  platformFundedAmount: number;
  walletDeductionStatus: PromoWalletDeductionStatus;
  walletTransactionId: string;
  reversalTransactionId: string;
  status: 'active' | 'cancelled' | 'refunded';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
  createdAtMs: number;
}

export interface PromoCustomerUsage {
  usageId: string;
  promoId: string;
  promoCode: string;
  customerId: string;
  count: number;
  lastOrderId: string;
  updatedAt: TimestampLike;
}

export interface CartStoreGroup {
  storeId: string;
  storeName: string;
  storeOwnerUid: string;
  items: CartItem[];
  subtotal: number;
  deliveryFee: number;
  deliveryDistanceKm?: number | null;
  deliveryDistanceMeters?: number | null;
  deliveryDurationMinutes?: number | null;
  deliveryRouteSource?: 'google_routes' | 'osrm_road' | 'barangay_flat' | '';
  deliveryFeeSource?: 'distance_based' | 'distance_bracket' | 'distance_formula' | 'barangay_flat' | '';
  deliveryFeeBreakdown?: string;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
}

export interface StorePromoEvaluation {
  eligible: boolean;
  reason?: string;
  storeId: string;
  storeName: string;
  eligibleSubtotal: number;
  foodDiscount: number;
  shippingDiscount: number;
  totalSavings: number;
  sellerFundedAmount: number;
  platformFundedAmount: number;
  sellerFundedShippingAmount: number;
  finalDeliveryFee: number;
  finalPayable: number;
  discountedDishIds: string[];
}

export interface DishPromoBadgeInfo {
  promo: PromoCode;
  badgeText: string;
  originalPrice: number;
  discountedPrice: number;
  discountAmount: number;
  isFreeShipping: boolean;
}

export type DeliveryFeeMode = 'distance_based';

export interface DeliveryDistanceBracket {
  id: string;
  minKm: number;
  maxKm: number;
  fee: number;
}

export interface DeliveryCoverageSettings {
  feeMode: DeliveryFeeMode;
  useDistanceBrackets: boolean;
  baseFee: number;
  baseKmIncluded: number;
  perKmRate: number;
  minDeliveryFee: number;
  maxDeliveryFee: number;
  maxDeliveryDistanceKm: number;
  flagshipStoreLat: number;
  flagshipStoreLng: number;
  distanceBrackets: DeliveryDistanceBracket[];
  updatedByAdminUid?: string;
  updatedAt?: TimestampLike;
}

export interface RouteDistanceResult {
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationMinutes: number;
  source: 'google_routes' | 'osrm_road';
  encodedPolyline?: string;
}

export interface LiveRiderTrackingPoint {
  activeOrderId: string;
  orderNumber?: string;
  customerId?: string;
  riderId: string;
  riderDocId?: string;
  riderAuthUid: string;
  riderName?: string;
  riderPhone?: string;
  vehicleType?: string;
  plateNumber?: string;
  latitude: number;
  longitude: number;
  heading?: number | null;
  speedMps?: number | null;
  accuracyMeters?: number | null;
  timestamp: string;
  updatedAtMs: number;
  status: 'active' | 'stopped';
  connectionState?: 'online' | 'reconnecting';
}

export interface TrackingAccessRecord {
  orderId: string;
  customerId: string;
  riderAuthUid: string;
  riderId: string;
  storeOwnerUid?: string;
  status: string;
  updatedAtMs: number;
}

// === Bailen AI Assistant, Knowledge Base & Support Ticket System ===

export type AiKnowledgeAudience = 'customer' | 'seller' | 'both';

export type AiKnowledgeCategory =
  | 'Customer FAQs'
  | 'Seller FAQs'
  | 'App Tutorials'
  | 'Delivery Policies'
  | 'Seller Policies'
  | 'Customer Policies'
  | 'Payment Information'
  | 'Store & Marketplace Information';

export interface AiKnowledgeEntry {
  entryId: string;
  title: string;
  category: AiKnowledgeCategory;
  audience: AiKnowledgeAudience;
  tags: string[];
  content: string;
  isPublished: boolean;
  priority: number;
  updatedByAdminUid: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type AiConversationRole = 'customer' | 'seller';
export type AiConfidenceLevel = 'high' | 'medium' | 'low';

export interface AiConversation {
  conversationId: string;
  userId: string;
  userRole: AiConversationRole;
  userName: string;
  storeId?: string;
  storeName?: string;
  title: string;
  lastMessagePreview: string;
  messageCount: number;
  sharedWithSupport: boolean;
  linkedTicketId?: string;
  linkedTicketNumber?: string;
  createdAtMs: number;
  updatedAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface AiChatMessage {
  messageId: string;
  conversationId: string;
  userId: string;
  userRole: AiConversationRole;
  sender: 'user' | 'assistant' | 'system';
  text: string;
  confidence?: AiConfidenceLevel;
  needsHumanSupport?: boolean;
  escalationReason?: string;
  suggestedTicketSubject?: string;
  suggestedTicketCategory?: string;
  quickFollowUps?: string[];
  sourceTitles?: string[];
  createdAtMs: number;
  createdAt: TimestampLike;
}

export type SupportTicketUserType = 'customer' | 'seller';

export type SupportTicketStatus =
  | 'New'
  | 'Pending'
  | 'In Progress'
  | 'Replied'
  | 'Resolved'
  | 'Closed';

export type SupportTicketPriority = 'Low' | 'Normal' | 'High' | 'Urgent';

export interface SupportTicket {
  ticketId: string;
  ticketNumber: string;
  userId: string;
  userType: SupportTicketUserType;
  userName: string;
  userEmail: string;
  storeId?: string;
  storeName?: string;
  category: string;
  subject: string;
  description: string;
  status: SupportTicketStatus;
  priority: SupportTicketPriority;
  conversationId?: string;
  assignedAdminUid?: string;
  assignedAdminName?: string;
  lastMessagePreview: string;
  lastMessageAtMs: number;
  unreadByAdmin: boolean;
  unreadByUser: boolean;
  closedAtMs?: number | null;
  resolvedAtMs?: number | null;
  createdAtMs: number;
  updatedAtMs: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface SupportTicketMessage {
  messageId: string;
  ticketId: string;
  ticketOwnerUid: string;
  senderUid: string;
  senderName: string;
  senderRole: 'customer' | 'seller' | 'admin';
  text: string;
  createdAtMs: number;
  createdAt: TimestampLike;
}

export interface AiUsageSettings {
  settingId: 'default';
  isEnabled: boolean;
  perUserPerMinuteLimit: number;
  perUserDailyLimit: number;
  globalDailyLimit: number;
  maxHistoryMessages: number;
  maxResponseSentences: number;
  updatedByAdminUid?: string;
  updatedAt?: TimestampLike;
  updatedAtMs?: number;
}

export interface AiUsageLog {
  logId: string;
  userId: string;
  userRole: AiConversationRole;
  userName: string;
  conversationId: string;
  model: string;
  confidence: AiConfidenceLevel;
  escalated: boolean;
  fallbackUsed: boolean;
  promptChars: number;
  responseChars: number;
  latencyMs: number;
  dateKey: string;
  createdAtMs: number;
  createdAt: TimestampLike;
}

export interface AiAssistantReplyPayload {
  reply: string;
  confidence: AiConfidenceLevel;
  needsHumanSupport: boolean;
  escalationReason: string;
  suggestedTicketSubject: string;
  suggestedTicketCategory: string;
  quickFollowUps: string[];
  sourceTitles: string[];
  fallbackUsed: boolean;
  rateLimited?: boolean;
  modelUsed: string;
}

export type LegalAcceptancePlatform = 'Android' | 'Web';

export interface CustomerLegalAcceptance {
  acceptanceId: string;
  customerUid: string;
  termsAccepted: boolean;
  termsVersion: string;
  termsAcceptedAt: TimestampLike;
  privacyPolicyAccepted: boolean;
  privacyPolicyVersion: string;
  privacyPolicyAcceptedAt: TimestampLike;
  platform: LegalAcceptancePlatform;
  acceptanceStatus: 'accepted';
}

// === Seller Terms, Packaging Checklist, Violations/Appeals, Refund Disputes & Featured Store Ads ===

export type SellerTermsVersionStatus = 'draft' | 'published' | 'archived';

export interface SellerTermsSectionItem {
  number: number;
  title: string;
  heading: string;
  body?: string;
  blocks: Array<{ type: 'paragraph'; text: string } | { type: 'bullets'; items: string[] }>;
}

export interface SellerTermsVersion {
  versionId: string;
  version: string;
  effectiveDate: string;
  title: string;
  summaryOfChanges: string;
  updateSummary?: string;
  introParagraphs: string[];
  sections: SellerTermsSectionItem[];
  status: SellerTermsVersionStatus;
  createdByAdminUid: string;
  publishedByAdminUid?: string;
  publishedAt?: TimestampLike | null;
  publishedAtMs?: number;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface SellerTermsAcceptance {
  acceptanceId: string;
  sellerUid: string;
  storeId: string;
  applicationId: string;
  storeName: string;
  sellerName: string;
  sellerEmail: string;
  termsVersion: string;
  termsVersionId: string;
  termsDocRef: string;
  acceptanceStatus: 'accepted';
  acceptedTermsCheckboxText: string;
  platform: LegalAcceptancePlatform;
  source: 'registration' | 'reacceptance';
  registrationDate: string;
  acceptedAt: TimestampLike;
  acceptedAtMs: number;
}

export interface SellerPackagingChecklistPayload {
  cleanAppropriateContainers: boolean;
  lidsAndSealsSecured: boolean;
  liquidsLeakResistant: boolean;
  securedAgainstTippingSpilling: boolean;
  properlyPackedReadyForPickup: boolean;
}

export interface SellerPackagingConfirmation extends SellerPackagingChecklistPayload {
  confirmationId?: string;
  orderId: string;
  orderNumber: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  allConfirmed?: boolean;
  confirmedAllFive?: boolean;
  checklistTexts?: string[];
  confirmedAt: TimestampLike;
  confirmedAtMs: number;
}

export type PackagingReportReason =
  | 'unsealed_food'
  | 'leaking_liquid'
  | 'unsafe_container'
  | 'missing_items_at_pickup'
  | 'incorrect_order_handover'
  | 'other';

export type PackagingReportStatus =
  | 'pending_review'
  | 'reviewed_valid'
  | 'dismissed'
  | 'strike_issued';

export interface PackagingReport {
  reportId: string;
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  sellerUid: string;
  riderId: string;
  riderName: string;
  reason: PackagingReportReason;
  notes: string;
  evidenceUrl?: string;
  status: PackagingReportStatus;
  adminNotes: string;
  linkedViolationId: string;
  reviewedByAdminUid: string;
  reviewedAt?: TimestampLike | null;
  createdAt: TimestampLike;
  createdAtMs: number;
  updatedAt: TimestampLike;
}

export type SellerViolationType =
  | 'confirmed_order_cancellation'
  | 'missed_order_fulfillment'
  | 'packaging_non_compliance'
  | 'unauthorized_price_markup'
  | 'repeat_operational_breach'
  | 'other_policy_breach';

export type SellerViolationAction = 'warning' | 'final_warning' | 'temporary_suspension' | 'exempted';
export type SellerViolationStatus = 'active' | 'appealed' | 'dismissed' | 'exempted';

export interface SellerViolation {
  violationId: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  orderId: string;
  orderNumber: string;
  reportId: string;
  violationType: SellerViolationType;
  strikeNumber: number;
  actionTaken: SellerViolationAction;
  reason: string;
  validReasonExemption: boolean;
  exemptionNotes: string;
  suspensionDays: number;
  suspensionUntilMs: number | null;
  status: SellerViolationStatus;
  issuedByAdminUid: string;
  resolvedByAdminUid?: string;
  resolutionNote?: string;
  createdAt: TimestampLike;
  createdAtMs: number;
  updatedAt: TimestampLike;
}

export type SellerAppealStatus = 'pending' | 'approved_reinstated' | 'rejected';

export interface SellerAppeal {
  appealId: string;
  violationId: string;
  sellerUid: string;
  sellerName: string;
  storeId: string;
  storeName: string;
  subject: string;
  explanation: string;
  evidenceUrl?: string;
  status: SellerAppealStatus;
  adminDecisionNote: string;
  reviewedByAdminUid: string;
  reviewedAt?: TimestampLike | null;
  createdAt: TimestampLike;
  createdAtMs: number;
  updatedAt: TimestampLike;
}

export type RefundDisputeStatus = 'pending' | 'approved' | 'rejected' | 'completed';

export interface RefundDispute {
  disputeId: string;
  orderId: string;
  orderNumber: string;
  customerId: string;
  customerName: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  refundAmount: number;
  commissionAmount: number;
  reason: string;
  sellerEvidenceNote: string;
  status: RefundDisputeStatus;
  deductedFromSellerWallet: boolean;
  walletTransactionId: string;
  commissionReversed: boolean;
  adminResolutionNote: string;
  createdByUid: string;
  resolvedByAdminUid: string;
  createdAt: TimestampLike;
  createdAtMs: number;
  updatedAt: TimestampLike;
}

export type FeaturedStorePlanKey = '1d' | '7d' | '30d';

export interface FeaturedStorePlanConfig {
  planKey: FeaturedStorePlanKey;
  durationDays: number;
  label: string;
  price: number;
  enabled: boolean;
}

export interface FeaturedStoreSettings {
  settingId: 'default';
  enabled: boolean;
  defaultPriority: number;
  plans: Record<FeaturedStorePlanKey, FeaturedStorePlanConfig>;
  updatedByAdminUid: string;
  updatedAt: TimestampLike;
}

export interface FeaturedStoreSubscription {
  subscriptionId: string;
  storeId: string;
  storeName: string;
  sellerUid: string;
  sellerName: string;
  planKey: FeaturedStorePlanKey;
  durationDays: number;
  planLabel: string;
  amountPaid: number;
  paymentId: string;
  walletTransactionId: string;
  idempotencyKey: string;
  isRenewal: boolean;
  previousSubscriptionId?: string;
  purchasedAt: TimestampLike;
  activatedAt: TimestampLike;
  expiresAt: TimestampLike;
  purchasedAtMs: number;
  activatedAtMs: number;
  expiresAtMs: number;
  status: 'active' | 'expired' | 'renewed' | 'cancelled';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export interface FeaturedStorePayment {
  paymentId: string;
  subscriptionId: string;
  storeId: string;
  storeName: string;
  sellerUid: string;
  sellerName: string;
  planKey: FeaturedStorePlanKey;
  durationDays: number;
  planLabel: string;
  paymentType: 'initial' | 'renewal';
  idempotencyKey: string;
  amount: number;
  previousBalance: number;
  newBalance: number;
  walletTransactionId: string;
  expiresAtMs?: number;
  status: 'completed';
  authorizedSource: 'featured_store_payment' | 'cloud_function';
  createdAt: TimestampLike;
  createdAtMs: number;
}


