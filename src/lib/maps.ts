import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { apiRequest, isNativeBundledApp } from './api';
import { db } from './firebase';
import {
  BAILEN_BARANGAYS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  normalizeBailenBarangay,
} from './bailen';
import { sanitizeStr } from './catalog';
import { FIELD_LIMITS, type DeliveryAddressFields, type Order, type SavedDeliveryAddress } from '../types';

export const GOOGLE_MAPS_API_KEY = String(
  (typeof import.meta !== 'undefined' && import.meta.env
    ? import.meta.env.VITE_GOOGLE_MAPS_API_KEY
    : '') || ''
).trim();
export const GMP_ATTRIBUTION_IDS = ['gmp_mcp_codeassist_v1_aistudio'];

// General Emilio Aguinaldo (Bailen), Cavite municipal center (Poblacion)
export const BAILEN_DEFAULT_CENTER = {
  lat: 14.1856,
  lng: 120.7964,
} as const;

// Geographic envelope enclosing all 14 barangays of General Emilio Aguinaldo (Bailen), Cavite
export const BAILEN_COVERAGE_BOUNDS = {
  south: 14.132,
  north: 14.238,
  west: 120.742,
  east: 120.848,
} as const;

export interface ReverseGeocodeComponent {
  longText: string;
  shortText?: string;
  types: string[];
}

export interface ReverseGeocodeResult {
  formattedAddress: string;
  barangay: string;
  locality: string;
  province: string;
  components: ReverseGeocodeComponent[];
  geocodingUnavailable?: boolean;
}

export interface PinCoverageValidation {
  status: 'valid' | 'outside_coverage' | 'barangay_mismatch' | 'unverified';
  withinBailenBounds: boolean;
  detectedBarangay: string | null;
  detectedLocality: string;
  detectedProvince: string;
  warningMessage: string;
}

export function isValidLatLng(lat: unknown, lng: unknown): lat is number {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function getAddressCoordinates(
  address?: Partial<DeliveryAddressFields> | null
): { lat: number; lng: number } | null {
  if (!address) return null;
  const lat = typeof address.latitude === 'number' ? address.latitude : Number(address.latitude);
  const lng = typeof address.longitude === 'number' ? address.longitude : Number(address.longitude);
  if (
    address.latitude == null ||
    address.longitude == null ||
    !isValidLatLng(lat, lng)
  ) {
    return null;
  }
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}

export function getOrderCoordinates(order?: Partial<Order> | null): { lat: number; lng: number } | null {
  if (!order) return null;
  const fromAddress = getAddressCoordinates(order.deliveryAddress);
  if (fromAddress) return fromAddress;
  return getAddressCoordinates({
    latitude: order.latitude,
    longitude: order.longitude,
  });
}

export function isAddressPinConfirmed(address?: Partial<DeliveryAddressFields> | null): boolean {
  if (!address) return false;
  return Boolean(address.locationConfirmed && getAddressCoordinates(address));
}

export function formatCoordinates(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

/**
 * Opens the exact saved customer location pin in Google Maps (ideal for Admin review).
 */
export function buildGoogleMapsPinUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    `${lat.toFixed(6)},${lng.toFixed(6)}`
  )}`;
}

/**
 * Opens turn-by-turn driving navigation directly to the customer's saved coordinates.
 * Intentionally leaves `origin` unset so Google Maps uses the rider's current device GPS as origin
 * while keeping the customer's saved pin strictly as the destination.
 */
export function buildGoogleMapsNavigationUrl(lat: number, lng: number): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(
    `${lat.toFixed(6)},${lng.toFixed(6)}`
  )}&travelmode=driving`;
}

export function isWithinBailenBounds(lat: number, lng: number): boolean {
  return (
    lat >= BAILEN_COVERAGE_BOUNDS.south &&
    lat <= BAILEN_COVERAGE_BOUNDS.north &&
    lng >= BAILEN_COVERAGE_BOUNDS.west &&
    lng <= BAILEN_COVERAGE_BOUNDS.east
  );
}

