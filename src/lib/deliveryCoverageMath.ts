import {
  OUTSIDE_SERVICE_AREA_MESSAGE,
} from './bailen.ts';
import type {
  DeliveryCoverageSettings,
  DeliveryDistanceBracket,
} from '../types.ts';

/**
 * Tight geographic bounding box enclosing General Emilio Aguinaldo (Bailen), Cavite.
 * Derived from the official OpenStreetMap municipal administrative boundary (relation 4124).
 */
export const BAILEN_TIGHT_BOUNDS = {
  south: 14.13144,
  north: 14.23799,
  west: 120.7717,
  east: 120.83918,
} as const;

/**
 * Official 90-vertex simplified municipal boundary polygon for
 * General Emilio Aguinaldo (Bailen), Cavite (EPSG:4326 [lat, lng]).
 * Source: OpenStreetMap Nominatim administrative boundary (Douglas-Peucker ~0.0005 deg).
 */
export const BAILEN_MUNICIPAL_POLYGON: ReadonlyArray<readonly [number, number]> = [
  [14.20722, 120.7717], [14.20448, 120.77373], [14.20239, 120.77327], [14.20071, 120.77404],
  [14.19861, 120.77332], [14.19596, 120.7744], [14.19349, 120.77393], [14.19128, 120.77488],
  [14.1909, 120.7766], [14.18717, 120.77636], [14.18089, 120.77889], [14.1779, 120.77832],
  [14.17478, 120.77964], [14.17287, 120.77877], [14.17119, 120.77919], [14.17096, 120.78174],
  [14.17016, 120.78248], [14.16624, 120.78422], [14.16137, 120.784], [14.15802, 120.78593],
  [14.1576, 120.78751], [14.155, 120.78927], [14.15457, 120.79046], [14.15101, 120.79075],
  [14.14691, 120.79255], [14.14608, 120.79495], [14.14329, 120.79637], [14.14186, 120.79834],
  [14.14234, 120.79967], [14.14143, 120.80184], [14.13778, 120.80232], [14.13517, 120.80557],
  [14.13403, 120.80541], [14.13144, 120.80899], [14.1321, 120.81113], [14.13354, 120.81409],
  [14.13425, 120.81373], [14.1383, 120.82176], [14.13932, 120.82543], [14.14699, 120.83918],
  [14.14898, 120.83809], [14.15267, 120.83852], [14.15975, 120.83475], [14.16338, 120.83413],
  [14.16955, 120.82843], [14.1714, 120.82818], [14.1728, 120.82688], [14.17432, 120.8273],
  [14.17486, 120.82516], [14.17714, 120.82331], [14.18243, 120.821], [14.18353, 120.82155],
  [14.18525, 120.81926], [14.18669, 120.81868], [14.18929, 120.81903], [14.19319, 120.81557],
  [14.19914, 120.81272], [14.20056, 120.81297], [14.2026, 120.81096], [14.20644, 120.81058],
  [14.20828, 120.8091], [14.2086, 120.80756], [14.20966, 120.8077], [14.21055, 120.80608],
  [14.21177, 120.80616], [14.21302, 120.80307], [14.21666, 120.8022], [14.21818, 120.798],
  [14.22045, 120.79795], [14.22331, 120.79375], [14.22323, 120.7911], [14.22737, 120.78943],
  [14.22926, 120.78962], [14.23142, 120.78632], [14.23392, 120.78591], [14.23586, 120.7836],
  [14.23791, 120.78334], [14.23617, 120.78189], [14.23273, 120.78148], [14.23086, 120.78013],
  [14.22776, 120.78185], [14.22653, 120.78143], [14.2255, 120.77955], [14.21763, 120.77976],
  [14.21543, 120.77714], [14.21557, 120.77412], [14.21439, 120.77357], [14.21271, 120.77474],
  [14.20919, 120.77443], [14.20722, 120.7717],
] as const;

export const BAILEN_MUNICIPAL_CENTER = {
  lat: 14.1856,
  lng: 120.7964,
} as const;

export const DEFAULT_DISTANCE_BRACKETS: DeliveryDistanceBracket[] = [
  { id: 'br_0_2', minKm: 0, maxKm: 2, fee: 30 },
  { id: 'br_2_4', minKm: 2, maxKm: 4, fee: 45 },
  { id: 'br_4_6', minKm: 4, maxKm: 6, fee: 60 },
  { id: 'br_6_8', minKm: 6, maxKm: 8, fee: 75 },
  { id: 'br_8_12', minKm: 8, maxKm: 12, fee: 95 },
];

