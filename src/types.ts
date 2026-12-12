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

export type PaymentStatus = 'pending_collection' | 'collected';

export type ActorRole = 'customer' | 'admin' | 'rider';

export type AppPortal = 'customer' | 'admin' | 'rider';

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
  name: string;
  category: MenuCategory;
  description: string;
  price: number;
  servingSize: string;
  imageUrl: string;
  isAvailable: boolean;
  isFeatured: boolean;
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
  uid: string;
  authUid?: string;
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
}

export type RiderNotificationType =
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

export type CodReconciliationStatus = 'pending_verification' | 'verified' | 'discrepancy';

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
}

export interface StatusHistoryEntry {
  status: OrderStatus;
  note: string;
  timestampMs: number;
  actorRole: ActorRole;
}

export interface Order {
  id: string;
  orderId?: string;
  orderNumber: string;
  idempotencyKey: string;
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
  pickedUpAt?: TimestampLike;
  deliveredAt?: TimestampLike;
  cancelledAt?: TimestampLike;
}

export interface CartItem {
  cartItemId: string;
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

export interface AdSlide {
  id: string;
  title: string;
  subtitle: string;
  mediaType: AdSlideMediaType;
  mediaUrl: string;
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
  | 'customer_message';

export type AdminNotificationActionTarget = 'order' | 'conversation';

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
  actionTarget: AdminNotificationActionTarget;
  isRead: boolean;
  source: 'cloud_function' | 'client_sync';
  createdAt: TimestampLike;
  updatedAt: TimestampLike;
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


