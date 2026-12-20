import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from '../lib/bailen.ts';
import {
  normalizeCustomizationGroups,
  normalizeOrderLineItem,
} from '../lib/customization.ts';
import {
  DEFAULT_DELIVERY_COVERAGE_SETTINGS,
  normalizeDeliveryCoverageSettings,
} from '../lib/deliveryCoverageMath.ts';
import type {
  DeliveryCoverageSettings,
  ProductCustomizationGroup,
  SelectedCustomizationOptionSnapshot,
} from '../types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface SharedFirestoreDeliveryArea {
  barangayId: string;
  barangayName: string;
  municipality: string;
  province: string;
  deliveryFee: number;
  feeConfigured: boolean;
  minOrderAmount: number;
  estimatedTime: string;
  isActive: boolean;
}

export interface SharedFirestoreMenuItem {
  id: string;
  name: string;
  category: string;
  description: string;
  price: number;
  servingSize: string;
  imageUrl: string;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
  customizationEnabled: boolean;
  customizationGroups: ProductCustomizationGroup[];
}

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

type FirestoreRestValue =
  | { stringValue: string }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreRestValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreRestValue> } };

interface FirestoreRestDocument {
  name: string;
  fields?: Record<string, FirestoreRestValue>;
}

let cachedConfig: FirebaseAppletConfig | null = null;

function loadFirebaseAppletConfig(): FirebaseAppletConfig | null {
  if (cachedConfig) return cachedConfig;
  try {
    const configPath = path.resolve(__dirname, '../../firebase-applet-config.json');
    if (!fs.existsSync(configPath)) return null;
    const config = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
    if (!config?.projectId || !config?.apiKey) return null;
    cachedConfig = config;
    return cachedConfig;
  } catch {
    return null;
  }
}

function getFirestoreDocumentsBaseUrl(config: FirebaseAppletConfig): string {
  const databaseId = config.firestoreDatabaseId || '(default)';
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents`;
}

function extractRestDocId(docName: string): string {
  const idx = docName.lastIndexOf('/');
  return idx >= 0 ? docName.slice(idx + 1) : docName;
}

function fromFirestoreRestValue(val: FirestoreRestValue | undefined): unknown {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map((item) => fromFirestoreRestValue(item))
      : [];
  }
  if ('mapValue' in val) {
    return fromFirestoreRestFields(val.mapValue?.fields);
  }
  return undefined;
}

function fromFirestoreRestFields(
  fields: Record<string, FirestoreRestValue> | undefined
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!fields) return out;
  for (const [key, value] of Object.entries(fields)) {
    out[key] = fromFirestoreRestValue(value);
  }
  return out;
}

const REST_TIMEOUT_MS = 12_000;

function isTransientNetworkOrTimeoutError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name || '') : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  return (
    name === 'TimeoutError' ||
    name === 'AbortError' ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('econnreset') ||
    msg.includes('etimedout') ||
    msg.includes('fetch failed') ||
    msg.includes('network')
  );
}

async function fetchWithRetry(
  url: string,
  init: Omit<RequestInit, 'signal'>,
  maxAttempts = 2
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(REST_TIMEOUT_MS),
      });
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxAttempts && isTransientNetworkOrTimeoutError(err)) {
        await new Promise((r) => setTimeout(r, 350 * attempt));
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}

async function fetchFirestoreRestJson<T>(
  relativePath: string,
  queryParams?: Record<string, string>
): Promise<T | null> {
  const config = loadFirebaseAppletConfig();
  if (!config) return null;

  const url = new URL(`${getFirestoreDocumentsBaseUrl(config)}/${relativePath}`);
  url.searchParams.set('key', config.apiKey);
  if (queryParams) {
    for (const [k, v] of Object.entries(queryParams)) {
      url.searchParams.set(k, v);
    }
  }

  const res = await fetchWithRetry(url.toString(), {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (res.status === 404) return null;
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Firestore REST GET ${relativePath} failed (HTTP ${res.status}): ${body.slice(0, 200)}`);
  }

  return (await res.json()) as T;
}

