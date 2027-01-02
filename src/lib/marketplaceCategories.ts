import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { generateSafeId, sanitizeStr } from './catalog';
import { createSellerNotification } from './marketplace';
import type {
  CategoryApprovalStatus,
  HomepageCategoryDisplaySettings,
  MainProductCategory,
  MainSubcategory,
  MarketplaceStore,
  StoreCategoryChangeRequest,
  StoreApplication,
  VendorProduct,
} from '../types';

export const MAIN_CATEGORY_IDS = {
  FOOD_RESTAURANT: 'cat_food_restaurant',
  FISH_SEAFOOD: 'cat_fish_seafood',
  GROCERY: 'cat_grocery',
  MEAT_PRODUCTS: 'cat_meat_products',
  FRUITS_VEGETABLES: 'cat_fruits_vegetables',
  BAKERY: 'cat_bakery',
  DRINKS: 'cat_drinks',
  SNACKS: 'cat_snacks',
  CAKES_DESSERTS: 'cat_cakes_desserts',
  RICE_GRAINS: 'cat_rice_grains',
  FROZEN_PRODUCTS: 'cat_frozen_products',
  HOUSEHOLD_ESSENTIALS: 'cat_household_essentials',
} as const;

export const DEFAULT_MAIN_CATEGORIES: MainProductCategory[] = [
  {
    categoryId: MAIN_CATEGORY_IDS.FOOD_RESTAURANT,
    categoryName: 'Food & Restaurant',
    categoryIcon: '🍔',
    isActive: true,
    displayOrder: 1,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.FISH_SEAFOOD,
    categoryName: 'Fish & Seafood',
    categoryIcon: '🐟',
    isActive: true,
    displayOrder: 2,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.GROCERY,
    categoryName: 'Grocery',
    categoryIcon: '🛒',
    isActive: true,
    displayOrder: 3,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.MEAT_PRODUCTS,
    categoryName: 'Meat Products',
    categoryIcon: '🥩',
    isActive: true,
    displayOrder: 4,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.FRUITS_VEGETABLES,
    categoryName: 'Fruits & Vegetables',
    categoryIcon: '🥬',
    isActive: true,
    displayOrder: 5,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.BAKERY,
    categoryName: 'Bakery',
    categoryIcon: '🍞',
    isActive: true,
    displayOrder: 6,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.DRINKS,
    categoryName: 'Drinks',
    categoryIcon: '🥤',
    isActive: true,
    displayOrder: 7,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.SNACKS,
    categoryName: 'Snacks',
    categoryIcon: '🍿',
    isActive: true,
    displayOrder: 8,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.CAKES_DESSERTS,
    categoryName: 'Cakes & Desserts',
    categoryIcon: '🍰',
    isActive: true,
    displayOrder: 9,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.RICE_GRAINS,
    categoryName: 'Rice & Grains',
    categoryIcon: '🌾',
    isActive: true,
    displayOrder: 10,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.FROZEN_PRODUCTS,
    categoryName: 'Frozen Products',
    categoryIcon: '🧊',
    isActive: true,
    displayOrder: 11,
    createdAt: null,
    updatedAt: null,
  },
  {
    categoryId: MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS,
    categoryName: 'Household Essentials',
    categoryIcon: '🧹',
    isActive: true,
    displayOrder: 12,
    createdAt: null,
    updatedAt: null,
  },
];

function makeSubcategoryList(
  parentCategoryId: string,
  prefix: string,
  names: string[]
): MainSubcategory[] {
  return names.map((name, idx) => {
    const slug = name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return {
      subcategoryId: `sub_${prefix}_${slug}`,
      parentCategoryId,
      subcategoryName: name,
      isActive: true,
      displayOrder: idx + 1,
      createdAt: null,
      updatedAt: null,
    };
  });
}

