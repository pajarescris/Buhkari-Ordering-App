import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AdvancedMarker,
  AdvancedMarkerAnchorPoint,
  CollisionBehavior,
  ColorScheme,
  Map as GoogleMap,
  Pin,
  useMap,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import {
  AlertTriangle,
  Clock,
  Crosshair,
  Gauge,
  MapPin,
  Navigation,
  Phone,
  RefreshCw,
  Store,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  BAILEN_DEFAULT_CENTER,
  GMP_ATTRIBUTION_IDS,
  GOOGLE_MAPS_API_KEY,
  formatCoordinates,
  getOrderCoordinates,
  isValidLatLng,
} from '../lib/maps';
import {
  LIVE_SIGNAL_STALE_THRESHOLD_MS,
  calculateHaversineKm,
  estimateEtaMinutes,
  fetchLiveRoutePathAndEta,
  formatEtaDisplay,
  formatLiveSignalAge,
  formatTrackingClock,
  interpolateAngleDegrees,
  interpolateLatLng,
  normalizeBearingDegrees,
  resolveEffectiveRiderBearing,
  shortestAngleDeltaDegrees,
  shouldTrackOrderLiveGps,
  subscribeToOrderLiveTracking,
  type LatLngPoint,
} from '../lib/liveTrackingService';
import {
  isOrderCompletedForPrivacy,
  resolveSellerPickupDetails,
  resolveUnifiedOrderStage,
} from '../lib/riderWorkflow';
import type { LiveRiderTrackingPoint, MarketplaceStore, Order } from '../types';

interface LiveDeliveryTrackingMapProps {
  order: Order;
  store?: MarketplaceStore | null;
  flagshipCoords?: LatLngPoint | null;
  viewerRole?: 'customer' | 'admin';
}

interface ComputedRouteMetrics {
  distanceKm: number;
  durationMinutes: number;
  source: 'google_routes' | 'osrm_road' | 'estimated';
  originLat: number;
  originLng: number;
}

type CameraFocusTarget = 'fit' | 'rider' | 'customer' | 'seller';
type ComputeRoutesPromise = ReturnType<typeof google.maps.routes.Route.computeRoutes>;

const RIDER_ANIMATION_DURATION_MS = 1050;
const MICRO_JITTER_DISTANCE_KM = 0.0015; // ~1.5m threshold prevents parked GPS drift jitter
const MICRO_JITTER_ANGLE_DEG = 3;

function RiderMotorcycleSvg({ className = 'w-5 h-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="5.5" cy="17.5" r="3" />
      <circle cx="18.5" cy="17.5" r="3" />
      <path d="M8.5 17.5h5.5l2.5-5.5H12l-2-3.5H7" />
      <path d="M15 7h3l2 5" />
      <path d="M11 6.5h2.5" />
    </svg>
  );
}

/**
 * Top-down Bailen Food Hub delivery motorcycle & rider SVG oriented due North (0 deg).
 * Designed with a crisp white + dark outer contrast halo so it remains unmistakable
 * across both Light Mode and Dark Mode Google Map tiles.
 */
function MotorcycleDeliveryMarkerSvg({
  heading,
  isStaleOrOffline,
  className = 'w-14 h-14',
}: {
  heading: number;
  isStaleOrOffline: boolean;
  className?: string;
}) {
  const safeHeading = normalizeBearingDegrees(heading);
  const chassisPrimary = isStaleOrOffline ? '#52525B' : '#991B1B';
  const chassisAccent = isStaleOrOffline ? '#71717A' : '#DC2626';
  const boxFill = isStaleOrOffline ? '#3F3F46' : '#7F1D1D';
  const goldTrim = isStaleOrOffline ? '#D4D4D8' : '#FBBF24';

  return (
    <svg
      viewBox="0 0 56 56"
      className={`${className} drop-shadow-[0_3px_6px_rgba(0,0,0,0.55)]`}
      aria-hidden="true"
    >
      <g transform={`rotate(${safeHeading} 28 28)`}>
        {/* Forward headlight beam cone when rider GPS signal is live */}
        {!isStaleOrOffline && (
          <path
            d="M24 11 L18.5 2 L37.5 2 L32 11 Z"
            fill="#FDE68A"
            fillOpacity={0.34}
          />
        )}

        {/* High-contrast white outer contour halo (Light + Dark map visibility) */}
        <g stroke="#FFFFFF" strokeWidth={3.2} strokeLinejoin="round" strokeLinecap="round" fill="#FFFFFF">
          <rect x="25.2" y="7" width="5.6" height="9" rx="2.8" />
          <path d="M16 17.5 Q28 14 40 17.5" />
          <rect x="21.5" y="14" width="13" height="28" rx="6" />
          <rect x="19" y="31.5" width="18" height="12.5" rx="3.2" />
          <rect x="25" y="42.5" width="6" height="7" rx="2.5" />
        </g>

        {/* Dark charcoal inner outline rim */}
        <g stroke="#141416" strokeWidth={1.3} strokeLinejoin="round" strokeLinecap="round" fill="none">
          <rect x="25.2" y="7" width="5.6" height="9" rx="2.8" />
          <rect x="19" y="31.5" width="18" height="12.5" rx="3.2" />
          <rect x="25" y="42.5" width="6" height="7" rx="2.5" />
        </g>

        {/* Front wheel + fender + bright headlight */}
        <rect x="25.4" y="7.2" width="5.2" height="8.6" rx="2.6" fill="#18181B" />
        <path
          d="M24.2 12.2 Q28 9.2 31.8 12.2 L31.2 16.2 L24.8 16.2 Z"
          fill={chassisAccent}
          stroke="#141416"
          strokeWidth={0.9}
        />
        <ellipse cx="28" cy="10.8" rx="2.1" ry="1.3" fill="#FEF3C7" />

        {/* Rear wheel + taillight */}
        <rect x="25.4" y="42.8" width="5.2" height="6.8" rx="2.4" fill="#18181B" />
        <rect x="26.3" y="47.8" width="3.4" height="1.5" rx="0.7" fill="#F87171" />

        {/* Scooter / motorcycle body fairing */}
        <path
          d="M22.5 16.8 C22.5 14.5 33.5 14.5 33.5 16.8 L34.2 33.5 L21.8 33.5 Z"
          fill={chassisPrimary}
          stroke="#141416"
          strokeWidth={1}
        />

        {/* Wide handlebars, grips, brake levers, and mirrors */}
        <path
          d="M16.2 17.6 Q28 14.3 39.8 17.6"
          stroke="#D4D4D8"
          strokeWidth={2.3}
          strokeLinecap="round"
          fill="none"
        />
        <line x1="15.2" y1="18" x2="18.6" y2="16.9" stroke="#18181B" strokeWidth={3.1} strokeLinecap="round" />
        <line x1="40.8" y1="18" x2="37.4" y2="16.9" stroke="#18181B" strokeWidth={3.1} strokeLinecap="round" />
        <circle cx="17.2" cy="14.6" r="1.7" fill="#27272A" stroke="#FFFFFF" strokeWidth={0.9} />
        <circle cx="38.8" cy="14.6" r="1.7" fill="#27272A" stroke="#FFFFFF" strokeWidth={0.9} />

        {/* Bailen Food Hub insulated delivery box (rear cargo) */}
        <rect
          x="19.2"
          y="31.5"
          width="17.6"
          height="12.2"
          rx="3"
          fill={boxFill}
          stroke={goldTrim}
          strokeWidth={1.4}
        />
        <line x1="21.5" y1="35.2" x2="34.5" y2="35.2" stroke={goldTrim} strokeWidth={1.3} strokeLinecap="round" />
        <rect x="23" y="37.6" width="10" height="3.2" rx="1.2" fill="#FFFFFF" fillOpacity={0.92} />

        {/* Rider shoulders & helmet */}
        <ellipse
          cx="28"
          cy="26.5"
          rx="7.3"
          ry="4.2"
          fill={chassisAccent}
          stroke="#141416"
          strokeWidth={1}
        />
        <path
          d="M21.4 25.4 L23.5 18.6 M34.6 25.4 L32.5 18.6"
          stroke={chassisAccent}
          strokeWidth={2.7}
          strokeLinecap="round"
        />
        <circle
          cx="28"
          cy="24.8"
          r="5.2"
          fill="#18181B"
          stroke="#FFFFFF"
          strokeWidth={1.3}
        />
        {/* Helmet visor facing forward (North) */}
        <path
          d="M24.3 21.8 Q28 19.3 31.7 21.8 Q28 23.2 24.3 21.8 Z"
          fill="#F8FAFC"
        />
        {/* Center gold racing stripe on helmet crown */}
        <line x1="28" y1="23.6" x2="28" y2="28.7" stroke={goldTrim} strokeWidth={1.5} strokeLinecap="round" />
      </g>
    </svg>
  );
}

