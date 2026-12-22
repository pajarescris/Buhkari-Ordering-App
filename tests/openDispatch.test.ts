import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_DISPATCH_SETTINGS,
  PII_FORBIDDEN_DISPATCH_KEYS,
  buildDispatchItemSummary,
  buildPiiFreeDispatchPayload,
  computeEstimatedRiderSplit,
  isRiderEligibleForOpenDispatch,
  normalizeDeliveryDispatch,
  publishDispatchForReadyOrder,
} from '../src/lib/dispatchService';
import type { DeliveryDispatch, Order, Rider } from '../src/types';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord_test_001',
    orderNumber: 'ORD-8801',
    idempotencyKey: 'idem_8801',
    storeId: 'store_fish_01',
    storeName: 'Bailen Fresh Fish Market',
    storeOwnerUid: 'seller_uid_fish',
    customerId: 'cust_uid_01',
    customerName: 'Maria Santos',
    customerPhone: '09171234567',
    customerEmail: 'maria@example.com',
    deliveryAddress: {
      fullName: 'Maria Santos',
      mobileNumber: '09171234567',
      province: 'Cavite',
      city: 'General Emilio Aguinaldo (Bailen)',
      barangay: 'Poblacion 1',
      streetAddress: '123 Mabini St.',
      houseNumber: 'Unit 4B',
      landmark: 'Near Bailen Church',
      instructions: 'Call upon arrival',
    },
    barangay: 'Poblacion I',
    latitude: 14.205,
    longitude: 120.805,
    mapAddress: '123 Mabini St., Brgy. Poblacion I, Bailen',
    locationConfirmed: true,
    deliveryAreaId: 'poblacion_1',
    estimatedDeliveryTime: '25-35 mins',
    items: [
      {
        menuItemId: 'fish_01',
        name: 'Fresh Bangus (1kg)',
        unitPrice: 220,
        quantity: 2,
        lineTotal: 440,
      },
      {
        menuItemId: 'meat_01',
        name: 'Pork Kasim (1kg)',
        unitPrice: 360,
        quantity: 1,
        lineTotal: 360,
      },
    ],
    subtotal: 800,
    deliveryFee: 50,
    deliveryDistanceKm: 2.35,
    deliveryDurationMinutes: 8,
    totalAmount: 850,
    fulfillmentType: 'delivery',
    paymentMethod: 'COD',
    paymentStatus: 'pending_collection',
    status: 'ready_for_delivery',
    orderStatus: 'ready_for_delivery',
    riderId: '',
    assignedRiderId: '',
    riderName: '',
    riderPhone: '',
    riderAcknowledged: false,
    statusHistory: [],
    cancelReason: '',
    codCollectedAtMs: 0,
    codCollectedBy: '',
    createdAt: Date.now() - 180_000,
    updatedAt: Date.now(),
    readyForDeliveryAt: Date.now() - 30_000,
    ...overrides,
  };
}