async function runFirestoreRestCollectionQuery(
  collectionId: string,
  maxDocs = 50
): Promise<FirestoreRestDocument[]> {
  const config = loadFirebaseAppletConfig();
  if (!config) return [];

  const url = `${getFirestoreDocumentsBaseUrl(config)}:runQuery?key=${encodeURIComponent(
    config.apiKey
  )}`;
  const res = await fetchWithRetry(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId }],
        limit: maxDocs,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(
      `Firestore REST runQuery ${collectionId} failed (HTTP ${res.status}): ${body.slice(0, 200)}`
    );
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreRestDocument }>;
  if (!Array.isArray(rows)) return [];
  const docs: FirestoreRestDocument[] = [];
  for (const row of rows) {
    if (row?.document?.name) {
      docs.push(row.document);
    }
  }
  return docs;
}

function parseSharedDeliveryAreaDoc(
  docId: string,
  raw: Record<string, unknown>
): SharedFirestoreDeliveryArea | null {
  const canonicalName = normalizeBailenBarangay(
    String(raw.barangayName || raw.barangay || raw.barangayId || docId)
  );
  const barangayId = resolveBailenBarangayId(
    String(raw.barangayId || canonicalName || docId)
  );
  if (!canonicalName || !barangayId) return null;

  const deliveryFee = Number(raw.deliveryFee ?? 0);
  const safeFee = Number.isFinite(deliveryFee) && deliveryFee >= 0 ? Number(deliveryFee.toFixed(2)) : 0;
  const feeConfigured =
    raw.feeConfigured !== undefined ? Boolean(raw.feeConfigured) : safeFee > 0;
  const minOrderRaw = Number(raw.minOrderAmount ?? 0);
  const minOrderAmount =
    Number.isFinite(minOrderRaw) && minOrderRaw >= 0 ? Number(minOrderRaw.toFixed(2)) : 0;
  const estimatedTime =
    String(raw.estimatedTime || '30–45 mins').trim().slice(0, 60) || '30–45 mins';

  return {
    barangayId,
    barangayName: canonicalName,
    municipality: BAILEN_MUNICIPALITY,
    province: BAILEN_PROVINCE,
    deliveryFee: safeFee,
    feeConfigured,
    minOrderAmount,
    estimatedTime,
    isActive: Boolean(raw.isActive),
  };
}

const DELIVERY_AREAS_CACHE_TTL_MS = 60_000;
const MENU_ITEMS_CACHE_TTL_MS = 30_000;
const RATE_LIMIT_COOLDOWN_MS = 60_000;
const TRANSIENT_FAILURE_COOLDOWN_MS = 15_000;

let cachedDeliveryAreasMap: Map<string, SharedFirestoreDeliveryArea> | null = null;
let cachedDeliveryAreasAtMs = 0;
let inflightDeliveryAreasPromise: Promise<Map<string, SharedFirestoreDeliveryArea>> | null = null;
let deliveryAreasRateLimitedUntilMs = 0;

const cachedMenuItemById = new Map<string, { item: SharedFirestoreMenuItem; fetchedAtMs: number }>();
let menuItemsRateLimitedUntilMs = 0;

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('HTTP 429') || msg.toLowerCase().includes('resource_exhausted') || msg.toLowerCase().includes('quota');
}

const COVERAGE_SETTINGS_CACHE_TTL_MS = 30_000;
const STORE_COORDS_CACHE_TTL_MS = 60_000;
let cachedCoverageSettings: DeliveryCoverageSettings | null = null;
let cachedCoverageSettingsAtMs = 0;
let coverageSettingsRateLimitedUntilMs = 0;

export interface SharedStoreCoordinates {
  latitude: number | null;
  longitude: number | null;
  barangay: string;
}
const cachedStoreCoordsById = new Map<
  string,
  { coords: SharedStoreCoordinates | null; fetchedAtMs: number }
>();

export function invalidateSharedDeliveryCoverageCache(): void {
  cachedCoverageSettings = null;
  cachedCoverageSettingsAtMs = 0;
  coverageSettingsRateLimitedUntilMs = 0;
  cachedStoreCoordsById.clear();
}