export const DEFAULT_DELIVERY_COVERAGE_SETTINGS: DeliveryCoverageSettings = {
  feeMode: 'distance_based',
  useDistanceBrackets: false,
  baseFee: 30,
  baseKmIncluded: 2,
  perKmRate: 10,
  minDeliveryFee: 25,
  maxDeliveryFee: 250,
  maxDeliveryDistanceKm: 12,
  flagshipStoreLat: BAILEN_MUNICIPAL_CENTER.lat,
  flagshipStoreLng: BAILEN_MUNICIPAL_CENTER.lng,
  distanceBrackets: DEFAULT_DISTANCE_BRACKETS,
};

/**
 * Exact ray-casting point-in-polygon check against the official
 * General Emilio Aguinaldo (Bailen), Cavite municipal boundary.
 * Rejects points in neighboring towns (Maragondon, Magallanes, Alfonso, Indang, Mendez)
 * even if they fall inside the rectangular bounding box.
 */
export function isPointInBailenPolygon(lat: number, lng: number): boolean {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (
    lat < BAILEN_TIGHT_BOUNDS.south ||
    lat > BAILEN_TIGHT_BOUNDS.north ||
    lng < BAILEN_TIGHT_BOUNDS.west ||
    lng > BAILEN_TIGHT_BOUNDS.east
  ) {
    return false;
  }

  let inside = false;
  const poly = BAILEN_MUNICIPAL_POLYGON;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const yi = poly[i][0];
    const xi = poly[i][1];
    const yj = poly[j][0];
    const xj = poly[j][1];

    const intersect =
      yi > lat !== yj > lat &&
      lng < ((xj - xi) * (lat - yi)) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function assertPointInsideBailen(
  lat: number | null | undefined,
  lng: number | null | undefined,
  contextLabel = 'Location'
): { lat: number; lng: number } {
  if (
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    throw new Error(`Please set a valid GPS pin for your ${contextLabel.toLowerCase()}.`);
  }
  if (!isPointInBailenPolygon(lat, lng)) {
    throw new Error(OUTSIDE_SERVICE_AREA_MESSAGE);
  }
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

/**
 * Normalizes Admin Delivery Coverage settings.
 * The legacy flat barangay fee mode is completely removed — `feeMode` is always `'distance_based'`.
 */
export function normalizeDeliveryCoverageSettings(
  raw?: Partial<DeliveryCoverageSettings> | Record<string, unknown> | null
): DeliveryCoverageSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_DELIVERY_COVERAGE_SETTINGS };
  const data = raw as Record<string, unknown>;
  const num = (v: unknown, fallback: number, min = 0, max = 10000) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.min(max, Math.max(min, n));
  };

  const rawBrackets = Array.isArray(data.distanceBrackets) ? data.distanceBrackets : [];
  const distanceBrackets: DeliveryDistanceBracket[] = rawBrackets
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .map((b, idx) => ({
      id: String(b.id || `br_${idx}`),
      minKm: Number(num(b.minKm, 0, 0, 100).toFixed(2)),
      maxKm: Number(num(b.maxKm, 2, 0.1, 100).toFixed(2)),
      fee: Number(num(b.fee, 30, 0, 10000).toFixed(2)),
    }))
    .filter((b) => b.maxKm > b.minKm)
    .sort((a, b) => a.minKm - b.minKm)
    .slice(0, 12);

  const flagshipLat = num(data.flagshipStoreLat, BAILEN_MUNICIPAL_CENTER.lat, -90, 90);
  const flagshipLng = num(data.flagshipStoreLng, BAILEN_MUNICIPAL_CENTER.lng, -180, 180);

  return {
    feeMode: 'distance_based',
    useDistanceBrackets: Boolean(data.useDistanceBrackets),
    baseFee: Number(num(data.baseFee, 30, 0, 10000).toFixed(2)),
    baseKmIncluded: Number(num(data.baseKmIncluded, 2, 0, 50).toFixed(2)),
    perKmRate: Number(num(data.perKmRate, 10, 0, 1000).toFixed(2)),
    minDeliveryFee: Number(num(data.minDeliveryFee, 25, 0, 10000).toFixed(2)),
    maxDeliveryFee: Number(num(data.maxDeliveryFee, 250, 0, 10000).toFixed(2)),
    maxDeliveryDistanceKm: Number(num(data.maxDeliveryDistanceKm, 12, 0.5, 50).toFixed(2)),
    flagshipStoreLat: isPointInBailenPolygon(flagshipLat, flagshipLng)
      ? Number(flagshipLat.toFixed(6))
      : BAILEN_MUNICIPAL_CENTER.lat,
    flagshipStoreLng: isPointInBailenPolygon(flagshipLat, flagshipLng)
      ? Number(flagshipLng.toFixed(6))
      : BAILEN_MUNICIPAL_CENTER.lng,
    distanceBrackets: distanceBrackets.length > 0 ? distanceBrackets : DEFAULT_DISTANCE_BRACKETS,
    updatedByAdminUid: typeof data.updatedByAdminUid === 'string' ? data.updatedByAdminUid : '',
    updatedAt: (data.updatedAt as DeliveryCoverageSettings['updatedAt']) ?? null,
  };
}

