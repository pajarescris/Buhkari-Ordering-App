import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { apiRequest, isNativeBundledApp } from './api';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  isApprovedBailenLocation,
  OUTSIDE_SERVICE_AREA_MESSAGE,
} from './bailen';
import {
  BAILEN_MUNICIPAL_CENTER,
  BAILEN_MUNICIPAL_POLYGON,
  BAILEN_TIGHT_BOUNDS,
  DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  DEFAULT_DISTANCE_BRACKETS,
  assertPointInsideBailen,
  calculateDistanceDeliveryFee,
  formatDistanceKm,
  isPointInBailenPolygon,
  normalizeDeliveryCoverageSettings,
  type ComputedDeliveryFee,
} from './deliveryCoverageMath';
import type {
  DeliveryCoverageSettings,
  RouteDistanceResult,
} from '../types';

export {
  BAILEN_MUNICIPAL_CENTER,
  BAILEN_MUNICIPAL_POLYGON,
  BAILEN_TIGHT_BOUNDS,
  DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  DEFAULT_DISTANCE_BRACKETS,
  assertPointInsideBailen,
  calculateDistanceDeliveryFee,
  formatDistanceKm,
  isPointInBailenPolygon,
  normalizeDeliveryCoverageSettings,
  type ComputedDeliveryFee,
};

export const DELIVERY_COVERAGE_DOC_PATH = 'platformSettings/delivery_coverage';

export function subscribeToDeliveryCoverageSettings(
  onUpdate: (settings: DeliveryCoverageSettings) => void
): () => void {
  const ref = doc(db, 'platformSettings', 'delivery_coverage');
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onUpdate({ ...DEFAULT_DELIVERY_COVERAGE_SETTINGS });
        return;
      }
      onUpdate(normalizeDeliveryCoverageSettings(snap.data()));
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.GET, DELIVERY_COVERAGE_DOC_PATH);
      } catch {
        onUpdate({ ...DEFAULT_DELIVERY_COVERAGE_SETTINGS });
      }
    }
  );
}

export async function fetchDeliveryCoverageSettingsOnce(): Promise<DeliveryCoverageSettings> {
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'delivery_coverage'));
    if (!snap.exists()) return { ...DEFAULT_DELIVERY_COVERAGE_SETTINGS };
    return normalizeDeliveryCoverageSettings(snap.data());
  } catch {
    return { ...DEFAULT_DELIVERY_COVERAGE_SETTINGS };
  }
}

export async function saveDeliveryCoverageSettings(
  settings: DeliveryCoverageSettings,
  adminUid: string
): Promise<DeliveryCoverageSettings> {
  const normalized = normalizeDeliveryCoverageSettings({
    ...settings,
    feeMode: 'distance_based',
    updatedByAdminUid: adminUid,
  });
  if (!isPointInBailenPolygon(normalized.flagshipStoreLat, normalized.flagshipStoreLng)) {
    throw new Error(
      `Hub origin GPS pin must stay inside ${BAILEN_MUNICIPALITY}, ${BAILEN_PROVINCE}.`
    );
  }
  const ref = doc(db, 'platformSettings', 'delivery_coverage');
  try {
    await setDoc(
      ref,
      {
        settingId: 'delivery_coverage',
        municipality: BAILEN_MUNICIPALITY,
        province: BAILEN_PROVINCE,
        feeMode: 'distance_based',
        useDistanceBrackets: normalized.useDistanceBrackets,
        baseFee: normalized.baseFee,
        baseKmIncluded: normalized.baseKmIncluded,
        perKmRate: normalized.perKmRate,
        minDeliveryFee: normalized.minDeliveryFee,
        maxDeliveryFee: normalized.maxDeliveryFee,
        maxDeliveryDistanceKm: normalized.maxDeliveryDistanceKm,
        flagshipStoreLat: normalized.flagshipStoreLat,
        flagshipStoreLng: normalized.flagshipStoreLng,
        distanceBrackets: normalized.distanceBrackets,
        updatedByAdminUid: adminUid,
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    return normalized;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, DELIVERY_COVERAGE_DOC_PATH);
    throw err;
  }
}

// === In-memory road distance & authoritative quote cache ===
const routeDistanceCache = new Map<string, RouteDistanceResult>();
const authoritativeQuoteCache = new Map<string, AuthoritativeDeliveryQuote>();
const failedRouteKeyLatch = new Map<string, number>();
const FAILED_LATCH_MS = 60_000;

export interface AuthoritativeDeliveryQuote {
  allowed: boolean;
  reason?: string;
  barangayId: string;
  barangayName: string;
  storeId: string;
  storeLatitude: number;
  storeLongitude: number;
  distanceMeters: number;
  distanceKm: number;
  durationSeconds: number;
  durationMinutes: number;
  routeSource: RouteDistanceResult['source'];
  fee: number;
  feeSource: 'distance_bracket' | 'distance_formula';
  breakdown: string;
}

function makeRouteKey(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number }
): string {
  return `${origin.lat.toFixed(5)},${origin.lng.toFixed(5)}->${dest.lat.toFixed(5)},${dest.lng.toFixed(5)}`;
}