export function invalidateSharedDeliveryAreasCache(): void {
  cachedDeliveryAreasMap = null;
  cachedDeliveryAreasAtMs = 0;
  deliveryAreasRateLimitedUntilMs = 0;
}

export function invalidateSharedMenuItemsCache(): void {
  cachedMenuItemById.clear();
}

/**
 * Reads the authoritative road-distance pricing settings from shared Firestore
 * `/platformSettings/delivery_coverage`. Falls back to safe defaults if missing.
 */
export async function fetchSharedDeliveryCoverageSettings(): Promise<DeliveryCoverageSettings> {
  const now = Date.now();
  if (cachedCoverageSettings && now - cachedCoverageSettingsAtMs < COVERAGE_SETTINGS_CACHE_TTL_MS) {
    return cachedCoverageSettings;
  }
  if (now < coverageSettingsRateLimitedUntilMs) {
    return cachedCoverageSettings ?? { ...DEFAULT_DELIVERY_COVERAGE_SETTINGS };
  }
  try {
    const docData = await fetchFirestoreRestJson<FirestoreRestDocument>(
      'platformSettings/delivery_coverage'
    );
    if (!docData) {
      cachedCoverageSettings = { ...DEFAULT_DELIVERY_COVERAGE_SETTINGS };
      cachedCoverageSettingsAtMs = now;
      return cachedCoverageSettings;
    }
    const normalized = normalizeDeliveryCoverageSettings(fromFirestoreRestFields(docData.fields));
    cachedCoverageSettings = normalized;
    cachedCoverageSettingsAtMs = now;
    return normalized;
  } catch (err) {
    if (isRateLimitError(err)) {
      coverageSettingsRateLimitedUntilMs = Date.now() + RATE_LIMIT_COOLDOWN_MS;
    } else if (isTransientNetworkOrTimeoutError(err)) {
      coverageSettingsRateLimitedUntilMs = Date.now() + TRANSIENT_FAILURE_COOLDOWN_MS;
    } else {
      const detail = err instanceof Error ? err.message : String(err);
      console.info(`Shared Firestore delivery_coverage lookup using defaults: ${detail}`);
    }
    return cachedCoverageSettings ?? { ...DEFAULT_DELIVERY_COVERAGE_SETTINGS };
  }
}

/**
 * Reads a seller store's authoritative registered GPS coordinates from shared Firestore
 * `/stores/{storeId}` so server-side delivery fee calculation never trusts client coordinates.
 */
export async function fetchSharedStoreCoordinates(
  storeId: string
): Promise<SharedStoreCoordinates | null> {
  const cleanId = String(storeId || '').trim();
  if (!cleanId) return null;

  const now = Date.now();
  const cached = cachedStoreCoordsById.get(cleanId);
  if (cached && now - cached.fetchedAtMs < STORE_COORDS_CACHE_TTL_MS) {
    return cached.coords;
  }

  try {
    const docData = await fetchFirestoreRestJson<FirestoreRestDocument>(
      `stores/${encodeURIComponent(cleanId)}`
    );
    if (!docData) {
      cachedStoreCoordsById.set(cleanId, { coords: null, fetchedAtMs: now });
      return null;
    }
    const raw = fromFirestoreRestFields(docData.fields);
    const latRaw = raw.latitude ?? raw.storeLatitude;
    const lngRaw = raw.longitude ?? raw.storeLongitude;
    const latNum = latRaw !== null && latRaw !== undefined && latRaw !== '' ? Number(latRaw) : NaN;
    const lngNum = lngRaw !== null && lngRaw !== undefined && lngRaw !== '' ? Number(lngRaw) : NaN;
    const coords: SharedStoreCoordinates = {
      latitude: Number.isFinite(latNum) && latNum >= -90 && latNum <= 90 ? Number(latNum.toFixed(6)) : null,
      longitude: Number.isFinite(lngNum) && lngNum >= -180 && lngNum <= 180 ? Number(lngNum.toFixed(6)) : null,
      barangay: String(raw.barangay || raw.storeBarangay || '').trim(),
    };
    cachedStoreCoordsById.set(cleanId, { coords, fetchedAtMs: now });
    return coords;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    console.info(`Shared Firestore stores/${cleanId} lookup skipped: ${detail}`);
    return cached?.coords ?? null;
  }
}