export const DEFAULT_SUBCATEGORIES: MainSubcategory[] = [
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.FOOD_RESTAURANT, 'food', [
    'Filipino Food',
    'Arabic Food',
    'Fast Food',
    'BBQ & Grill',
    'Silog Meals',
    'Rice Meals',
    'Noodles & Pasta',
    'Street Food',
    'Other Meals',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.FISH_SEAFOOD, 'seafood', [
    'Fresh Fish',
    'Dried Fish',
    'Shrimp',
    'Squid',
    'Shellfish',
    'Other Seafood',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.GROCERY, 'grocery', [
    'Canned Goods',
    'Cooking Ingredients',
    'Condiments & Sauces',
    'Snacks',
    'Instant Food',
    'Beverages',
    'Personal Care',
    'Household Supplies',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.MEAT_PRODUCTS, 'meat', [
    'Pork',
    'Beef',
    'Chicken',
    'Processed Meat',
    'Fresh Meat',
    'Frozen Meat',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.FRUITS_VEGETABLES, 'produce', [
    'Fresh Fruits',
    'Leafy Vegetables',
    'Root Crops',
    'Local Vegetables',
    'Other Produce',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.BAKERY, 'bakery', [
    'Pandesal',
    'Bread',
    'Pastries',
    'Cookies',
    'Donuts',
    'Other Bakery Products',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.DRINKS, 'drinks', [
    'Milk Tea',
    'Coffee',
    'Fruit Juice',
    'Soft Drinks',
    'Fresh Drinks',
    'Bottled Water',
    'Other Beverages',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.SNACKS, 'snacks', [
    'Chips',
    'Biscuits',
    'Filipino Merienda',
    'Street Snacks',
    'Nuts',
    'Other Snacks',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.CAKES_DESSERTS, 'desserts', [
    'Birthday Cakes',
    'Customized Cakes',
    'Cupcakes',
    'Ice Cream',
    'Pastries',
    'Filipino Desserts',
    'Other Desserts',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.RICE_GRAINS, 'rice', [
    'Regular Rice',
    'Premium Rice',
    'Brown Rice',
    'Corn',
    'Beans',
    'Other Grains',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.FROZEN_PRODUCTS, 'frozen', [
    'Frozen Chicken',
    'Frozen Pork',
    'Frozen Beef',
    'Frozen Seafood',
    'Frozen Ready-to-Cook',
    'Frozen Processed Food',
  ]),
  ...makeSubcategoryList(MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS, 'household', [
    'Cleaning Supplies',
    'Laundry Products',
    'Kitchen Essentials',
    'Bathroom Supplies',
    'Home Care Products',
    'Other Household Items',
  ]),
];

export const MAIN_CATEGORY_ICON_PRESETS: Array<{ icon: string; label: string }> = [
  { icon: '🍔', label: 'Food & Restaurant' },
  { icon: '🐟', label: 'Fish & Seafood' },
  { icon: '🛒', label: 'Grocery' },
  { icon: '🥩', label: 'Meat Products' },
  { icon: '🥬', label: 'Fruits & Vegetables' },
  { icon: '🍞', label: 'Bakery' },
  { icon: '🥤', label: 'Drinks' },
  { icon: '🍿', label: 'Snacks' },
  { icon: '🍰', label: 'Cakes & Desserts' },
  { icon: '🌾', label: 'Rice & Grains' },
  { icon: '🧊', label: 'Frozen Products' },
  { icon: '🧹', label: 'Household Essentials' },
  { icon: '🍱', label: 'Rice Meals' },
  { icon: '🍗', label: 'Chicken & Grill' },
  { icon: '🧁', label: 'Cupcakes & Treats' },
  { icon: '🧋', label: 'Milk Tea' },
  { icon: '🦐', label: 'Shellfish' },
  { icon: '🥚', label: 'Eggs & Dairy' },
];

export const DEFAULT_HOMEPAGE_CATEGORY_SETTINGS: HomepageCategoryDisplaySettings = {
  settingId: 'homepage_categories',
  maxHomepageCategories: 8,
  hiddenHomepageCategoryIds: [],
  homepageCategoryOrder: [],
  showViewAllButton: true,
  seeded12DefaultsAtMs: 0,
  updatedByAdminUid: '',
  updatedAt: null,
};

export function isEligibleActiveStore(store: MarketplaceStore): boolean {
  return store.approvalStatus === 'APPROVED' && store.isActive === true;
}

export function normalizeCategoryIdArray(raw: unknown, maxItems = 20): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const item of raw) {
    const id = sanitizeStr(String(item || ''), 128);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    clean.push(id);
    if (clean.length >= maxItems) break;
  }
  return clean;
}

export function inferMainCategoryIdFromLegacyCategory(legacyCategory?: string): string {
  const lower = String(legacyCategory || '').trim().toLowerCase();
  if (!lower) return MAIN_CATEGORY_IDS.FOOD_RESTAURANT;
  if (
    lower.includes('fish') ||
    lower.includes('seafood') ||
    lower.includes('isda') ||
    lower.includes('bangus') ||
    lower.includes('tilapia') ||
    lower.includes('shrimp') ||
    lower.includes('squid')
  ) {
    return MAIN_CATEGORY_IDS.FISH_SEAFOOD;
  }
  if (
    lower.includes('frozen') ||
    lower.includes('ice cube') ||
    lower.includes('ice tube') ||
    lower.includes('ready-to-cook') ||
    lower.includes('tocino') ||
    lower.includes('hotdog')
  ) {
    return MAIN_CATEGORY_IDS.FROZEN_PRODUCTS;
  }
  if (
    lower.includes('meat') ||
    lower.includes('pork') ||
    lower.includes('beef') ||
    lower.includes('karne') ||
    lower.includes('butcher')
  ) {
    return MAIN_CATEGORY_IDS.MEAT_PRODUCTS;
  }
  if (
    lower.includes('fruit') ||
    lower.includes('vegetable') ||
    lower.includes('veggie') ||
    lower.includes('produce') ||
    lower.includes('gulay')
  ) {
    return MAIN_CATEGORY_IDS.FRUITS_VEGETABLES;
  }
  if (
    lower.includes('cake') ||
    lower.includes('dessert') ||
    lower.includes('halo-halo') ||
    lower.includes('ice cream') ||
    lower.includes('leche flan')
  ) {
    return MAIN_CATEGORY_IDS.CAKES_DESSERTS;
  }
  if (
    lower.includes('bakery') ||
    lower.includes('pandesal') ||
    lower.includes('bread') ||
    lower.includes('pastry') ||
    lower.includes('pastries') ||
    lower.includes('donut')
  ) {
    return MAIN_CATEGORY_IDS.BAKERY;
  }
  if (
    lower.includes('drink') ||
    lower.includes('milk tea') ||
    lower.includes('coffee') ||
    lower.includes('cafe') ||
    lower.includes('juice') ||
    lower.includes('beverage')
  ) {
    return MAIN_CATEGORY_IDS.DRINKS;
  }
  if (
    lower.includes('snack') ||
    lower.includes('merienda') ||
    lower.includes('chips') ||
    lower.includes('biscuit')
  ) {
    return MAIN_CATEGORY_IDS.SNACKS;
  }
  if (
    lower.includes('rice') ||
    lower.includes('grain') ||
    lower.includes('bigas') ||
    lower.includes('corn') ||
    lower.includes('beans')
  ) {
    return MAIN_CATEGORY_IDS.RICE_GRAINS;
  }
  if (
    lower.includes('household') ||
    lower.includes('cleaning') ||
    lower.includes('laundry') ||
    lower.includes('home care')
  ) {
    return MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS;
  }
  if (
    lower.includes('grocery') ||
    lower.includes('sari-sari') ||
    lower.includes('mart') ||
    lower.includes('pantry') ||
    lower.includes('supermarket') ||
    lower.includes('canned')
  ) {
    return MAIN_CATEGORY_IDS.GROCERY;
  }
  return MAIN_CATEGORY_IDS.FOOD_RESTAURANT;
}

export function resolveStoreBusinessCategories(
  store: Pick<MarketplaceStore, 'businessCategories' | 'category'>
): string[] {
  const explicit = normalizeCategoryIdArray(store.businessCategories);
  if (explicit.length > 0) return explicit;
  return [inferMainCategoryIdFromLegacyCategory(store.category)];
}

export function getMainCategoryById(
  categories: MainProductCategory[],
  categoryId?: string | null
): MainProductCategory | null {
  const id = String(categoryId || '').trim();
  if (!id) return null;
  const list = categories.length > 0 ? categories : DEFAULT_MAIN_CATEGORIES;
  return (
    list.find((c) => c.categoryId === id) ||
    DEFAULT_MAIN_CATEGORIES.find((c) => c.categoryId === id) ||
    null
  );
}

export function getMainCategoryLabel(
  categories: MainProductCategory[],
  categoryId?: string | null
): string {
  return getMainCategoryById(categories, categoryId)?.categoryName || 'Food & Restaurant';
}

export function getSubcategoryById(
  subcategories: MainSubcategory[],
  subcategoryId?: string | null
): MainSubcategory | null {
  const id = String(subcategoryId || '').trim();
  if (!id) return null;
  const list = subcategories.length > 0 ? subcategories : DEFAULT_SUBCATEGORIES;
  return (
    list.find((s) => s.subcategoryId === id) ||
    DEFAULT_SUBCATEGORIES.find((s) => s.subcategoryId === id) ||
    null
  );
}

export function getSubcategoryLabel(
  subcategories: MainSubcategory[],
  subcategoryId?: string | null
): string {
  return getSubcategoryById(subcategories, subcategoryId)?.subcategoryName || '';
}

export function filterSubcategoriesByParent(
  subcategories: MainSubcategory[],
  parentCategoryId?: string | null,
  options?: { activeOnly?: boolean }
): MainSubcategory[] {
  const parentId = String(parentCategoryId || '').trim();
  if (!parentId) return [];
  const activeOnly = options?.activeOnly ?? true;
  return subcategories
    .filter((s) => s.parentCategoryId === parentId && (!activeOnly || s.isActive))
    .sort((a, b) => a.displayOrder - b.displayOrder || a.subcategoryName.localeCompare(b.subcategoryName));
}

export function validateSellerRegistrationCategories(selectedIds: string[]): string | null {
  const normalized = normalizeCategoryIdArray(selectedIds);
  if (normalized.length === 0) {
    return 'Please select at least one category that applies to your store.';
  }
  return null;
}

export function validateSellerProductCategories(params: {
  mainCategoryId: string;
  subcategoryId?: string;
  mainCategories: MainProductCategory[];
  subcategories: MainSubcategory[];
}): string | null {
  const mainId = String(params.mainCategoryId || '').trim();
  if (!mainId) {
    return 'Please select a Main Product Category for this item.';
  }
  const matchedMain = params.mainCategories.find((c) => c.categoryId === mainId);
  if (!matchedMain || !matchedMain.isActive) {
    return 'Please select an active Main Product Category.';
  }
  const activeSubs = filterSubcategoriesByParent(params.subcategories, mainId, { activeOnly: true });
  if (activeSubs.length > 0) {
    const subId = String(params.subcategoryId || '').trim();
    if (!subId) {
      return `Please select a subcategory under ${matchedMain.categoryName}.`;
    }
    const validSub = activeSubs.some((s) => s.subcategoryId === subId);
    if (!validSub) {
      return `Selected subcategory does not belong to ${matchedMain.categoryName}.`;
    }
  }
  return null;
}

/**
 * Resolves ordered active categories for Customer Homepage & View All Categories,
 * applying optional Admin homepageCategoryOrder overrides while preserving new categories.
 */
export function resolveOrderedActiveCategories(
  categories: MainProductCategory[],
  settings?: HomepageCategoryDisplaySettings | null
): MainProductCategory[] {
  const active = categories
    .filter((c) => c.isActive)
    .sort((a, b) => a.displayOrder - b.displayOrder || a.categoryName.localeCompare(b.categoryName));

  const orderOverrides = settings?.homepageCategoryOrder || [];
  if (orderOverrides.length === 0) return active;

  const rankMap = new Map<string, number>();
  orderOverrides.forEach((id, idx) => rankMap.set(id, idx));

  return [...active].sort((a, b) => {
    const ra = rankMap.get(a.categoryId);
    const rb = rankMap.get(b.categoryId);
    if (ra !== undefined && rb !== undefined) return ra - rb;
    if (ra !== undefined) return -1;
    if (rb !== undefined) return 1;
    return a.displayOrder - b.displayOrder || a.categoryName.localeCompare(b.categoryName);
  });
}

export function resolveHomepageCategories(
  categories: MainProductCategory[],
  settings?: HomepageCategoryDisplaySettings | null
): {
  allActiveOrdered: MainProductCategory[];
  visibleOnHomepage: MainProductCategory[];
  hiddenCount: number;
  shouldShowViewAll: boolean;
} {
  const effectiveSettings = settings || DEFAULT_HOMEPAGE_CATEGORY_SETTINGS;
  const allActiveOrdered = resolveOrderedActiveCategories(categories, effectiveSettings);
  const hiddenSet = new Set(effectiveSettings.hiddenHomepageCategoryIds || []);
  const eligibleHomepage = allActiveOrdered.filter((c) => !hiddenSet.has(c.categoryId));
  const maxCount = Math.max(
    1,
    Math.min(24, Math.floor(Number(effectiveSettings.maxHomepageCategories ?? 8)))
  );
  const visibleOnHomepage = eligibleHomepage.slice(0, maxCount);
  const hiddenCount = Math.max(0, allActiveOrdered.length - visibleOnHomepage.length);
  const shouldShowViewAll =
    effectiveSettings.showViewAllButton !== false && allActiveOrdered.length > 0;

  return {
    allActiveOrdered,
    visibleOnHomepage,
    hiddenCount,
    shouldShowViewAll,
  };
}

/**
 * Strictly returns approved & active stores belonging to `categoryId`.
 * Supports multi-category sellers cleanly without showing suspended/inactive/pending stores.
 */
export function filterStoresByCategory(
  stores: MarketplaceStore[],
  categoryId: string
): MarketplaceStore[] {
  const targetId = String(categoryId || '').trim();
  if (!targetId) return [];
  return stores
    .filter((store) => {
      if (!isEligibleActiveStore(store)) return false;
      const cats = resolveStoreBusinessCategories(store);
      return cats.includes(targetId);
    })
    .sort((a, b) => {
      const aOpen = a.isOpen && !a.temporaryClosure ? 1 : 0;
      const bOpen = b.isOpen && !b.temporaryClosure ? 1 : 0;
      if (aOpen !== bOpen) return bOpen - aOpen;
      if (a.featuredPriority !== b.featuredPriority) return a.featuredPriority - b.featuredPriority;
      return a.name.localeCompare(b.name);
    });
}

/**
 * Strictly filters products by `product.productCategoryId === categoryId` AND approved/active store.
 * Preserves SOLD OUT products (`isAvailable === false`) so SOLD OUT badges remain visible,
 * and NEVER leaks unrelated products from multi-category stores.
 */
export function filterProductsByCategory(
  products: VendorProduct[],
  stores: MarketplaceStore[],
  categoryId: string
): Array<{ product: VendorProduct; store: MarketplaceStore }> {
  const targetId = String(categoryId || '').trim();
  if (!targetId) return [];

  const eligibleStoreById = new Map<string, MarketplaceStore>();
  for (const s of stores) {
    if (isEligibleActiveStore(s)) {
      eligibleStoreById.set(s.storeId, s);
    }
  }

  const matched: Array<{ product: VendorProduct; store: MarketplaceStore }> = [];
  for (const product of products) {
    if (product.isPublished === false || product.isHidden || product.isDeleted) continue;
    if (!product.productCategoryId || product.productCategoryId !== targetId) continue;
    const store = eligibleStoreById.get(product.storeId);
    if (!store) continue;
    matched.push({ product, store });
  }

  return matched.sort((a, b) => {
    const aAvail = a.product.isAvailable ? 1 : 0;
    const bAvail = b.product.isAvailable ? 1 : 0;
    if (aAvail !== bAvail) return bAvail - aAvail;
    if (a.product.isFeatured !== b.product.isFeatured) return a.product.isFeatured ? -1 : 1;
    if (a.product.sortOrder !== b.product.sortOrder) return a.product.sortOrder - b.product.sortOrder;
    return a.product.name.localeCompare(b.product.name);
  });
}

export function filterProductsByCategoryAndSubcategory(
  products: VendorProduct[],
  stores: MarketplaceStore[],
  categoryId: string,
  subcategoryId = 'all'
): Array<{ product: VendorProduct; store: MarketplaceStore }> {
  const base = filterProductsByCategory(products, stores, categoryId);
  const sub = String(subcategoryId || '').trim();
  if (!sub || sub === 'all') return base;
  return base.filter((entry) => entry.product.subcategoryId === sub);
}

export function searchCategoryStoresAndProducts(params: {
  stores: MarketplaceStore[];
  products: Array<{ product: VendorProduct; store: MarketplaceStore }>;
  searchQuery: string;
}): {
  stores: MarketplaceStore[];
  products: Array<{ product: VendorProduct; store: MarketplaceStore }>;
} {
  const q = params.searchQuery.trim().toLowerCase();
  if (!q) {
    return { stores: params.stores, products: params.products };
  }
  const filteredStores = params.stores.filter(
    (s) =>
      s.name.toLowerCase().includes(q) ||
      s.barangay.toLowerCase().includes(q) ||
      s.specialties.toLowerCase().includes(q) ||
      s.description.toLowerCase().includes(q)
  );
  const filteredProducts = params.products.filter(
    ({ product, store }) =>
      product.name.toLowerCase().includes(q) ||
      product.description.toLowerCase().includes(q) ||
      product.category.toLowerCase().includes(q) ||
      store.name.toLowerCase().includes(q)
  );
  return { stores: filteredStores, products: filteredProducts };
}

export function computeCategoryMetrics(
  categories: MainProductCategory[],
  stores: MarketplaceStore[],
  products: VendorProduct[]
): Map<string, { approvedSellerCount: number; productCount: number }> {
  const eligibleStoreIds = new Set<string>();
  const approvedStores = stores.filter((s) => {
    const ok = isEligibleActiveStore(s);
    if (ok) eligibleStoreIds.add(s.storeId);
    return ok;
  });

  const result = new Map<string, { approvedSellerCount: number; productCount: number }>();
  for (const cat of categories) {
    let approvedSellerCount = 0;
    for (const store of approvedStores) {
      if (resolveStoreBusinessCategories(store).includes(cat.categoryId)) {
        approvedSellerCount += 1;
      }
    }
    let productCount = 0;
    for (const prod of products) {
      if (prod.isHidden || prod.isDeleted || prod.isPublished === false) continue;
      if (!eligibleStoreIds.has(prod.storeId)) continue;
      if (prod.productCategoryId === cat.categoryId) {
        productCount += 1;
      }
    }
    result.set(cat.categoryId, { approvedSellerCount, productCount });
  }
  return result;
}

export function computeSubcategoryProductCounts(
  subcategories: MainSubcategory[],
  products: VendorProduct[]
): Map<string, number> {
  const counts = new Map<string, number>();
  for (const sub of subcategories) {
    counts.set(sub.subcategoryId, 0);
  }
  for (const prod of products) {
    if (prod.isDeleted) continue;
    const sid = String(prod.subcategoryId || '').trim();
    if (!sid) continue;
    counts.set(sid, (counts.get(sid) || 0) + 1);
  }
  return counts;
}

export function canDeleteSubcategorySafely(
  subcategoryId: string,
  products: VendorProduct[]
): { safe: boolean; productCount: number } {
  const id = String(subcategoryId || '').trim();
  const productCount = products.filter((p) => !p.isDeleted && p.subcategoryId === id).length;
  return { safe: productCount === 0, productCount };
}

// === Firestore Normalizers & Subscriptions ===

export function normalizeFirestoreMainCategory(
  id: string,
  raw: Record<string, unknown>
): MainProductCategory {
  return {
    categoryId: String(raw.categoryId || id),
    categoryName: sanitizeStr(String(raw.categoryName || 'Category'), 50),
    categoryIcon: sanitizeStr(String(raw.categoryIcon || '🍽️'), 24) || '🍽️',
    isActive: raw.isActive === undefined ? true : Boolean(raw.isActive),
    displayOrder: Math.max(0, Math.min(1000, Math.floor(Number(raw.displayOrder ?? 10)))),
    createdAt: (raw.createdAt as MainProductCategory['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as MainProductCategory['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreMainSubcategory(
  id: string,
  raw: Record<string, unknown>
): MainSubcategory {
  return {
    subcategoryId: String(raw.subcategoryId || id),
    parentCategoryId: sanitizeStr(String(raw.parentCategoryId || ''), 128),
    subcategoryName: sanitizeStr(String(raw.subcategoryName || 'Subcategory'), 60),
    isActive: raw.isActive === undefined ? true : Boolean(raw.isActive),
    displayOrder: Math.max(0, Math.min(1000, Math.floor(Number(raw.displayOrder ?? 10)))),
    createdAt: (raw.createdAt as MainSubcategory['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as MainSubcategory['updatedAt']) ?? null,
  };
}

export function normalizeHomepageCategorySettings(
  raw?: Record<string, unknown> | null
): HomepageCategoryDisplaySettings {
  if (!raw) return { ...DEFAULT_HOMEPAGE_CATEGORY_SETTINGS };
  return {
    settingId: 'homepage_categories',
    maxHomepageCategories: Math.max(
      1,
      Math.min(24, Math.floor(Number(raw.maxHomepageCategories ?? 8)))
    ),
    hiddenHomepageCategoryIds: normalizeCategoryIdArray(raw.hiddenHomepageCategoryIds, 40),
    homepageCategoryOrder: normalizeCategoryIdArray(raw.homepageCategoryOrder, 60),
    showViewAllButton: raw.showViewAllButton === undefined ? true : Boolean(raw.showViewAllButton),
    seeded12DefaultsAtMs: Math.max(0, Math.floor(Number(raw.seeded12DefaultsAtMs ?? 0))),
    updatedByAdminUid: sanitizeStr(String(raw.updatedByAdminUid || ''), 128),
    updatedAt: (raw.updatedAt as HomepageCategoryDisplaySettings['updatedAt']) ?? null,
  };
}

export function normalizeStoreCategoryChangeRequest(
  raw: unknown
): StoreCategoryChangeRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const requestedCategories = normalizeCategoryIdArray(obj.requestedCategories);
  if (requestedCategories.length === 0) return null;
  const rawStatus = String(obj.status || 'PENDING').toUpperCase();
  const status: CategoryApprovalStatus =
    rawStatus === 'APPROVED' || rawStatus === 'REJECTED' ? rawStatus : 'PENDING';
  return {
    requestedCategories,
    reason: sanitizeStr(String(obj.reason || ''), 240),
    status,
    requestedAtMs: Number(obj.requestedAtMs || 0),
    reviewedAtMs:
      typeof obj.reviewedAtMs === 'number' && Number.isFinite(obj.reviewedAtMs)
        ? obj.reviewedAtMs
        : null,
    reviewedByAdminUid: sanitizeStr(String(obj.reviewedByAdminUid || ''), 128),
    rejectionReason: sanitizeStr(String(obj.rejectionReason || ''), 240),
  };
}

let cachedSeeded12Status: boolean | null = null;
async function checkIs12DefaultsSeeded(): Promise<boolean> {
  if (cachedSeeded12Status === true) return true;
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'homepage_categories'));
    const seeded = snap.exists() && Number(snap.data()?.seeded12DefaultsAtMs || 0) > 0;
    cachedSeeded12Status = seeded;
    return seeded;
  } catch {
    return false;
  }
}

function mergeMissingDefaultCategories(existing: MainProductCategory[]): MainProductCategory[] {
  const byId = new Map<string, MainProductCategory>();
  for (const cat of existing) {
    byId.set(cat.categoryId, cat);
  }
  for (const def of DEFAULT_MAIN_CATEGORIES) {
    if (!byId.has(def.categoryId)) {
      byId.set(def.categoryId, { ...def });
    }
  }
  return Array.from(byId.values());
}

function mergeMissingDefaultSubcategories(existing: MainSubcategory[]): MainSubcategory[] {
  const byId = new Map<string, MainSubcategory>();
  for (const sub of existing) {
    byId.set(sub.subcategoryId, sub);
  }
  for (const def of DEFAULT_SUBCATEGORIES) {
    if (!byId.has(def.subcategoryId)) {
      byId.set(def.subcategoryId, { ...def });
    }
  }
  return Array.from(byId.values());
}

export function subscribeToMainCategories(
  onCategories: (categories: MainProductCategory[], hasFirestoreDocs: boolean) => void,
  options?: { activeOnly?: boolean; onError?: (err: unknown) => void }
): Unsubscribe {
  const activeOnly = options?.activeOnly ?? false;
  return onSnapshot(
    query(collection(db, 'marketplaceCategories'), limit(80)),
    async (snap) => {
      if (snap.empty) {
        const defaults = activeOnly
          ? DEFAULT_MAIN_CATEGORIES.filter((c) => c.isActive)
          : [...DEFAULT_MAIN_CATEGORIES];
        onCategories(defaults, false);
        return;
      }
      const firestoreList = snap.docs.map((d) =>
        normalizeFirestoreMainCategory(d.id, d.data() as Record<string, unknown>)
      );
      // If DB still has legacy 4-category setup before Admin has synced all 12 defaults,
      // merge the missing default categories non-destructively in memory so customers & sellers
      // immediately see all 12 official categories. Once seeded in Firestore, Firestore is authoritative.
      const seeded12 = await checkIs12DefaultsSeeded();
      const merged = seeded12 ? firestoreList : mergeMissingDefaultCategories(firestoreList);
      const list = merged
        .filter((c) => (activeOnly ? c.isActive : true))
        .sort(
          (a, b) =>
            a.displayOrder - b.displayOrder || a.categoryName.localeCompare(b.categoryName)
        );
      onCategories(list, true);
    },
    (err) => {
      console.warn('Main categories listener fallback:', err);
      const defaults = activeOnly
        ? DEFAULT_MAIN_CATEGORIES.filter((c) => c.isActive)
        : [...DEFAULT_MAIN_CATEGORIES];
      onCategories(defaults, false);
      options?.onError?.(err);
    }
  );
}

export function subscribeToSubcategories(
  onSubcategories: (subcategories: MainSubcategory[], hasFirestoreDocs: boolean) => void,
  options?: { activeOnly?: boolean; onError?: (err: unknown) => void }
): Unsubscribe {
  const activeOnly = options?.activeOnly ?? false;
  return onSnapshot(
    query(collection(db, 'marketplaceSubcategories'), limit(300)),
    async (snap) => {
      if (snap.empty) {
        const defaults = activeOnly
          ? DEFAULT_SUBCATEGORIES.filter((s) => s.isActive)
          : [...DEFAULT_SUBCATEGORIES];
        onSubcategories(defaults, false);
        return;
      }
      const firestoreList = snap.docs.map((d) =>
        normalizeFirestoreMainSubcategory(d.id, d.data() as Record<string, unknown>)
      );
      const seeded12 = await checkIs12DefaultsSeeded();
      const merged = seeded12 ? firestoreList : mergeMissingDefaultSubcategories(firestoreList);
      const list = merged
        .filter((s) => (activeOnly ? s.isActive : true))
        .sort(
          (a, b) =>
            a.displayOrder - b.displayOrder || a.subcategoryName.localeCompare(b.subcategoryName)
        );
      onSubcategories(list, true);
    },
    (err) => {
      console.warn('Subcategories listener fallback:', err);
      const defaults = activeOnly
        ? DEFAULT_SUBCATEGORIES.filter((s) => s.isActive)
        : [...DEFAULT_SUBCATEGORIES];
      onSubcategories(defaults, false);
      options?.onError?.(err);
    }
  );
}

export function subscribeToHomepageCategorySettings(
  onSettings: (settings: HomepageCategoryDisplaySettings) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'platformSettings', 'homepage_categories'),
    (snap) => {
      if (!snap.exists()) {
        onSettings({ ...DEFAULT_HOMEPAGE_CATEGORY_SETTINGS });
        return;
      }
      const normalized = normalizeHomepageCategorySettings(snap.data() as Record<string, unknown>);
      if (normalized.seeded12DefaultsAtMs > 0) {
        cachedSeeded12Status = true;
      }
      onSettings(normalized);
    },
    (err) => {
      console.warn('Homepage category settings listener note:', err);
      onSettings({ ...DEFAULT_HOMEPAGE_CATEGORY_SETTINGS });
      onError?.(err);
    }
  );
}

// === Admin Category & Subcategory Management Mutations ===

/**
 * Safely seeds any missing default Main Categories (12), missing Default Subcategories (78),
 * and initializes `/platformSettings/homepage_categories` WITHOUT overwriting existing customized docs.
 */
export async function syncMissingDefaultCategoriesAndSubcategories(
  adminUid = auth.currentUser?.uid || ''
): Promise<{ addedCategories: number; addedSubcategories: number; initializedSettings: boolean }> {
  try {
    const [existingCatsSnap, existingSubsSnap, settingsSnap] = await Promise.all([
      getDocs(query(collection(db, 'marketplaceCategories'), limit(200))),
      getDocs(query(collection(db, 'marketplaceSubcategories'), limit(400))),
      getDoc(doc(db, 'platformSettings', 'homepage_categories')),
    ]);

    const existingCatIds = new Set(existingCatsSnap.docs.map((d) => d.id));
    const existingSubIds = new Set(existingSubsSnap.docs.map((d) => d.id));

    const missingCats = DEFAULT_MAIN_CATEGORIES.filter((c) => !existingCatIds.has(c.categoryId));
    const missingSubs = DEFAULT_SUBCATEGORIES.filter((s) => !existingSubIds.has(s.subcategoryId));

    const needsSettingsInit =
      !settingsSnap.exists() || Number(settingsSnap.data()?.seeded12DefaultsAtMs || 0) === 0;

    if (missingCats.length === 0 && missingSubs.length === 0 && !needsSettingsInit) {
      cachedSeeded12Status = true;
      return { addedCategories: 0, addedSubcategories: 0, initializedSettings: false };
    }

    const ops: Array<(batch: ReturnType<typeof writeBatch>) => void> = [];

    for (const cat of missingCats) {
      ops.push((b) =>
        b.set(doc(db, 'marketplaceCategories', cat.categoryId), {
          categoryId: cat.categoryId,
          categoryName: cat.categoryName,
          categoryIcon: cat.categoryIcon,
          isActive: cat.isActive,
          displayOrder: cat.displayOrder,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }

    for (const sub of missingSubs) {
      ops.push((b) =>
        b.set(doc(db, 'marketplaceSubcategories', sub.subcategoryId), {
          subcategoryId: sub.subcategoryId,
          parentCategoryId: sub.parentCategoryId,
          subcategoryName: sub.subcategoryName,
          isActive: sub.isActive,
          displayOrder: sub.displayOrder,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        })
      );
    }

    if (needsSettingsInit) {
      const prev = settingsSnap.exists()
        ? normalizeHomepageCategorySettings(settingsSnap.data() as Record<string, unknown>)
        : DEFAULT_HOMEPAGE_CATEGORY_SETTINGS;
      ops.push((b) =>
        b.set(doc(db, 'platformSettings', 'homepage_categories'), {
          settingId: 'homepage_categories',
          maxHomepageCategories: prev.maxHomepageCategories || 8,
          hiddenHomepageCategoryIds: prev.hiddenHomepageCategoryIds || [],
          homepageCategoryOrder: prev.homepageCategoryOrder || [],
          showViewAllButton: prev.showViewAllButton !== false,
          seeded12DefaultsAtMs: Date.now(),
          updatedByAdminUid: adminUid || auth.currentUser?.uid || 'system',
          ...(settingsSnap.exists() && settingsSnap.data()?.createdAt
            ? {}
            : { createdAt: serverTimestamp() }),
          updatedAt: serverTimestamp(),
        }, { merge: true })
      );
    }

    for (let i = 0; i < ops.length; i += 400) {
      const chunk = ops.slice(i, i + 400);
      const batch = writeBatch(db);
      for (const apply of chunk) apply(batch);
      await batch.commit();
    }

    cachedSeeded12Status = true;
    return {
      addedCategories: missingCats.length,
      addedSubcategories: missingSubs.length,
      initializedSettings: needsSettingsInit,
    };
  } catch (error) {
    console.warn('Sync missing default categories/subcategories note:', error);
    return { addedCategories: 0, addedSubcategories: 0, initializedSettings: false };
  }
}

export async function seedDefaultMainCategoriesIfNeeded(): Promise<boolean> {
  const res = await syncMissingDefaultCategoriesAndSubcategories();
  return res.addedCategories > 0 || res.addedSubcategories > 0 || res.initializedSettings;
}

export async function adminSaveMainCategory(params: {
  existingCategoryId?: string;
  categoryName: string;
  categoryIcon: string;
  isActive: boolean;
  displayOrder: number;
}): Promise<string> {
  const cleanName = sanitizeStr(params.categoryName, 50);
  const cleanIcon = sanitizeStr(params.categoryIcon || '🍽️', 24) || '🍽️';
  if (cleanName.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const categoryId =
    params.existingCategoryId ||
    `cat_${slug || 'category'}_${Date.now().toString(36).slice(-4)}`.slice(0, 64);
  const displayOrder = Math.max(0, Math.min(1000, Math.floor(Number(params.displayOrder || 1))));
  const path = `marketplaceCategories/${categoryId}`;

  try {
    if (params.existingCategoryId) {
      await updateDoc(doc(db, 'marketplaceCategories', categoryId), {
        categoryName: cleanName,
        categoryIcon: cleanIcon,
        isActive: Boolean(params.isActive),
        displayOrder,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'marketplaceCategories', categoryId), {
        categoryId,
        categoryName: cleanName,
        categoryIcon: cleanIcon,
        isActive: Boolean(params.isActive),
        displayOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return categoryId;
  } catch (error) {
    handleFirestoreError(
      error,
      params.existingCategoryId ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

export async function adminReorderMainCategories(orderedCategoryIds: string[]): Promise<void> {
  if (orderedCategoryIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    orderedCategoryIds.forEach((categoryId, index) => {
      batch.update(doc(db, 'marketplaceCategories', categoryId), {
        displayOrder: index + 1,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'marketplaceCategories');
  }
}

export async function adminToggleMainCategoryActive(
  categoryId: string,
  isActive: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'marketplaceCategories', categoryId), {
      isActive: Boolean(isActive),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `marketplaceCategories/${categoryId}`);
  }
}

export async function adminDeleteMainCategory(categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'marketplaceCategories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketplaceCategories/${categoryId}`);
  }
}

export async function adminSaveSubcategory(params: {
  existingSubcategoryId?: string;
  parentCategoryId: string;
  subcategoryName: string;
  isActive: boolean;
  displayOrder: number;
}): Promise<string> {
  const parentId = sanitizeStr(params.parentCategoryId, 128);
  const cleanName = sanitizeStr(params.subcategoryName, 60);
  if (!parentId) {
    throw new Error('Please choose a parent Main Category for this subcategory.');
  }
  if (cleanName.length < 2) {
    throw new Error('Subcategory name must be at least 2 characters.');
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const subcategoryId =
    params.existingSubcategoryId ||
    `sub_${slug || 'item'}_${Date.now().toString(36).slice(-4)}`.slice(0, 80);
  const displayOrder = Math.max(0, Math.min(1000, Math.floor(Number(params.displayOrder || 1))));
  const path = `marketplaceSubcategories/${subcategoryId}`;

  try {
    if (params.existingSubcategoryId) {
      await updateDoc(doc(db, 'marketplaceSubcategories', subcategoryId), {
        parentCategoryId: parentId,
        subcategoryName: cleanName,
        isActive: Boolean(params.isActive),
        displayOrder,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'marketplaceSubcategories', subcategoryId), {
        subcategoryId,
        parentCategoryId: parentId,
        subcategoryName: cleanName,
        isActive: Boolean(params.isActive),
        displayOrder,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return subcategoryId;
  } catch (error) {
    handleFirestoreError(
      error,
      params.existingSubcategoryId ? OperationType.UPDATE : OperationType.CREATE,
      path
    );
  }
}

export async function adminToggleSubcategoryActive(
  subcategoryId: string,
  isActive: boolean
): Promise<void> {
  try {
    await updateDoc(doc(db, 'marketplaceSubcategories', subcategoryId), {
      isActive: Boolean(isActive),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `marketplaceSubcategories/${subcategoryId}`);
  }
}

export async function adminReorderSubcategories(orderedSubcategoryIds: string[]): Promise<void> {
  if (orderedSubcategoryIds.length === 0) return;
  try {
    const batch = writeBatch(db);
    orderedSubcategoryIds.forEach((subcategoryId, index) => {
      batch.update(doc(db, 'marketplaceSubcategories', subcategoryId), {
        displayOrder: index + 1,
        updatedAt: serverTimestamp(),
      });
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'marketplaceSubcategories');
  }
}

export async function adminDeleteSubcategory(
  subcategoryId: string,
  products: VendorProduct[]
): Promise<void> {
  const check = canDeleteSubcategorySafely(subcategoryId, products);
  if (!check.safe) {
    throw new Error(
      `Cannot delete this subcategory while ${check.productCount} active product${check.productCount === 1 ? ' uses' : 's use'} it. Reassign those products or Disable the subcategory instead.`
    );
  }
  try {
    await deleteDoc(doc(db, 'marketplaceSubcategories', subcategoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `marketplaceSubcategories/${subcategoryId}`);
  }
}

export async function adminSaveHomepageCategorySettings(params: {
  adminUid: string;
  maxHomepageCategories: number;
  hiddenHomepageCategoryIds: string[];
  homepageCategoryOrder: string[];
  showViewAllButton: boolean;
  seeded12DefaultsAtMs?: number;
}): Promise<void> {
  const maxHomepageCategories = Math.max(
    1,
    Math.min(24, Math.floor(Number(params.maxHomepageCategories || 8)))
  );
  const hiddenHomepageCategoryIds = normalizeCategoryIdArray(params.hiddenHomepageCategoryIds, 40);
  const homepageCategoryOrder = normalizeCategoryIdArray(params.homepageCategoryOrder, 60);

  try {
    const existing = await getDoc(doc(db, 'platformSettings', 'homepage_categories'));
    const existingSeededMs = existing.exists()
      ? Number(existing.data()?.seeded12DefaultsAtMs || 0)
      : 0;
    await setDoc(
      doc(db, 'platformSettings', 'homepage_categories'),
      {
        settingId: 'homepage_categories',
        maxHomepageCategories,
        hiddenHomepageCategoryIds,
        homepageCategoryOrder,
        showViewAllButton: Boolean(params.showViewAllButton),
        seeded12DefaultsAtMs: params.seeded12DefaultsAtMs || existingSeededMs || Date.now(),
        updatedByAdminUid: params.adminUid,
        ...(existing.exists() && existing.data()?.createdAt ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      },
      { merge: true }
    );
    cachedSeeded12Status = true;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'platformSettings/homepage_categories');
  }
}

export async function adminAssignProductMainAndSubcategory(params: {
  productId: string;
  productCategoryId: string;
  subcategoryId: string;
}): Promise<void> {
  const productCategoryId = sanitizeStr(params.productCategoryId, 128);
  const subcategoryId = sanitizeStr(params.subcategoryId || '', 128);
  if (!productCategoryId) {
    throw new Error('Please choose a Main Category for this product.');
  }
  try {
    await updateDoc(doc(db, 'products', params.productId), {
      productCategoryId,
      subcategoryId,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${params.productId}`);
  }
}

export async function adminBackfillLegacyProductCategories(
  products: VendorProduct[],
  stores: MarketplaceStore[]
): Promise<number> {
  const storeById = new Map<string, MarketplaceStore>();
  for (const s of stores) storeById.set(s.storeId, s);

  const missing = products.filter((p) => !p.productCategoryId && !p.isDeleted);
  if (missing.length === 0) return 0;

  let updatedCount = 0;
  for (let i = 0; i < missing.length; i += 400) {
    const chunk = missing.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const prod of chunk) {
      const store = storeById.get(prod.storeId);
      const primaryCatId = store
        ? resolveStoreBusinessCategories(store)[0] || MAIN_CATEGORY_IDS.FOOD_RESTAURANT
        : inferMainCategoryIdFromLegacyCategory(prod.category);
      batch.update(doc(db, 'products', prod.id), {
        productCategoryId: primaryCatId,
        updatedAt: serverTimestamp(),
      });
      updatedCount += 1;
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, 'products');
    }
  }
  return updatedCount;
}

// === Seller Category Request & Admin Approval Workflow ===

export async function sellerRequestCategoryChange(params: {
  store: MarketplaceStore;
  requestedCategories: string[];
  reason: string;
}): Promise<void> {
  const { store } = params;
  const cleanRequested = normalizeCategoryIdArray(params.requestedCategories);
  if (cleanRequested.length === 0) {
    throw new Error('Please select at least one business category for your request.');
  }
  const current = resolveStoreBusinessCategories(store);
  const sameSet =
    cleanRequested.length === current.length &&
    cleanRequested.every((id) => current.includes(id));
  if (sameSet) {
    throw new Error('Selected categories match your currently approved categories.');
  }

  const cleanReason = sanitizeStr(params.reason || 'Store catalog expansion request.', 240);
  const pendingCategoryRequest: StoreCategoryChangeRequest = {
    requestedCategories: cleanRequested,
    reason: cleanReason,
    status: 'PENDING',
    requestedAtMs: Date.now(),
    reviewedAtMs: null,
    reviewedByAdminUid: '',
    rejectionReason: '',
  };

  try {
    await updateDoc(doc(db, 'stores', store.storeId), {
      pendingCategoryRequest,
      categoryApprovalStatus: 'PENDING',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }

  const notifId = generateSafeId('adm_catreq');
  try {
    await setDoc(doc(db, 'admin_notifications', notifId), {
      notificationId: notifId,
      dedupeKey: `cat_req_${store.storeId}_${pendingCategoryRequest.requestedAtMs}`,
      category: 'store_registration',
      title: `Category Change Request: ${store.name}`,
      message: `${store.name} requested updated business categories (${cleanRequested.length} selected). Review in Store Management.`,
      customerName: store.ownerName || store.name,
      customerId: store.ownerUid,
      orderId: '',
      orderNumber: '',
      riderName: '',
      previousStatus: '',
      newStatus: 'PENDING',
      totalAmount: 0,
      storeId: store.storeId,
      storeName: store.name,
      sellerName: store.ownerName || '',
      sellerUid: store.ownerUid,
      applicationId: '',
      requestId: '',
      referenceNumber: '',
      conversationId: '',
      paymentMethod: '',
      messagePreview: cleanReason.slice(0, 120),
      recordStatus: 'PENDING',
      eventTimestampMs: Date.now(),
      actionTarget: 'store_registration',
      isRead: false,
      source: 'client_sync',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Admin notification for category request skipped:', err);
  }
}

export async function adminUpdateStoreBusinessCategories(params: {
  store: MarketplaceStore;
  businessCategories: string[];
  application?: StoreApplication | null;
  categories?: MainProductCategory[];
}): Promise<void> {
  const cleanCategories = normalizeCategoryIdArray(params.businessCategories);
  if (cleanCategories.length === 0) {
    throw new Error('A store must belong to at least one business category.');
  }
  const primaryName = getMainCategoryLabel(
    params.categories || DEFAULT_MAIN_CATEGORIES,
    cleanCategories[0]
  );

  const batch = writeBatch(db);
  batch.update(doc(db, 'stores', params.store.storeId), {
    businessCategories: cleanCategories,
    category: primaryName,
    categoryApprovalStatus: params.store.approvalStatus === 'APPROVED' ? 'APPROVED' : 'PENDING',
    updatedAt: serverTimestamp(),
  });
  if (params.application) {
    batch.update(doc(db, 'storeApplications', params.application.applicationId), {
      businessCategories: cleanCategories,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${params.store.storeId}`);
  }
}

export async function adminReviewCategoryChangeRequest(params: {
  store: MarketplaceStore;
  approve: boolean;
  adminUid: string;
  rejectionReason?: string;
  categories?: MainProductCategory[];
}): Promise<void> {
  const req = params.store.pendingCategoryRequest;
  if (!req || req.status !== 'PENDING') {
    throw new Error('No pending category change request found for this store.');
  }

  const cleanReject = sanitizeStr(params.rejectionReason || '', 240);
  if (!params.approve && cleanReject.length < 3) {
    throw new Error('Please provide a reason for rejecting this category change request.');
  }

  const requestedCategories = normalizeCategoryIdArray(req.requestedCategories);
  const nextRequestState: StoreCategoryChangeRequest = {
    ...req,
    status: params.approve ? 'APPROVED' : 'REJECTED',
    reviewedAtMs: Date.now(),
    reviewedByAdminUid: params.adminUid,
    rejectionReason: params.approve ? '' : cleanReject,
  };

  const primaryName = getMainCategoryLabel(
    params.categories || DEFAULT_MAIN_CATEGORIES,
    requestedCategories[0]
  );

  const updatePayload: Record<string, unknown> = {
    pendingCategoryRequest: nextRequestState,
    categoryApprovalStatus: params.approve ? 'APPROVED' : 'REJECTED',
    updatedAt: serverTimestamp(),
  };

  if (params.approve && requestedCategories.length > 0) {
    updatePayload.businessCategories = requestedCategories;
    updatePayload.category = primaryName;
  }

  try {
    await updateDoc(doc(db, 'stores', params.store.storeId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${params.store.storeId}`);
  }

  const names = requestedCategories
    .map((id) => getMainCategoryLabel(params.categories || DEFAULT_MAIN_CATEGORIES, id))
    .join(', ');

  await createSellerNotification({
    recipientUid: params.store.ownerUid,
    storeId: params.store.storeId,
    storeName: params.store.name,
    type: 'store_status',
    title: params.approve
      ? 'Store Business Categories Approved'
      : 'Store Category Request Declined',
    message: params.approve
      ? `Your requested categories (${names}) are now live for "${params.store.name}".`
      : `Your category update request for "${params.store.name}" was declined. Note: ${cleanReject}`,
    actionTarget: 'seller',
  });
}
