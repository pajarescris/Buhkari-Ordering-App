import type { MenuCategory, OrderStatus, TimestampLike } from '../types';

export const BRAND_LOGO_URL = '/assets/bailen-food-hub-logo.png';
export const RIDER_SPLASH_LOGO_URL = '/rider-splash-logo.png';
export const RIDER_ICON_URL = '/rider-icon-512x512.png';
export const ADMIN_SPLASH_LOGO_URL = '/admin-splash-logo.png';
export const ADMIN_ICON_URL = '/admin-icon-512x512.png';

export const FOOD_IMAGES = {
  heroFeast: '/src/assets/images/hero_royal_feast_1796394186785.jpg',
  chickenBukhari: '/src/assets/images/dish_chicken_bukhari_1796394185331.jpg',
  royalBiryani: '/src/assets/images/dish_royal_biryani_1796394187036.jpg',
  beefKabsa: '/src/assets/images/dish_beef_kabsa_1796394187499.jpg',
  lambMandi: '/src/assets/images/dish_lamb_mandi_1796394187529.jpg',
  arabianSides: '/src/assets/images/dish_arabian_sides_1796394186895.jpg',
} as const;

export const IMAGE_PRESETS: { label: string; url: string }[] = [
  { label: 'Chicken Bukhari', url: FOOD_IMAGES.chickenBukhari },
  { label: 'Royal Biryani', url: FOOD_IMAGES.royalBiryani },
  { label: 'Spiced Beef Kabsa', url: FOOD_IMAGES.beefKabsa },
  { label: 'Smoked Lamb Mandi', url: FOOD_IMAGES.lambMandi },
  { label: 'Arabian Sides & Shawarma', url: FOOD_IMAGES.arabianSides },
  { label: 'Royal Group Feast', url: FOOD_IMAGES.heroFeast },
];

export interface StarterMenuItemSeed {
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
}

// Signature Bailen Food Hub menu catalog that Admin can publish with one tap or customize freely
export const SIGNATURE_MENU_SEEDS: StarterMenuItemSeed[] = [
  {
    id: 'dish_chicken_bukhari_solo',
    name: 'Signature Chicken Bukhari',
    category: 'Bukhari',
    description:
      'Golden spice-roasted chicken quarter over fragrant saffron-carrot basmati rice topped with toasted almonds, golden raisins, and dakos salsa.',
    price: 265,
    servingSize: 'Good for 1',
    imageUrl: FOOD_IMAGES.chickenBukhari,
    isAvailable: true,
    isFeatured: true,
    sortOrder: 1,
  },
  {
    id: 'dish_royal_chicken_biryani',
    name: 'Royal Chicken Biryani',
    category: 'Biryani',
    description:
      'Layered saffron and aromatic long-grain basmati rice slow-steamed with tender spiced chicken, crispy shallots, fresh mint, and cool cucumber raita.',
    price: 275,
    servingSize: 'Good for 1',
    imageUrl: FOOD_IMAGES.royalBiryani,
    isAvailable: true,
    isFeatured: true,
    sortOrder: 2,
  },
  {
    id: 'dish_beef_kabsa_royal',
    name: 'Slow-Braised Beef Kabsa',
    category: 'Kabsa',
    description:
      'Tender cardamom and clove braised beef chunks over rich Arabian spiced basmati rice with roasted tomato, toasted pine nuts, and lime.',
    price: 345,
    servingSize: 'Good for 1',
    imageUrl: FOOD_IMAGES.beefKabsa,
    isAvailable: true,
    isFeatured: true,
    sortOrder: 3,
  },
  {
    id: 'dish_smoked_lamb_mandi',
    name: 'Smoked Lamb Shank Mandi',
    category: 'Mandi',
    description:
      'Fall-off-the-bone slow-cooked lamb shank over smoky yellow-and-white Arabian basmati rice paired with house spicy tomato dakos sauce.',
    price: 495,
    servingSize: 'Good for 1–2',
    imageUrl: FOOD_IMAGES.lambMandi,
    isAvailable: true,
    isFeatured: true,
    sortOrder: 4,
  },
  {
    id: 'dish_whole_chicken_bukhari_bilao',
    name: 'Royal Whole Chicken Bukhari Platter',
    category: 'Platters',
    description:
      'Whole roasted spiced chicken over a generous family mound of Bukhari basmati rice with roasted nuts, garlic toum, and spicy dakos dips.',
    price: 980,
    servingSize: 'Good for 4–5',
    imageUrl: FOOD_IMAGES.heroFeast,
    isAvailable: true,
    isFeatured: true,
    sortOrder: 5,
  },
  {
    id: 'dish_beef_biryani_solo',
    name: 'Spiced Beef Biryani',
    category: 'Biryani',
    description:
      'Richly seasoned braised beef folded into saffron-kissed basmati rice with caramelized onions, whole spices, and cooling yogurt raita.',
    price: 335,
    servingSize: 'Good for 1',
    imageUrl: FOOD_IMAGES.royalBiryani,
    isAvailable: true,
    isFeatured: false,
    sortOrder: 6,
  },
  {
    id: 'dish_chicken_shawarma_platter',
    name: 'Grilled Chicken Shawarma & Hummus',
    category: 'Sides & Drinks',
    description:
      'Char-grilled chicken shawarma wraps sliced with warm pita bread, silky olive-oil hummus, creamy garlic toum, and pickled vegetables.',
    price: 220,
    servingSize: 'Sharing Side',
    imageUrl: FOOD_IMAGES.arabianSides,
    isAvailable: true,
    isFeatured: false,
    sortOrder: 7,
  },
  {
    id: 'dish_mint_lemonade_pitcher',
    name: 'Fresh Arabian Mint Lemonade',
    category: 'Sides & Drinks',
    description:
      'Chilled hand-pressed lemon juice blended with fresh crushed garden mint leaves for a crisp, refreshing finish to spiced rice.',
    price: 95,
    servingSize: '500 ml bottle',
    imageUrl: FOOD_IMAGES.arabianSides,
    isAvailable: true,
    isFeatured: false,
    sortOrder: 8,
  },
];

