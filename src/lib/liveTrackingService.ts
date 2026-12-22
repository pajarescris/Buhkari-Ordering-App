import { deleteDoc, doc, onSnapshot, setDoc } from 'firebase/firestore';
import { off, onValue, ref, remove, set, update } from 'firebase/database';
import { apiRequest, isNativeBundledApp } from './api';
import { db, resolveRealtimeDatabaseUrl, rtdb } from './firebase';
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
const RTDB_PROBE_RECHECK_MS = 60_000;
const RTDB_OPERATION_TIMEOUT_MS = 3_500;

let cachedRtdbReachable: boolean | null = null;
let cachedRtdbCheckedAtMs = 0;
let inflightRtdbProbe: Promise<boolean> | null = null;

function isBrowserOnline(): boolean {
  return typeof navigator === 'undefined' ? true : navigator.onLine !== false;
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (value) => {
        globalThis.clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        globalThis.clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export function resetRtdbReachabilityCacheForTests(): void {
  cachedRtdbReachable = null;
  cachedRtdbCheckedAtMs = 0;
  inflightRtdbProbe = null;
}

/**
 * Checks whether the configured Firebase Realtime Database endpoint actually exists (200/401/403)
 * vs. unprovisioned (404) or blocked, preventing hanging WebSocket writes/`.info/connected` deadlocks.
 */
export async function checkRtdbReachable(): Promise<boolean> {
  if (!rtdb) return false;
  if (cachedRtdbReachable === true) return true;
  if (cachedRtdbReachable === false && Date.now() - cachedRtdbCheckedAtMs < RTDB_PROBE_RECHECK_MS) {
    return false;
  }
  if (inflightRtdbProbe) return inflightRtdbProbe;

  const baseUrl = resolveRealtimeDatabaseUrl().replace(/\/+$/, '');
  if (!baseUrl || typeof fetch !== 'function') {
    cachedRtdbReachable = false;
    cachedRtdbCheckedAtMs = Date.now();
    return false;
  }

  inflightRtdbProbe = (async () => {
    try {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = controller
        ? globalThis.setTimeout(() => controller.abort(), 3_000)
        : null;
      try {
        const res = await fetch(`${baseUrl}/.json?shallow=true`, {
          method: 'GET',
          signal: controller?.signal,
        });
        const exists = res.status === 200 || res.status === 401 || res.status === 403;
        cachedRtdbReachable = exists;
        cachedRtdbCheckedAtMs = Date.now();
        return exists;
      } finally {
        if (timer !== null) globalThis.clearTimeout(timer);
      }
    } catch {
      cachedRtdbReachable = false;
      cachedRtdbCheckedAtMs = Date.now();
      return false;
    } finally {
      inflightRtdbProbe = null;
    }
  })();

  return inflightRtdbProbe;
}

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

export function normalizeBearingDegrees(deg: number): number {
  if (!Number.isFinite(deg)) return 0;
  return ((deg % 360) + 360) % 360;
}

/**
 * Computes forward azimuth bearing (0..360 deg clockwise from true North) from `from` to `to`.
 */
export function calculateBearingDegrees(from: LatLngPoint, to: LatLngPoint): number {
  const dLat = Math.abs(to.lat - from.lat);
  const dLng = Math.abs(to.lng - from.lng);
  if (dLat < 1e-7 && dLng < 1e-7) return 0;

  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const toDeg = (rad: number) => (rad * 180) / Math.PI;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const dLon = toRad(to.lng - from.lng);

  const y = Math.sin(dLon) * Math.cos(lat2);
  const x =
    Math.cos(lat1) * Math.sin(lat2) -
    Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
  return Number(normalizeBearingDegrees(toDeg(Math.atan2(y, x))).toFixed(1));
}

/**
 * Returns signed shortest rotation delta in [-180, 180) degrees (prevents 355° -> 5° spin-around).
 */
export function shortestAngleDeltaDegrees(fromDeg: number, toDeg: number): number {
  return ((normalizeBearingDegrees(toDeg) - normalizeBearingDegrees(fromDeg) + 540) % 360) - 180;
}

export function interpolateAngleDegrees(fromDeg: number, toDeg: number, t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return Number(
    normalizeBearingDegrees(
      fromDeg + shortestAngleDeltaDegrees(fromDeg, toDeg) * clamped
    ).toFixed(1)
  );
}

export function interpolateLatLng(from: LatLngPoint, to: LatLngPoint, t: number): LatLngPoint {
  const clamped = Math.max(0, Math.min(1, t));
  return {
    lat: from.lat + (to.lat - from.lat) * clamped,
    lng: from.lng + (to.lng - from.lng) * clamped,
  };
}

/**
 * Determines the most accurate motorcycle heading (0..360 deg):
 * prefers real movement bearing / device GPS heading when moving, retains previous heading
 * when paused in traffic, and defaults toward customer drop-off on first fix.
 */
export function resolveEffectiveRiderBearing(params: {
  current: LatLngPoint;
  previous?: LatLngPoint | null;
  gpsHeading?: number | null;
  speedMps?: number | null;
  destination?: LatLngPoint | null;
  lastKnownBearing?: number | null;
}): number {
  const { current, previous, gpsHeading, speedMps, destination, lastKnownBearing } = params;
  const hasValidGpsHeading =
    typeof gpsHeading === 'number' &&
    Number.isFinite(gpsHeading) &&
    gpsHeading >= 0 &&
    gpsHeading <= 360;
  const movedMeters =
    previous && isValidLatLng(previous.lat, previous.lng)
      ? calculateHaversineKm(previous, current) * 1000
      : 0;

  if (movedMeters >= 4) {
    if (hasValidGpsHeading && (speedMps == null || speedMps >= 1.0)) {
      return Number(normalizeBearingDegrees(gpsHeading).toFixed(1));
    }
    return calculateBearingDegrees(previous as LatLngPoint, current);
  }

  if (hasValidGpsHeading && (speedMps == null || speedMps >= 0.6)) {
    return Number(normalizeBearingDegrees(gpsHeading).toFixed(1));
  }

  if (typeof lastKnownBearing === 'number' && Number.isFinite(lastKnownBearing)) {
    return Number(normalizeBearingDegrees(lastKnownBearing).toFixed(1));
  }

  if (destination && isValidLatLng(destination.lat, destination.lng)) {
    return calculateBearingDegrees(current, destination);
  }

  return 0;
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

/**
 * Exact 17-key Firestore `/liveTracking/{orderId}` payload synchronized with `firestore.rules`
 * `isValidLiveTrackingPoint` and `firebase-blueprint.json`.
 */
export function toFirestoreLiveTrackingPayload(payload: LiveRiderTrackingPoint): {
  activeOrderId: string;
  customerId: string;
  riderId: string;
  riderAuthUid: string;
  riderName: string;
  riderPhone: string;
  vehicleType: string;
  plateNumber: string;
  latitude: number;
  longitude: number;
  heading: number | null;
  speedMps: number | null;
  accuracyMeters: number | null;
  timestamp: string;
  updatedAtMs: number;
  status: 'active' | 'stopped';
  connectionState: 'online' | 'reconnecting';
} {
  return {
    activeOrderId: payload.activeOrderId,
    customerId: (payload.customerId || '').slice(0, 128),
    riderId: (payload.riderId || '').slice(0, 60),
    riderAuthUid: payload.riderAuthUid,
    riderName: (payload.riderName || 'Assigned Rider').slice(0, 100),
    riderPhone: (payload.riderPhone || '').slice(0, 30),
    vehicleType: (payload.vehicleType || 'Motorcycle').slice(0, 40),
    plateNumber: (payload.plateNumber || '').slice(0, 30),
    latitude: payload.latitude,
    longitude: payload.longitude,
    heading: payload.heading ?? null,
    speedMps: payload.speedMps ?? null,
    accuracyMeters: payload.accuracyMeters ?? null,
    timestamp: payload.timestamp.slice(0, 64),
    updatedAtMs: payload.updatedAtMs,
    status: payload.status === 'stopped' ? 'stopped' : 'active',
    connectionState: payload.connectionState === 'reconnecting' ? 'reconnecting' : 'online',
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
 * Ensures `/trackingAccess/{orderId}` exists in Firebase RTDB when RTDB is provisioned.
 * Non-blocking when RTDB is unavailable so Firestore live tracking relay never stalls.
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
  const reachable = await checkRtdbReachable();
  if (!reachable) return;

  const record: TrackingAccessRecord = {
    orderId: params.orderId,
    customerId: params.customerId || '',
    riderAuthUid: params.riderAuthUid || '',
    riderId: params.riderId || '',
    storeOwnerUid: params.storeOwnerUid || '',
    status: params.status || 'out_for_delivery',
    updatedAtMs: Date.now(),
  };
  await withTimeout(
    set(ref(rtdb, `trackingAccess/${params.orderId}`), record),
    RTDB_OPERATION_TIMEOUT_MS,
    'RTDB access sync timeout'
  ).catch(() => {});
}

/**
 * Overwrites ONLY the single latest live GPS node `/liveTracking/{orderId}`.
 * Uses RTDB when provisioned & responsive; automatically fails over to Firestore `/liveTracking/{orderId}`
 * if RTDB is unavailable (e.g. 404 Not Found), blocked, or times out.
 * Never appends GPS history records.
 */
export async function writeLiveRiderCoordinates(
  payload: LiveRiderTrackingPoint
): Promise<'rtdb' | 'firestore'> {
  if (rtdb && (await checkRtdbReachable())) {
    try {
      await withTimeout(
        set(ref(rtdb, `liveTracking/${payload.activeOrderId}`), payload),
        RTDB_OPERATION_TIMEOUT_MS,
        'RTDB GPS write timeout'
      );
      return 'rtdb';
    } catch {
      cachedRtdbReachable = false;
      cachedRtdbCheckedAtMs = Date.now();
    }
  }

  await setDoc(
    doc(db, 'liveTracking', payload.activeOrderId),
    toFirestoreLiveTrackingPayload(payload)
  );
  return 'firestore';
}

/**
 * Automatically clears the active live coordinate node in both RTDB and Firestore
 * when delivery completes or cancels.
 */
export async function stopAndClearLiveTracking(
  orderId: string,
  finalStatus: 'delivered' | 'cancelled' | 'stopped' = 'delivered'
): Promise<void> {
  if (!orderId) return;

  const tasks: Promise<unknown>[] = [
    deleteDoc(doc(db, 'liveTracking', orderId)).catch(() => {}),
  ];

  if (rtdb && (await checkRtdbReachable())) {
    tasks.push(
      withTimeout(
        remove(ref(rtdb, `liveTracking/${orderId}`)),
        RTDB_OPERATION_TIMEOUT_MS,
        'RTDB cleanup timeout'
      ).catch(() => {}),
      withTimeout(
        update(ref(rtdb, `trackingAccess/${orderId}`), {
          status: finalStatus,
          updatedAtMs: Date.now(),
        }),
        RTDB_OPERATION_TIMEOUT_MS,
        'RTDB status update timeout'
      ).catch(() => {})
    );
  }

  await Promise.allSettled(tasks);
}

/**
 * Monitors live backend connectivity without falsely flagging unprovisioned RTDB (404)
 * or initial WebSocket handshake latency as "Connection interrupted".
 */
export function subscribeToRtdbConnectionState(
  onChange: (connected: boolean) => void
): () => void {
  let disposed = false;
  let unsubRtdbConn: (() => void) | null = null;
  let initialHandshakeTimer: ReturnType<typeof globalThis.setTimeout> | null = null;
  let hasSeenRtdbTrue = false;

  const emit = (val: boolean) => {
    if (!disposed) onChange(val);
  };

  emit(isBrowserOnline());

  const handleOnline = () => emit(true);
  const handleOffline = () => emit(false);
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  void checkRtdbReachable().then((reachable) => {
    if (disposed || !reachable || !rtdb) return;
    const connectedRef = ref(rtdb, '.info/connected');
    // Grace period before marking false during initial socket handshake
    initialHandshakeTimer = globalThis.setTimeout(() => {
      if (!disposed && !hasSeenRtdbTrue && !isBrowserOnline()) {
        emit(false);
      }
    }, 3_500);

    const listener = onValue(
      connectedRef,
      (snap) => {
        const val = Boolean(snap.val());
        if (val) {
          hasSeenRtdbTrue = true;
          emit(true);
        } else if (hasSeenRtdbTrue || !isBrowserOnline()) {
          emit(false);
        }
      },
      () => {
        emit(isBrowserOnline());
      }
    );
    unsubRtdbConn = () => off(connectedRef, 'value', listener);
  });

  return () => {
    disposed = true;
    if (initialHandshakeTimer !== null) {
      globalThis.clearTimeout(initialHandshakeTimer);
    }
    unsubRtdbConn?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
  };
}

/**
 * Subscribes customer/admin live map UI to `/liveTracking/{orderId}` across Firestore
 * (always active) and RTDB (when reachable), picking whichever coordinate snapshot is newest.
 */
export function subscribeToOrderLiveTracking(
  orderId: string,
  onPoint: (point: LiveRiderTrackingPoint | null) => void,
  onError?: (err: Error) => void,
  onConnectionChange?: (connected: boolean) => void
): () => void {
  if (!orderId) {
    onPoint(null);
    return () => {};
  }

  let disposed = false;
  let latestUpdatedAtMs = 0;
  let firestoreHasDoc = false;
  let rtdbHasDoc = false;
  let unsubRtdbNode: (() => void) | null = null;

  const emitOnlineState = (healthy = true) => {
    if (disposed || !onConnectionChange) return;
    onConnectionChange(healthy && isBrowserOnline());
  };

  emitOnlineState(true);

  const handleCandidatePoint = (source: 'firestore' | 'rtdb', raw: unknown) => {
    if (disposed) return;
    if (!raw) {
      if (source === 'firestore') firestoreHasDoc = false;
      else rtdbHasDoc = false;
      if (!firestoreHasDoc && !rtdbHasDoc) {
        latestUpdatedAtMs = 0;
        onPoint(null);
      }
      emitOnlineState(true);
      return;
    }

    const parsed = normalizeLiveTrackingSnapshot(orderId, raw);
    if (!parsed) return;
    if (source === 'firestore') firestoreHasDoc = true;
    else rtdbHasDoc = true;

    if (parsed.updatedAtMs >= latestUpdatedAtMs) {
      latestUpdatedAtMs = parsed.updatedAtMs;
      onPoint(parsed);
    }
    emitOnlineState(true);
  };

  const unsubFirestore = onSnapshot(
    doc(db, 'liveTracking', orderId),
    (snap) => {
      handleCandidatePoint('firestore', snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (disposed) return;
      emitOnlineState(false);
      onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  );

  void checkRtdbReachable().then((reachable) => {
    if (disposed || !reachable || !rtdb) return;
    const nodeRef = ref(rtdb, `liveTracking/${orderId}`);
    const unsubTracking = onValue(
      nodeRef,
      (snap) => {
        handleCandidatePoint('rtdb', snap.exists() ? snap.val() : null);
      },
      (err) => {
        if (disposed) return;
        // RTDB permission/network fallback: Firestore listener continues serving updates
        if (!firestoreHasDoc) {
          onError?.(err instanceof Error ? err : new Error(String(err)));
        }
      }
    );
    unsubRtdbNode = () => off(nodeRef, 'value', unsubTracking);
  });

  const handleOnline = () => emitOnlineState(true);
  const handleOffline = () => emitOnlineState(false);
  if (typeof window !== 'undefined') {
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
  }

  return () => {
    disposed = true;
    unsubFirestore();
    unsubRtdbNode?.();
    if (typeof window !== 'undefined') {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    }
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