/**
 * Reads a single authoritative Bailen delivery barangay directly from the shared
 * Firebase Firestore `/deliveryAreas/{barangayId}` database via stateless REST API
 * so server-side checkout validation ALWAYS matches the Admin Dashboard across both
 * dev & published PWA environments without opening persistent gRPC streams.
 */
export async function fetchSharedDeliveryAreaById(
  barangayId: string
): Promise<SharedFirestoreDeliveryArea | null> {
  try {
    const canonicalId = resolveBailenBarangayId(barangayId);
    if (!canonicalId) return null;
    const now = Date.now();
    if (
      cachedDeliveryAreasMap &&
      now - cachedDeliveryAreasAtMs < DELIVERY_AREAS_CACHE_TTL_MS &&
      cachedDeliveryAreasMap.has(canonicalId)
    ) {
      return cachedDeliveryAreasMap.get(canonicalId) ?? null;
    }
    if (now < deliveryAreasRateLimitedUntilMs) {
      return cachedDeliveryAreasMap?.get(canonicalId) ?? null;
    }
    const docData = await fetchFirestoreRestJson<FirestoreRestDocument>(
      `deliveryAreas/${encodeURIComponent(canonicalId)}`
    );
    if (!docData) return null;
    const parsed = parseSharedDeliveryAreaDoc(
      extractRestDocId(docData.name) || canonicalId,
      fromFirestoreRestFields(docData.fields)
    );
    if (parsed) {
      if (!cachedDeliveryAreasMap) {
        cachedDeliveryAreasMap = new Map();
      }
      cachedDeliveryAreasMap.set(parsed.barangayId, parsed);
    }
    return parsed;
  } catch (err) {
    if (isRateLimitError(err)) {
      deliveryAreasRateLimitedUntilMs = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      return cachedDeliveryAreasMap?.get(resolveBailenBarangayId(barangayId) || '') ?? null;
    }
    if (isTransientNetworkOrTimeoutError(err)) {
      deliveryAreasRateLimitedUntilMs = Date.now() + TRANSIENT_FAILURE_COOLDOWN_MS;
      return cachedDeliveryAreasMap?.get(resolveBailenBarangayId(barangayId) || '') ?? null;
    }
    const detail = err instanceof Error ? err.message : String(err);
    console.info(`Shared Firestore deliveryAreas/${barangayId} lookup using SQL fallback: ${detail}`);
    return cachedDeliveryAreasMap?.get(resolveBailenBarangayId(barangayId) || '') ?? null;
  }
}

/**
 * Reads all canonical Bailen delivery areas from shared Firebase Firestore `/deliveryAreas`
 * using stateless HTTPS REST `runQuery` requests with short TTL caching and inflight
 * deduplication to prevent Firestore REST rate-limit (HTTP 429) spikes.
 */
export async function fetchAllSharedDeliveryAreas(): Promise<
  Map<string, SharedFirestoreDeliveryArea>
> {
  const now = Date.now();
  if (
    cachedDeliveryAreasMap &&
    cachedDeliveryAreasMap.size > 0 &&
    now - cachedDeliveryAreasAtMs < DELIVERY_AREAS_CACHE_TTL_MS
  ) {
    return cachedDeliveryAreasMap;
  }
  if (now < deliveryAreasRateLimitedUntilMs) {
    return cachedDeliveryAreasMap ?? new Map<string, SharedFirestoreDeliveryArea>();
  }
  if (inflightDeliveryAreasPromise) {
    return inflightDeliveryAreasPromise;
  }

  inflightDeliveryAreasPromise = (async () => {
    const result = new Map<string, SharedFirestoreDeliveryArea>();
    try {
      const docs = await runFirestoreRestCollectionQuery('deliveryAreas', 50);
      for (const d of docs) {
        const docId = extractRestDocId(d.name);
        const parsed = parseSharedDeliveryAreaDoc(docId, fromFirestoreRestFields(d.fields));
        if (!parsed) continue;
        // Prefer canonical doc ID over any legacy duplicate
        const existing = result.get(parsed.barangayId);
        if (!existing || docId === parsed.barangayId) {
          result.set(parsed.barangayId, parsed);
        }
      }
      if (result.size > 0) {
        cachedDeliveryAreasMap = result;
        cachedDeliveryAreasAtMs = Date.now();
      }
      return result;
    } catch (err) {
      if (isRateLimitError(err)) {
        deliveryAreasRateLimitedUntilMs = Date.now() + RATE_LIMIT_COOLDOWN_MS;
        return cachedDeliveryAreasMap ?? result;
      }
      if (isTransientNetworkOrTimeoutError(err)) {
        deliveryAreasRateLimitedUntilMs = Date.now() + TRANSIENT_FAILURE_COOLDOWN_MS;
        return cachedDeliveryAreasMap ?? result;
      }
      const detail = err instanceof Error ? err.message : String(err);
      console.info(`Shared Firestore deliveryAreas list using SQL fallback: ${detail}`);
      return cachedDeliveryAreasMap ?? result;
    } finally {
      inflightDeliveryAreasPromise = null;
    }
  })();

  return inflightDeliveryAreasPromise;
}

