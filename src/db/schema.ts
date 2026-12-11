import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  ProductCustomizationGroup,
  SelectedCustomizationOptionSnapshot,
} from '../types.ts';

export interface StoredOrderItemCustomizationSnapshot {
  selectedOptions: SelectedCustomizationOptionSnapshot[];
  addOns: string[];
  addOnPrices: Record<string, number>;
  addOnTotal: number;
  customizedUnitPrice: number;
  specialInstructions?: string;
}

export interface StoredDeliveryAddress {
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
  locationUpdatedAt?: string | null;
}

export const users = pgTable('users', {
  uid: text('uid').primaryKey(),
  displayName: text('display_name').notNull(),
  email: text('email').notNull(),
  mobileNumber: text('mobile_number').notNull().default(''),
  photoUrl: text('photo_url').notNull().default(''),
  defaultAddressId: text('default_address_id').notNull().default(''),
  isAdmin: boolean('is_admin').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const deliveryAddresses = pgTable('delivery_addresses', {
  id: text('id').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.uid, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  fullName: text('full_name').notNull(),
  mobileNumber: text('mobile_number').notNull(),
  province: text('province').notNull(),
  city: text('city').notNull(),
  barangay: text('barangay').notNull(),
  streetAddress: text('street_address').notNull(),
  houseNumber: text('house_number').notNull().default(''),
  landmark: text('landmark').notNull(),
  instructions: text('instructions').notNull().default(''),
  latitude: doublePrecision('latitude'),
  longitude: doublePrecision('longitude'),
  mapAddress: text('map_address').notNull().default(''),
  locationConfirmed: boolean('location_confirmed').notNull().default(false),
  locationUpdatedAt: timestamp('location_updated_at', { withTimezone: true }),
  isDefault: boolean('is_default').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const menuItems = pgTable('menu_items', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  category: text('category').notNull(),
  description: text('description').notNull(),
  price: doublePrecision('price').notNull(),
  servingSize: text('serving_size').notNull(),
  imageUrl: text('image_url').notNull().default(''),
  isAvailable: boolean('is_available').notNull().default(true),
  isFeatured: boolean('is_featured').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(10),
  customizationEnabled: boolean('customization_enabled').notNull().default(false),
  customizationGroups: jsonb('customization_groups')
    .$type<ProductCustomizationGroup[]>()
    .notNull()
    .default([]),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const deliveryAreas = pgTable('delivery_areas', {
  id: text('id').primaryKey(),
  province: text('province').notNull(),
  city: text('city').notNull(),
  barangay: text('barangay').notNull(),
  deliveryFee: doublePrecision('delivery_fee').notNull().default(0),
  feeConfigured: boolean('fee_configured').notNull().default(false),
  minOrderAmount: doublePrecision('min_order_amount').notNull().default(0),
  estimatedTime: text('estimated_time').notNull().default('30–45 mins'),
  isActive: boolean('is_active').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const riders = pgTable('riders', {
  id: text('id').primaryKey(),
  fullName: text('full_name').notNull(),
  email: text('email').notNull().unique(),
  phone: text('phone').notNull(),
  vehicleType: text('vehicle_type').notNull(),
  plateNumber: text('plate_number').notNull(),
  isActive: boolean('is_active').notNull().default(true),
  isAvailable: boolean('is_available').notNull().default(true),
  uid: text('uid').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orders = pgTable('orders', {
  id: text('id').primaryKey(),
  orderNumber: text('order_number').notNull().unique(),
  idempotencyKey: text('idempotency_key').notNull().unique(),
  customerId: text('customer_id')
    .notNull()
    .references(() => users.uid),
  customerEmail: text('customer_email').notNull(),
  deliveryAddress: jsonb('delivery_address').$type<StoredDeliveryAddress>().notNull(),
  deliveryAreaId: text('delivery_area_id')
    .notNull()
    .references(() => deliveryAreas.id),
  estimatedDeliveryTime: text('estimated_delivery_time').notNull(),
  subtotal: doublePrecision('subtotal').notNull(),
  deliveryFee: doublePrecision('delivery_fee').notNull(),
  totalAmount: doublePrecision('total_amount').notNull(),
  fulfillmentType: text('fulfillment_type').notNull().default('delivery'),
  paymentMethod: text('payment_method').notNull().default('COD'),
  paymentStatus: text('payment_status').notNull().default('pending_collection'),
  status: text('status').notNull().default('placed'),
  riderId: text('rider_id').notNull().default(''),
  riderName: text('rider_name').notNull().default(''),
  riderPhone: text('rider_phone').notNull().default(''),
  riderAcknowledged: boolean('rider_acknowledged').notNull().default(false),
  cancelReason: text('cancel_reason').notNull().default(''),
  codCollectedAtMs: bigint('cod_collected_at_ms', { mode: 'number' }).notNull().default(0),
  codCollectedBy: text('cod_collected_by').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const orderItems = pgTable('order_items', {
  id: serial('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  menuItemId: text('menu_item_id').notNull(),
  name: text('name').notNull(),
  basePrice: doublePrecision('base_price'),
  unitPrice: doublePrecision('unit_price').notNull(),
  quantity: integer('quantity').notNull(),
  lineTotal: doublePrecision('line_total').notNull(),
  customizationSnapshot: jsonb('customization_snapshot').$type<StoredOrderItemCustomizationSnapshot | null>(),
});

export const orderStatusHistory = pgTable('order_status_history', {
  id: serial('id').primaryKey(),
  orderId: text('order_id')
    .notNull()
    .references(() => orders.id, { onDelete: 'cascade' }),
  status: text('status').notNull(),
  note: text('note').notNull(),
  timestampMs: bigint('timestamp_ms', { mode: 'number' }).notNull(),
  actorRole: text('actor_role').notNull(),
});

export const fcmTokens = pgTable('fcm_tokens', {
  token: text('token').primaryKey(),
  userId: text('user_id')
    .notNull()
    .references(() => users.uid, { onDelete: 'cascade' }),
  role: text('role').notNull().default('customer'),
  platform: text('platform').notNull().default('web'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const notificationPreferences = pgTable('notification_preferences', {
  userId: text('user_id')
    .primaryKey()
    .references(() => users.uid, { onDelete: 'cascade' }),
  orderNotifications: boolean('order_notifications').notNull().default(true),
  messageNotifications: boolean('message_notifications').notNull().default(true),
  promotionalNotifications: boolean('promotional_notifications').notNull().default(true),
  generalAnnouncements: boolean('general_announcements').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const pushDispatchLogs = pgTable('push_dispatch_logs', {
  dedupeKey: text('dedupe_key').primaryKey(),
  notificationType: text('notification_type').notNull(),
  recipientUserId: text('recipient_user_id').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  targetCount: integer('target_count').notNull().default(0),
  sentCount: integer('sent_count').notNull().default(0),
  failedCount: integer('failed_count').notNull().default(0),
  deliveryStatus: text('delivery_status').notNull().default('sent'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const adSlides = pgTable('ad_slides', {
  id: text('id').primaryKey(),
  title: text('title').notNull().default(''),
  subtitle: text('subtitle').notNull().default(''),
  mediaType: text('media_type').notNull().default('image'),
  mediaUrl: text('media_url').notNull(),
  ctaLabel: text('cta_label').notNull().default(''),
  ctaTarget: text('cta_target').notNull().default('menu'),
  durationSeconds: integer('duration_seconds').notNull().default(5),
  sortOrder: integer('sort_order').notNull().default(10),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const usersRelations = relations(users, ({ many, one }) => ({
  addresses: many(deliveryAddresses),
  orders: many(orders),
  fcmTokens: many(fcmTokens),
  notificationPreference: one(notificationPreferences, {
    fields: [users.uid],
    references: [notificationPreferences.userId],
  }),
}));

export const deliveryAddressesRelations = relations(deliveryAddresses, ({ one }) => ({
  user: one(users, {
    fields: [deliveryAddresses.userId],
    references: [users.uid],
  }),
}));

export const ordersRelations = relations(orders, ({ one, many }) => ({
  customer: one(users, {
    fields: [orders.customerId],
    references: [users.uid],
  }),
  deliveryArea: one(deliveryAreas, {
    fields: [orders.deliveryAreaId],
    references: [deliveryAreas.id],
  }),
  items: many(orderItems),
  statusHistory: many(orderStatusHistory),
}));

export const orderItemsRelations = relations(orderItems, ({ one }) => ({
  order: one(orders, {
    fields: [orderItems.orderId],
    references: [orders.id],
  }),
}));

export const orderStatusHistoryRelations = relations(orderStatusHistory, ({ one }) => ({
  order: one(orders, {
    fields: [orderStatusHistory.orderId],
    references: [orders.id],
  }),
}));

export const fcmTokensRelations = relations(fcmTokens, ({ one }) => ({
  user: one(users, {
    fields: [fcmTokens.userId],
    references: [users.uid],
  }),
}));

export const notificationPreferencesRelations = relations(notificationPreferences, ({ one }) => ({
  user: one(users, {
    fields: [notificationPreferences.userId],
    references: [users.uid],
  }),
}));