export function formatPHP(amount: number): string {
  return `₱${amount.toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function generateOrderNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `BH-${y}${m}${d}-${suffix}`;
}

export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export const ORDER_STATUS_META: Record<
  OrderStatus,
  { label: string; shortLabel: string; description: string; stepIndex: number }
> = {
  placed: {
    label: 'Order Placed',
    shortLabel: 'Order Placed',
    description: 'Your Bailen Food Hub order has been successfully placed. Please wait for confirmation.',
    stepIndex: 0,
  },
  confirmed: {
    label: 'Confirmed',
    shortLabel: 'Confirmed',
    description: 'Good news! Bailen Food Hub has confirmed your order.',
    stepIndex: 1,
  },
  preparing: {
    label: 'Preparing',
    shortLabel: 'Preparing',
    description: 'Our kitchen is now preparing your delicious order.',
    stepIndex: 2,
  },
  ready_for_delivery: {
    label: 'Ready for Delivery',
    shortLabel: 'Ready for Delivery',
    description: 'Your order is ready for delivery and waiting for rider pickup.',
    stepIndex: 3,
  },
  rider_assigned: {
    label: 'Ready for Delivery',
    shortLabel: 'Rider Assigned',
    description: 'A Bailen Food Hub rider has been assigned and is preparing for pickup.',
    stepIndex: 3,
  },
  out_for_delivery: {
    label: 'Out for Delivery',
    shortLabel: 'Out for Delivery',
    description: 'Your Bailen Food Hub order is now out for delivery. Please get ready to receive it.',
    stepIndex: 4,
  },
  delivered: {
    label: 'Delivered',
    shortLabel: 'Delivered',
    description: 'Your order has been delivered. Thank you for choosing Bailen Food Hub!',
    stepIndex: 5,
  },
  cancelled: {
    label: 'Cancelled',
    shortLabel: 'Cancelled',
    description: 'Your order has been cancelled. Please check your order details for more information.',
    stepIndex: -1,
  },
};

export const TRACKING_STEPS: OrderStatus[] = [
  'placed',
  'confirmed',
  'preparing',
  'ready_for_delivery',
  'out_for_delivery',
  'delivered',
];

export interface RiderMilestoneTimestamps {
  arrivedAtStoreMs: number;
  pickedUpMs: number;
  onTheWayMs: number;
  arrivedAtCustomerMs: number;
  deliveredMs: number;
}

export function getRiderMilestoneTimestamps(order: {
  arrivedAtStoreAt?: TimestampLike;
  pickedUpAt?: TimestampLike;
  onTheWayAt?: TimestampLike;
  arrivedAtCustomerAt?: TimestampLike;
  deliveredAt?: TimestampLike;
  statusHistory?: Array<{ status: string; newStatus?: string; timestampMs: number }>;
}): RiderMilestoneTimestamps {
  const history = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  const fromHistory = (stageKey: string) =>
    history.find((h) => h.newStatus === stageKey || h.status === stageKey)?.timestampMs || 0;

  return {
    arrivedAtStoreMs:
      getTimestampMs(order.arrivedAtStoreAt) || fromHistory('arrived_at_store'),
    pickedUpMs:
      getTimestampMs(order.pickedUpAt) ||
      fromHistory('picked_up') ||
      fromHistory('out_for_delivery'),
    onTheWayMs:
      getTimestampMs(order.onTheWayAt) || fromHistory('on_the_way'),
    arrivedAtCustomerMs:
      getTimestampMs(order.arrivedAtCustomerAt) || fromHistory('arrived_at_customer'),
    deliveredMs:
      getTimestampMs(order.deliveredAt) || fromHistory('delivered'),
  };
}

export function getOrderStageTimestamp(
  order: {
    createdAt?: TimestampLike;
    confirmedAt?: TimestampLike;
    preparingAt?: TimestampLike;
    readyForDeliveryAt?: TimestampLike;
    arrivedAtStoreAt?: TimestampLike;
    pickedUpAt?: TimestampLike;
    onTheWayAt?: TimestampLike;
    arrivedAtCustomerAt?: TimestampLike;
    deliveredAt?: TimestampLike;
    cancelledAt?: TimestampLike;
    statusHistory?: Array<{ status: OrderStatus; newStatus?: string; timestampMs: number }>;
  },
  stage: OrderStatus
): number {
  const fromDedicated = (() => {
    switch (stage) {
      case 'placed':
        return getTimestampMs(order.createdAt);
      case 'confirmed':
        return getTimestampMs(order.confirmedAt);
      case 'preparing':
        return getTimestampMs(order.preparingAt);
      case 'ready_for_delivery':
      case 'rider_assigned':
        return getTimestampMs(order.readyForDeliveryAt);
      case 'out_for_delivery':
        return (
          getTimestampMs(order.onTheWayAt) ||
          getTimestampMs(order.pickedUpAt)
        );
      case 'delivered':
        return getTimestampMs(order.deliveredAt);
      case 'cancelled':
        return getTimestampMs(order.cancelledAt);
    }
  })();

  if (fromDedicated > 0) return fromDedicated;

  const history = Array.isArray(order.statusHistory) ? order.statusHistory : [];
  if (stage === 'ready_for_delivery') {
    const match = history.find(
      (h) => h.status === 'ready_for_delivery' || h.status === 'rider_assigned'
    );
    return match?.timestampMs || 0;
  }
  const match = history.find((h) => h.status === stage);
  return match?.timestampMs || 0;
}

export function getTimestampMs(
  ts: TimestampLike | undefined
): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts.toMillis === 'function') return ts.toMillis();
  return 0;
}

export function formatDateTime(
  ts: string | number | { toMillis?: () => number } | null | undefined
): string {
  const ms = getTimestampMs(ts);
  if (!ms) return '—';
  return new Intl.DateTimeFormat('en-PH', {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(ms));
}

export function sanitizeStr(value: string, maxLen: number): string {
  return value.trim().slice(0, maxLen);
}