async function fetchRoadDistanceFromOsrm(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number }
): Promise<RouteDistanceResult> {
  const url = `https://router.project-osrm.org/route/v1/driving/${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}?overview=false`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Road routing service returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    code?: string;
    routes?: Array<{ distance?: number; duration?: number }>;
  };
  const route = data.routes?.[0];
  if (data.code !== 'Ok' || !route || typeof route.distance !== 'number') {
    throw new Error(
      'Could not compute an actual driving route between the store and delivery pin.'
    );
  }
  const distanceMeters = Math.max(0, Math.round(route.distance));
  const durationSeconds = Math.max(0, Math.round(Number(route.duration || 0)));
  return {
    distanceMeters,
    distanceKm: Number((distanceMeters / 1000).toFixed(2)),
    durationSeconds,
    durationMinutes: Math.max(1, Math.ceil(durationSeconds / 60)),
    source: 'osrm_road',
  };
}

/**
 * Fetches ACTUAL ROAD DISTANCE (never straight-line) between a seller store GPS pin
 * and a customer verified delivery pin.
 * Primary: Server-side Google Routes API v2 proxy (`/api/maps/route-distance`).
 * Fallback: Real road-network routing via OSRM when Google Routes key is unset or unavailable.
 */
export async function fetchRoadDistanceBetweenPoints(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number }
): Promise<RouteDistanceResult> {
  const key = makeRouteKey(origin, destination);
  const cached = routeDistanceCache.get(key);
  if (cached) return cached;

  if (
    Math.abs(origin.lat - destination.lat) < 0.00015 &&
    Math.abs(origin.lng - destination.lng) < 0.00015
  ) {
    const zero: RouteDistanceResult = {
      distanceMeters: 0,
      distanceKm: 0,
      durationSeconds: 60,
      durationMinutes: 1,
      source: 'osrm_road',
    };
    routeDistanceCache.set(key, zero);
    return zero;
  }

  const latchedAt = failedRouteKeyLatch.get(key);
  if (latchedAt && Date.now() - latchedAt < FAILED_LATCH_MS) {
    throw new Error(
      'Road distance lookup is temporarily paused for this route. Please try again in a moment.'
    );
  }

  if (!isNativeBundledApp()) {
    try {
      const apiRes = await apiRequest<RouteDistanceResult>('/api/maps/route-distance', {
        method: 'POST',
        body: {
          originLat: Number(origin.lat.toFixed(6)),
          originLng: Number(origin.lng.toFixed(6)),
          destLat: Number(destination.lat.toFixed(6)),
          destLng: Number(destination.lng.toFixed(6)),
        },
      });
      if (apiRes && typeof apiRes.distanceMeters === 'number' && apiRes.distanceMeters >= 0) {
        routeDistanceCache.set(key, apiRes);
        return apiRes;
      }
    } catch (err) {
      const status = (err as { status?: number })?.status;
      if (status === 429 && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    }
  }

  try {
    const osrm = await fetchRoadDistanceFromOsrm(origin, destination);
    routeDistanceCache.set(key, osrm);
    return osrm;
  } catch (err) {
    failedRouteKeyLatch.set(key, Date.now());
    throw err instanceof Error
      ? err
      : new Error('Unable to calculate actual road distance right now. Please try again.');
  }
}

export function clearDeliveryQuoteCache(): void {
  authoritativeQuoteCache.clear();
}

/**
 * Requests the SINGLE AUTHORITATIVE road-distance delivery quote from the trusted server
 * endpoint (`POST /api/delivery/calculate-fee`), which verifies:
 * - Official 14-barangay Bailen coverage & active status
 * - 90-point municipal boundary polygon for both store origin and customer pin
 * - Seller's registered store GPS coordinates (never trusting client overrides)
 * - Actual road distance & Admin kilometer-based rate configuration
 *
 * Only on standalone native APK builds without the Express backend does it run the exact same
 * pure `calculateDistanceDeliveryFee` + real road routing locally.
 */
export async function requestAuthoritativeDeliveryFee(params: {
  storeId: string;
  customerLat: number;
  customerLng: number;
  barangay: string;
  fallbackStoreOrigin: { lat: number; lng: number };
  settings: DeliveryCoverageSettings;
  forceRefresh?: boolean;
}): Promise<AuthoritativeDeliveryQuote> {
  const approved = isApprovedBailenLocation(BAILEN_PROVINCE, BAILEN_MUNICIPALITY, params.barangay);
  if (!approved) {
    throw new Error(OUTSIDE_SERVICE_AREA_MESSAGE);
  }
  if (!isPointInBailenPolygon(params.customerLat, params.customerLng)) {
    throw new Error(OUTSIDE_SERVICE_AREA_MESSAGE);
  }

  const cacheKey = `${params.storeId}|${approved.barangayId}|${params.customerLat.toFixed(5)},${params.customerLng.toFixed(5)}|${params.settings.useDistanceBrackets ? 1 : 0}|${params.settings.baseFee}|${params.settings.baseKmIncluded}|${params.settings.perKmRate}|${params.settings.minDeliveryFee}|${params.settings.maxDeliveryFee}|${params.settings.maxDeliveryDistanceKm}`;
  if (!params.forceRefresh) {
    const cached = authoritativeQuoteCache.get(cacheKey);
    if (cached) return cached;
  }

  if (!isNativeBundledApp()) {
    const serverQuote = await apiRequest<AuthoritativeDeliveryQuote>(
      '/api/delivery/calculate-fee',
      {
        method: 'POST',
        requireAuth: true,
        body: {
          storeId: params.storeId,
          customerLat: Number(params.customerLat.toFixed(6)),
          customerLng: Number(params.customerLng.toFixed(6)),
          barangay: approved.barangay,
        },
      }
    );
    if (serverQuote && typeof serverQuote.distanceKm === 'number') {
      authoritativeQuoteCache.set(cacheKey, serverQuote);
      return serverQuote;
    }
  }

  // Native bundled APK fallback (runs the exact same pure math & real road routing)
  const origin = assertPointInsideBailen(
    params.fallbackStoreOrigin.lat,
    params.fallbackStoreOrigin.lng,
    'store'
  );
  const route = await fetchRoadDistanceBetweenPoints(origin, {
    lat: params.customerLat,
    lng: params.customerLng,
  });
  const calc = calculateDistanceDeliveryFee({
    distanceKm: route.distanceKm,
    settings: params.settings,
  });
  const quote: AuthoritativeDeliveryQuote = {
    allowed: calc.allowed,
    reason: calc.reason,
    barangayId: approved.barangayId,
    barangayName: approved.barangay,
    storeId: params.storeId,
    storeLatitude: origin.lat,
    storeLongitude: origin.lng,
    distanceMeters: route.distanceMeters,
    distanceKm: route.distanceKm,
    durationSeconds: route.durationSeconds,
    durationMinutes: route.durationMinutes,
    routeSource: route.source,
    fee: calc.fee,
    feeSource: calc.feeSource,
    breakdown: calc.breakdown,
  };
  if (quote.allowed) {
    authoritativeQuoteCache.set(cacheKey, quote);
  }
  return quote;
}
