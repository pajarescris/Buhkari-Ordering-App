import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  formatCompleteDeliveryAddress,
} from './bailen';
import { BRAND_LOGO_URL, ORDER_STATUS_META } from './catalog';
import {
  buildGoogleMapsNavigationUrl,
  buildGoogleMapsPinUrl,
  getOrderCoordinates,
  isValidLatLng,
} from './maps';

export interface LatLng {
  lat: number;
  lng: number;
}
import {
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  type MarketplaceStore,
  type Order,
  type OrderStatus,
  type Rider,
  type RiderDeliveryStage,
} from '../types';

export type RiderWorkflowAction =
  | 'acknowledge'
  | 'arrive_store'
  | 'pickup'
  | 'start_delivery'
  | 'arrive_customer'
  | 'deliver';

export interface ResolvedSellerPickupDetails {
  storeId: string;
  storeName: string;
  storeLogoUrl: string;
  sellerName: string;
  sellerPhone: string;
  barangay: string;
  streetAddress: string;
  completeAddress: string;
  operatingHours: string;
  pickupInstructions: string;
  coordinates: LatLng | null;
  mapAddress: string;
  hasPin: boolean;
  isFlagship: boolean;
}

export interface ResolvedCustomerDeliveryDetails {
  orderId: string;
  orderNumber: string;
  customerName: string;
  customerPhone: string;
  barangay: string;
  houseNumber: string;
  streetAddress: string;
  landmark: string;
  completeAddress: string;
  additionalAddressDetails: string;
  deliveryInstructions: string;
  coordinates: LatLng | null;
  mapAddress: string;
  hasPin: boolean;
}

export interface UnifiedOrderStageInfo {
  code:
    | 'placed'
    | 'confirmed'
    | 'assigned'
    | 'preparing'
    | 'ready_for_pickup'
    | 'arrived_at_store'
    | 'picked_up'
    | 'on_the_way'
    | 'arrived_at_customer'
    | 'delivered'
    | 'cancelled';
  label: string;
  shortLabel: string;
  preparationStatusLabel: string;
  pickupDeliveryStatusLabel: string;
  tone: 'amber' | 'sky' | 'crimson' | 'emerald' | 'zinc';
  stepNumber: number; // 1..5 in rider sequential workflow (0 if cancelled)
}

export const RIDER_WORKFLOW_STEPS = [
  { step: 1, title: 'Navigate to Store', subtitle: 'Head to seller pickup location' },
  { step: 2, title: 'Arrived at Store', subtitle: 'Confirm arrival at seller' },
  { step: 3, title: 'Order Picked Up', subtitle: 'Verify items & confirm pickup' },
  { step: 4, title: 'Navigate to Customer', subtitle: 'En route & arrive at drop-off' },
  { step: 5, title: 'Successfully Delivered', subtitle: 'Hand over order & collect COD' },
] as const;

export const RIDER_STAGE_LABELS: Record<RiderDeliveryStage, string> = {
  assigned: 'Order Assigned to Rider',
  arrived_at_store: 'Rider Arrived at Store',
  picked_up: 'Order Picked Up',
  on_the_way: 'On the Way to Customer',
  arrived_at_customer: 'Rider Arrived at Customer Location',
  delivered: 'Successfully Delivered',
};

/**
 * Privacy policy enforcement: hide customer and seller contact details
 * (phone numbers, Call buttons, exact map pins, and navigation links)
 * once an order is completed or cancelled.
 */
export function isOrderCompletedForPrivacy(order: Pick<Order, 'status'>): boolean {
  return order.status === 'delivered' || order.status === 'cancelled';
}

/**
 * Extracts real coordinates from a MarketplaceStore strictly without substituting
 * estimated or default coordinates.
 */
export function getStoreExactCoordinates(
  store?: Pick<MarketplaceStore, 'latitude' | 'longitude'> | null
): LatLng | null {
  if (!store) return null;
  if (
    typeof store.latitude === 'number' &&
    typeof store.longitude === 'number' &&
    isValidLatLng(store.latitude, store.longitude)
  ) {
    return {
      lat: Number(store.latitude.toFixed(6)),
      lng: Number(store.longitude.toFixed(6)),
    };
  }
  return null;
}

/**
 * Resolves complete Seller / Pickup Details from the live Firestore store document
 * (and safe non-fabricated fallbacks for the flagship BUHKARI HOUSE kitchen).
 * Never substitutes estimated or default GPS coordinates when no real pin exists.
 */