/**
 * Smoothly animates the motorcycle marker position & heading between GPS ticks using
 * requestAnimationFrame, ignoring sub-1.5m GPS noise and honoring prefers-reduced-motion.
 */
function AnimatedRiderMarker({
  orderId,
  lat,
  lng,
  heading,
  riderShortName,
  etaText,
  isLiveActive,
  isDisconnectedOrStale,
  title,
  onClick,
}: {
  orderId: string;
  lat: number;
  lng: number;
  heading: number;
  riderShortName: string;
  etaText: string | null;
  isLiveActive: boolean;
  isDisconnectedOrStale: boolean;
  title: string;
  onClick: () => void;
}) {
  const [renderPose, setRenderPose] = useState(() => ({ lat, lng, heading }));
  const currentPoseRef = useRef({ lat, lng, heading });
  const lastOrderIdRef = useRef(orderId);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }

    if (lastOrderIdRef.current !== orderId) {
      lastOrderIdRef.current = orderId;
      const resetPose = { lat, lng, heading };
      currentPoseRef.current = resetPose;
      setRenderPose(resetPose);
      return;
    }

    const from = currentPoseRef.current;
    const to: LatLngPoint = { lat, lng };
    const distKm = calculateHaversineKm(from, to);
    const angleDelta = Math.abs(shortestAngleDeltaDegrees(from.heading, heading));

    // Prevent unnecessary jitter/flickering when stationary or tiny GPS drift
    if (distKm < MICRO_JITTER_DISTANCE_KM && angleDelta < MICRO_JITTER_ANGLE_DEG) {
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (
      prefersReducedMotion ||
      typeof requestAnimationFrame !== 'function' ||
      distKm > 15
    ) {
      const snapped = { lat, lng, heading };
      currentPoseRef.current = snapped;
      setRenderPose(snapped);
      return;
    }

    const startTime = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const startPose = { ...from };

    const step = (now: number) => {
      const elapsed = Math.max(0, now - startTime);
      const rawT = Math.min(1, elapsed / RIDER_ANIMATION_DURATION_MS);
      const eased = 1 - Math.pow(1 - rawT, 3);

      const nextLatLng = interpolateLatLng(startPose, to, eased);
      const nextHeading = interpolateAngleDegrees(startPose.heading, heading, eased);
      const nextPose = {
        lat: nextLatLng.lat,
        lng: nextLatLng.lng,
        heading: nextHeading,
      };

      currentPoseRef.current = nextPose;
      setRenderPose(nextPose);

      if (rawT < 1) {
        rafRef.current = requestAnimationFrame(step);
      } else {
        rafRef.current = null;
      }
    };

    rafRef.current = requestAnimationFrame(step);

    return () => {
      if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    };
  }, [orderId, lat, lng, heading]);

  return (
    <AdvancedMarker
      position={{ lat: renderPose.lat, lng: renderPose.lng }}
      anchorPoint={AdvancedMarkerAnchorPoint.CENTER}
      collisionBehavior={CollisionBehavior.REQUIRED}
      title={title}
      onClick={onClick}
      zIndex={100}
    >
      {/* Fixed 56x56 container keeps AdvancedMarkerAnchorPoint.CENTER locked on exact rider GPS coordinate */}
      <div className="relative w-14 h-14 flex items-center justify-center select-none">
        {isLiveActive && !isDisconnectedOrStale && (
          <span className="absolute w-12 h-12 rounded-full bg-amber-400/35 animate-ping pointer-events-none" />
        )}

        {/* Floating label sits above the pivot box without shifting the motorcycle center */}
        <div
          className={`absolute -top-6 left-1/2 -translate-x-1/2 pointer-events-none px-2 py-0.5 rounded-md border text-[10px] font-bold whitespace-nowrap shadow-lg ${
            isDisconnectedOrStale
              ? 'bg-[#141416]/95 border-amber-400/80 text-amber-300'
              : 'bg-[#141416]/95 border-emerald-400/80 text-white'
          }`}
        >
          {riderShortName}
          {etaText ? ` · ${etaText}` : ''}
        </div>

        <MotorcycleDeliveryMarkerSvg
          heading={renderPose.heading}
          isStaleOrOffline={isDisconnectedOrStale}
        />
      </div>
    </AdvancedMarker>
  );
}

