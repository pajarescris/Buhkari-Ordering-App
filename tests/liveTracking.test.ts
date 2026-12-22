import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  LIVE_GPS_MAX_INTERVAL_MS,
  LIVE_GPS_MIN_INTERVAL_MS,
  buildLiveTrackingPayload,
  calculateBearingDegrees,
  calculateHaversineKm,
  checkRtdbReachable,
  decodeEncodedPolyline,
  estimateEtaMinutes,
  interpolateAngleDegrees,
  interpolateLatLng,
  isTrackingIntervalElapsed,
  normalizeLiveTrackingSnapshot,
  resetRtdbReachabilityCacheForTests,
  resolveEffectiveRiderBearing,
  shortestAngleDeltaDegrees,
  shouldTrackOrderLiveGps,
  toFirestoreLiveTrackingPayload,
} from '../src/lib/liveTrackingService';
import { GMP_ATTRIBUTION_IDS, buildGoogleMapsNavigationUrl } from '../src/lib/maps';
import type { Order, Rider } from '../src/types';

function makeOrder(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord_live_001',
    orderNumber: 'ORD-9021',
    idempotencyKey: 'idem_9021',
    storeId: 'store_bailen_01',
    storeName: 'Bailen Grill House',
    storeOwnerUid: 'seller_uid_01',
    customerId: 'customer_uid_99',
    customerName: 'Juan Dela Cruz',
    customerPhone: '09181234567',
    customerEmail: 'juan@example.com',
    deliveryAddress: {
      fullName: 'Juan Dela Cruz',
      mobileNumber: '09181234567',
      province: 'Cavite',
      city: 'General Emilio Aguinaldo (Bailen)',
      barangay: 'Poblacion 1',
      streetAddress: '45 Aguinaldo Hwy',
      houseNumber: '12',
      landmark: 'Across Municipal Hall',
      instructions: 'Ring bell',
      latitude: 14.1865,
      longitude: 120.7995,
      locationConfirmed: true,
    },
    barangay: 'Poblacion I',
    latitude: 14.1865,
    longitude: 120.7995,
    deliveryAreaId: 'poblacion_1',
    estimatedDeliveryTime: '20-30 mins',
    items: [],
    subtotal: 350,
    deliveryFee: 35,
    totalAmount: 385,
    fulfillmentType: 'delivery',
    paymentMethod: 'COD',
    paymentStatus: 'pending_collection',
    status: 'out_for_delivery',
    riderId: 'rider_juan_at_bfh_ph',
    assignedRiderId: 'rider_juan_at_bfh_ph',
    riderName: 'Pedro Rider',
    riderPhone: '09195550101',
    riderAcknowledged: true,
    riderDeliveryStage: 'on_the_way',
    statusHistory: [],
    cancelReason: '',
    codCollectedAtMs: 0,
    codCollectedBy: '',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeRider(overrides: Partial<Rider> = {}): Rider {
  return {
    id: 'rider_juan_at_bfh_ph',
    riderId: 'RDR-1009',
    fullName: 'Pedro Rider',
    email: 'pedro@bfh.ph',
    phone: '09195550101',
    mobileNumber: '09195550101',
    vehicleType: 'Motorcycle',
    plateNumber: 'BFH-2026',
    isActive: true,
    isAvailable: true,
    uid: 'rider_auth_uid_55',
    authUid: 'rider_auth_uid_55',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
  };
}

test('shouldTrackOrderLiveGps enables GPS ONLY after Start Delivery and stops on delivered/cancelled', () => {
  assert.equal(shouldTrackOrderLiveGps(makeOrder({ status: 'placed', riderDeliveryStage: '' })), false);
  assert.equal(
    shouldTrackOrderLiveGps(makeOrder({ status: 'ready_for_delivery', riderDeliveryStage: '' })),
    false
  );
  assert.equal(
    shouldTrackOrderLiveGps(makeOrder({ status: 'rider_assigned', riderDeliveryStage: 'assigned' })),
    false
  );
  assert.equal(
    shouldTrackOrderLiveGps(makeOrder({ status: 'rider_assigned', riderDeliveryStage: 'picked_up' })),
    false
  );
  assert.equal(
    shouldTrackOrderLiveGps(makeOrder({ status: 'out_for_delivery', riderDeliveryStage: 'on_the_way' })),
    true
  );
  assert.equal(
    shouldTrackOrderLiveGps(
      makeOrder({ status: 'out_for_delivery', riderDeliveryStage: 'arrived_at_customer' })
    ),
    true
  );
  assert.equal(
    shouldTrackOrderLiveGps(makeOrder({ status: 'delivered', riderDeliveryStage: 'delivered' })),
    false
  );
  assert.equal(
    shouldTrackOrderLiveGps(makeOrder({ status: 'cancelled', riderDeliveryStage: 'on_the_way' })),
    false
  );
});

test('isTrackingIntervalElapsed enforces 10-15 second live GPS update cadence', () => {
  assert.ok(LIVE_GPS_MIN_INTERVAL_MS >= 10_000 && LIVE_GPS_MAX_INTERVAL_MS <= 15_000);
  assert.equal(isTrackingIntervalElapsed(0, 100_000), true);
  assert.equal(isTrackingIntervalElapsed(100_000, 108_000, 12_000), false);
  assert.equal(isTrackingIntervalElapsed(100_000, 112_000, 12_000), true);
  assert.equal(isTrackingIntervalElapsed(100_000, 115_000, 12_000), true);
});

test('buildLiveTrackingPayload builds a flat single latest coordinate object without GPS history', () => {
  const order = makeOrder();
  const rider = makeRider();
  const payload = buildLiveTrackingPayload({
    order,
    rider,
    riderAuthUid: 'rider_auth_uid_55',
    latitude: 14.18512345,
    longitude: 120.79598765,
    heading: 185.24,
    speedMps: 7.5,
    accuracyMeters: 8.6,
    timestampMs: 1_750_000_000_000,
  });

  assert.equal(payload.activeOrderId, order.id);
  assert.equal(payload.riderId, 'RDR-1009');
  assert.equal(payload.riderAuthUid, 'rider_auth_uid_55');
  assert.equal(payload.latitude, 14.185123);
  assert.equal(payload.longitude, 120.795988);
  assert.equal(payload.updatedAtMs, 1_750_000_000_000);
  assert.equal(payload.status, 'active');
  assert.equal((payload as unknown as Record<string, unknown>).history, undefined);
  assert.equal((payload as unknown as Record<string, unknown>).trail, undefined);
});

test('buildLiveTrackingPayload rejects invalid coordinates and normalizeLiveTrackingSnapshot validates bounds', () => {
  const order = makeOrder();
  const rider = makeRider();
  assert.throws(() =>
    buildLiveTrackingPayload({
      order,
      rider,
      riderAuthUid: 'rider_auth_uid_55',
      latitude: 120,
      longitude: 120.8,
    })
  );

  assert.equal(normalizeLiveTrackingSnapshot(order.id, { latitude: 95, longitude: 120 }), null);
  const parsed = normalizeLiveTrackingSnapshot(order.id, {
    latitude: 14.185,
    longitude: 120.796,
    riderId: 'RDR-1009',
    riderAuthUid: 'rider_auth_uid_55',
    updatedAtMs: 1_750_000_005_000,
  });
  assert.ok(parsed);
  assert.equal(parsed?.activeOrderId, order.id);
  assert.equal(parsed?.latitude, 14.185);
});

test('Haversine distance, ETA calculation, polyline decoding, and Google Maps navigation URL', () => {
  const distKm = calculateHaversineKm(
    { lat: 14.185, lng: 120.796 },
    { lat: 14.198, lng: 120.805 }
  );
  assert.ok(distKm > 1.5 && distKm < 2.2);

  const etaFast = estimateEtaMinutes(2.4, 8);
  const etaDefault = estimateEtaMinutes(2.4);
  assert.ok(etaFast >= 1 && etaFast <= 10);
  assert.ok(etaDefault >= 5 && etaDefault <= 10);

  const decoded = decodeEncodedPolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
  assert.equal(decoded.length, 3);
  assert.ok(Math.abs(decoded[0].lat - 38.5) < 0.01);
  assert.ok(Math.abs(decoded[0].lng - -120.2) < 0.01);

  const navUrl = buildGoogleMapsNavigationUrl(14.1865, 120.7995);
  assert.equal(
    navUrl,
    'https://www.google.com/maps/dir/?api=1&destination=14.186500%2C120.799500&travelmode=driving'
  );
});

test('database.rules.json enforces assigned-rider-only writes and customer/rider/admin-only reads', () => {
  const rulesPath = path.resolve(process.cwd(), 'database.rules.json');
  const raw = fs.readFileSync(rulesPath, 'utf8');
  const parsed = JSON.parse(raw) as {
    rules: {
      '.read': boolean;
      '.write': boolean;
      liveTracking: {
        $orderId: {
          '.read': string;
          '.write': string;
          '.validate': string;
        };
      };
    };
  };

  assert.equal(parsed.rules['.read'], false);
  assert.equal(parsed.rules['.write'], false);
  const liveRules = parsed.rules.liveTracking.$orderId;
  assert.ok(liveRules['.read'].includes("trackingAccess/' + $orderId + '/customerId'"));
  assert.ok(liveRules['.read'].includes("trackingAdmins/' + auth.uid"));
  assert.ok(liveRules['.write'].includes("trackingAccess/' + $orderId + '/riderAuthUid'"));
  assert.ok(liveRules['.validate'].includes("newData.child('riderAuthUid').val() === auth.uid"));
  assert.ok(liveRules['.validate'].includes("newData.child('activeOrderId').val() === $orderId"));
  assert.ok(liveRules['.validate'].includes('newData.val() === null'));
});

test('toFirestoreLiveTrackingPayload matches exact keys enforced by firestore.rules liveTracking', () => {
  const order = makeOrder();
  const rider = makeRider();
  const payload = buildLiveTrackingPayload({
    order,
    rider,
    riderAuthUid: 'rider_auth_uid_55',
    latitude: 14.176965,
    longitude: 120.804653,
    timestampMs: 1_750_000_000_000,
  });
  const fsDoc = toFirestoreLiveTrackingPayload(payload);
  const keys = Object.keys(fsDoc).sort();

  const rulesRaw = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const fnMatch = rulesRaw.match(/function isValidLiveTrackingPoint\(d, orderId\) \{[\s\S]*?hasOnly\(\[([\s\S]*?)\]\)/);
  assert.ok(fnMatch, 'isValidLiveTrackingPoint hasOnly list must exist in firestore.rules');
  const allowedKeys = Array.from(fnMatch[1].matchAll(/'([^']+)'/g))
    .map((m) => m[1])
    .sort();

  assert.deepEqual(keys, allowedKeys);
  assert.equal((fsDoc as Record<string, unknown>).orderNumber, undefined);
  assert.equal((fsDoc as Record<string, unknown>).riderDocId, undefined);
});

test('checkRtdbReachable returns false on 404 unprovisioned RTDB and true on 401/200 without hanging', async () => {
  const originalFetch = globalThis.fetch;
  try {
    resetRtdbReachabilityCacheForTests();
    globalThis.fetch = (async () => ({ status: 404 } as Response)) as typeof fetch;
    assert.equal(await checkRtdbReachable(), false);

    resetRtdbReachabilityCacheForTests();
    globalThis.fetch = (async () => ({ status: 401 } as Response)) as typeof fetch;
    assert.equal(await checkRtdbReachable(), true);
  } finally {
    resetRtdbReachabilityCacheForTests();
    globalThis.fetch = originalFetch;
  }
});

test('calculateBearingDegrees, shortest-arc angle wraparound, and LatLng interpolation animate smoothly', () => {
  const north = calculateBearingDegrees({ lat: 14.18, lng: 120.8 }, { lat: 14.19, lng: 120.8 });
  const east = calculateBearingDegrees({ lat: 14.18, lng: 120.8 }, { lat: 14.18, lng: 120.81 });
  const south = calculateBearingDegrees({ lat: 14.19, lng: 120.8 }, { lat: 14.18, lng: 120.8 });
  const west = calculateBearingDegrees({ lat: 14.18, lng: 120.81 }, { lat: 14.18, lng: 120.8 });

  assert.ok(north < 1 || north > 359);
  assert.ok(east > 88 && east < 92);
  assert.ok(south > 179 && south < 181);
  assert.ok(west > 268 && west < 272);

  // Crossing 0 degrees clockwise (355 -> 5 must be +10 deg, NOT -350)
  assert.equal(shortestAngleDeltaDegrees(355, 5), 10);
  assert.equal(shortestAngleDeltaDegrees(5, 355), -10);
  assert.equal(interpolateAngleDegrees(355, 5, 0.5), 0);

  const mid = interpolateLatLng({ lat: 14.18, lng: 120.79 }, { lat: 14.2, lng: 120.81 }, 0.5);
  assert.ok(Math.abs(mid.lat - 14.19) < 1e-6);
  assert.ok(Math.abs(mid.lng - 120.8) < 1e-6);
});

test('resolveEffectiveRiderBearing uses moving GPS heading, falls back to motion azimuth, and preserves heading at stops', () => {
  const from = { lat: 14.18, lng: 120.8 };
  const movedNorth = { lat: 14.182, lng: 120.8 };
  const sameSpot = { lat: 14.182005, lng: 120.8 };
  const customerEast = { lat: 14.18, lng: 120.82 };

  // Device provides heading while riding
  assert.equal(
    resolveEffectiveRiderBearing({
      current: movedNorth,
      previous: from,
      gpsHeading: 142.3,
      speedMps: 6.5,
      destination: customerEast,
      lastKnownBearing: 90,
    }),
    142.3
  );

  // Device omits heading (common in Android WebView): compute azimuth from previous -> current
  const motionBearing = resolveEffectiveRiderBearing({
    current: movedNorth,
    previous: from,
    gpsHeading: null,
    speedMps: null,
    destination: customerEast,
    lastKnownBearing: 90,
  });
  assert.ok(motionBearing < 2 || motionBearing > 358);

  // Stopped at intersection (< 4m movement, speed < 0.6 m/s, null heading): keep last valid bearing
  assert.equal(
    resolveEffectiveRiderBearing({
      current: sameSpot,
      previous: movedNorth,
      gpsHeading: null,
      speedMps: 0,
      destination: customerEast,
      lastKnownBearing: 215,
    }),
    215
  );

  // First GPS fix with no prior history points motorcycle toward customer destination
  const initialTowardCustomer = resolveEffectiveRiderBearing({
    current: from,
    previous: null,
    gpsHeading: null,
    speedMps: null,
    destination: customerEast,
    lastKnownBearing: null,
  });
  assert.ok(initialTowardCustomer > 88 && initialTowardCustomer < 92);
});

test('LiveDeliveryTrackingMap configures centered animated motorcycle marker, dark/light color scheme, directional arrows, and GMP attribution', () => {
  const mapSource = fs.readFileSync(
    path.resolve(process.cwd(), 'src/components/LiveDeliveryTrackingMap.tsx'),
    'utf8'
  );
  assert.ok(mapSource.includes('MotorcycleDeliveryMarkerSvg'));
  assert.ok(mapSource.includes('AnimatedRiderMarker'));
  assert.ok(mapSource.includes('AdvancedMarkerAnchorPoint.CENTER'));
  assert.ok(mapSource.includes('CollisionBehavior.REQUIRED'));
  assert.ok(mapSource.includes('ColorScheme.FOLLOW_SYSTEM'));
  assert.ok(mapSource.includes('SymbolPath?.FORWARD_CLOSED_ARROW'));
  assert.ok(GMP_ATTRIBUTION_IDS.includes('gmp_mcp_codeassist_v1_aistudio'));
});