export function resolveSellerPickupDetails(
  order: Order,
  liveStore?: MarketplaceStore | null
): ResolvedSellerPickupDetails {
  const storeId = liveStore?.storeId || order.storeId || FLAGSHIP_STORE_ID;
  const isFlagship = storeId === FLAGSHIP_STORE_ID;

  const storeName = (
    liveStore?.name ||
    (isFlagship ? FLAGSHIP_STORE_NAME : order.storeName || 'Partner Store')
  ).trim();
  const storeLogoUrl =
    (liveStore?.logoUrl || (isFlagship ? BRAND_LOGO_URL : '')).trim();
  const sellerName =
    (liveStore?.ownerName || (isFlagship ? 'Bailen Food Hub Kitchen Dispatch' : '')).trim();
  const sellerPhone = (liveStore?.ownerPhone || '').trim();

  const barangay = (liveStore?.barangay || (isFlagship ? 'Poblacion I' : '')).trim();
  const streetAddress = (liveStore?.streetAddress || '').trim();

  const composedAddress = [
    streetAddress,
    barangay ? `Brgy. ${barangay}` : '',
    liveStore?.city || BAILEN_MUNICIPALITY,
    liveStore?.province || BAILEN_PROVINCE,
  ]
    .filter(Boolean)
    .join(', ');

  const completeAddress = (
    liveStore?.completeAddress ||
    (streetAddress || barangay ? composedAddress : isFlagship ? `${BAILEN_MUNICIPALITY}, ${BAILEN_PROVINCE}` : '')
  ).trim();

  const operatingHours = (liveStore?.operatingHours || '').trim();
  const pickupInstructions = (liveStore?.pickupInstructions || '').trim();

  // Strictly real saved coordinates from Firestore store or order snapshot — NEVER fabricated
  const orderStoreCoords =
    typeof order.storeLatitude === 'number' &&
    typeof order.storeLongitude === 'number' &&
    isValidLatLng(order.storeLatitude, order.storeLongitude)
      ? {
          lat: Number(order.storeLatitude.toFixed(6)),
          lng: Number(order.storeLongitude.toFixed(6)),
        }
      : null;
  const coordinates = getStoreExactCoordinates(liveStore) || orderStoreCoords;
  const mapAddress = coordinates ? (liveStore?.mapAddress || '').trim() : '';

  return {
    storeId,
    storeName,
    storeLogoUrl,
    sellerName,
    sellerPhone,
    barangay,
    streetAddress,
    completeAddress,
    operatingHours,
    pickupInstructions,
    coordinates,
    mapAddress,
    hasPin: coordinates !== null,
    isFlagship,
  };
}

/**
 * Resolves complete Customer / Delivery Details strictly from the customer's
 * order & saved delivery profile snapshot. Never substitutes estimated or default GPS coordinates.
 */
export function resolveCustomerDeliveryDetails(order: Order): ResolvedCustomerDeliveryDetails {
  const addr = order.deliveryAddress;
  const customerName = (addr?.fullName || order.customerName || 'Customer').trim();
  const customerPhone = (addr?.mobileNumber || order.customerPhone || '').trim();
  const barangay = (addr?.barangay || order.barangay || '').trim();
  const houseNumber = (addr?.houseNumber || '').trim();
  const streetAddress = (addr?.streetAddress || '').trim();
  const landmark = (addr?.landmark || '').trim();
  const deliveryInstructions = (addr?.instructions || '').trim();

  const completeAddress = formatCompleteDeliveryAddress({
    houseNumber,
    streetAddress,
    barangay,
    city: addr?.city || BAILEN_MUNICIPALITY,
    province: addr?.province || BAILEN_PROVINCE,
  });

  const additionalParts = [
    houseNumber ? `House/Unit: ${houseNumber}` : '',
    streetAddress ? `Street: ${streetAddress}` : '',
    landmark ? `Landmark: ${landmark}` : '',
  ].filter(Boolean);

  // Strictly real saved coordinates from order/delivery profile — NEVER estimated/default
  const coordinates = getOrderCoordinates(order);
  const mapAddress = coordinates ? (addr?.mapAddress || order.mapAddress || '').trim() : '';

  return {
    orderId: order.id,
    orderNumber: order.orderNumber || order.id,
    customerName,
    customerPhone,
    barangay,
    houseNumber,
    streetAddress,
    landmark,
    completeAddress,
    additionalAddressDetails: additionalParts.join(' · '),
    deliveryInstructions,
    coordinates,
    mapAddress,
    hasPin: coordinates !== null,
  };
}