/**
 * Renders the live delivery route inside `<GoogleMap>` using `@vis.gl/react-google-maps`
 * `useMapsLibrary('routes')` (`Route.computeRoutes`) with backend `/api/maps/live-route` & OSRM fallback.
 * Includes high-contrast casing + directional arrows for both Light/Dark modes and a
 * Store-to-Rider pickup leg with zero extra API calls.
 */
function LiveRouteLayer({
  mapId,
  originLat,
  originLng,
  destLat,
  destLng,
  sellerLat,
  sellerLng,
  hasLiveRider,
  routeNonce,
  onRouteMetrics,
}: {
  mapId: string;
  originLat: number | null;
  originLng: number | null;
  destLat: number | null;
  destLng: number | null;
  sellerLat: number | null;
  sellerLng: number | null;
  hasLiveRider: boolean;
  routeNonce: number;
  onRouteMetrics: (metrics: ComputedRouteMetrics) => void;
}) {
  const map = useMap(mapId);
  const routesLib = useMapsLibrary('routes');
  const routePolylinesRef = useRef<google.maps.Polyline[]>([]);
  const pickupLegPolylineRef = useRef<google.maps.Polyline | null>(null);
  const lastFetchedKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef<{
    key: string;
    promise: Promise<void>;
  } | null>(null);
  const onRouteMetricsRef = useRef(onRouteMetrics);
  onRouteMetricsRef.current = onRouteMetrics;

  // Quantize origin to ~110m grid to avoid redundant route recalculations on tiny GPS jitter
  const queryOriginLat =
    originLat !== null && Number.isFinite(originLat) ? Number(originLat.toFixed(3)) : null;
  const queryOriginLng =
    originLng !== null && Number.isFinite(originLng) ? Number(originLng.toFixed(3)) : null;
  const queryDestLat =
    destLat !== null && Number.isFinite(destLat) ? Number(destLat.toFixed(6)) : null;
  const queryDestLng =
    destLng !== null && Number.isFinite(destLng) ? Number(destLng.toFixed(6)) : null;

  // Keep dashed Seller -> Rider approach leg attached cleanly at zero extra Routes API cost
  useEffect(() => {
    if (pickupLegPolylineRef.current) {
      pickupLegPolylineRef.current.setMap(null);
      pickupLegPolylineRef.current = null;
    }

    if (
      !map ||
      !hasLiveRider ||
      typeof google === 'undefined' ||
      !google.maps?.Polyline ||
      sellerLat === null ||
      sellerLng === null ||
      originLat === null ||
      originLng === null
    ) {
      return;
    }

    const sellerPoint = { lat: sellerLat, lng: sellerLng };
    const riderPoint = { lat: originLat, lng: originLng };
    if (calculateHaversineKm(sellerPoint, riderPoint) < 0.02) {
      return;
    }

    const leg = new google.maps.Polyline({
      path: [sellerPoint, riderPoint],
      strokeOpacity: 0,
      geodesic: true,
      zIndex: 1,
      icons: [
        {
          icon: {
            path: 'M 0,-1 0,1',
            strokeOpacity: 0.85,
            strokeColor: '#D97706',
            scale: 2.5,
          },
          offset: '0',
          repeat: '12px',
        },
      ],
      map,
    });
    pickupLegPolylineRef.current = leg;

    return () => {
      if (pickupLegPolylineRef.current === leg) {
        pickupLegPolylineRef.current.setMap(null);
        pickupLegPolylineRef.current = null;
      }
    };
  }, [map, hasLiveRider, sellerLat, sellerLng, originLat, originLng]);

  useEffect(() => {
    if (
      !map ||
      queryOriginLat === null ||
      queryOriginLng === null ||
      queryDestLat === null ||
      queryDestLng === null
    ) {
      routePolylinesRef.current.forEach((p) => p.setMap(null));
      return;
    }

    const requestKey = `${queryOriginLat},${queryOriginLng}->${queryDestLat},${queryDestLng}:r${routeNonce}`;
    if (lastFetchedKeyRef.current === requestKey) {
      routePolylinesRef.current.forEach((p) => {
        if (p.getMap() !== map) p.setMap(map);
      });
      return;
    }

    let cancelled = false;
    const clearRoutePolylines = () => {
      routePolylinesRef.current.forEach((p) => p.setMap(null));
      routePolylinesRef.current = [];
    };

    const buildDirectionIcons = (): google.maps.IconSequence[] => {
      if (typeof google === 'undefined' || google.maps?.SymbolPath?.FORWARD_CLOSED_ARROW === undefined) {
        return [];
      }
      return [
        {
          icon: {
            path: google.maps.SymbolPath.FORWARD_CLOSED_ARROW,
            scale: 2.5,
            strokeColor: '#141416',
            strokeWeight: 1,
            fillColor: '#FBBF24',
            fillOpacity: 1,
          },
          offset: '24px',
          repeat: '84px',
        },
      ];
    };

    const drawCustomPath = (path: LatLngPoint[]) => {
      if (typeof google === 'undefined' || !google.maps?.Polyline || path.length < 2) return;
      clearRoutePolylines();
      const casing = new google.maps.Polyline({
        path,
        strokeColor: '#FEF3C7',
        strokeOpacity: 0.72,
        strokeWeight: 8,
        geodesic: true,
        zIndex: 2,
        map,
      });
      const mainLine = new google.maps.Polyline({
        path,
        strokeColor: '#991B1B',
        strokeOpacity: 0.95,
        strokeWeight: 4.5,
        geodesic: true,
        zIndex: 3,
        icons: buildDirectionIcons(),
        map,
      });
      routePolylinesRef.current = [casing, mainLine];
    };

    const runRouteCompute = async () => {
      const originLiteral: google.maps.LatLngLiteral = {
        lat: queryOriginLat,
        lng: queryOriginLng,
      };
      const destLiteral: google.maps.LatLngLiteral = {
        lat: queryDestLat,
        lng: queryDestLng,
      };

      // 1. Prefer official Maps JS SDK Route.computeRoutes (bypasses CORS cleanly)
      if (routesLib?.Route?.computeRoutes) {
        const trySdkMode = async (
          travelMode: google.maps.TravelModeString
        ): Promise<google.maps.routes.Route | null> => {
          const promise: ComputeRoutesPromise = routesLib.Route.computeRoutes({
            origin: originLiteral,
            destination: destLiteral,
            travelMode,
            fields: ['path', 'distanceMeters', 'durationMillis', 'viewport'],
          });
          const res = await promise;
          return res?.routes?.[0] || null;
        };

        let sdkRoute: google.maps.routes.Route | null = null;
        try {
          sdkRoute = await trySdkMode('TWO_WHEELER' as google.maps.TravelModeString);
        } catch {
          try {
            sdkRoute = await trySdkMode('DRIVING');
          } catch {
            sdkRoute = null;
          }
        }

        if (cancelled) return;
        if (sdkRoute) {
          clearRoutePolylines();
          const newPolylines = sdkRoute.createPolylines();
          const collected: google.maps.Polyline[] = [];
          const icons = buildDirectionIcons();

          newPolylines.forEach((polyline: google.maps.Polyline) => {
            const path = polyline.getPath();
            if (typeof google !== 'undefined' && google.maps?.Polyline && path) {
              const casing = new google.maps.Polyline({
                path,
                strokeColor: '#FEF3C7',
                strokeOpacity: 0.72,
                strokeWeight: 8,
                geodesic: true,
                zIndex: 2,
                map,
              });
              collected.push(casing);
            }
            polyline.setOptions({
              strokeColor: '#991B1B',
              strokeOpacity: 0.95,
              strokeWeight: 4.5,
              zIndex: 3,
              icons,
            });
            polyline.setMap(map);
            collected.push(polyline);
          });
          routePolylinesRef.current = collected;

          const distanceKm = Number(
            (Number(sdkRoute.distanceMeters || 0) / 1000).toFixed(2)
          );
          const durationMinutes = Math.max(
            1,
            Math.round(Number(sdkRoute.durationMillis || 60_000) / 60_000)
          );
          onRouteMetricsRef.current({
            distanceKm,
            durationMinutes,
            source: 'google_routes',
            originLat: queryOriginLat,
            originLng: queryOriginLng,
          });
          return;
        }
      }

      // 2. Fallback to backend /api/maps/live-route (Google Routes v2 proxy) or OSRM
      const fallback = await fetchLiveRoutePathAndEta(originLiteral, destLiteral);
      if (cancelled) return;
      drawCustomPath(fallback.path);
      onRouteMetricsRef.current({
        distanceKm: fallback.distanceKm,
        durationMinutes: fallback.durationMinutes,
        source: fallback.source,
        originLat: queryOriginLat,
        originLng: queryOriginLng,
      });
    };

    const reusesInFlight = inFlightRef.current?.key === requestKey;
    const activePromise = reusesInFlight && inFlightRef.current
      ? inFlightRef.current.promise
      : (() => {
          lastFetchedKeyRef.current = null;
          const p = runRouteCompute();
          inFlightRef.current = { key: requestKey, promise: p };
          return p;
        })();

    activePromise
      .then(() => {
        if (cancelled) return;
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
      })
      .catch(() => {
        if (cancelled) return;
        // Latch lastFetchedKeyRef on error so React never loops on 429/403/400
        if (inFlightRef.current?.key === requestKey) {
          inFlightRef.current = null;
        }
        lastFetchedKeyRef.current = requestKey;
        const estKm = Number(
          calculateHaversineKm(
            { lat: queryOriginLat, lng: queryOriginLng },
            { lat: queryDestLat, lng: queryDestLng }
          ).toFixed(2)
        );
        drawCustomPath([
          { lat: queryOriginLat, lng: queryOriginLng },
          { lat: queryDestLat, lng: queryDestLng },
        ]);
        onRouteMetricsRef.current({
          distanceKm: estKm,
          durationMinutes: estimateEtaMinutes(estKm),
          source: 'estimated',
          originLat: queryOriginLat,
          originLng: queryOriginLng,
        });
      });

    return () => {
      cancelled = true;
    };
  }, [map, routesLib, queryOriginLat, queryOriginLng, queryDestLat, queryDestLng, routeNonce]);

  useEffect(() => {
    return () => {
      routePolylinesRef.current.forEach((p) => p.setMap(null));
      routePolylinesRef.current = [];
      if (pickupLegPolylineRef.current) {
        pickupLegPolylineRef.current.setMap(null);
        pickupLegPolylineRef.current = null;
      }
    };
  }, []);

  return null;
}

