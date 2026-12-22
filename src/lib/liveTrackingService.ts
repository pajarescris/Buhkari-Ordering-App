import { off, onValue, ref, remove, set, update } from 'firebase/database';
import { apiRequest, isNativeBundledApp } from './api';
import { rtdb } from './firebase';
import { isValidLatLng } from './maps';
import type {
  LiveRiderTrackingPoint,
  Order,
  Rider,
  RouteDistanceResult,
  TrackingAccessRecord,
} from '../types';

export const LIVE_GPS_MIN_INTERVAL_MS = 12_000; // Strictly inside required 10-15s cadence
export const LIVE_GPS_MAX_INTERVAL_MS = 15_000;
export const LIVE_SIGNAL_STALE_THRESHOLD_MS = 35_000;

export interface LatLngPoint {
  lat: number;
  lng: number;
}

/**
 * Determines whether live GPS coordinate broadcasting should run for an order.
 * Starts automatically when the rider presses "Start Delivery" (`on_the_way` / `arrived_at_customer`
 * while `out_for_delivery`), and stops immediately on `delivered` or `cancelled`.
 */
export function shouldTrackOrderLiveGps(
  order?: Pick<Order, 'status' | 'riderDeliveryStage'> | null
): boolean {
  if (!order) return false;
  if (order.status !== 'out_for_delivery') return false;
  const stage = order.riderDeliveryStage || '';
  return stage === 'on_the_way' || stage === 'arrived_at_customer';
}

export function isTrackingIntervalElapsed(
  lastSentMs: number,
  nowMs: number,
  minIntervalMs = LIVE_GPS_MIN_INTERVAL_MS
): boolean {
  if (!Number.isFinite(lastSentMs) || lastSentMs <= 0) return true;
  if (!Number.isFinite(nowMs)) return false;
  return nowMs - lastSentMs >= Math.max(10_000, Math.min(LIVE_GPS_MAX_INTERVAL_MS, minIntervalMs));
}

export function calculateHaversineKm(a: LatLngPoint, b: LatLngPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * earthRadiusKm * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Estimates arrival minutes based on remaining distance and motorcycle speed in Bailen.
 */
export function estimateEtaMinutes(distanceKm: number, speedMps?: number | null): number {
  if (!Number.isFinite(distanceKm) || distanceKm <= 0.08) return 1;
  // Motorcycle urban/barangay speed typically averages 24 km/h (~6.67 m/s)
  const defaultSpeedKmH = 24;
  const liveSpeedKmH =
    typeof speedMps === 'number' && Number.isFinite(speedMps) && speedMps >= 2.2
      ? Math.min(48, Math.max(12, speedMps * 3.6))
      : defaultSpeedKmH;
  const hours = distanceKm / liveSpeedKmH;
  return Math.max(1, Math.round(hours * 60 + 1));
}

export function formatEtaDisplay(minutes: number | null | undefined): string {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    return 'Calculating ETA...';
  }
  if (minutes <= 1) return '~1 min';
  return `~${Math.round(minutes)} mins`;
}

export function formatLiveSignalAge(updatedAtMs: number | null | undefined, nowMs = Date.now()): string {
  if (!updatedAtMs || !Number.isFinite(updatedAtMs) || updatedAtMs <= 0) {
    return 'Waiting for GPS update';
  }
  const diffSec = Math.max(0, Math.floor((nowMs - updatedAtMs) / 1000));
  if (diffSec < 10) return 'Just now';
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  return `${hrs}h ago`;
}

