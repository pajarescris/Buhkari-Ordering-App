export const BAILEN_PROVINCE = 'Cavite' as const;
export const BAILEN_MUNICIPALITY = 'General Emilio Aguinaldo (Bailen)' as const;

export const OUTSIDE_SERVICE_AREA_MESSAGE =
  'Sorry! Bailen Food Hub currently delivers only within the 14 barangays of General Emilio Aguinaldo, Cavite.';

export const BAILEN_BARANGAYS = [
  'A. Dalusag',
  'Batas Dao',
  'Castaños Cerca',
  'Castaños Lejos',
  'Kabulusan',
  'Kaymisas',
  'Kaypaaba',
  'Lumipa',
  'Narvaez',
  'Poblacion 1',
  'Poblacion 2',
  'Poblacion 3',
  'Poblacion 4',
  'Tabora',
] as const;

export type BailenBarangay = (typeof BAILEN_BARANGAYS)[number];

/**
 * Strips diacritics (e.g. ñ -> n), trims, collapses whitespace, removes punctuation noise,
 * and lowercases for reliable accent- and punctuation-insensitive matching.
 */
export function normalizeLocationKey(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export function getBailenAreaId(barangay: BailenBarangay): string {
  const slug = normalizeLocationKey(barangay).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
  return `bailen_${slug}`;
}

export interface BailenBarangayDefinition {
  barangayId: string;
  barangayName: BailenBarangay;
}

export const BAILEN_BARANGAY_ITEMS: readonly BailenBarangayDefinition[] = BAILEN_BARANGAYS.map(
  (barangayName) => ({
    barangayId: getBailenAreaId(barangayName),
    barangayName,
  })
);

const BARANGAY_BY_KEY = new Map<string, BailenBarangay>();
for (const name of BAILEN_BARANGAYS) {
  BARANGAY_BY_KEY.set(normalizeLocationKey(name), name);
  BARANGAY_BY_KEY.set(normalizeLocationKey(name).replace(/\./g, ''), name);
  BARANGAY_BY_KEY.set(getBailenAreaId(name), name);
}
// Legacy spelling & ID aliases so existing customer addresses, orders, and docs never break
BARANGAY_BY_KEY.set('dalusag', 'A. Dalusag');
BARANGAY_BY_KEY.set('a dalusag', 'A. Dalusag');
BARANGAY_BY_KEY.set('a. dalusag', 'A. Dalusag');
BARANGAY_BY_KEY.set('bailen_dalusag', 'A. Dalusag');
BARANGAY_BY_KEY.set('bailen_a_dalusag', 'A. Dalusag');
BARANGAY_BY_KEY.set('poblacion i', 'Poblacion 1');
BARANGAY_BY_KEY.set('poblacion ii', 'Poblacion 2');
BARANGAY_BY_KEY.set('poblacion iii', 'Poblacion 3');
BARANGAY_BY_KEY.set('poblacion iv', 'Poblacion 4');
BARANGAY_BY_KEY.set('brgy poblacion i', 'Poblacion 1');
BARANGAY_BY_KEY.set('brgy poblacion ii', 'Poblacion 2');
BARANGAY_BY_KEY.set('brgy poblacion iii', 'Poblacion 3');
BARANGAY_BY_KEY.set('brgy poblacion iv', 'Poblacion 4');

export function formatBailenBarangayDisplay(value: string): string {
  const canonical = normalizeBailenBarangay(value);
  if (canonical === 'Poblacion 1') return 'Poblacion I';
  if (canonical === 'Poblacion 2') return 'Poblacion II';
  if (canonical === 'Poblacion 3') return 'Poblacion III';
  if (canonical === 'Poblacion 4') return 'Poblacion IV';
  return canonical || value;
}

const BARANGAY_NAME_BY_ID = new Map<string, BailenBarangay>(
  BAILEN_BARANGAY_ITEMS.map((item) => [item.barangayId, item.barangayName])
);
BARANGAY_NAME_BY_ID.set('bailen_dalusag', 'A. Dalusag');

const ALLOWED_MUNICIPALITY_KEYS = new Set([
  normalizeLocationKey(BAILEN_MUNICIPALITY),
  'general emilio aguinaldo',
  'general emilio aguinaldo / bailen',
  'general emilio aguinaldo, cavite',
  'gen. emilio aguinaldo',
  'gen emilio aguinaldo',
  'bailen',
]);

export function isApprovedBailenProvince(value: unknown): boolean {
  return normalizeLocationKey(value) === normalizeLocationKey(BAILEN_PROVINCE);
}

export function isApprovedBailenMunicipality(value: unknown): boolean {
  return ALLOWED_MUNICIPALITY_KEYS.has(normalizeLocationKey(value));
}

export function normalizeBailenBarangay(value: unknown): BailenBarangay | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const byExactId = BARANGAY_NAME_BY_ID.get(trimmed.toLowerCase());
  if (byExactId) return byExactId;
  const key = normalizeLocationKey(trimmed);
  return BARANGAY_BY_KEY.get(key) ?? BARANGAY_BY_KEY.get(key.replace(/\./g, '')) ?? null;
}

/**
 * Resolves any Bailen barangay name, legacy alias, or canonical/legacy ID
 * into its deterministic canonical barangayId (e.g. "bailen_a_dalusag").
 */
export function resolveBailenBarangayId(valueOrId: unknown): string | null {
  const canonical = normalizeBailenBarangay(valueOrId);
  if (!canonical) return null;
  return getBailenAreaId(canonical);
}

export function getBailenBarangayById(barangayId: unknown): BailenBarangay | null {
  if (typeof barangayId !== 'string') return null;
  return BARANGAY_NAME_BY_ID.get(barangayId.trim().toLowerCase()) ?? normalizeBailenBarangay(barangayId);
}

export function isApprovedBailenLocation(
  province: unknown,
  city: unknown,
  barangay: unknown
): {
  province: typeof BAILEN_PROVINCE;
  city: typeof BAILEN_MUNICIPALITY;
  barangay: BailenBarangay;
  barangayId: string;
} | null {
  if (!isApprovedBailenProvince(province) || !isApprovedBailenMunicipality(city)) {
    return null;
  }
  const canonicalBarangay = normalizeBailenBarangay(barangay);
  if (!canonicalBarangay) return null;
  return {
    province: BAILEN_PROVINCE,
    city: BAILEN_MUNICIPALITY,
    barangay: canonicalBarangay,
    barangayId: getBailenAreaId(canonicalBarangay),
  };
}

export function getBailenBarangaySortIndex(barangayOrId: string): number {
  const canonical = normalizeBailenBarangay(barangayOrId);
  if (!canonical) return 999;
  return BAILEN_BARANGAYS.indexOf(canonical);
}

export function formatCompleteDeliveryAddress(addr: {
  houseNumber?: string;
  streetAddress: string;
  barangay: string;
  city: string;
  province: string;
}): string {
  const parts: string[] = [];
  if (addr.houseNumber && addr.houseNumber.trim()) {
    parts.push(`House #${addr.houseNumber.trim()}`);
  }
  if (addr.streetAddress && addr.streetAddress.trim()) {
    parts.push(addr.streetAddress.trim());
  }
  const brgy = normalizeBailenBarangay(addr.barangay) || addr.barangay;
  parts.push(`Brgy. ${brgy}`);
  parts.push(addr.city || BAILEN_MUNICIPALITY);
  parts.push(addr.province || BAILEN_PROVINCE);
  return parts.join(', ');
}