/**
 * Fits camera smoothly across visible delivery points on initial load and whenever user explicitly clicks a focus control.
 */
function LiveMapCameraController({
  mapId,
  focusTarget,
  focusNonce,
  riderLat,
  riderLng,
  customerLat,
  customerLng,
  sellerLat,
  sellerLng,
}: {
  mapId: string;
  focusTarget: CameraFocusTarget;
  focusNonce: number;
  riderLat: number | null;
  riderLng: number | null;
  customerLat: number | null;
  customerLng: number | null;
  sellerLat: number | null;
  sellerLng: number | null;
}) {
  const map = useMap(mapId);
  const coreLib = useMapsLibrary('core');
  const hasAutoFittedRef = useRef(false);
  const lastHandledNonceRef = useRef(-1);

  useEffect(() => {
    if (!map) return;

    const shouldRunExplicit = focusNonce !== lastHandledNonceRef.current;
    const shouldAutoFitInitial = !hasAutoFittedRef.current;

    if (!shouldRunExplicit && !shouldAutoFitInitial) return;

    if (shouldRunExplicit && focusTarget === 'rider' && riderLat !== null && riderLng !== null) {
      map.panTo({ lat: riderLat, lng: riderLng });
      map.setZoom(17);
      lastHandledNonceRef.current = focusNonce;
      hasAutoFittedRef.current = true;
      return;
    }

    if (
      shouldRunExplicit &&
      focusTarget === 'customer' &&
      customerLat !== null &&
      customerLng !== null
    ) {
      map.panTo({ lat: customerLat, lng: customerLng });
      map.setZoom(17);
      lastHandledNonceRef.current = focusNonce;
      hasAutoFittedRef.current = true;
      return;
    }

    if (shouldRunExplicit && focusTarget === 'seller' && sellerLat !== null && sellerLng !== null) {
      map.panTo({ lat: sellerLat, lng: sellerLng });
      map.setZoom(17);
      lastHandledNonceRef.current = focusNonce;
      hasAutoFittedRef.current = true;
      return;
    }

    if (!coreLib) return;
    const points: LatLngPoint[] = [];
    if (riderLat !== null && riderLng !== null) points.push({ lat: riderLat, lng: riderLng });
    if (customerLat !== null && customerLng !== null)
      points.push({ lat: customerLat, lng: customerLng });
    if (sellerLat !== null && sellerLng !== null) points.push({ lat: sellerLat, lng: sellerLng });

    if (points.length === 0) return;

    if (points.length === 1) {
      map.panTo(points[0]);
      map.setZoom(16);
    } else {
      const bounds = new coreLib.LatLngBounds();
      points.forEach((p) => bounds.extend(p));
      map.fitBounds(bounds, { top: 56, right: 44, bottom: 52, left: 44 });
    }

    hasAutoFittedRef.current = true;
    lastHandledNonceRef.current = focusNonce;
  }, [
    map,
    coreLib,
    focusTarget,
    focusNonce,
    riderLat,
    riderLng,
    customerLat,
    customerLng,
    sellerLat,
    sellerLng,
  ]);

  return null;
}