/**
 * Resolves the unified human-readable status across all 8 rider-visible order lifecycle states
 * while maintaining 100% backward compatibility with existing OrderStatus values.
 */
export function resolveUnifiedOrderStage(
  order: Pick<Order, 'status' | 'riderId' | 'assignedRiderId' | 'riderDeliveryStage' | 'riderAcknowledged'>
): UnifiedOrderStageInfo {
  const status = order.status;
  const stage = order.riderDeliveryStage || '';
  const hasRider = Boolean(order.riderId || order.assignedRiderId);

  if (status === 'cancelled') {
    return {
      code: 'cancelled',
      label: 'Cancelled',
      shortLabel: 'Cancelled',
      preparationStatusLabel: 'Order Cancelled',
      pickupDeliveryStatusLabel: 'Cancelled',
      tone: 'zinc',
      stepNumber: 0,
    };
  }

  if (status === 'delivered' || stage === 'delivered') {
    return {
      code: 'delivered',
      label: 'Successfully Delivered',
      shortLabel: 'Delivered',
      preparationStatusLabel: 'Completed',
      pickupDeliveryStatusLabel: 'Successfully Delivered',
      tone: 'emerald',
      stepNumber: 5,
    };
  }

  if (status === 'out_for_delivery') {
    if (stage === 'arrived_at_customer') {
      return {
        code: 'arrived_at_customer',
        label: 'Rider Arrived at Customer Location',
        shortLabel: 'Arrived at Customer',
        preparationStatusLabel: 'Ready & Picked Up',
        pickupDeliveryStatusLabel: 'Rider Arrived at Customer Location',
        tone: 'emerald',
        stepNumber: 4,
      };
    }
    if (stage === 'picked_up') {
      return {
        code: 'picked_up',
        label: 'Order Picked Up',
        shortLabel: 'Picked Up',
        preparationStatusLabel: 'Ready & Picked Up',
        pickupDeliveryStatusLabel: 'Order Picked Up',
        tone: 'sky',
        stepNumber: 3,
      };
    }
    return {
      code: 'on_the_way',
      label: 'On the Way to Customer',
      shortLabel: 'On the Way',
      preparationStatusLabel: 'Ready & Picked Up',
      pickupDeliveryStatusLabel: 'On the Way to Customer',
      tone: 'crimson',
      stepNumber: 4,
    };
  }

  // Pre-pickup stages (placed / confirmed / preparing / ready_for_delivery / rider_assigned)
  const prepLabel =
    status === 'preparing'
      ? 'Seller Preparing Order'
      : status === 'ready_for_delivery' || status === 'rider_assigned'
        ? 'Ready for Pickup'
        : status === 'confirmed'
          ? 'Confirmed by Seller'
          : ORDER_STATUS_META[status]?.label || 'Order Placed';

  if (stage === 'arrived_at_store') {
    return {
      code: 'arrived_at_store',
      label: 'Rider Arrived at Store',
      shortLabel: 'Arrived at Store',
      preparationStatusLabel: prepLabel,
      pickupDeliveryStatusLabel: 'Rider Arrived at Store',
      tone: 'sky',
      stepNumber: 2,
    };
  }

  if (status === 'preparing') {
    return {
      code: 'preparing',
      label: 'Seller Preparing Order',
      shortLabel: 'Preparing',
      preparationStatusLabel: 'Seller Preparing Order',
      pickupDeliveryStatusLabel: hasRider ? 'Order Assigned to Rider' : 'Awaiting Rider',
      tone: 'amber',
      stepNumber: 1,
    };
  }

  if (status === 'ready_for_delivery') {
    return {
      code: 'ready_for_pickup',
      label: 'Ready for Pickup',
      shortLabel: 'Ready for Pickup',
      preparationStatusLabel: 'Ready for Pickup',
      pickupDeliveryStatusLabel: hasRider
        ? order.riderAcknowledged
          ? 'Rider Heading to Store'
          : 'Order Assigned to Rider'
        : 'Awaiting Rider',
      tone: 'amber',
      stepNumber: 1,
    };
  }

  if (status === 'rider_assigned' || hasRider) {
    return {
      code: 'assigned',
      label: 'Order Assigned to Rider',
      shortLabel: 'Assigned',
      preparationStatusLabel: prepLabel,
      pickupDeliveryStatusLabel: 'Order Assigned to Rider',
      tone: 'amber',
      stepNumber: 1,
    };
  }

  return {
    code: status === 'confirmed' ? 'confirmed' : 'placed',
    label: ORDER_STATUS_META[status]?.label || 'Order Placed',
    shortLabel: ORDER_STATUS_META[status]?.shortLabel || 'Placed',
    preparationStatusLabel: prepLabel,
    pickupDeliveryStatusLabel: 'Pending Assignment',
    tone: 'amber',
    stepNumber: 1,
  };
}

