import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  isApprovedBailenLocation,
  OUTSIDE_SERVICE_AREA_MESSAGE,
} from '../lib/bailen.ts';
import {
  calculateDistanceDeliveryFee,
  isPointInBailenPolygon,
} from '../lib/deliveryCoverageMath.ts';
import {
  fetchSharedDeliveryAreaById,
  fetchSharedDeliveryCoverageSettings,
  fetchSharedStoreCoordinates,
} from './firestoreShared.ts';
import type { RouteDistanceResult } from '../types.ts';

export class DeliveryPricingError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface ServerAuthoritativeDeliveryQuote {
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

/**
 * Single server-side road-distance calculation helper (Google Routes API v2 primary,
 * OSRM real road-network routing fallback — NEVER straight-line distance).
 */
export async function computeServerRoadDistance(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number },
  options?: { includePolyline?: boolean; preferTwoWheeler?: boolean }
): Promise<RouteDistanceResult> {
  const validCoord = (lat: number, lng: number) =>
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180;

  if (!validCoord(origin.lat, origin.lng) || !validCoord(dest.lat, dest.lng)) {
    throw new DeliveryPricingError(
      400,
      'INVALID_COORDINATES',
      'Valid origin and destination GPS coordinates are required.'
    );
  }

  if (Math.abs(origin.lat - dest.lat) < 0.00004 && Math.abs(origin.lng - dest.lng) < 0.00004) {
    return {
      distanceMeters: 0,
      distanceKm: 0,
      durationSeconds: 0,
      durationMinutes: 1,
      source: 'osrm_road',
    };
  }

  const includePolyline = Boolean(options?.includePolyline);
  const apiKey = (
    process.env.VITE_GOOGLE_MAPS_API_KEY ||
    process.env.GOOGLE_MAPS_API_KEY ||
    ''
  ).trim();

  if (apiKey) {
    const modesToTry: Array<'TWO_WHEELER' | 'DRIVE'> = options?.preferTwoWheeler
      ? ['TWO_WHEELER', 'DRIVE']
      : ['DRIVE'];

    for (const travelMode of modesToTry) {
      try {
        const googleRes = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
          method: 'POST',
          signal: AbortSignal.timeout(8000),
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': apiKey,
            'X-Goog-FieldMask': includePolyline
              ? 'routes.distanceMeters,routes.duration,routes.polyline.encodedPolyline'
              : 'routes.distanceMeters,routes.duration',
            'X-Goog-Maps-Solution-ID': 'gmp_mcp_codeassist_v1_aistudio',
          },
          body: JSON.stringify({
            origin: {
              location: { latLng: { latitude: origin.lat, longitude: origin.lng } },
            },
            destination: {
              location: { latLng: { latitude: dest.lat, longitude: dest.lng } },
            },
            travelMode,
            routingPreference: 'TRAFFIC_UNAWARE',
          }),
        });

        if (googleRes.status === 429) {
          throw new DeliveryPricingError(
            429,
            'QUOTA_EXCEEDED',
            'Google Maps routing quota exceeded. Please try again shortly.'
          );
        }
        if ((googleRes.status === 403 || googleRes.status === 400) && travelMode === 'TWO_WHEELER') {
          continue;
        }
        if (googleRes.status === 403 || googleRes.status === 400) {
          throw new DeliveryPricingError(
            googleRes.status,
            'ROUTES_API_ERROR',
            'Google Maps Routes API rejected the routing request.'
          );
        }
        if (googleRes.ok) {
          const data = (await googleRes.json()) as {
            routes?: Array<{
              distanceMeters?: number;
              duration?: string;
              polyline?: { encodedPolyline?: string };
            }>;
          };
          const first = data.routes?.[0];
          const distanceMeters = Number(first?.distanceMeters);
          const durationSeconds = Number(String(first?.duration || '0s').replace(/s$/i, '')) || 0;
          if (Number.isFinite(distanceMeters) && distanceMeters >= 0) {
            return {
              distanceMeters: Math.round(distanceMeters),
              distanceKm: Number((distanceMeters / 1000).toFixed(2)),
              durationSeconds: Math.round(durationSeconds),
              durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
              source: 'google_routes',
              ...(includePolyline && first?.polyline?.encodedPolyline
                ? { encodedPolyline: first.polyline.encodedPolyline }
                : {}),
            };
          }
        }
      } catch (err) {
        if (err instanceof DeliveryPricingError) {
          throw err;
        }
        // Timeout or transient network failure on Google Routes — fall through to next mode / OSRM
      }
    }
  }

  // Real road-network routing via OSRM (never straight-line distance)
  try {
    const overviewParam = includePolyline ? 'overview=full&geometries=polyline' : 'overview=false';
    const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origin.lng.toFixed(6)},${origin.lat.toFixed(6)};${dest.lng.toFixed(6)},${dest.lat.toFixed(6)}?${overviewParam}`;
    const osrmRes = await fetch(osrmUrl, {
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: 'application/json',
        'User-Agent': 'BailenFoodHub/1.0',
      },
    });

    if (osrmRes.ok) {
      const osrmData = (await osrmRes.json()) as {
        code?: string;
        routes?: Array<{ distance?: number; duration?: number; geometry?: string }>;
      };
      const route = osrmData.routes?.[0];
      const distanceMeters = Number(route?.distance);
      const durationSeconds = Number(route?.duration || 0);
      if (osrmData.code === 'Ok' && Number.isFinite(distanceMeters) && distanceMeters >= 0) {
        return {
          distanceMeters: Math.round(distanceMeters),
          distanceKm: Number((distanceMeters / 1000).toFixed(2)),
          durationSeconds: Math.round(durationSeconds),
          durationMinutes: Math.max(1, Math.round(durationSeconds / 60)),
          source: 'osrm_road',
          ...(includePolyline && typeof route?.geometry === 'string' && route.geometry
            ? { encodedPolyline: route.geometry }
            : {}),
        };
      }
    }
  } catch {
    // Fall through to 503 ROAD_ROUTING_UNAVAILABLE below
  }

  throw new DeliveryPricingError(
    503,
    'ROAD_ROUTING_UNAVAILABLE',
    'Unable to calculate actual road distance right now. Please try again.'
  );
}

export async function computeServerLiveRoute(
  origin: { lat: number; lng: number },
  dest: { lat: number; lng: number }
): Promise<RouteDistanceResult> {
  return computeServerRoadDistance(origin, dest, {
    includePolyline: true,
    preferTwoWheeler: true,
  });
}

/**
 * SINGLE AUTHORITATIVE server-side delivery fee calculation for Bailen Food Hub.
 * - Never trusts client-supplied delivery fees, store coordinates, or road distances.
 * - Enforces the 14 official barangays & active barangay coverage toggle.
 * - Validates BOTH store origin and customer pin against the 90-point Bailen boundary polygon.
 * - Computes actual road distance and applies Admin kilometer-based rates.
 */
export async function calculateAuthoritativeDeliveryQuote(params: {
  storeId?: string;
  customerLat: number;
  customerLng: number;
  barangay: string;
}): Promise<ServerAuthoritativeDeliveryQuote> {
  const approved = isApprovedBailenLocation(BAILEN_PROVINCE, BAILEN_MUNICIPALITY, params.barangay);
  if (!approved) {
    throw new DeliveryPricingError(400, 'OUTSIDE_SERVICE_AREA', OUTSIDE_SERVICE_AREA_MESSAGE);
  }

  if (!isPointInBailenPolygon(params.customerLat, params.customerLng)) {
    throw new DeliveryPricingError(400, 'OUTSIDE_SERVICE_AREA', OUTSIDE_SERVICE_AREA_MESSAGE);
  }

  const coverageArea = await fetchSharedDeliveryAreaById(approved.barangayId);
  if (coverageArea && !coverageArea.isActive) {
    throw new DeliveryPricingError(
      400,
      'BARANGAY_INACTIVE',
      `Brgy. ${approved.barangay}, ${BAILEN_MUNICIPALITY} is currently unavailable for delivery.`
    );
  }

  const settings = await fetchSharedDeliveryCoverageSettings();
  const safeStoreId = String(params.storeId || 'buhkari_house').trim() || 'buhkari_house';

  let originLat = settings.flagshipStoreLat;
  let originLng = settings.flagshipStoreLng;

  if (safeStoreId !== 'buhkari_house') {
    const storeCoords = await fetchSharedStoreCoordinates(safeStoreId);
    if (
      storeCoords &&
      typeof storeCoords.latitude === 'number' &&
      typeof storeCoords.longitude === 'number' &&
      Number.isFinite(storeCoords.latitude) &&
      Number.isFinite(storeCoords.longitude)
    ) {
      originLat = storeCoords.latitude;
      originLng = storeCoords.longitude;
    }
  }

  if (!isPointInBailenPolygon(originLat, originLng)) {
    throw new DeliveryPricingError(
      400,
      'STORE_OUTSIDE_BAILEN',
      OUTSIDE_SERVICE_AREA_MESSAGE
    );
  }

  const route = await computeServerRoadDistance(
    { lat: originLat, lng: originLng },
    { lat: params.customerLat, lng: params.customerLng }
  );

  const calc = calculateDistanceDeliveryFee({
    distanceKm: route.distanceKm,
    settings,
  });

  return {
    allowed: calc.allowed,
    reason: calc.reason,
    barangayId: approved.barangayId,
    barangayName: approved.barangay,
    storeId: safeStoreId,
    storeLatitude: Number(originLat.toFixed(6)),
    storeLongitude: Number(originLng.toFixed(6)),
    distanceMeters: route.distanceMeters,
    distanceKm: route.distanceKm,
    durationSeconds: route.durationSeconds,
    durationMinutes: route.durationMinutes,
    routeSource: route.source,
    fee: calc.fee,
    feeSource: calc.feeSource,
    breakdown: calc.breakdown,
  };
}
