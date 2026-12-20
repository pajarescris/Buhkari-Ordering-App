import { FSMEDIA_PREFIX } from './catalogSync';
import { isStoreEligibleForMarketplace } from './marketplace';
import type { MarketplaceStore, VendorProduct } from '../types';

export const POPULAR_FOOD_MAX_ITEMS = 24;
export const POPULAR_FOOD_REFRESH_INTERVAL_MS = 5 * 60 * 1000;

const LAST_ORDER_SIG_KEY = 'bfh_popular_last_order_sig';

interface PopularSelectionCache {
  orderedIds: string[];
  generatedAtMs: number;
  epoch: number;
}

let sessionCache: PopularSelectionCache | null = null;

function randomUnit(): number {
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return arr[0] / 4294967296;
  }
  return Math.random();
}

export function fisherYatesShuffle<T>(items: readonly T[]): T[] {
  const copy = items.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(randomUnit() * (i + 1));
    const tmp = copy[i];
    copy[i] = copy[j];
    copy[j] = tmp;
  }
  return copy;
}

export function hasValidDishImageUrl(url: unknown): boolean {
  const trimmed = typeof url === 'string' ? url.trim() : '';
  if (!trimmed) return false;
  return (
    trimmed.startsWith(FSMEDIA_PREFIX) ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/')
  );
}

export function isEligiblePopularFoodDish(
  product: VendorProduct,
  storeById: ReadonlyMap<string, MarketplaceStore>
): boolean {
  if (!product || !product.id || !product.storeId) return false;
  if (product.isAvailable !== true) return false;
  if (product.isPublished === false) return false;
  if (product.isHidden === true || product.isDeleted === true) return false;
  if (typeof product.name !== 'string' || product.name.trim().length < 2) return false;
  if (typeof product.price !== 'number' || !Number.isFinite(product.price) || product.price <= 0) {
    return false;
  }
  if (!hasValidDishImageUrl(product.imageUrl)) return false;

  const store = storeById.get(product.storeId);
  return Boolean(store && isStoreEligibleForMarketplace(store));
}

/**
 * Diversified Fisher-Yates randomization:
 * - Shuffles dishes within each approved partner store (no timestamp or upload-date bias)
 * - Shuffles store order on every round-robin pass so dishes from different sellers mix evenly
 * - Avoids consecutive dishes from the same seller whenever multiple stores have dishes left
 */
export function buildDiversifiedRandomDishOrder(eligible: readonly VendorProduct[]): string[] {
  if (eligible.length <= 1) {
    return eligible.map((item) => item.id);
  }

  const buckets = new Map<string, VendorProduct[]>();
  for (const dish of eligible) {
    const existing = buckets.get(dish.storeId);
    if (existing) {
      existing.push(dish);
    } else {
      buckets.set(dish.storeId, [dish]);
    }
  }

  const shuffledBuckets = new Map<string, VendorProduct[]>();
  for (const [storeId, list] of buckets.entries()) {
    shuffledBuckets.set(storeId, fisherYatesShuffle(list));
  }

  const orderedIds: string[] = [];
  let lastStoreId = '';

  while (shuffledBuckets.size > 0) {
    const roundStores = fisherYatesShuffle(Array.from(shuffledBuckets.keys()));
    if (roundStores.length > 1 && roundStores[0] === lastStoreId) {
      const swapIdx = 1 + Math.floor(randomUnit() * (roundStores.length - 1));
      const tmp = roundStores[0];
      roundStores[0] = roundStores[swapIdx];
      roundStores[swapIdx] = tmp;
    }

    for (const storeId of roundStores) {
      const queue = shuffledBuckets.get(storeId);
      if (!queue || queue.length === 0) {
        shuffledBuckets.delete(storeId);
        continue;
      }
      const nextDish = queue.pop();
      if (nextDish) {
        orderedIds.push(nextDish.id);
        lastStoreId = storeId;
      }
      if (queue.length === 0) {
        shuffledBuckets.delete(storeId);
      }
    }
  }

  return orderedIds;
}

function readPreviousSignature(): string {
  try {
    if (typeof localStorage !== 'undefined') {
      return localStorage.getItem(LAST_ORDER_SIG_KEY) || '';
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
  return '';
}

function writePreviousSignature(sig: string): void {
  try {
    if (typeof localStorage !== 'undefined' && sig) {
      localStorage.setItem(LAST_ORDER_SIG_KEY, sig);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

function buildOrderSignature(ids: readonly string[]): string {
  return ids.slice(0, 8).join('|');
}

export function selectRandomizedPopularDishes(params: {
  products: readonly VendorProduct[];
  storeById: ReadonlyMap<string, MarketplaceStore>;
  epoch: number;
  nowMs?: number;
  maxItems?: number;
}): VendorProduct[] {
  const { products, storeById, epoch, nowMs = Date.now(), maxItems = POPULAR_FOOD_MAX_ITEMS } = params;

  const eligibleMap = new Map<string, VendorProduct>();
  for (const product of products) {
    if (isEligiblePopularFoodDish(product, storeById) && !eligibleMap.has(product.id)) {
      eligibleMap.set(product.id, product);
    }
  }

  const eligibleList = Array.from(eligibleMap.values());
  if (eligibleList.length === 0) {
    return [];
  }

  const cacheExpired =
    !sessionCache ||
    sessionCache.epoch !== epoch ||
    nowMs - sessionCache.generatedAtMs >= POPULAR_FOOD_REFRESH_INTERVAL_MS ||
    sessionCache.orderedIds.length === 0;

  let activeIds: string[];
  if (cacheExpired || !sessionCache) {
    const prevSig = readPreviousSignature();
    let orderedIds = buildDiversifiedRandomDishOrder(eligibleList);

    // Avoid repeating the exact same opening sequence on consecutive app opens/refreshes
    if (eligibleList.length >= 2 && prevSig) {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (buildOrderSignature(orderedIds) !== prevSig) break;
        orderedIds = buildDiversifiedRandomDishOrder(eligibleList);
      }
    }

    writePreviousSignature(buildOrderSignature(orderedIds));
    sessionCache = {
      orderedIds,
      generatedAtMs: nowMs,
      epoch,
    };
    activeIds = orderedIds;
  } else {
    // Live-sync cached selection without re-shuffling existing items or prioritizing new uploads:
    // 1) Remove dishes that became sold out, hidden, unpublished, deleted, or store-closed/inactive
    const retainedIds = sessionCache.orderedIds.filter((id) => eligibleMap.has(id));
    const retainedSet = new Set(retainedIds);

    // 2) Insert newly eligible dishes at random positions (never forced to index 0)
    const incomingIds = fisherYatesShuffle(
      eligibleList.filter((item) => !retainedSet.has(item.id)).map((item) => item.id)
    );
    for (const newId of incomingIds) {
      const insertAt = Math.floor(randomUnit() * (retainedIds.length + 1));
      retainedIds.splice(insertAt, 0, newId);
    }

    sessionCache = {
      ...sessionCache,
      orderedIds: retainedIds,
    };
    activeIds = retainedIds;
  }

  const result: VendorProduct[] = [];
  for (const id of activeIds) {
    const dish = eligibleMap.get(id);
    if (dish) {
      result.push(dish);
      if (result.length >= maxItems) break;
    }
  }
  return result;
}