/**
 * Determines which sequential rider actions are currently permitted on an assigned order.
 */
export function getAvailableRiderActions(order: Order): {
  canAcknowledge: boolean;
  canArriveAtStore: boolean;
  canPickup: boolean;
  canStartDelivery: boolean;
  canArriveAtCustomer: boolean;
  canDeliver: boolean;
  canReportIssue: boolean;
  needsCod: boolean;
  primaryNextAction: RiderWorkflowAction | null;
} {
  const status = order.status;
  const stage = order.riderDeliveryStage || '';
  const isPrePickup =
    status === 'confirmed' ||
    status === 'preparing' ||
    status === 'ready_for_delivery' ||
    status === 'rider_assigned';

  const canAcknowledge = isPrePickup && !order.riderAcknowledged && stage !== 'arrived_at_store';
  // Step 1 -> Step 2: Confirm Arrival at Store
  const canArriveAtStore = isPrePickup && stage !== 'arrived_at_store';
  // Step 2 -> Step 3: Confirm Order Picked Up ONLY after Arrived at Store is confirmed
  const canPickup = isPrePickup && stage === 'arrived_at_store';
  // Step 3 -> Step 4: Start Out for Delivery ONLY after Picked Up
  const canStartDelivery =
    status === 'out_for_delivery' && (stage === 'picked_up' || stage === '');
  // Step 4 -> Optional Arrival at Customer check-in once On the Way
  const canArriveAtCustomer =
    status === 'out_for_delivery' && stage === 'on_the_way';
  // Step 4 -> Step 5: Confirm Delivered once Out for Delivery (On the Way or Arrived at Customer)
  const canDeliver =
    status === 'out_for_delivery' &&
    (stage === 'on_the_way' || stage === 'arrived_at_customer');
  const canReportIssue = isPrePickup || status === 'out_for_delivery';
  const needsCod = status === 'delivered' && order.paymentStatus === 'pending_collection';

  let primaryNextAction: RiderWorkflowAction | null = null;
  if (isPrePickup) {
    primaryNextAction = stage === 'arrived_at_store' ? 'pickup' : 'arrive_store';
  } else if (status === 'out_for_delivery') {
    if (stage === 'picked_up' || stage === '') {
      primaryNextAction = 'start_delivery';
    } else {
      primaryNextAction = 'deliver';
    }
  }

  return {
    canAcknowledge,
    canArriveAtStore,
    canPickup,
    canStartDelivery,
    canArriveAtCustomer,
    canDeliver,
    canReportIssue,
    needsCod,
    primaryNextAction,
  };
}

/**
 * Builds an exact Google Maps navigation URL when coordinates exist,
 * or null when no real saved pin exists (preventing any estimated/default coordinates).
 */
export function buildExactNavigationUrl(coords: LatLng | null): string | null {
  if (!coords) return null;
  return buildGoogleMapsNavigationUrl(coords.lat, coords.lng);
}

export function buildExactPinViewUrl(coords: LatLng | null): string | null {
  if (!coords) return null;
  return buildGoogleMapsPinUrl(coords.lat, coords.lng);
}

/**
 * Address-text-only Google Maps navigation fallback (used ONLY when no GPS pin exists,
 * clearly marked in the UI as address-based navigation without fake coordinates).
 */