export function formatTrackingClock(updatedAtMs: number | null | undefined): string {
  if (!updatedAtMs || !Number.isFinite(updatedAtMs) || updatedAtMs <= 0) return '—';
  try {
    return new Date(updatedAtMs).toLocaleTimeString('en-PH', {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '—';
  }
}

/**
 * Pure TypeScript Google Encoded Polyline decoder (works cleanly in web and Android APK).
 */
export function decodeEncodedPolyline(encoded: string): LatLngPoint[] {
  if (!encoded || typeof encoded !== 'string') return [];
  const points: LatLngPoint[] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let b = 0;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dLat = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lat += dLat;

    result = 0;
    shift = 0;
    if (index >= encoded.length) break;
    do {
      b = encoded.charCodeAt(index++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20 && index < encoded.length);
    const dLng = (result & 1) !== 0 ? ~(result >> 1) : result >> 1;
    lng += dLng;

    const decodedLat = Number((lat / 1e5).toFixed(6));
    const decodedLng = Number((lng / 1e5).toFixed(6));
    if (isValidLatLng(decodedLat, decodedLng)) {
      points.push({ lat: decodedLat, lng: decodedLng });
    }
  }

  return points;
}

export function buildLiveTrackingPayload(params: {
  order: Pick<Order, 'id' | 'orderNumber' | 'customerId'>;
  rider: Pick<Rider, 'id' | 'riderId' | 'fullName' | 'phone' | 'mobileNumber' | 'vehicleType' | 'plateNumber'>;
  riderAuthUid: string;
  latitude: number;
  longitude: number;
  heading?: number | null;
  speedMps?: number | null;
  accuracyMeters?: number | null;
  timestampMs?: number;
  connectionState?: 'online' | 'reconnecting';
}): LiveRiderTrackingPoint {
  const { order, rider, riderAuthUid, latitude, longitude } = params;
  if (!order.id || !riderAuthUid) {
    throw new Error('Active order ID and rider auth UID are required for live tracking.');
  }
  if (!isValidLatLng(latitude, longitude)) {
    throw new Error('Invalid rider GPS coordinates.');
  }
  const nowMs =
    typeof params.timestampMs === 'number' && Number.isFinite(params.timestampMs) && params.timestampMs > 0
      ? Math.floor(params.timestampMs)
      : Date.now();

  const normalizedHeading =
    typeof params.heading === 'number' && Number.isFinite(params.heading) && params.heading >= 0 && params.heading <= 360
      ? Number(params.heading.toFixed(1))
      : null;
  const normalizedSpeed =
    typeof params.speedMps === 'number' && Number.isFinite(params.speedMps) && params.speedMps >= 0
      ? Number(params.speedMps.toFixed(2))
      : null;
  const normalizedAccuracy =
    typeof params.accuracyMeters === 'number' && Number.isFinite(params.accuracyMeters) && params.accuracyMeters >= 0
      ? Math.round(params.accuracyMeters)
      : null;

  return {
    activeOrderId: order.id,
    orderNumber: order.orderNumber || order.id,
    customerId: order.customerId || '',
    riderId: rider.riderId || rider.id,
    riderDocId: rider.id,
    riderAuthUid,
    riderName: rider.fullName || 'Assigned Rider',
    riderPhone: rider.mobileNumber || rider.phone || '',
    vehicleType: rider.vehicleType || 'Motorcycle',
    plateNumber: rider.plateNumber || '',
    latitude: Number(latitude.toFixed(6)),
    longitude: Number(longitude.toFixed(6)),
    heading: normalizedHeading,
    speedMps: normalizedSpeed,
    accuracyMeters: normalizedAccuracy,
    timestamp: new Date(nowMs).toISOString(),
    updatedAtMs: nowMs,
    status: 'active',
    connectionState: params.connectionState || 'online',
  };
}

export function normalizeLiveTrackingSnapshot(
  orderId: string,
  raw: unknown
): LiveRiderTrackingPoint | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const lat = Number(r.latitude);
  const lng = Number(r.longitude);
  if (!isValidLatLng(lat, lng)) return null;
  const updatedAtMs =
    typeof r.updatedAtMs === 'number' && Number.isFinite(r.updatedAtMs)
      ? Math.floor(r.updatedAtMs)
      : Date.parse(String(r.timestamp || '')) || Date.now();
  return {
    activeOrderId: String(r.activeOrderId || orderId),
    orderNumber: typeof r.orderNumber === 'string' ? r.orderNumber : undefined,
    customerId: typeof r.customerId === 'string' ? r.customerId : undefined,
    riderId: String(r.riderId || ''),
    riderDocId: typeof r.riderDocId === 'string' ? r.riderDocId : undefined,
    riderAuthUid: String(r.riderAuthUid || ''),
    riderName: typeof r.riderName === 'string' ? r.riderName : undefined,
    riderPhone: typeof r.riderPhone === 'string' ? r.riderPhone : undefined,
    vehicleType: typeof r.vehicleType === 'string' ? r.vehicleType : undefined,
    plateNumber: typeof r.plateNumber === 'string' ? r.plateNumber : undefined,
    latitude: Number(lat.toFixed(6)),
    longitude: Number(lng.toFixed(6)),
    heading:
      typeof r.heading === 'number' && Number.isFinite(r.heading) && r.heading >= 0 && r.heading <= 360
        ? r.heading
        : null,
    speedMps:
      typeof r.speedMps === 'number' && Number.isFinite(r.speedMps) && r.speedMps >= 0
        ? r.speedMps
        : null,
    accuracyMeters:
      typeof r.accuracyMeters === 'number' && Number.isFinite(r.accuracyMeters) && r.accuracyMeters >= 0
        ? r.accuracyMeters
        : null,
    timestamp: String(r.timestamp || new Date(updatedAtMs).toISOString()),
    updatedAtMs,
    status: r.status === 'stopped' ? 'stopped' : 'active',
    connectionState: r.connectionState === 'reconnecting' ? 'reconnecting' : 'online',
  };
}

/**
 * Ensures `/trackingAccess/{orderId}` exists in Firebase RTDB so security rules cleanly scope
 * reads (owning customer, assigned rider, admin) and writes (assigned rider only).
 */
export async function syncTrackingAccessForOrder(params: {
  orderId: string;
  customerId: string;
  riderAuthUid: string;
  riderId: string;
  storeOwnerUid?: string;
  status: string;
}): Promise<void> {
  if (!rtdb || !params.orderId) return;
  const record: TrackingAccessRecord = {
    orderId: params.orderId,
    customerId: params.customerId || '',
    riderAuthUid: params.riderAuthUid || '',
    riderId: params.riderId || '',
    storeOwnerUid: params.storeOwnerUid || '',
    status: params.status || 'out_for_delivery',
    updatedAtMs: Date.now(),
  };
  await set(ref(rtdb, `trackingAccess/${params.orderId}`), record);
}

/**
 * Overwrites ONLY the single latest live GPS node `/liveTracking/{orderId}` in Firebase RTDB.
 * Never appends GPS history records.
 */
export async function writeLiveRiderCoordinates(
  payload: LiveRiderTrackingPoint
): Promise<void> {
  if (!rtdb) {
    throw new Error('Firebase Realtime Database is not configured for live tracking.');
  }
  await set(ref(rtdb, `liveTracking/${payload.activeOrderId}`), payload);
}

/**
 * Automatically clears the active live coordinate node when delivery completes or cancels.
 */
export async function stopAndClearLiveTracking(
  orderId: string,
  finalStatus: 'delivered' | 'cancelled' | 'stopped' = 'delivered'
): Promise<void> {
  if (!rtdb || !orderId) return;
  await remove(ref(rtdb, `liveTracking/${orderId}`)).catch(() => {});
  await update(ref(rtdb, `trackingAccess/${orderId}`), {
    status: finalStatus,
    updatedAtMs: Date.now(),
  }).catch(() => {});
}

export function subscribeToRtdbConnectionState(
  onChange: (connected: boolean) => void
): () => void {
  if (!rtdb) {
    onChange(false);
    return () => {};
  }
  const connectedRef = ref(rtdb, '.info/connected');
  const unsub = onValue(
    connectedRef,
    (snap) => {
      onChange(Boolean(snap.val()));
    },
    () => {
      onChange(false);
    }
  );
  return () => off(connectedRef, 'value', unsub);
}

/**
 * Subscribes customer/admin live map UI to `/liveTracking/{orderId}` in Firebase RTDB.
 */
export function subscribeToOrderLiveTracking(
  orderId: string,
  onPoint: (point: LiveRiderTrackingPoint | null) => void,
  onError?: (err: Error) => void,
  onConnectionChange?: (connected: boolean) => void
): () => void {
  if (!rtdb || !orderId) {
    onPoint(null);
    return () => {};
  }

  const nodeRef = ref(rtdb, `liveTracking/${orderId}`);
  const unsubTracking = onValue(
    nodeRef,
    (snap) => {
      if (!snap.exists()) {
        onPoint(null);
        return;
      }
      onPoint(normalizeLiveTrackingSnapshot(orderId, snap.val()));
    },
    (err) => {
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );

  const unsubConn = onConnectionChange
    ? subscribeToRtdbConnectionState(onConnectionChange)
    : () => {};

  return () => {
    off(nodeRef, 'value', unsubTracking);
    unsubConn();
  };
}

/**
 * Fetches live road route geometry + ETA via backend Routes API v2 proxy (or direct OSRM fallback on native APK).
 */
export async function fetchLiveRoutePathAndEta(
  origin: LatLngPoint,
  dest: LatLngPoint
): Promise<{
  path: LatLngPoint[];
  distanceKm: number;
  durationMinutes: number;
  source: 'google_routes' | 'osrm_road' | 'estimated';
}> {
  if (!isValidLatLng(origin.lat, origin.lng) || !isValidLatLng(dest.lat, dest.lng)) {
    return { path: [], distanceKm: 0, durationMinutes: 1, source: 'estimated' };
  }

  if (!isNativeBundledApp()) {
    try {
      const res = await apiRequest<RouteDistanceResult>('/api/maps/live-route', {
        method: 'POST',
        requireAuth: true,
        body: {
          originLat: origin.lat,
          originLng: origin.lng,
          destLat: dest.lat,
          destLng: dest.lng,
        },
      });
      const decoded = res.encodedPolyline ? decodeEncodedPolyline(res.encodedPolyline) : [];
      return {
        path: decoded.length >= 2 ? decoded : [origin, dest],
        distanceKm: res.distanceKm,
        durationMinutes: Math.max(1, res.durationMinutes),
        source: res.source,
      };
    } catch {
      // Fall through to OSRM/Haversine below
    }
  }

  // Fallback road routing (e.g., inside native APK or when server proxy unreachable)
  try {
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}?overview=full&geometries=polyline`;
    const osrmRes = await fetch(osrmUrl, {
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json' },
    });
    if (osrmRes.ok) {
      const data = (await osrmRes.json()) as {
        code?: string;
        routes?: Array<{ distance?: number; duration?: number; geometry?: string }>;
      };
      const first = data.routes?.[0];
      if (data.code === 'Ok' && first) {
        const decoded = first.geometry ? decodeEncodedPolyline(first.geometry) : [];
        const distanceKm = Number((Number(first.distance || 0) / 1000).toFixed(2));
        const durationMinutes = Math.max(1, Math.round(Number(first.duration || 60) / 60));
        return {
          path: decoded.length >= 2 ? decoded : [origin, dest],
          distanceKm,
          durationMinutes,
          source: 'osrm_road',
        };
      }
    }
  } catch {
    // Final Haversine estimate fallback
  }

  const distanceKm = Number(calculateHaversineKm(origin, dest).toFixed(2));
  return {
    path: [origin, dest],
    distanceKm,
    durationMinutes: estimateEtaMinutes(distanceKm),
    source: 'estimated',
  };
}