export interface ComputedDeliveryFee {
  allowed: boolean;
  reason?: string;
  fee: number;
  feeSource: 'distance_bracket' | 'distance_formula';
  breakdown: string;
  distanceKm: number | null;
}

/**
 * SINGLE AUTHORITATIVE kilometer-based delivery fee calculator for Bailen Food Hub.
 * Shared identically by the Express backend and frontend preview.
 * Never uses straight-line distance or legacy flat barangay fee tables.
 */
export function calculateDistanceDeliveryFee(params: {
  distanceKm: number | null;
  settings: DeliveryCoverageSettings;
}): ComputedDeliveryFee {
  const { distanceKm, settings } = params;

  if (distanceKm === null || !Number.isFinite(distanceKm) || distanceKm < 0) {
    return {
      allowed: false,
      reason:
        'Road distance could not be verified yet. Please confirm both store and delivery map pins.',
      fee: 0,
      feeSource: 'distance_formula',
      breakdown: 'Awaiting road distance calculation',
      distanceKm: null,
    };
  }

  const roundedKm = Number(distanceKm.toFixed(2));
  if (settings.maxDeliveryDistanceKm > 0 && roundedKm > settings.maxDeliveryDistanceKm) {
    return {
      allowed: false,
      reason: `Road distance (${roundedKm.toFixed(1)} km) exceeds the maximum delivery distance of ${settings.maxDeliveryDistanceKm} km.`,
      fee: 0,
      feeSource: 'distance_formula',
      breakdown: `${roundedKm.toFixed(1)} km exceeds ${settings.maxDeliveryDistanceKm} km limit`,
      distanceKm: roundedKm,
    };
  }

  if (settings.useDistanceBrackets && settings.distanceBrackets.length > 0) {
    const sorted = [...settings.distanceBrackets].sort((a, b) => a.minKm - b.minKm);
    const matched = sorted.find((b) => roundedKm >= b.minKm && roundedKm <= b.maxKm);
    if (matched) {
      const clamped = Math.min(
        settings.maxDeliveryFee,
        Math.max(settings.minDeliveryFee, matched.fee)
      );
      const fee = Number(clamped.toFixed(2));
      return {
        allowed: true,
        fee,
        feeSource: 'distance_bracket',
        breakdown: `${roundedKm.toFixed(1)} km (${matched.minKm}–${matched.maxKm} km bracket): ₱${fee.toFixed(2)}`,
        distanceKm: roundedKm,
      };
    }
    const highest = sorted[sorted.length - 1];
    if (roundedKm > highest.maxKm) {
      const extraKm = roundedKm - highest.maxKm;
      const rawFee = highest.fee + extraKm * settings.perKmRate;
      const clamped = Math.min(settings.maxDeliveryFee, Math.max(settings.minDeliveryFee, rawFee));
      const fee = Number(Math.round(clamped));
      return {
        allowed: true,
        fee,
        feeSource: 'distance_bracket',
        breakdown: `${roundedKm.toFixed(1)} km (₱${highest.fee.toFixed(0)} + ${extraKm.toFixed(1)} km × ₱${settings.perKmRate.toFixed(0)}/km): ₱${fee.toFixed(2)}`,
        distanceKm: roundedKm,
      };
    }
  }

  const extraKm = Math.max(0, roundedKm - settings.baseKmIncluded);
  const rawFee = settings.baseFee + extraKm * settings.perKmRate;
  const clamped = Math.min(settings.maxDeliveryFee, Math.max(settings.minDeliveryFee, rawFee));
  const fee = Number(Math.round(clamped));
  const breakdown =
    extraKm > 0
      ? `Base ₱${settings.baseFee.toFixed(0)} (first ${settings.baseKmIncluded} km) + ${extraKm.toFixed(1)} km × ₱${settings.perKmRate.toFixed(0)}/km = ₱${fee.toFixed(2)}`
      : `Base ₱${settings.baseFee.toFixed(0)} (within ${settings.baseKmIncluded} km) = ₱${fee.toFixed(2)}`;

  return {
    allowed: true,
    fee,
    feeSource: 'distance_formula',
    breakdown,
    distanceKm: roundedKm,
  };
}

export function formatDistanceKm(km: number | null | undefined): string {
  if (typeof km !== 'number' || !Number.isFinite(km) || km < 0) return '—';
  if (km < 1) return `${Math.round(km * 1000)} m`;
  return `${km.toFixed(1)} km`;
}