export function buildAddressOnlyGoogleMapsUrl(addressText: string): string | null {
  const clean = addressText.trim();
  if (!clean) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(clean)}&travelmode=driving`;
}

/**
 * Builds notification copy for BOTH Customer and Seller whenever a rider updates order progress.
 */
export function buildRiderStageNotificationCopy(params: {
  order: Pick<Order, 'id' | 'orderNumber' | 'storeName' | 'customerName'>;
  rider: Pick<Rider, 'fullName' | 'phone' | 'vehicleType' | 'plateNumber'>;
  stage: RiderDeliveryStage;
}): {
  canonicalOrderStatus: OrderStatus;
  dedupeSuffix: string;
  customerTitle: string;
  customerMessage: string;
  sellerTitle: string;
  sellerMessage: string;
} {
  const { order, rider, stage } = params;
  const storeName = order.storeName || FLAGSHIP_STORE_NAME;
  const orderNum = order.orderNumber || order.id;

  switch (stage) {
    case 'arrived_at_store':
      return {
        canonicalOrderStatus: 'ready_for_delivery',
        dedupeSuffix: 'arrived_at_store',
        customerTitle: `Rider Arrived at ${storeName}`,
        customerMessage: `Rider ${rider.fullName} has arrived at ${storeName} to pick up your order (${orderNum}).`,
        sellerTitle: `Rider Arrived for Pickup · ${orderNum}`,
        sellerMessage: `Rider ${rider.fullName} (${rider.vehicleType} · ${rider.plateNumber}) has arrived at your store to pick up order ${orderNum}.`,
      };
    case 'picked_up':
      return {
        canonicalOrderStatus: 'out_for_delivery',
        dedupeSuffix: 'picked_up',
        customerTitle: `Order Picked Up · ${orderNum}`,
        customerMessage: `Rider ${rider.fullName} has picked up your order from ${storeName} and is preparing to head to your delivery address.`,
        sellerTitle: `Order Picked Up by Rider · ${orderNum}`,
        sellerMessage: `Rider ${rider.fullName} confirmed pickup of order ${orderNum} from ${storeName}.`,
      };
    case 'on_the_way':
      return {
        canonicalOrderStatus: 'out_for_delivery',
        dedupeSuffix: 'on_the_way',
        customerTitle: `Your Order Is On Its Way!`,
        customerMessage: `Rider ${rider.fullName} is now on the way to your delivery location with order ${orderNum}. Please prepare exact COD if applicable.`,
        sellerTitle: `Rider On the Way to Customer · ${orderNum}`,
        sellerMessage: `Rider ${rider.fullName} is en route to deliver order ${orderNum} to ${order.customerName || 'the customer'}.`,
      };
    case 'arrived_at_customer':
      return {
        canonicalOrderStatus: 'out_for_delivery',
        dedupeSuffix: 'arrived_at_customer',
        customerTitle: `Rider Has Arrived at Your Location!`,
        customerMessage: `Rider ${rider.fullName} has arrived at your delivery address with order ${orderNum}. Please receive your order.`,
        sellerTitle: `Rider Arrived at Customer · ${orderNum}`,
        sellerMessage: `Rider ${rider.fullName} has arrived at the customer's delivery location for order ${orderNum}.`,
      };
    case 'delivered':
      return {
        canonicalOrderStatus: 'delivered',
        dedupeSuffix: 'delivered',
        customerTitle: `Order Successfully Delivered!`,
        customerMessage: `Your order (${orderNum}) from ${storeName} has been successfully delivered by ${rider.fullName}. Thank you for ordering with Bailen Food Hub!`,
        sellerTitle: `Order Successfully Delivered · ${orderNum}`,
        sellerMessage: `Order ${orderNum} was successfully delivered to ${order.customerName || 'the customer'} by rider ${rider.fullName}.`,
      };
    case 'assigned':
    default:
      return {
        canonicalOrderStatus: 'ready_for_delivery',
        dedupeSuffix: 'rider_assigned',
        customerTitle: `Rider Assigned to Your Order`,
        customerMessage: `Rider ${rider.fullName} has been assigned to deliver your order (${orderNum}) from ${storeName}.`,
        sellerTitle: `Rider Assigned · ${orderNum}`,
        sellerMessage: `Rider ${rider.fullName} (${rider.vehicleType} · ${rider.plateNumber}) has been assigned to pick up order ${orderNum}.`,
      };
  }
}

/**
 * Reliable clipboard copy helper that works inside iframes and mobile browsers.
 */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  const clean = text.trim();
  if (!clean) return false;
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(clean);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    if (typeof document !== 'undefined') {
      const ta = document.createElement('textarea');
      ta.value = clean;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return ok;
    }
  } catch {
    return false;
  }
  return false;
}