/**
 * Reads authoritative menu items from shared Firebase Firestore `/menuItems/{id}` via
 * stateless HTTPS REST requests so server-side COD order validation matches dishes
 * published by Admin in any environment without persistent gRPC connections.
 */
export async function fetchSharedMenuItemsByIds(
  menuIds: string[]
): Promise<Map<string, SharedFirestoreMenuItem>> {
  const result = new Map<string, SharedFirestoreMenuItem>();
  if (menuIds.length === 0) return result;

  const now = Date.now();
  const uniqueIds = Array.from(new Set(menuIds.filter(Boolean)));
  const missingIds: string[] = [];

  for (const id of uniqueIds) {
    const cached = cachedMenuItemById.get(id);
    if (cached && now - cached.fetchedAtMs < MENU_ITEMS_CACHE_TTL_MS) {
      result.set(id, cached.item);
    } else if (now >= menuItemsRateLimitedUntilMs) {
      missingIds.push(id);
    } else if (cached) {
      result.set(id, cached.item);
    }
  }

  if (missingIds.length === 0) {
    return result;
  }

  try {
    const docs = await Promise.all(
      missingIds.map((id) =>
        fetchFirestoreRestJson<FirestoreRestDocument>(
          `menuItems/${encodeURIComponent(id)}`
        ).catch((err) => {
          if (isRateLimitError(err)) {
            menuItemsRateLimitedUntilMs = Date.now() + RATE_LIMIT_COOLDOWN_MS;
          }
          return null;
        })
      )
    );
    const fetchedAtMs = Date.now();
    for (const d of docs) {
      if (!d) continue;
      const docId = extractRestDocId(d.name);
      const raw = fromFirestoreRestFields(d.fields);
      const price = Number(raw.price ?? 0);
      if (!Number.isFinite(price) || price <= 0) continue;
      const item: SharedFirestoreMenuItem = {
        id: docId,
        name: String(raw.name || 'Dish').slice(0, 100),
        category: String(raw.category || 'Biryani').slice(0, 40),
        description: String(raw.description || '').slice(0, 300),
        price: Number(price.toFixed(2)),
        servingSize: String(raw.servingSize || '1 serving').slice(0, 60),
        imageUrl: String(raw.imageUrl || '').slice(0, 500),
        isAvailable: raw.isAvailable !== false,
        isFeatured: Boolean(raw.isFeatured),
        sortOrder: Number.isFinite(Number(raw.sortOrder)) ? Number(raw.sortOrder) : 10,
        customizationEnabled: Boolean(raw.customizationEnabled),
        customizationGroups: normalizeCustomizationGroups(raw.customizationGroups),
      };
      cachedMenuItemById.set(docId, { item, fetchedAtMs });
      result.set(docId, item);
    }
  } catch (err) {
    if (isRateLimitError(err)) {
      menuItemsRateLimitedUntilMs = Date.now() + RATE_LIMIT_COOLDOWN_MS;
    } else if (isTransientNetworkOrTimeoutError(err)) {
      menuItemsRateLimitedUntilMs = Date.now() + TRANSIENT_FAILURE_COOLDOWN_MS;
    } else {
      const detail = err instanceof Error ? err.message : String(err);
      console.info(`Shared Firestore menuItems lookup using SQL fallback: ${detail}`);
    }
  }
  return result;
}