function makeRider(overrides: Partial<Rider> = {}): Rider {
  return {
    id: 'rider_juan_example_com',
    riderId: 'RDR-1001',
    fullName: 'Juan Dela Cruz',
    email: 'juan@example.com',
    phone: '09181112222',
    mobileNumber: '09181112222',
    vehicleType: 'Motorcycle',
    plateNumber: 'ABC-1234',
    role: 'rider',
    isActive: true,
    accountStatus: 'active',
    isAvailable: true,
    availability: 'online',
    activeDispatchId: '',
    uid: 'rider_auth_uid_1',
    authUid: 'rider_auth_uid_1',
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

test('Strict Pre-Acceptance PII Isolation: forbidden customer & seller contact/GPS keys NEVER appear in dispatch payload', () => {
  const order = makeOrder();
  const payload = buildPiiFreeDispatchPayload({
    order,
    storeCategory: 'Fish',
    pickupBarangay: 'Poblacion II',
  });

  const payloadRecord = payload as Record<string, unknown>;
  for (const forbidden of PII_FORBIDDEN_DISPATCH_KEYS) {
    assert.equal(
      forbidden in payloadRecord,
      false,
      `Forbidden PII key "${forbidden}" leaked into deliveryDispatches payload`
    );
  }
  const serialized = JSON.stringify(payload);
  assert.equal(serialized.includes('Maria Santos'), false);
  assert.equal(serialized.includes('09171234567'), false);
  assert.equal(serialized.includes('123 Mabini St.'), false);
  assert.equal(serialized.includes('14.205'), false);

  assert.equal(payload.storeCategory, 'Fish');
  assert.equal(payload.pickupArea, 'Brgy. Poblacion 2, Bailen');
  assert.equal(payload.deliveryBarangay, 'Poblacion 1');
  assert.equal(payload.deliveryDistanceKm, 2.35);
  assert.equal(payload.deliveryFee, 50);
  assert.ok(payload.riderEarningsEstimate > 0);
  assert.equal(payload.itemCount, 3);
  assert.match(payload.itemSummaryPreview, /2x Fresh Bangus/);
});

test('Supports all store verticals: Food, Grocery, Meat, and Fish categories', () => {
  for (const cat of ['Food', 'Grocery', 'Meat', 'Fish']) {
    const payload = buildPiiFreeDispatchPayload({
      order: makeOrder({ storeName: `Bailen ${cat} Hub` }),
      storeCategory: cat,
      pickupBarangay: 'Castaneda',
    });
    assert.equal(payload.storeCategory, cat);
    assert.equal(payload.preparationStatus, 'ready_for_pickup');
    assert.equal(payload.status, 'available');
  }
});

test('Seller Status Trigger Gating: non-ready orders (placed/confirmed/preparing) and already-assigned orders do NOT create dispatches', async () => {
  for (const status of ['placed', 'confirmed', 'preparing', 'out_for_delivery', 'delivered', 'cancelled'] as const) {
    const res = await publishDispatchForReadyOrder({
      order: makeOrder({ status, orderStatus: status }),
      actorRole: 'seller',
      actorId: 'seller_uid_fish',
      actorName: 'Bailen Fresh Fish Market',
    });
    assert.equal(res.created, false);
    assert.equal(res.dispatch, null);
  }

  const assignedReadyRes = await publishDispatchForReadyOrder({
    order: makeOrder({ status: 'ready_for_delivery', riderId: 'rider_1' }),
    actorRole: 'seller',
    actorId: 'seller_uid_fish',
    actorName: 'Bailen Fresh Fish Market',
  });
  assert.equal(assignedReadyRes.created, false);
  assert.equal(assignedReadyRes.dispatch, null);
});

test('Rider Eligibility: strictly allows only active, online, free riders', () => {
  const freeOnlineRider = makeRider();
  assert.equal(isRiderEligibleForOpenDispatch(freeOnlineRider).eligible, true);

  const offlineRider = makeRider({ isAvailable: false, availability: 'offline' });
  assert.equal(isRiderEligibleForOpenDispatch(offlineRider).eligible, false);

  const inactiveRider = makeRider({ isActive: false, accountStatus: 'inactive' });
  assert.equal(isRiderEligibleForOpenDispatch(inactiveRider).eligible, false);

  const busyRider = makeRider({ activeDispatchId: 'ord_other_999' });
  assert.equal(isRiderEligibleForOpenDispatch(busyRider).eligible, false);

  // Same order double-check passes eligibility so idempotent retry works
  assert.equal(isRiderEligibleForOpenDispatch(busyRider, 'ord_other_999').eligible, true);
});

test('First-Come, First-Served Atomic Race Simulation: single winner + losing rider exact message + double-tap idempotency', () => {
  let dispatchState: DeliveryDispatch = normalizeDeliveryDispatch(
    'ord_test_001',
    buildPiiFreeDispatchPayload({ order: makeOrder(), storeCategory: 'Grocery' }) as Record<string, unknown>
  );
  const ridersState: Record<string, Rider> = {
    r1: makeRider({ id: 'r1', riderId: 'RDR-1001', fullName: 'Rider One' }),
    r2: makeRider({ id: 'r2', riderId: 'RDR-1002', fullName: 'Rider Two' }),
  };

  function atomicAcceptSim(riderKey: 'r1' | 'r2'): 'accepted' | 'already_yours' {
    const rider = ridersState[riderKey];
    if (!isRiderEligibleForOpenDispatch(rider, dispatchState.orderId).eligible) {
      throw new Error('Ineligible');
    }
    if (dispatchState.status === 'accepted' && dispatchState.assignedRiderDocId === rider.id) {
      return 'already_yours';
    }
    if (
      (dispatchState.status !== 'available' && dispatchState.status !== 'reopened') ||
      dispatchState.assignedRiderDocId !== ''
    ) {
      throw new Error('Sorry, this delivery has already been accepted by another rider.');
    }
    dispatchState = {
      ...dispatchState,
      status: 'accepted',
      assignedRiderDocId: rider.id,
      assignedRiderId: rider.riderId || rider.id,
      assignedRiderName: rider.fullName,
    };
    ridersState[riderKey] = { ...rider, activeDispatchId: dispatchState.orderId };
    return 'accepted';
  }

  // Concurrent Rider 1 wins
  assert.equal(atomicAcceptSim('r1'), 'accepted');
  assert.equal(ridersState.r1.activeDispatchId, 'ord_test_001');

  // Double-tap by winning Rider 1 returns idempotent confirmation
  assert.equal(atomicAcceptSim('r1'), 'already_yours');

  // Competing Rider 2 loses atomically with exact required error message
  assert.throws(() => atomicAcceptSim('r2'), {
    message: 'Sorry, this delivery has already been accepted by another rider.',
  });
  assert.equal(ridersState.r2.activeDispatchId, '');
});

test('Estimated rider earnings split and overdue settings defaults are valid', () => {
  const split = computeEstimatedRiderSplit(60);
  assert.equal(
    Number((split.riderEarningsEstimate + split.platformCommissionEstimate).toFixed(2)),
    60
  );
  assert.ok(split.riderEarningsEstimate > 0);
  assert.equal(DEFAULT_DISPATCH_SETTINGS.unassignedAlertThresholdMinutes, 5);
  assert.equal(DEFAULT_DISPATCH_SETTINGS.enableOverdueAdminAlerts, true);

  const summary = buildDispatchItemSummary({
    items: [
      { menuItemId: '1', name: 'Chicken Bukhari', unitPrice: 180, quantity: 2, lineTotal: 360 },
      { menuItemId: '2', name: 'Beef Shawarma', unitPrice: 120, quantity: 1, lineTotal: 120 },
      { menuItemId: '3', name: 'Hummus', unitPrice: 90, quantity: 1, lineTotal: 90 },
      { menuItemId: '4', name: 'Garlic Sauce', unitPrice: 25, quantity: 3, lineTotal: 75 },
    ],
  });
  assert.equal(summary.itemCount, 7);
  assert.match(summary.itemSummaryPreview, /\+1 more$/);
});