function normalizeGeoToken(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectBailenBarangayFromGeocode(geo?: ReverseGeocodeResult | null): string | null {
  if (!geo) return null;
  const candidates = [
    geo.barangay,
    ...geo.components.map((c) => c.longText),
    geo.formattedAddress,
  ].filter(Boolean);

  for (const text of candidates) {
    const direct = normalizeBailenBarangay(text);
    if (direct) return direct;
    const normText = normalizeGeoToken(text);
    for (const brgy of BAILEN_BARANGAYS) {
      const normBrgy = normalizeGeoToken(brgy);
      if (normText === normBrgy || normText.includes(`brgy ${normBrgy}`) || normText.includes(`barangay ${normBrgy}`)) {
        return brgy;
      }
      // Handle Roman numerals for Poblacion I/II/III/IV
      if (brgy === 'Poblacion 1' && /\bpoblacion\s+(i|1)\b/.test(normText)) return brgy;
      if (brgy === 'Poblacion 2' && /\bpoblacion\s+(ii|2)\b/.test(normText)) return brgy;
      if (brgy === 'Poblacion 3' && /\bpoblacion\s+(iii|3)\b/.test(normText)) return brgy;
      if (brgy === 'Poblacion 4' && /\bpoblacion\s+(iv|4)\b/.test(normText)) return brgy;
    }
  }
  return null;
}

/**
 * Validates a customer's selected pin against General Emilio Aguinaldo (Bailen), Cavite
 * geographic bounds AND reverse-geocoded administrative details.
 * Never mutates or overrides the customer's selected barangay.
 */
export function validatePinAgainstBailenCoverage(
  lat: number,
  lng: number,
  selectedBarangay: string,
  geocode?: ReverseGeocodeResult | null
): PinCoverageValidation {
  const withinBounds = isWithinBailenBounds(lat, lng);
  const detectedBarangay = detectBailenBarangayFromGeocode(geocode);
  const detectedLocality = geocode?.locality || '';
  const detectedProvince = geocode?.province || '';

  const allText = normalizeGeoToken(
    [geocode?.formattedAddress, detectedLocality, detectedProvince].filter(Boolean).join(' ')
  );

  const mentionsBailen =
    allText.includes('general emilio aguinaldo') ||
    allText.includes('gen emilio aguinaldo') ||
    allText.includes('bailen');

  const mentionsDifferentCaviteTown =
    Boolean(detectedLocality) &&
    !normalizeGeoToken(detectedLocality).includes('aguinaldo') &&
    !normalizeGeoToken(detectedLocality).includes('bailen');

  const mentionsDifferentProvince =
    Boolean(detectedProvince) && !normalizeGeoToken(detectedProvince).includes('cavite');

  if (!withinBounds || mentionsDifferentProvince || (mentionsDifferentCaviteTown && !mentionsBailen)) {
    const placeLabel = [detectedLocality, detectedProvince].filter(Boolean).join(', ');
    return {
      status: 'outside_coverage',
      withinBailenBounds: withinBounds,
      detectedBarangay,
      detectedLocality,
      detectedProvince,
      warningMessage: placeLabel
        ? `This map pin appears to be in ${placeLabel}, outside Bailen Food Hub's approved General Emilio Aguinaldo (Bailen), Cavite delivery area. Please verify or drag the pin closer to your exact delivery entrance.`
        : `This map pin appears to be outside General Emilio Aguinaldo (Bailen), Cavite. Please verify or drag the pin to your exact delivery entrance in Bailen, Cavite.`,
    };
  }

  const canonicalSelected = normalizeBailenBarangay(selectedBarangay);
  if (canonicalSelected && detectedBarangay && detectedBarangay !== canonicalSelected) {
    return {
      status: 'barangay_mismatch',
      withinBailenBounds: withinBounds,
      detectedBarangay,
      detectedLocality,
      detectedProvince,
      warningMessage: `Your selected Barangay is Brgy. ${canonicalSelected}, but the map pin appears near Brgy. ${detectedBarangay}. Your selected Barangay was not changed—please verify or adjust the pin before confirming.`,
    };
  }

  if (geocode?.geocodingUnavailable) {
    return {
      status: 'unverified',
      withinBailenBounds: withinBounds,
      detectedBarangay: null,
      detectedLocality: '',
      detectedProvince: '',
      warningMessage: '',
    };
  }

  return {
    status: 'valid',
    withinBailenBounds: withinBounds,
    detectedBarangay,
    detectedLocality,
    detectedProvince,
    warningMessage: '',
  };
}

async function reverseGeocodeViaBrowserMaps(
  lat: number,
  lng: number
): Promise<ReverseGeocodeResult | null> {
  if (typeof window === 'undefined') return null;
  const gmaps = (window as unknown as { google?: typeof google }).google?.maps;
  if (!gmaps?.Geocoder) return null;

  try {
    const geocoder = new gmaps.Geocoder();
    const res = await geocoder.geocode({ location: { lat, lng } });
    const first = res?.results?.[0];
    if (!first) return null;
    const components: ReverseGeocodeComponent[] = (first.address_components || []).map((c) => ({
      longText: c.long_name || '',
      shortText: c.short_name || '',
      types: Array.isArray(c.types) ? c.types : [],
    }));
    const findType = (t: string) => components.find((c) => c.types.includes(t))?.longText || '';
    const barangay =
      findType('sublocality_level_1') ||
      findType('sublocality') ||
      findType('neighborhood') ||
      findType('administrative_area_level_3') ||
      '';
    const locality = findType('locality') || findType('administrative_area_level_2') || '';
    const province =
      findType('administrative_area_level_2') || findType('administrative_area_level_1') || '';

    return {
      formattedAddress: first.formatted_address || '',
      barangay,
      locality,
      province,
      components,
    };
  } catch {
    return null;
  }
}

export async function reverseGeocodeCoordinates(
  lat: number,
  lng: number
): Promise<ReverseGeocodeResult> {
  if (!isNativeBundledApp()) {
    try {
      return await apiRequest<ReverseGeocodeResult>(
        `/api/maps/reverse-geocode?lat=${encodeURIComponent(lat.toFixed(6))}&lng=${encodeURIComponent(
          lng.toFixed(6)
        )}`
      );
    } catch (err) {
      const status = (err as { status?: number })?.status;
      const msg = err instanceof Error ? err.message : String(err);
      if (status === 429 || msg.includes('QUOTA_EXCEEDED') || msg.includes('429')) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
    }
  }

  const browserGeo = await reverseGeocodeViaBrowserMaps(lat, lng);
  if (browserGeo) {
    return browserGeo;
  }

  return {
    formattedAddress: '',
    barangay: '',
    locality: '',
    province: '',
    components: [],
    geocodingUnavailable: true,
  };
}

/**
 * Loads a customer's saved delivery addresses directly from Firestore
 * `/users/{uid}/addresses` (used natively in bundled Android APKs and as fallback).
 */
export async function listSavedAddressesFromFirestore(
  userId: string
): Promise<SavedDeliveryAddress[]> {
  if (!userId) return [];
  const snap = await getDocs(query(collection(db, 'users', userId, 'addresses'), limit(50)));
  const list: SavedDeliveryAddress[] = snap.docs.map((d) => {
    const raw = d.data() as Record<string, unknown>;
    const lat = typeof raw.latitude === 'number' && Number.isFinite(raw.latitude) ? raw.latitude : null;
    const lng =
      typeof raw.longitude === 'number' && Number.isFinite(raw.longitude) ? raw.longitude : null;
    return {
      id: String(raw.id || d.id),
      userId: String(raw.userId || userId),
      label: String(raw.label || 'Home'),
      fullName: String(raw.fullName || ''),
      mobileNumber: String(raw.mobileNumber || ''),
      province: String(raw.province || BAILEN_PROVINCE),
      city: String(raw.city || BAILEN_MUNICIPALITY),
      barangay: normalizeBailenBarangay(String(raw.barangay || '')) || String(raw.barangay || ''),
      streetAddress: String(raw.streetAddress || ''),
      houseNumber: String(raw.houseNumber || ''),
      landmark: String(raw.landmark || ''),
      instructions: String(raw.instructions || ''),
      latitude: lat,
      longitude: lng,
      mapAddress: String(raw.mapAddress || ''),
      locationConfirmed: Boolean(raw.locationConfirmed && lat !== null && lng !== null),
      locationUpdatedAt: (raw.locationUpdatedAt as SavedDeliveryAddress['locationUpdatedAt']) ?? null,
      isDefault: Boolean(raw.isDefault),
      createdAt: (raw.createdAt as SavedDeliveryAddress['createdAt']) ?? null,
      updatedAt: (raw.updatedAt as SavedDeliveryAddress['updatedAt']) ?? null,
    };
  });
  return list.sort((a, b) => Number(Boolean(b.isDefault)) - Number(Boolean(a.isDefault)));
}

/**
 * Mirrors a customer's saved delivery address (including GPS pin fields) to
 * Firestore `/users/{uid}/addresses/{addressId}` so customer saved addresses stay
 * synchronized in Firebase alongside Cloud SQL.
 */
export async function syncSavedAddressToFirestore(
  userId: string,
  address: SavedDeliveryAddress
): Promise<void> {
  if (!userId || !address?.id) return;
  try {
    const coords = getAddressCoordinates(address);
    const ref = doc(db, 'users', userId, 'addresses', address.id);
    const baseFields: Record<string, unknown> = {
      label: sanitizeStr(address.label || 'Home', FIELD_LIMITS.label) || 'Home',
      fullName: sanitizeStr(address.fullName, FIELD_LIMITS.displayName),
      mobileNumber: sanitizeStr(address.mobileNumber, FIELD_LIMITS.mobileNumber),
      province: BAILEN_PROVINCE,
      city: BAILEN_MUNICIPALITY,
      barangay:
        normalizeBailenBarangay(address.barangay) ||
        sanitizeStr(address.barangay, FIELD_LIMITS.barangay),
      streetAddress: sanitizeStr(address.streetAddress, FIELD_LIMITS.streetAddress),
      houseNumber: sanitizeStr(address.houseNumber || '', FIELD_LIMITS.houseNumber),
      landmark: sanitizeStr(address.landmark, FIELD_LIMITS.landmark),
      instructions: sanitizeStr(address.instructions || '', FIELD_LIMITS.instructions),
      mapAddress: coords ? sanitizeStr(address.mapAddress || '', FIELD_LIMITS.mapAddress) : '',
      locationConfirmed: Boolean(address.locationConfirmed && coords),
      isDefault: Boolean(address.isDefault),
      updatedAt: serverTimestamp(),
    };

    if (coords) {
      baseFields.latitude = coords.lat;
      baseFields.longitude = coords.lng;
      baseFields.locationUpdatedAt = serverTimestamp();
    }

    const existingSnap = await getDoc(ref);
    if (existingSnap.exists()) {
      await updateDoc(ref, baseFields);
    } else {
      await setDoc(ref, {
        id: address.id,
        userId,
        ...baseFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (isNativeBundledApp()) {
      throw err;
    }
    console.warn('Firestore saved address mirror note:', err);
  }
}

export async function deleteSavedAddressFromFirestore(
  userId: string,
  addressId: string
): Promise<void> {
  if (!userId || !addressId) return;
  try {
    await deleteDoc(doc(db, 'users', userId, 'addresses', addressId));
  } catch (err) {
    if (isNativeBundledApp()) {
      throw err;
    }
    console.warn('Firestore saved address delete mirror note:', err);
  }
}