function toFirestoreRestValue(value: unknown): FirestoreRestValue {
  if (value === null || value === undefined) {
    return { nullValue: null };
  }
  if (typeof value === 'boolean') {
    return { booleanValue: value };
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return { integerValue: '0' };
    if (Number.isInteger(value)) return { integerValue: String(value) };
    return { doubleValue: value };
  }
  if (typeof value === 'string') {
    return { stringValue: value };
  }
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item) => toFirestoreRestValue(item)) } };
  }
  if (typeof value === 'object') {
    const fields: Record<string, FirestoreRestValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = toFirestoreRestValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(value) };
}

function clampClean(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

export interface ServerOrderSyncInput {
  id: string;
  orderNumber: string;
  customerId: string;
  customerName?: string;
  customerPhone?: string;
  customerEmail: string;
  barangay?: string;
  deliveryAreaId: string;
  estimatedDeliveryTime: string;
  subtotal: number;
  deliveryFee: number;
  totalAmount: number;
  deliveryDistanceKm?: number | null;
  deliveryDistanceMeters?: number | null;
  deliveryDurationMinutes?: number | null;
  deliveryRouteSource?: string;
  deliveryFeeSource?: string;
  storeLatitude?: number | null;
  storeLongitude?: number | null;
  deliveryFeeBreakdown?: string;
  createdAt?: Date | string | number | null;
  deliveryAddress: {
    fullName: string;
    mobileNumber: string;
    province: string;
    city: string;
    barangay: string;
    streetAddress: string;
    houseNumber?: string;
    landmark: string;
    instructions: string;
    latitude?: number | null;
    longitude?: number | null;
    mapAddress?: string;
    locationConfirmed?: boolean;
    locationUpdatedAt?: string | Date | number | null;
  };
  items: Array<{
    menuItemId: string;
    productId?: string;
    name: string;
    productName?: string;
    basePrice?: number;
    unitPrice: number;
    customizedUnitPrice?: number;
    addOnTotal?: number;
    selectedOptions?: SelectedCustomizationOptionSnapshot[];
    addOns?: string[];
    addOnPrices?: Record<string, number>;
    specialInstructions?: string;
    quantity: number;
    lineTotal: number;
  }>;
}

/**
 * Publishes a newly validated customer order into the shared Firestore `/orders/{orderId}`
 * collection using the customer's own verified Firebase ID token via Firestore REST API.
 * Enforces 100% of Firestore Security Rules (`isValidCustomerOrderCreate`) while guaranteeing
 * cross-environment delivery to the Admin Live Delivery Queue immediately upon checkout.
 */
export async function syncCustomerOrderToSharedFirestore(
  order: ServerOrderSyncInput,
  customerIdToken: string
): Promise<{ synced: boolean; error?: string }> {
  const config = loadFirebaseAppletConfig();
  if (!config || !customerIdToken || !order?.id) {
    return { synced: false, error: 'Shared Firestore configuration unavailable.' };
  }

  const databaseId = config.firestoreDatabaseId || '(default)';
  const docName = `projects/${config.projectId}/databases/${databaseId}/documents/orders/${order.id}`;
  const commitUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    config.projectId
  )}/databases/${encodeURIComponent(databaseId)}/documents:commit?key=${encodeURIComponent(
    config.apiKey
  )}`;

  const canonicalBarangay =
    normalizeBailenBarangay(order.barangay || order.deliveryAddress.barangay) ||
    order.deliveryAddress.barangay;
  const canonicalAreaId =
    resolveBailenBarangayId(canonicalBarangay) || order.deliveryAreaId;

  const createdMs =
    order.createdAt instanceof Date
      ? order.createdAt.getTime()
      : typeof order.createdAt === 'number' && Number.isFinite(order.createdAt)
        ? order.createdAt
        : typeof order.createdAt === 'string' && !Number.isNaN(Date.parse(order.createdAt))
          ? Date.parse(order.createdAt)
          : Date.now();

  const safePhone = clampClean(order.customerPhone || order.deliveryAddress.mobileNumber, 20);
  const safeEmail = clampClean(order.customerEmail, 160).toLowerCase();

  const pinLat =
    typeof order.deliveryAddress.latitude === 'number' &&
    Number.isFinite(order.deliveryAddress.latitude)
      ? Number(order.deliveryAddress.latitude.toFixed(6))
      : null;
  const pinLng =
    typeof order.deliveryAddress.longitude === 'number' &&
    Number.isFinite(order.deliveryAddress.longitude)
      ? Number(order.deliveryAddress.longitude.toFixed(6))
      : null;
  const hasPin = pinLat !== null && pinLng !== null;
  const pinMapAddress = hasPin ? clampClean(order.deliveryAddress.mapAddress || '', 240) : '';
  const pinConfirmed = Boolean(hasPin && (order.deliveryAddress.locationConfirmed ?? true));
  const pinUpdatedAtIso = hasPin
    ? order.deliveryAddress.locationUpdatedAt instanceof Date
      ? order.deliveryAddress.locationUpdatedAt.toISOString()
      : typeof order.deliveryAddress.locationUpdatedAt === 'string' &&
          order.deliveryAddress.locationUpdatedAt.trim()
        ? order.deliveryAddress.locationUpdatedAt.trim().slice(0, 64)
        : new Date(createdMs).toISOString()
    : '';

  const addressSnapshot: Record<string, unknown> = {
    fullName: clampClean(order.deliveryAddress.fullName, 100) || 'Customer',
    mobileNumber: safePhone,
    province: BAILEN_PROVINCE,
    city: BAILEN_MUNICIPALITY,
    barangay: canonicalBarangay,
    streetAddress: clampClean(order.deliveryAddress.streetAddress, 160) || 'Bailen, Cavite',
    houseNumber: clampClean(order.deliveryAddress.houseNumber || '', 60),
    landmark: clampClean(order.deliveryAddress.landmark || '', 140) || 'Bailen, Cavite',
    instructions: clampClean(order.deliveryAddress.instructions || '', 240),
  };

  const docData: Record<string, unknown> = {
    id: order.id,
    orderId: order.id,
    orderNumber: order.orderNumber,
    idempotencyKey: order.id,
    storeId: 'buhkari_house',
    storeName: 'Bailen Food Hub',
    storeOwnerUid: '',
    customerId: order.customerId,
    customerName:
      clampClean(order.customerName || order.deliveryAddress.fullName || 'Customer', 100) ||
      'Customer',
    customerPhone: safePhone,
    customerEmail: safeEmail,
    deliveryAddress: addressSnapshot,
    barangay: canonicalBarangay,
    deliveryAreaId: canonicalAreaId,
    estimatedDeliveryTime: clampClean(order.estimatedDeliveryTime || '30-45 mins', 60),
    items: order.items.map((it) => {
      const normalized = normalizeOrderLineItem(it);
      const unitPrice = normalized ? normalized.unitPrice : Number(it.unitPrice);
      const quantity = normalized ? normalized.quantity : Math.max(1, Math.floor(Number(it.quantity)));
      const lineTotal = Number((unitPrice * quantity).toFixed(2));
      const basePrice = normalized ? normalized.basePrice : unitPrice;
      const selectedOptions = normalized?.selectedOptions ?? [];
      const addOns = normalized?.addOns ?? [];
      const addOnPrices = normalized?.addOnPrices ?? {};
      const addOnTotal = normalized?.addOnTotal ?? 0;
      const specialInstructions = normalized?.specialInstructions;

      return {
        menuItemId: it.menuItemId,
        productId: it.menuItemId,
        name: clampClean(it.name, 100) || 'Dish',
        productName: clampClean(it.name, 100) || 'Dish',
        basePrice,
        unitPrice,
        customizedUnitPrice: unitPrice,
        addOnTotal,
        selectedOptions,
        addOns,
        addOnPrices,
        ...(specialInstructions ? { specialInstructions } : {}),
        quantity,
        lineTotal,
      };
    }),
    subtotal: Number(order.subtotal),
    deliveryFee: Number(order.deliveryFee),
    totalAmount: Number((Number(order.subtotal) + Number(order.deliveryFee)).toFixed(2)),
    fulfillmentType: 'delivery',
    paymentMethod: 'COD',
    paymentStatus: 'pending_collection',
    status: 'placed',
    orderStatus: 'placed',
    riderId: '',
    assignedRiderId: '',
    riderName: '',
    riderPhone: '',
    riderAcknowledged: false,
    statusHistory: [
      {
        status: 'placed',
        note: 'Order placed by customer (Cash on Delivery)',
        timestampMs: Math.floor(createdMs),
        actorRole: 'customer',
      },
    ],
    cancelReason: '',
    codCollectedAtMs: 0,
    codCollectedBy: '',
  };

  if (hasPin) {
    addressSnapshot.latitude = pinLat;
    addressSnapshot.longitude = pinLng;
    addressSnapshot.mapAddress = pinMapAddress;
    addressSnapshot.locationConfirmed = pinConfirmed;
    addressSnapshot.locationUpdatedAt = pinUpdatedAtIso;

    docData.latitude = pinLat;
    docData.longitude = pinLng;
    docData.mapAddress = pinMapAddress;
    docData.locationConfirmed = pinConfirmed;
    docData.locationUpdatedAt = pinUpdatedAtIso;
  }

  if (typeof order.deliveryDistanceKm === 'number' && Number.isFinite(order.deliveryDistanceKm)) {
    docData.deliveryDistanceKm = Number(order.deliveryDistanceKm.toFixed(2));
  }
  if (typeof order.deliveryDistanceMeters === 'number' && Number.isFinite(order.deliveryDistanceMeters)) {
    docData.deliveryDistanceMeters = Math.round(order.deliveryDistanceMeters);
  }
  if (typeof order.deliveryDurationMinutes === 'number' && Number.isFinite(order.deliveryDurationMinutes)) {
    docData.deliveryDurationMinutes = Math.max(1, Math.round(order.deliveryDurationMinutes));
  }
  if (order.deliveryRouteSource) {
    docData.deliveryRouteSource = clampClean(order.deliveryRouteSource, 40);
  }
  if (order.deliveryFeeSource) {
    docData.deliveryFeeSource = clampClean(order.deliveryFeeSource, 40);
  }
  if (typeof order.storeLatitude === 'number' && Number.isFinite(order.storeLatitude)) {
    docData.storeLatitude = Number(order.storeLatitude.toFixed(6));
  }
  if (typeof order.storeLongitude === 'number' && Number.isFinite(order.storeLongitude)) {
    docData.storeLongitude = Number(order.storeLongitude.toFixed(6));
  }
  if (order.deliveryFeeBreakdown) {
    docData.deliveryFeeBreakdown = clampClean(order.deliveryFeeBreakdown, 200);
  }

  const fields: Record<string, FirestoreRestValue> = {};
  for (const [key, val] of Object.entries(docData)) {
    fields[key] = toFirestoreRestValue(val);
  }

  try {
    const res = await fetchWithRetry(commitUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${customerIdToken}`,
      },
      body: JSON.stringify({
        writes: [
          {
            update: {
              name: docName,
              fields,
            },
            currentDocument: { exists: false },
            updateTransforms: [
              { fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' },
              { fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        ],
      }),
    });

    if (res.ok) {
      return { synced: true };
    }

    const errText = await res.text().catch(() => '');
    const lower = errText.toLowerCase();
    // Idempotent retry: document already exists in Firestore
    if (
      res.status === 409 ||
      lower.includes('already_exists') ||
      lower.includes('already exists') ||
      (res.status === 400 && lower.includes('failed_precondition'))
    ) {
      return { synced: true };
    }

    console.error(
      `Server-side Firestore order sync failed (${order.id}, HTTP ${res.status}):`,
      errText.slice(0, 500)
    );
    return { synced: false, error: `HTTP ${res.status}` };
  } catch (err) {
    console.error(`Server-side Firestore order sync exception (${order.id}):`, err);
    return {
      synced: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