export function LiveDeliveryTrackingMap({
  order,
  store,
  flagshipCoords,
  viewerRole = 'customer',
}: LiveDeliveryTrackingMapProps) {
  const [livePoint, setLivePoint] = useState<LiveRiderTrackingPoint | null>(null);
  const [rtdbConnected, setRtdbConnected] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine !== false
  );
  const [trackingError, setTrackingError] = useState<string | null>(null);
  const [routeMetrics, setRouteMetrics] = useState<ComputedRouteMetrics | null>(null);
  const [routeNonce, setRouteNonce] = useState(0);
  const [focusState, setFocusState] = useState<{ target: CameraFocusTarget; nonce: number }>({
    target: 'fit',
    nonce: 0,
  });
  const [nowMs, setNowMs] = useState(() => Date.now());

  const prevRiderSampleRef = useRef<LatLngPoint | null>(null);
  const lastResolvedBearingRef = useRef<number | null>(null);

  const isTerminal = isOrderCompletedForPrivacy(order);
  const unifiedStage = resolveUnifiedOrderStage(order);
  const sellerDetails = useMemo(() => resolveSellerPickupDetails(order, store), [order, store]);

  const customerCoords = useMemo(() => getOrderCoordinates(order), [order]);
  const sellerCoords = useMemo<LatLngPoint | null>(() => {
    if (sellerDetails.coordinates) return sellerDetails.coordinates;
    if (
      sellerDetails.isFlagship &&
      flagshipCoords &&
      isValidLatLng(flagshipCoords.lat, flagshipCoords.lng)
    ) {
      return {
        lat: Number(flagshipCoords.lat.toFixed(6)),
        lng: Number(flagshipCoords.lng.toFixed(6)),
      };
    }
    return null;
  }, [sellerDetails.coordinates, sellerDetails.isFlagship, flagshipCoords]);

  useEffect(() => {
    prevRiderSampleRef.current = null;
    lastResolvedBearingRef.current = null;
  }, [order.id]);

  // Show seller pickup pin when relevant (all active stages so full Store -> Rider -> Customer route is clear)
  const showSellerPin = Boolean(sellerCoords && !isTerminal);

  // Subscribe to `/liveTracking/{orderId}` ONLY while order is non-terminal
  useEffect(() => {
    if (isTerminal || !order.id) {
      setLivePoint(null);
      setTrackingError(null);
      return;
    }

    const unsubscribe = subscribeToOrderLiveTracking(
      order.id,
      (point) => {
        setTrackingError(null);
        setLivePoint(point);
      },
      (err) => {
        const msg = err.message || '';
        if (msg.toLowerCase().includes('permission')) {
          setTrackingError('Live GPS stream is awaiting delivery authorization.');
        } else {
          setTrackingError('Temporary live GPS connection issue. Reconnecting...');
        }
      },
      (connected) => {
        setRtdbConnected(connected);
      }
    );

    return () => {
      unsubscribe();
    };
  }, [order.id, isTerminal]);

  // Keep relative signal age ("Just now", "18s ago") fresh while tracking card is mounted
  useEffect(() => {
    if (isTerminal || !livePoint) return;
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 10_000);
    return () => window.clearInterval(timer);
  }, [isTerminal, livePoint]);

  const isLiveSharingStage = shouldTrackOrderLiveGps(order);
  const riderCoords = useMemo<LatLngPoint | null>(() => {
    if (!livePoint || !isValidLatLng(livePoint.latitude, livePoint.longitude)) return null;
    return { lat: livePoint.latitude, lng: livePoint.longitude };
  }, [livePoint]);

  const riderHeading = useMemo(() => {
    if (!riderCoords) return 0;
    return resolveEffectiveRiderBearing({
      current: riderCoords,
      previous: prevRiderSampleRef.current,
      gpsHeading: livePoint?.heading ?? null,
      speedMps: livePoint?.speedMps ?? null,
      destination: customerCoords,
      lastKnownBearing: lastResolvedBearingRef.current,
    });
  }, [riderCoords, livePoint?.heading, livePoint?.speedMps, customerCoords]);

  useEffect(() => {
    if (!riderCoords) {
      prevRiderSampleRef.current = null;
      lastResolvedBearingRef.current = null;
      return;
    }
    prevRiderSampleRef.current = riderCoords;
    lastResolvedBearingRef.current = riderHeading;
  }, [riderCoords, riderHeading]);

  // Active route origin: prefer live rider GPS once available, otherwise Seller pickup origin
  const routeOrigin = riderCoords || sellerCoords;
  const routeDest = customerCoords;

  // Dynamic remaining distance & ETA calculation updated on every GPS coordinate tick
  const liveEtaSummary = useMemo(() => {
    if (!customerCoords) {
      return { distanceKm: null as number | null, etaMinutes: null as number | null };
    }

    const activeOrigin = riderCoords || sellerCoords;
    if (!activeOrigin) {
      return {
        distanceKm: order.deliveryDistanceKm ?? null,
        etaMinutes: order.deliveryDurationMinutes ?? null,
      };
    }

    const directRemainingKm = calculateHaversineKm(activeOrigin, customerCoords);

    // Adjust road distance & ETA smoothly if road metrics exist for nearby route
    if (routeMetrics && routeMetrics.distanceKm > 0) {
      const baseDirectKm = calculateHaversineKm(
        { lat: routeMetrics.originLat, lng: routeMetrics.originLng },
        customerCoords
      );
      const ratio =
        baseDirectKm > 0.08 ? Math.max(0.15, Math.min(1.25, directRemainingKm / baseDirectKm)) : 1;
      const adjustedDistanceKm = Number(
        Math.max(directRemainingKm, routeMetrics.distanceKm * ratio).toFixed(2)
      );
      const adjustedMinutes =
        riderCoords && directRemainingKm <= 0.12
          ? 1
          : Math.max(1, Math.round(routeMetrics.durationMinutes * ratio));
      return {
        distanceKm: adjustedDistanceKm,
        etaMinutes: adjustedMinutes,
      };
    }

    const estKm = Number((directRemainingKm * 1.18).toFixed(2));
    return {
      distanceKm: estKm,
      etaMinutes: estimateEtaMinutes(estKm, livePoint?.speedMps),
    };
  }, [
    customerCoords,
    riderCoords,
    sellerCoords,
    routeMetrics,
    livePoint?.speedMps,
    order.deliveryDistanceKm,
    order.deliveryDurationMinutes,
  ]);

  const handleManualRefresh = useCallback(() => {
    setRouteNonce((n) => n + 1);
    setNowMs(Date.now());
    setFocusState((prev) => ({ target: riderCoords ? 'fit' : prev.target, nonce: prev.nonce + 1 }));
  }, [riderCoords]);

  const handleFocusTarget = useCallback((target: CameraFocusTarget) => {
    setFocusState((prev) => ({ target, nonce: prev.nonce + 1 }));
  }, []);

  const signalAgeMs = livePoint ? Math.max(0, nowMs - livePoint.updatedAtMs) : 0;
  const isSignalStale = Boolean(livePoint && signalAgeMs > LIVE_SIGNAL_STALE_THRESHOLD_MS);
  const isDisconnectedOrStale = isSignalStale || !rtdbConnected;
  const riderDisplayName = order.riderName || livePoint?.riderName || '';
  const riderPhone = order.riderPhone || livePoint?.riderPhone || '';
  const riderSpeedKmh =
    typeof livePoint?.speedMps === 'number' && Number.isFinite(livePoint.speedMps) && livePoint.speedMps >= 1.1
      ? Math.round(livePoint.speedMps * 3.6)
      : null;
  const mapInstanceId = useMemo(
    () => `bfh_live_track_${order.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`,
    [order.id]
  );

  const defaultCenter = useMemo<LatLngPoint>(() => {
    if (riderCoords) return riderCoords;
    if (customerCoords && sellerCoords) {
      return {
        lat: Number(((customerCoords.lat + sellerCoords.lat) / 2).toFixed(6)),
        lng: Number(((customerCoords.lng + sellerCoords.lng) / 2).toFixed(6)),
      };
    }
    return customerCoords || sellerCoords || BAILEN_DEFAULT_CENTER;
  }, [riderCoords, customerCoords, sellerCoords]);

  if (isTerminal) {
    return null;
  }

  return (
    <section
      aria-label="Live Rider Delivery Tracking"
      className="rounded-2xl overflow-hidden border border-zinc-200 bg-white shadow-sm"
    >
      {/* Grab-style Top Tracking Header */}
      <div className="bg-[#141416] text-white px-4 sm:px-5 py-4 space-y-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  riderCoords && !isDisconnectedOrStale
                    ? 'bg-emerald-400 animate-pulse'
                    : riderCoords
                    ? 'bg-amber-400'
                    : 'bg-zinc-500'
                }`}
              />
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                {riderCoords
                  ? isDisconnectedOrStale
                    ? 'Live GPS Reconnecting'
                    : 'Live Rider Tracking Active'
                  : isLiveSharingStage
                  ? 'Connecting Rider GPS'
                  : 'Delivery Route Preview'}
              </span>
            </div>

            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
              <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                {unifiedStage.label}
              </h2>
              {liveEtaSummary.etaMinutes !== null && (
                <span className="font-mono-num text-sm font-bold text-amber-300">
                  ETA {formatEtaDisplay(liveEtaSummary.etaMinutes)}
                  {liveEtaSummary.distanceKm !== null
                    ? ` · ${liveEtaSummary.distanceKm.toFixed(1)} km away`
                    : ''}
                </span>
              )}
            </div>

            <p className="text-xs text-zinc-400">
              {riderCoords
                ? order.riderDeliveryStage === 'arrived_at_customer'
                  ? 'Your rider has arrived near your delivery pin.'
                  : 'Your rider’s motorcycle icon moves smoothly with live GPS updates.'
                : order.assignedRiderId || order.riderId
                ? `${riderDisplayName || 'Your rider'} is assigned. Live GPS begins automatically when they tap Start Delivery.`
                : 'Awaiting rider assignment — your delivery route from store to drop-off is shown below.'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleManualRefresh}
              className="min-h-[38px] px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-100 inline-flex items-center gap-1.5 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              <span>Refresh</span>
            </button>
          </div>
        </div>

        {/* Assigned Rider Profile Strip */}
        {(order.assignedRiderId || order.riderId || riderDisplayName) && (
          <div className="pt-3 border-t border-zinc-800 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-11 h-11 rounded-full bg-[#991B1B] border border-amber-400/60 flex items-center justify-center text-amber-300 shrink-0 shadow">
                <RiderMotorcycleSvg className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-white truncate">
                    {riderDisplayName || 'Assigned Rider'}
                  </p>
                  {livePoint?.riderId && (
                    <span className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 text-[10px] font-mono-num text-amber-300">
                      {livePoint.riderId}
                    </span>
                  )}
                  {riderSpeedKmh !== null && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono-num text-emerald-300">
                      <Gauge className="w-3 h-3" />
                      {riderSpeedKmh} km/h
                    </span>
                  )}
                </div>
                <p className="text-xs text-zinc-400 font-mono-num truncate">
                  {livePoint?.vehicleType || 'Motorcycle'}
                  {livePoint?.plateNumber ? ` · Plate ${livePoint.plateNumber}` : ''}
                  {riderPhone ? ` · ${riderPhone}` : ''}
                </p>
              </div>
            </div>

            {riderPhone && (
              <a
                href={`tel:${riderPhone}`}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-[#141416] text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0"
              >
                <Phone className="w-3.5 h-3.5" />
                <span>Call Rider</span>
              </a>
            )}
          </div>
        )}
      </div>

      {/* Interactive Live Tracking Map */}
      <div className="relative w-full h-[300px] sm:h-[360px] bg-zinc-900">
        {GOOGLE_MAPS_API_KEY && (customerCoords || sellerCoords || riderCoords) ? (
          <GoogleMap
            id={mapInstanceId}
            mapId="DEMO_MAP_ID"
            colorScheme={ColorScheme.FOLLOW_SYSTEM}
            defaultCenter={defaultCenter}
            defaultZoom={15}
            gestureHandling="greedy"
            streetViewControl={false}
            mapTypeControl={false}
            fullscreenControl={false}
            internalUsageAttributionIds={GMP_ATTRIBUTION_IDS}
            className="w-full h-full"
          >
            <LiveMapCameraController
              mapId={mapInstanceId}
              focusTarget={focusState.target}
              focusNonce={focusState.nonce}
              riderLat={riderCoords?.lat ?? null}
              riderLng={riderCoords?.lng ?? null}
              customerLat={customerCoords?.lat ?? null}
              customerLng={customerCoords?.lng ?? null}
              sellerLat={showSellerPin && sellerCoords ? sellerCoords.lat : null}
              sellerLng={showSellerPin && sellerCoords ? sellerCoords.lng : null}
            />

            <LiveRouteLayer
              mapId={mapInstanceId}
              originLat={routeOrigin?.lat ?? null}
              originLng={routeOrigin?.lng ?? null}
              destLat={routeDest?.lat ?? null}
              destLng={routeDest?.lng ?? null}
              sellerLat={showSellerPin && sellerCoords ? sellerCoords.lat : null}
              sellerLng={showSellerPin && sellerCoords ? sellerCoords.lng : null}
              hasLiveRider={Boolean(riderCoords)}
              routeNonce={routeNonce}
              onRouteMetrics={setRouteMetrics}
            />

            {/* Seller Pickup Location Pin */}
            {showSellerPin && sellerCoords && (
              <AdvancedMarker
                position={sellerCoords}
                anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM}
                collisionBehavior={CollisionBehavior.OPTIONAL_AND_HIDES_LOWER_PRIORITY}
                title={`Pickup: ${sellerDetails.storeName}`}
                onClick={() => handleFocusTarget('seller')}
                zIndex={30}
              >
                <div className="flex flex-col items-center">
                  <div className="mb-1 px-2 py-0.5 rounded bg-[#141416]/95 border border-amber-400/70 text-[10px] font-bold text-amber-300 whitespace-nowrap shadow">
                    {sellerDetails.storeName}
                  </div>
                  <Pin
                    background="#D97706"
                    borderColor="#FEF3C7"
                    glyphColor="#141416"
                    scale={1.05}
                  />
                </div>
              </AdvancedMarker>
            )}

            {/* Customer Delivery Location Pin */}
            {customerCoords && (
              <AdvancedMarker
                position={customerCoords}
                anchorPoint={AdvancedMarkerAnchorPoint.BOTTOM}
                collisionBehavior={CollisionBehavior.OPTIONAL_AND_HIDES_LOWER_PRIORITY}
                title={`Delivery Drop-off (${order.barangay || order.deliveryAddress.barangay})`}
                onClick={() => handleFocusTarget('customer')}
                zIndex={40}
              >
                <div className="flex flex-col items-center">
                  <div className="mb-1 px-2 py-0.5 rounded bg-[#991B1B] border border-white/75 text-[10px] font-bold text-white whitespace-nowrap shadow">
                    {viewerRole === 'admin' ? 'Customer Drop-off' : 'Your Location'}
                  </div>
                  <Pin
                    background="#991B1B"
                    borderColor="#F59E0B"
                    glyphColor="#FEF3C7"
                    scale={1.15}
                  />
                </div>
              </AdvancedMarker>
            )}

            {/* Smooth Animated Motorcycle Rider Marker */}
            {riderCoords && (
              <AnimatedRiderMarker
                orderId={order.id}
                lat={riderCoords.lat}
                lng={riderCoords.lng}
                heading={riderHeading}
                riderShortName={riderDisplayName ? riderDisplayName.split(' ')[0] : 'Rider'}
                etaText={
                  liveEtaSummary.etaMinutes !== null
                    ? formatEtaDisplay(liveEtaSummary.etaMinutes)
                    : null
                }
                isLiveActive={Boolean(riderCoords)}
                isDisconnectedOrStale={isDisconnectedOrStale}
                title={`Rider: ${riderDisplayName || 'Rider'} (${Math.round(
                  riderHeading
                )}° · Updated ${formatTrackingClock(livePoint?.updatedAtMs)})`}
                onClick={() => handleFocusTarget('rider')}
              />
            )}
          </GoogleMap>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center p-6 text-center text-zinc-300 space-y-2">
            <Navigation className="w-8 h-8 text-amber-400" />
            <p className="text-sm font-semibold text-white">
              {customerCoords || sellerCoords
                ? 'Interactive Google Map preview unavailable'
                : 'Delivery coordinates unavailable for this order'}
            </p>
            <p className="text-xs text-zinc-400 max-w-md">
              {riderCoords
                ? `Latest rider GPS: ${formatCoordinates(riderCoords.lat, riderCoords.lng)}`
                : 'Live delivery updates and rider coordinates will appear below once active.'}
            </p>
          </div>
        )}

        {/* Map Camera Quick Focus Controls */}
        {GOOGLE_MAPS_API_KEY && (customerCoords || sellerCoords || riderCoords) && (
          <div className="absolute top-3 right-3 flex flex-col gap-1.5 z-10">
            <button
              type="button"
              onClick={() => handleFocusTarget('fit')}
              className="px-2.5 py-1.5 rounded-lg bg-[#141416]/90 hover:bg-[#141416] text-white border border-zinc-700 text-[11px] font-bold shadow flex items-center gap-1.5"
              title="Fit full delivery route"
            >
              <Crosshair className="w-3.5 h-3.5 text-amber-400" />
              <span>Fit Route</span>
            </button>
            {riderCoords && (
              <button
                type="button"
                onClick={() => handleFocusTarget('rider')}
                className="px-2.5 py-1.5 rounded-lg bg-[#991B1B]/95 hover:bg-[#7F1D1D] text-white border border-amber-300/60 text-[11px] font-bold shadow flex items-center gap-1.5"
                title="Center on Rider"
              >
                <RiderMotorcycleSvg className="w-3.5 h-3.5 text-amber-300" />
                <span>Rider</span>
              </button>
            )}
          </div>
        )}

        {/* Bottom Map Legend Overlay */}
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex flex-wrap items-center justify-between gap-2 pointer-events-none">
          <div className="flex flex-wrap items-center gap-3 bg-[#141416]/90 backdrop-blur border border-zinc-700/80 rounded-lg px-3 py-1.5 text-[11px] font-semibold text-zinc-200">
            {riderCoords && (
              <button
                type="button"
                onClick={() => handleFocusTarget('rider')}
                className="pointer-events-auto inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
              >
                <RiderMotorcycleSvg className="w-3.5 h-3.5 text-amber-300" />
                <span>Rider</span>
              </button>
            )}
            {showSellerPin && (
              <button
                type="button"
                onClick={() => handleFocusTarget('seller')}
                className="pointer-events-auto inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-amber-200" />
                Store Pickup
              </button>
            )}
            {customerCoords && (
              <button
                type="button"
                onClick={() => handleFocusTarget('customer')}
                className="pointer-events-auto inline-flex items-center gap-1.5 hover:text-amber-300 transition-colors"
              >
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 border border-white" />
                Drop-off Pin
              </button>
            )}
            {routeOrigin && routeDest && (
              <span className="inline-flex items-center gap-1 text-amber-300/90">
                <span className="w-3 h-0.5 bg-[#991B1B] ring-1 ring-amber-300/70 rounded-full" />
                Route
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Footer Status Strip: Coordinates, Last Update Timestamp, Signal Warnings */}
      <div className="px-4 sm:px-5 py-3.5 bg-zinc-50 border-t border-zinc-200 space-y-2.5 text-xs">
        {(!rtdbConnected || isSignalStale || trackingError) && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-amber-950">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span className="font-medium">
                {trackingError
                  ? trackingError
                  : !rtdbConnected
                  ? livePoint
                    ? 'Connection interrupted — displaying last known rider location.'
                    : 'Connection interrupted — waiting to reconnect to live delivery stream.'
                  : 'Rider GPS signal has not refreshed recently — showing last updated coordinates.'}
              </span>
            </div>
            <button
              type="button"
              onClick={handleManualRefresh}
              className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 hover:bg-amber-100 shrink-0"
            >
              Reconnect
            </button>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-zinc-700">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {livePoint ? (
              <>
                <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-900">
                  {rtdbConnected && !isSignalStale ? (
                    <Wifi className="w-3.5 h-3.5 text-emerald-700" />
                  ) : (
                    <WifiOff className="w-3.5 h-3.5 text-amber-700" />
                  )}
                  <span>
                    Last updated {formatLiveSignalAge(livePoint.updatedAtMs, nowMs)} (
                    <span className="font-mono-num">
                      {formatTrackingClock(livePoint.updatedAtMs)}
                    </span>
                    )
                  </span>
                </span>
                <span className="font-mono-num text-zinc-600">
                  Rider GPS: {formatCoordinates(livePoint.latitude, livePoint.longitude)}
                </span>
              </>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-zinc-600">
                <Clock className="w-3.5 h-3.5 text-zinc-500" />
                <span>
                  {isLiveSharingStage
                    ? 'Waiting for first live GPS coordinate from rider...'
                    : 'Live rider tracking begins when the rider starts delivery.'}
                </span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-500">
            {sellerCoords && (
              <span className="inline-flex items-center gap-1 font-mono-num">
                <Store className="w-3 h-3 text-amber-600" />
                Pickup: {formatCoordinates(sellerCoords.lat, sellerCoords.lng)}
              </span>
            )}
            {customerCoords && (
              <span className="inline-flex items-center gap-1 font-mono-num">
                <MapPin className="w-3 h-3 text-[#991B1B]" />
                Drop-off: {formatCoordinates(customerCoords.lat, customerCoords.lng)}
              </span>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
