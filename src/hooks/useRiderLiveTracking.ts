import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildLiveTrackingPayload,
  isTrackingIntervalElapsed,
  LIVE_GPS_MIN_INTERVAL_MS,
  resolveEffectiveRiderBearing,
  shouldTrackOrderLiveGps,
  stopAndClearLiveTracking,
  subscribeToRtdbConnectionState,
  syncTrackingAccessForOrder,
  writeLiveRiderCoordinates,
} from '../lib/liveTrackingService';
import type { Order, Rider } from '../types';

export interface RiderGpsPositionSnapshot {
  lat: number;
  lng: number;
  heading: number | null;
  speedMps: number | null;
  accuracyMeters: number | null;
  capturedAtMs: number;
}

export type LiveTrackingConnectionStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error';

export function useRiderLiveTracking(params: {
  allOrders: Order[];
  riderProfile: Rider | null;
  riderAuthUid: string | null;
  enabled: boolean;
}) {
  const { allOrders, riderProfile, riderAuthUid, enabled } = params;

  const activeTrackedOrder = useMemo(
    () => allOrders.find((order) => shouldTrackOrderLiveGps(order)) || null,
    [allOrders]
  );

  const [lastPosition, setLastPosition] = useState<RiderGpsPositionSnapshot | null>(null);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number>(0);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [pendingQueued, setPendingQueued] = useState(false);
  const [rtdbConnected, setRtdbConnected] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );

  const lastSentAtMsRef = useRef(0);
  const lastSentOrderIdRef = useRef<string | null>(null);
  const latestFixRef = useRef<RiderGpsPositionSnapshot | null>(null);
  const pendingBufferRef = useRef<{
    order: Order;
    fix: RiderGpsPositionSnapshot;
  } | null>(null);
  const accessSyncedOrdersRef = useRef<Set<string>>(new Set());
  const prevTrackedOrderIdRef = useRef<string | null>(null);
  const lastValidBearingRef = useRef<number | null>(null);
  const rtdbConnectedRef = useRef(
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const riderRef = useRef(riderProfile);
  const authUidRef = useRef(riderAuthUid);
  const activeOrderRef = useRef(activeTrackedOrder);

  useEffect(() => {
    riderRef.current = riderProfile;
    authUidRef.current = riderAuthUid;
    activeOrderRef.current = activeTrackedOrder;
  });

  useEffect(() => {
    rtdbConnectedRef.current = rtdbConnected;
  }, [rtdbConnected]);

  const sendFix = useCallback(
    async (
      order: Order,
      fix: RiderGpsPositionSnapshot,
      options?: { forceImmediate?: boolean }
    ) => {
      const currentRider = riderRef.current;
      const currentAuthUid = authUidRef.current;
      if (!currentRider || !currentAuthUid) return;

      const nowMs = Date.now();
      const switchedOrder = lastSentOrderIdRef.current !== order.id;
      if (
        !options?.forceImmediate &&
        !switchedOrder &&
        !isTrackingIntervalElapsed(lastSentAtMsRef.current, nowMs, LIVE_GPS_MIN_INTERVAL_MS)
      ) {
        return;
      }

      const browserOffline =
        typeof navigator !== 'undefined' && navigator.onLine === false;

      if (browserOffline) {
        pendingBufferRef.current = { order, fix };
        setPendingQueued(true);
        return;
      }

      try {
        if (!accessSyncedOrdersRef.current.has(order.id)) {
          accessSyncedOrdersRef.current.add(order.id);
          void syncTrackingAccessForOrder({
            orderId: order.id,
            customerId: order.customerId,
            riderAuthUid: currentAuthUid,
            riderId: currentRider.riderId || currentRider.id,
            storeOwnerUid: order.storeOwnerUid,
            status: order.status,
          }).catch(() => {});
        }

        const payload = buildLiveTrackingPayload({
          order,
          rider: currentRider,
          riderAuthUid: currentAuthUid,
          latitude: fix.lat,
          longitude: fix.lng,
          heading: fix.heading,
          speedMps: fix.speedMps,
          accuracyMeters: fix.accuracyMeters,
          timestampMs: nowMs,
          connectionState: browserOffline ? 'reconnecting' : 'online',
        });

        await writeLiveRiderCoordinates(payload);
        lastSentAtMsRef.current = nowMs;
        lastSentOrderIdRef.current = order.id;
        pendingBufferRef.current = null;
        rtdbConnectedRef.current = true;
        setRtdbConnected(true);
        setPendingQueued(false);
        setLastSyncedAtMs(nowMs);
        setGpsError(null);
      } catch (err) {
        pendingBufferRef.current = { order, fix };
        setPendingQueued(true);
        const msg = err instanceof Error ? err.message : 'Signal lost — retrying GPS sync';
        setGpsError(msg);
      }
    },
    []
  );

  // Monitor backend connection & browser online events to flush buffered GPS updates
  useEffect(() => {
    if (!enabled || !activeTrackedOrder) {
      const onlineNow = typeof navigator === 'undefined' ? true : navigator.onLine !== false;
      rtdbConnectedRef.current = onlineNow;
      setRtdbConnected(onlineNow);
      return;
    }

    const flushPending = () => {
      const buffered = pendingBufferRef.current;
      const curOrder = activeOrderRef.current;
      if (buffered && curOrder && buffered.order.id === curOrder.id) {
        void sendFix(curOrder, buffered.fix, { forceImmediate: true });
      }
    };

    const unsubConn = subscribeToRtdbConnectionState((connected) => {
      setRtdbConnected(connected);
      rtdbConnectedRef.current = connected;
      if (connected) {
        flushPending();
      }
    });

    const handleOffline = () => {
      setRtdbConnected(false);
      rtdbConnectedRef.current = false;
    };

    window.addEventListener('online', flushPending);
    window.addEventListener('offline', handleOffline);
    return () => {
      unsubConn();
      window.removeEventListener('online', flushPending);
      window.removeEventListener('offline', handleOffline);
    };
  }, [enabled, activeTrackedOrder, sendFix]);

  // Automatically clear RTDB liveTracking node when delivery transitions to delivered/cancelled
  useEffect(() => {
    const prevId = prevTrackedOrderIdRef.current;
    const nextId = activeTrackedOrder?.id || null;

    if (prevId && prevId !== nextId) {
      const prevOrder = allOrders.find((o) => o.id === prevId);
      const finalState =
        prevOrder?.status === 'cancelled'
          ? 'cancelled'
          : prevOrder?.status === 'delivered'
            ? 'delivered'
            : 'stopped';
      void stopAndClearLiveTracking(prevId, finalState);
      accessSyncedOrdersRef.current.delete(prevId);
      if (!nextId) {
        latestFixRef.current = null;
        pendingBufferRef.current = null;
        lastSentAtMsRef.current = 0;
        lastSentOrderIdRef.current = null;
        lastValidBearingRef.current = null;
        setPendingQueued(false);
      } else {
        lastValidBearingRef.current = null;
      }
    }

    prevTrackedOrderIdRef.current = nextId;
  }, [activeTrackedOrder?.id, allOrders]);

  // Start/Stop device GPS watchPosition ONLY while active delivery tracking is active
  const trackedOrderId = activeTrackedOrder?.id || null;

  useEffect(() => {
    if (!enabled || !trackedOrderId || !riderAuthUid || !riderProfile) {
      return;
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsError('GPS location services are unavailable on this device.');
      return;
    }

    let disposed = false;

    const handlePosition = (pos: GeolocationPosition, forceImmediate = false) => {
      if (disposed) return;
      const lat = Number(pos.coords.latitude.toFixed(6));
      const lng = Number(pos.coords.longitude.toFixed(6));
      const speedMps =
        typeof pos.coords.speed === 'number' &&
        Number.isFinite(pos.coords.speed) &&
        pos.coords.speed >= 0
          ? pos.coords.speed
          : null;
      const rawHeading =
        typeof pos.coords.heading === 'number' &&
        Number.isFinite(pos.coords.heading) &&
        pos.coords.heading >= 0 &&
        pos.coords.heading <= 360
          ? pos.coords.heading
          : null;
      const currentOrder = activeOrderRef.current;
      const destLat = Number(currentOrder?.deliveryAddress?.latitude ?? currentOrder?.latitude);
      const destLng = Number(currentOrder?.deliveryAddress?.longitude ?? currentOrder?.longitude);
      const destination =
        Number.isFinite(destLat) && Number.isFinite(destLng) ? { lat: destLat, lng: destLng } : null;

      const resolvedHeading = resolveEffectiveRiderBearing({
        current: { lat, lng },
        previous: latestFixRef.current,
        gpsHeading: rawHeading,
        speedMps,
        destination,
        lastKnownBearing: lastValidBearingRef.current,
      });
      lastValidBearingRef.current = resolvedHeading;

      const fix: RiderGpsPositionSnapshot = {
        lat,
        lng,
        heading: resolvedHeading,
        speedMps,
        accuracyMeters:
          typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
            ? pos.coords.accuracy
            : null,
        capturedAtMs: Date.now(),
      };
      latestFixRef.current = fix;
      setLastPosition(fix);
      setGpsError(null);

      if (currentOrder && currentOrder.id === trackedOrderId) {
        void sendFix(currentOrder, fix, { forceImmediate });
      }
    };

    const handleGeoError = (err: GeolocationPositionError) => {
      if (disposed) return;
      if (err.code === err.PERMISSION_DENIED) {
        setGpsError('Location permission denied. Enable GPS sharing so the customer can track you.');
      } else if (err.code === err.TIMEOUT) {
        setGpsError('GPS fix timed out — retaining last known coordinates.');
      } else {
        setGpsError('GPS signal temporarily weak — waiting for location fix.');
      }
    };

    // Immediate initial coordinate capture when delivery starts
    navigator.geolocation.getCurrentPosition(
      (pos) => handlePosition(pos, true),
      handleGeoError,
      {
        enableHighAccuracy: true,
        maximumAge: 8_000,
        timeout: 15_000,
      }
    );

    const watchId = navigator.geolocation.watchPosition(
      (pos) => handlePosition(pos, false),
      handleGeoError,
      {
        enableHighAccuracy: true,
        maximumAge: 10_000,
        timeout: 15_000,
      }
    );

    // 12-second heartbeat guarantees updates every 10-15s even when paused at intersections
    const heartbeatTimer = window.setInterval(() => {
      const currentOrder = activeOrderRef.current;
      const latestFix = latestFixRef.current;
      if (!disposed && currentOrder && currentOrder.id === trackedOrderId && latestFix) {
        void sendFix(currentOrder, latestFix, { forceImmediate: false });
      }
    }, LIVE_GPS_MIN_INTERVAL_MS);

    return () => {
      disposed = true;
      navigator.geolocation.clearWatch(watchId);
      window.clearInterval(heartbeatTimer);
    };
  }, [enabled, trackedOrderId, riderAuthUid, riderProfile?.id, sendFix]);

  const forceSyncNow = useCallback(() => {
    const currentOrder = activeOrderRef.current;
    if (!currentOrder || typeof navigator === 'undefined' || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const speedMps =
          typeof pos.coords.speed === 'number' &&
          Number.isFinite(pos.coords.speed) &&
          pos.coords.speed >= 0
            ? pos.coords.speed
            : null;
        const rawHeading =
          typeof pos.coords.heading === 'number' &&
          Number.isFinite(pos.coords.heading) &&
          pos.coords.heading >= 0 &&
          pos.coords.heading <= 360
            ? pos.coords.heading
            : null;
        const resolvedHeading = resolveEffectiveRiderBearing({
          current: { lat, lng },
          previous: latestFixRef.current,
          gpsHeading: rawHeading,
          speedMps,
          lastKnownBearing: lastValidBearingRef.current,
        });
        lastValidBearingRef.current = resolvedHeading;
        const fix: RiderGpsPositionSnapshot = {
          lat,
          lng,
          heading: resolvedHeading,
          speedMps,
          accuracyMeters:
            typeof pos.coords.accuracy === 'number' && Number.isFinite(pos.coords.accuracy)
              ? pos.coords.accuracy
              : null,
          capturedAtMs: Date.now(),
        };
        latestFixRef.current = fix;
        setLastPosition(fix);
        void sendFix(currentOrder, fix, { forceImmediate: true });
      },
      () => {
        if (latestFixRef.current) {
          void sendFix(currentOrder, latestFixRef.current, { forceImmediate: true });
        }
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 12_000 }
    );
  }, [sendFix]);

  const isBrowserOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  const connectionStatus: LiveTrackingConnectionStatus = !activeTrackedOrder
    ? 'idle'
    : gpsError && !lastPosition
      ? 'error'
      : pendingQueued || isBrowserOffline || (!rtdbConnected && lastSyncedAtMs > 0)
        ? 'reconnecting'
        : lastSyncedAtMs > 0
          ? 'live'
          : 'connecting';

  return {
    isTracking: Boolean(enabled && activeTrackedOrder),
    activeTrackedOrder,
    lastPosition,
    lastSyncedAtMs,
    connectionStatus,
    gpsError,
    pendingQueued,
    forceSyncNow,
  };
}
