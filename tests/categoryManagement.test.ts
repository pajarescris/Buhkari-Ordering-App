import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_HOMEPAGE_CATEGORY_SETTINGS,
  DEFAULT_MAIN_CATEGORIES,
  DEFAULT_SUBCATEGORIES,
  MAIN_CATEGORY_IDS,
  canDeleteSubcategorySafely,
  computeCategoryMetrics,
  computeSubcategoryProductCounts,
  filterProductsByCategory,
  filterProductsByCategoryAndSubcategory,
  filterStoresByCategory,
  filterSubcategoriesByParent,
  getSubcategoryLabel,
  inferMainCategoryIdFromLegacyCategory,
  resolveHomepageCategories,
  resolveStoreBusinessCategories,
  searchCategoryStoresAndProducts,
  validateSellerProductCategories,
  validateSellerRegistrationCategories,
} from '../src/lib/marketplaceCategories';
import type { MarketplaceStore, VendorProduct } from '../src/types';

function makeStore(overrides: Partial<MarketplaceStore> = {}): MarketplaceStore {
  return {
    storeId: 'store_default',
    ownerUid: 'seller_uid_1',
    ownerName: 'Juan Dela Cruz',
    ownerPhone: '09171234567',
    ownerEmail: 'seller@bailenfoodhub.ph',
    name: 'Bailen Grill & Butcher',
    description: 'Fresh grilled meals and meats in Bailen',
    category: 'Food & Restaurant',
    businessCategories: [MAIN_CATEGORY_IDS.FOOD_RESTAURANT],
    categoryApprovalStatus: 'APPROVED',
    pendingCategoryRequest: null,
    province: 'Cavite',
    city: 'General Emilio Aguinaldo (Bailen)',
    barangay: 'Poblacion I',
    streetAddress: '123 Rizal St.',
    completeAddress: '123 Rizal St., Brgy. Poblacion I, Bailen, Cavite',
    latitude: 14.1862,
    longitude: 120.7995,
    mapAddress: 'Poblacion I, Bailen, Cavite',
    logoUrl: 'https://example.com/logo.jpg',
    coverPhotoUrl: 'https://example.com/cover.jpg',
    businessPermitUrl: '',
    operatingHours: '8:00 AM - 8:00 PM',
    specialties: 'Grilled meats and rice meals',
    approvalStatus: 'APPROVED',
    isActive: true,
    isOpen: true,
    temporaryClosure: false,
    temporaryClosureReason: '',
    isFeatured: false,
    featuredActive: false,
    featuredPriority: 100,
    ratingAverage: 4.8,
    ratingCount: 12,
    termsAccepted: true,
    acceptedTermsVersion: '1.0',
    acceptedTermsVersionId: 'terms_v1',
    acceptedTermsAt: null,
    strikeCount: 0,
    activeSuspensionUntilMs: null,
    suspensionReason: '',
    approvedAt: null,
    approvedByAdminUid: 'admin_1',
    rejectionReason: '',
    additionalDocsNote: '',
    tutorialCompleted: true,
    tutorialCompletedAt: null,
    tutorialLastStep: 9,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

function makeProduct(overrides: Partial<VendorProduct> = {}): VendorProduct {
  return {
    id: 'prod_1',
    storeId: 'store_default',
    storeName: 'Bailen Grill & Butcher',
    ownerUid: 'seller_uid_1',
    name: 'Chicken Bukhari',
    description: 'Roasted spiced chicken with rice',
    price: 165,
    category: 'Bukhari',
    categoryId: 'cat_bukhari',
    productCategoryId: MAIN_CATEGORY_IDS.FOOD_RESTAURANT,
    subcategoryId: 'sub_food_filipino_food',
    servingSize: 'Good for 1',
    imageUrl: 'https://example.com/food.jpg',
    isAvailable: true,
    isFeatured: false,
    isPublished: true,
    sortOrder: 10,
    createdAt: null,
    updatedAt: null,
    ...overrides,
  };
}

test('DEFAULT_MAIN_CATEGORIES provides all 12 official Shop by Category items in order', () => {
  assert.equal(DEFAULT_MAIN_CATEGORIES.length, 12);
  assert.deepEqual(
    DEFAULT_MAIN_CATEGORIES.map((c) => [c.categoryId, c.categoryName, c.categoryIcon, c.displayOrder]),
    [
      [MAIN_CATEGORY_IDS.FOOD_RESTAURANT, 'Food & Restaurant', '🍔', 1],
      [MAIN_CATEGORY_IDS.FISH_SEAFOOD, 'Fish & Seafood', '🐟', 2],
      [MAIN_CATEGORY_IDS.GROCERY, 'Grocery', '🛒', 3],
      [MAIN_CATEGORY_IDS.MEAT_PRODUCTS, 'Meat Products', '🥩', 4],
      [MAIN_CATEGORY_IDS.FRUITS_VEGETABLES, 'Fruits & Vegetables', '🥬', 5],
      [MAIN_CATEGORY_IDS.BAKERY, 'Bakery', '🍞', 6],
      [MAIN_CATEGORY_IDS.DRINKS, 'Drinks', '🥤', 7],
      [MAIN_CATEGORY_IDS.SNACKS, 'Snacks', '🍿', 8],
      [MAIN_CATEGORY_IDS.CAKES_DESSERTS, 'Cakes & Desserts', '🍰', 9],
      [MAIN_CATEGORY_IDS.RICE_GRAINS, 'Rice & Grains', '🌾', 10],
      [MAIN_CATEGORY_IDS.FROZEN_PRODUCTS, 'Frozen Products', '🧊', 11],
      [MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS, 'Household Essentials', '🧹', 12],
    ]
  );
  assert.ok(DEFAULT_MAIN_CATEGORIES.every((c) => c.isActive));
});

test('DEFAULT_SUBCATEGORIES provides all 78 official subcategories mapped across the 12 main categories', () => {
  assert.equal(DEFAULT_SUBCATEGORIES.length, 78);

  const uniqueSubIds = new Set(DEFAULT_SUBCATEGORIES.map((s) => s.subcategoryId));
  assert.equal(uniqueSubIds.size, 78);

  const mainIds = new Set(DEFAULT_MAIN_CATEGORIES.map((c) => c.categoryId));
  assert.ok(DEFAULT_SUBCATEGORIES.every((s) => mainIds.has(s.parentCategoryId) && s.isActive));

  const expectedCounts: Record<string, number> = {
    [MAIN_CATEGORY_IDS.FOOD_RESTAURANT]: 9,
    [MAIN_CATEGORY_IDS.FISH_SEAFOOD]: 6,
    [MAIN_CATEGORY_IDS.GROCERY]: 8,
    [MAIN_CATEGORY_IDS.MEAT_PRODUCTS]: 6,
    [MAIN_CATEGORY_IDS.FRUITS_VEGETABLES]: 5,
    [MAIN_CATEGORY_IDS.BAKERY]: 6,
    [MAIN_CATEGORY_IDS.DRINKS]: 7,
    [MAIN_CATEGORY_IDS.SNACKS]: 6,
    [MAIN_CATEGORY_IDS.CAKES_DESSERTS]: 7,
    [MAIN_CATEGORY_IDS.RICE_GRAINS]: 6,
    [MAIN_CATEGORY_IDS.FROZEN_PRODUCTS]: 6,
    [MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS]: 6,
  };

  for (const [parentId, count] of Object.entries(expectedCounts)) {
    const subs = filterSubcategoriesByParent(DEFAULT_SUBCATEGORIES, parentId);
    assert.equal(subs.length, count, `Expected ${count} subcategories under ${parentId}`);
  }
});

test('resolveHomepageCategories displays 8 homepage categories by default and supports Admin order/visibility overrides', () => {
  const defaultResolved = resolveHomepageCategories(
    DEFAULT_MAIN_CATEGORIES,
    DEFAULT_HOMEPAGE_CATEGORY_SETTINGS
  );
  assert.equal(defaultResolved.allActiveOrdered.length, 12);
  assert.equal(defaultResolved.visibleOnHomepage.length, 8);
  assert.equal(defaultResolved.hiddenCount, 4);
  assert.equal(defaultResolved.shouldShowViewAll, true);

  const customResolved = resolveHomepageCategories(DEFAULT_MAIN_CATEGORIES, {
    ...DEFAULT_HOMEPAGE_CATEGORY_SETTINGS,
    maxHomepageCategories: 4,
    hiddenHomepageCategoryIds: [MAIN_CATEGORY_IDS.FOOD_RESTAURANT],
    homepageCategoryOrder: [MAIN_CATEGORY_IDS.BAKERY, MAIN_CATEGORY_IDS.DRINKS],
    showViewAllButton: true,
  });
  assert.equal(customResolved.visibleOnHomepage.length, 4);
  assert.equal(customResolved.visibleOnHomepage[0].categoryId, MAIN_CATEGORY_IDS.BAKERY);
  assert.equal(customResolved.visibleOnHomepage[1].categoryId, MAIN_CATEGORY_IDS.DRINKS);
  assert.ok(
    customResolved.visibleOnHomepage.every(
      (c) => c.categoryId !== MAIN_CATEGORY_IDS.FOOD_RESTAURANT
    )
  );
});

test('Seller registration & Seller product category+subcategory validation enforce hierarchical integrity', () => {
  assert.ok(validateSellerRegistrationCategories([]) !== null);
  assert.ok(validateSellerRegistrationCategories(['']) !== null);
  assert.equal(validateSellerRegistrationCategories([MAIN_CATEGORY_IDS.GROCERY]), null);
  assert.equal(
    validateSellerRegistrationCategories([
      MAIN_CATEGORY_IDS.FOOD_RESTAURANT,
      MAIN_CATEGORY_IDS.BAKERY,
      MAIN_CATEGORY_IDS.DRINKS,
    ]),
    null
  );

  const bakerySubs = filterSubcategoriesByParent(
    DEFAULT_SUBCATEGORIES,
    MAIN_CATEGORY_IDS.BAKERY
  );
  assert.ok(
    validateSellerProductCategories({
      mainCategoryId: '',
      subcategoryId: '',
      mainCategories: DEFAULT_MAIN_CATEGORIES,
      subcategories: bakerySubs,
    }) !== null
  );
  assert.ok(
    validateSellerProductCategories({
      mainCategoryId: MAIN_CATEGORY_IDS.BAKERY,
      subcategoryId: '',
      mainCategories: DEFAULT_MAIN_CATEGORIES,
      subcategories: bakerySubs,
    }) !== null
  );
  // Cross-category subcategory mismatch must fail validation
  assert.ok(
    validateSellerProductCategories({
      mainCategoryId: MAIN_CATEGORY_IDS.BAKERY,
      subcategoryId: 'sub_drinks_milk_tea',
      mainCategories: DEFAULT_MAIN_CATEGORIES,
      subcategories: bakerySubs,
    }) !== null
  );
  assert.equal(
    validateSellerProductCategories({
      mainCategoryId: MAIN_CATEGORY_IDS.BAKERY,
      subcategoryId: bakerySubs[0].subcategoryId,
      mainCategories: DEFAULT_MAIN_CATEGORIES,
      subcategories: bakerySubs,
    }),
    null
  );
});

test('Multi-category approved active stores appear in every assigned category while unapproved/inactive stores stay hidden', () => {
  const multiStore = makeStore({
    storeId: 'store_multi',
    name: 'Bailen Combo Store',
    businessCategories: [MAIN_CATEGORY_IDS.FOOD_RESTAURANT, MAIN_CATEGORY_IDS.MEAT_PRODUCTS],
  });
  const pendingStore = makeStore({
    storeId: 'store_pending',
    approvalStatus: 'PENDING',
    businessCategories: [MAIN_CATEGORY_IDS.FOOD_RESTAURANT],
  });
  const suspendedStore = makeStore({
    storeId: 'store_suspended',
    approvalStatus: 'SUSPENDED',
    businessCategories: [MAIN_CATEGORY_IDS.MEAT_PRODUCTS],
  });
  const inactiveStore = makeStore({
    storeId: 'store_inactive',
    isActive: false,
    businessCategories: [MAIN_CATEGORY_IDS.FISH_SEAFOOD],
  });
  const stores = [multiStore, pendingStore, suspendedStore, inactiveStore];

  const foodStores = filterStoresByCategory(stores, MAIN_CATEGORY_IDS.FOOD_RESTAURANT);
  assert.deepEqual(foodStores.map((s) => s.storeId), ['store_multi']);

  const meatStores = filterStoresByCategory(stores, MAIN_CATEGORY_IDS.MEAT_PRODUCTS);
  assert.deepEqual(meatStores.map((s) => s.storeId), ['store_multi']);

  const seafoodStores = filterStoresByCategory(stores, MAIN_CATEGORY_IDS.FISH_SEAFOOD);
  assert.deepEqual(seafoodStores, []);
});

test('Category & Subcategory filtering isolates products cleanly and preserves SOLD OUT badges', () => {
  const bakeryStore = makeStore({
    storeId: 'store_bakery',
    businessCategories: [MAIN_CATEGORY_IDS.BAKERY, MAIN_CATEGORY_IDS.DRINKS],
  });

  const pandesalSubId = filterSubcategoriesByParent(
    DEFAULT_SUBCATEGORIES,
    MAIN_CATEGORY_IDS.BAKERY
  )[0].subcategoryId;
  const breadSubId = filterSubcategoriesByParent(
    DEFAULT_SUBCATEGORIES,
    MAIN_CATEGORY_IDS.BAKERY
  )[1].subcategoryId;

  const pandesalProd = makeProduct({
    id: 'p_pandesal',
    storeId: 'store_bakery',
    name: 'Hot Pandesal Pack',
    productCategoryId: MAIN_CATEGORY_IDS.BAKERY,
    subcategoryId: pandesalSubId,
  });
  const ensaymadaSoldOut = makeProduct({
    id: 'p_bread_soldout',
    storeId: 'store_bakery',
    name: 'Brioche Loaf',
    productCategoryId: MAIN_CATEGORY_IDS.BAKERY,
    subcategoryId: breadSubId,
    isAvailable: false,
  });
  const coffeeProd = makeProduct({
    id: 'p_coffee',
    storeId: 'store_bakery',
    name: 'Iced Barako Coffee',
    productCategoryId: MAIN_CATEGORY_IDS.DRINKS,
    subcategoryId: filterSubcategoriesByParent(DEFAULT_SUBCATEGORIES, MAIN_CATEGORY_IDS.DRINKS)[1]
      .subcategoryId,
  });

  const stores = [bakeryStore];
  const products = [pandesalProd, ensaymadaSoldOut, coffeeProd];

  const allBakery = filterProductsByCategoryAndSubcategory(
    products,
    stores,
    MAIN_CATEGORY_IDS.BAKERY,
    'all'
  );
  assert.deepEqual(allBakery.map((x) => x.product.id), ['p_pandesal', 'p_bread_soldout']);

  const onlyBread = filterProductsByCategoryAndSubcategory(
    products,
    stores,
    MAIN_CATEGORY_IDS.BAKERY,
    breadSubId
  );
  assert.deepEqual(onlyBread.map((x) => x.product.id), ['p_bread_soldout']);
  assert.equal(onlyBread[0].product.isAvailable, false);
  assert.equal(getSubcategoryLabel(DEFAULT_SUBCATEGORIES, breadSubId), 'Bread');
});

test('Safe subcategory deletion prevents deleting subcategories assigned to active products', () => {
  const subUsed = DEFAULT_SUBCATEGORIES[0].subcategoryId;
  const subUnused = DEFAULT_SUBCATEGORIES[1].subcategoryId;
  const products = [
    makeProduct({ id: 'p_active', subcategoryId: subUsed, isDeleted: false }),
    makeProduct({ id: 'p_deleted', subcategoryId: subUnused, isDeleted: true }),
  ];

  const counts = computeSubcategoryProductCounts(DEFAULT_SUBCATEGORIES, products);
  assert.equal(counts.get(subUsed), 1);
  assert.equal(counts.get(subUnused) || 0, 0);

  assert.deepEqual(canDeleteSubcategorySafely(subUsed, products), {
    safe: false,
    productCount: 1,
  });
  assert.deepEqual(canDeleteSubcategorySafely(subUnused, products), {
    safe: true,
    productCount: 0,
  });
});

test('Scoped search inside a category matches stores and products without leaking other categories', () => {
  const storeA = makeStore({
    storeId: 'store_fish',
    name: 'Aling Nena Seafood',
    barangay: 'Kaymisas',
    specialties: 'Fresh Bangus and Tilapia',
    businessCategories: [MAIN_CATEGORY_IDS.FISH_SEAFOOD],
  });
  const prodFish = makeProduct({
    id: 'p_bangus',
    storeId: 'store_fish',
    name: 'Boneless Bangus',
    description: 'Fresh milkfish marinated',
    productCategoryId: MAIN_CATEGORY_IDS.FISH_SEAFOOD,
  });
  const prodMeat = makeProduct({
    id: 'p_pork',
    storeId: 'store_fish',
    name: 'Pork Chop',
    productCategoryId: MAIN_CATEGORY_IDS.MEAT_PRODUCTS,
  });

  const catStores = filterStoresByCategory([storeA], MAIN_CATEGORY_IDS.FISH_SEAFOOD);
  const catProds = filterProductsByCategory([prodFish, prodMeat], [storeA], MAIN_CATEGORY_IDS.FISH_SEAFOOD);
  const searched = searchCategoryStoresAndProducts({
    stores: catStores,
    products: catProds,
    searchQuery: 'bangus',
  });
  assert.equal(searched.stores.length, 1);
  assert.deepEqual(searched.products.map((x) => x.product.id), ['p_bangus']);
});

test('Admin category metrics accurately compute approved sellers and products counts', () => {
  const stores = [
    makeStore({
      storeId: 's1',
      businessCategories: [MAIN_CATEGORY_IDS.FOOD_RESTAURANT, MAIN_CATEGORY_IDS.GROCERY],
    }),
    makeStore({
      storeId: 's2',
      businessCategories: [MAIN_CATEGORY_IDS.GROCERY],
    }),
    makeStore({
      storeId: 's3',
      approvalStatus: 'PENDING',
      businessCategories: [MAIN_CATEGORY_IDS.GROCERY],
    }),
  ];
  const products = [
    makeProduct({ id: 'p1', storeId: 's1', productCategoryId: MAIN_CATEGORY_IDS.FOOD_RESTAURANT }),
    makeProduct({ id: 'p2', storeId: 's1', productCategoryId: MAIN_CATEGORY_IDS.GROCERY }),
    makeProduct({ id: 'p3', storeId: 's2', productCategoryId: MAIN_CATEGORY_IDS.GROCERY }),
    makeProduct({ id: 'p4', storeId: 's3', productCategoryId: MAIN_CATEGORY_IDS.GROCERY }),
  ];

  const metrics = computeCategoryMetrics(DEFAULT_MAIN_CATEGORIES, stores, products);
  assert.deepEqual(metrics.get(MAIN_CATEGORY_IDS.FOOD_RESTAURANT), {
    approvedSellerCount: 1,
    productCount: 1,
  });
  assert.deepEqual(metrics.get(MAIN_CATEGORY_IDS.GROCERY), {
    approvedSellerCount: 2,
    productCount: 2,
  });
  assert.deepEqual(metrics.get(MAIN_CATEGORY_IDS.BAKERY), {
    approvedSellerCount: 0,
    productCount: 0,
  });
});

test('Legacy category fallback inference maps legacy store categories cleanly across expanded genres', () => {
  assert.equal(inferMainCategoryIdFromLegacyCategory('Fish & Seafood'), MAIN_CATEGORY_IDS.FISH_SEAFOOD);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Sari-Sari & Grocery'), MAIN_CATEGORY_IDS.GROCERY);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Fresh Pork & Beef Meat Shop'), MAIN_CATEGORY_IDS.MEAT_PRODUCTS);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Fresh Fruits & Gulay'), MAIN_CATEGORY_IDS.FRUITS_VEGETABLES);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Pandesal Bakery'), MAIN_CATEGORY_IDS.BAKERY);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Milk Tea & Iced Coffee'), MAIN_CATEGORY_IDS.DRINKS);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Birthday Cakes & Pastries'), MAIN_CATEGORY_IDS.CAKES_DESSERTS);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Dinorado Rice & Grains'), MAIN_CATEGORY_IDS.RICE_GRAINS);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Frozen Tocino & Hotdogs'), MAIN_CATEGORY_IDS.FROZEN_PRODUCTS);
  assert.equal(inferMainCategoryIdFromLegacyCategory('Laundry & Cleaning Essentials'), MAIN_CATEGORY_IDS.HOUSEHOLD_ESSENTIALS);
  assert.deepEqual(
    resolveStoreBusinessCategories({ businessCategories: [], category: 'Grocery Mart' }),
    [MAIN_CATEGORY_IDS.GROCERY]
  );
});

test('firestore.rules enforces Main Category, Subcategory, Homepage settings, and product subcategoryId permissions', () => {
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const rules = fs.readFileSync(rulesPath, 'utf8');

  assert.match(rules, /match \/marketplaceCategories\/\{categoryId\}/);
  assert.match(rules, /match \/marketplaceSubcategories\/\{subcategoryId\}/);
  assert.match(rules, /function isValidMainProductCategory\(data,\s*categoryId\)/);
  assert.match(rules, /function isValidMainSubcategory\(data,\s*subcategoryId\)/);
  assert.match(rules, /'homepage_categories'/);
  assert.match(rules, /'subcategoryId'/);
  assert.match(rules, /'businessCategories'\s+in\s+data/);
  assert.match(rules, /'pendingCategoryRequest'/);
  assert.match(rules, /(?:d|s|data)\.categoryApprovalStatus == 'PENDING'/);
  assert.match(rules, /'productCategoryId'/);
});
