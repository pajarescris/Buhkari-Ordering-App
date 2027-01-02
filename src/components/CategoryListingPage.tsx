import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Loader2,
  MapPin,
  Search,
  ShoppingBag,
  SlidersHorizontal,
  Star,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { isStoreCurrentlyAcceptingOrders } from '../lib/marketplace';
import {
  DEFAULT_SUBCATEGORIES,
  filterProductsByCategoryAndSubcategory,
  filterStoresByCategory,
  filterSubcategoriesByParent,
  getSubcategoryLabel,
  searchCategoryStoresAndProducts,
} from '../lib/marketplaceCategories';
import { getBestDishPromoBadge, subscribeToPublicActivePromos } from '../lib/promoService';
import type {
  MainProductCategory,
  MainSubcategory,
  MarketplaceStore,
  PromoCode,
  VendorProduct,
} from '../types';
import { FoodImage } from './FoodImage';
import { getCategoryIconBadgeTheme } from './ShopByCategorySection';

interface CategoryListingPageProps {
  category: MainProductCategory;
  subcategories?: MainSubcategory[];
  stores: MarketplaceStore[];
  vendorProducts: VendorProduct[];
  loading?: boolean;
  error?: string | null;
  backLabel?: string;
  onBack: () => void;
  onSelectStore: (store: MarketplaceStore) => void;
  onAddVendorProduct: (product: VendorProduct, store: MarketplaceStore) => void;
}

function formatPeso(amount: number): string {
  return `₱${Number(amount || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function CategoryListingPage({
  category,
  subcategories = DEFAULT_SUBCATEGORIES,
  stores,
  vendorProducts,
  loading = false,
  error = null,
  backLabel = 'Back to Home',
  onBack,
  onSelectStore,
  onAddVendorProduct,
}: CategoryListingPageProps) {
  const { isPreLaunchMode } = useAuth();
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedSubcategoryId, setSelectedSubcategoryId] = useState<string>('all');
  const [activePromos, setActivePromos] = useState<PromoCode[]>([]);
  const [selectedDetail, setSelectedDetail] = useState<{
    product: VendorProduct;
    store: MarketplaceStore;
  } | null>(null);

  useEffect(() => {
    const unsub = subscribeToPublicActivePromos(setActivePromos);
    return () => unsub();
  }, []);

  // Reset search and subcategory filter when switching main category
  useEffect(() => {
    setSearchQuery('');
    setSelectedSubcategoryId('all');
    setSelectedDetail(null);
  }, [category.categoryId]);

  const categorySubcategories = useMemo(
    () =>
      filterSubcategoriesByParent(subcategories, category.categoryId, {
        activeOnly: true,
      }),
    [subcategories, category.categoryId]
  );

  // If currently selected subcategory is disabled/removed by Admin, reset to 'all'
  useEffect(() => {
    if (
      selectedSubcategoryId !== 'all' &&
      !categorySubcategories.some((sub) => sub.subcategoryId === selectedSubcategoryId)
    ) {
      setSelectedSubcategoryId('all');
    }
  }, [selectedSubcategoryId, categorySubcategories]);

  const categoryStores = useMemo(
    () => filterStoresByCategory(stores, category.categoryId),
    [stores, category.categoryId]
  );

  const categoryAllProducts = useMemo(
    () =>
      filterProductsByCategoryAndSubcategory(
        vendorProducts,
        stores,
        category.categoryId,
        'all'
      ),
    [vendorProducts, stores, category.categoryId]
  );

  const categoryProducts = useMemo(
    () =>
      filterProductsByCategoryAndSubcategory(
        vendorProducts,
        stores,
        category.categoryId,
        selectedSubcategoryId
      ),
    [vendorProducts, stores, category.categoryId, selectedSubcategoryId]
  );

  const { stores: visibleStores, products: visibleProducts } = useMemo(
    () =>
      searchCategoryStoresAndProducts({
        stores: categoryStores,
        products: categoryProducts,
        searchQuery,
      }),
    [categoryStores, categoryProducts, searchQuery]
  );

  const activeSubcategoryLabel = useMemo(
    () =>
      selectedSubcategoryId === 'all'
        ? ''
        : getSubcategoryLabel(subcategories, selectedSubcategoryId),
    [subcategories, selectedSubcategoryId]
  );

  const liveSelectedDetail = useMemo(() => {
    if (!selectedDetail) return null;
    const match = categoryAllProducts.find(
      (entry) =>
        entry.product.id === selectedDetail.product.id &&
        entry.store.storeId === selectedDetail.store.storeId
    );
    return match || null;
  }, [selectedDetail, categoryAllProducts]);

  return (
    <div className="space-y-6 pb-8">
      {/* Top Back Navigation & Category Header */}
      <div className="bg-white rounded-2xl border border-zinc-200/90 shadow-xs p-4 sm:p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 min-h-[38px] px-3 py-1.5 rounded-xl bg-zinc-100 hover:bg-zinc-200 text-xs sm:text-sm font-semibold text-zinc-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4 text-[#991B1B]" />
            <span>{backLabel}</span>
          </button>

          <span className="text-xs font-medium text-zinc-500 tabular-nums">
            {categoryStores.length} {categoryStores.length === 1 ? 'Store' : 'Stores'} ·{' '}
            {categoryAllProducts.length}{' '}
            {categoryAllProducts.length === 1 ? 'Product' : 'Products'}
          </span>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div
              className={`w-12 h-12 sm:w-14 sm:h-14 rounded-2xl border flex items-center justify-center text-2xl sm:text-3xl shadow-2xs shrink-0 ${getCategoryIconBadgeTheme(
                category.categoryId
              )}`}
              aria-hidden="true"
            >
              {category.categoryIcon}
            </div>
            <div className="min-w-0">
              <h1 className="font-display text-xl sm:text-2xl font-bold text-zinc-900 truncate">
                {category.categoryName}
              </h1>
              <p className="text-xs sm:text-sm text-zinc-500">
                Approved Bailen partner stores and fresh items in {category.categoryName}
              </p>
            </div>
          </div>

          {/* Search Bar Scoped to Category */}
          <div className="relative w-full sm:w-72 md:w-80 shrink-0">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${category.categoryName}...`}
              aria-label={`Search ${category.categoryName}`}
              className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl bg-zinc-50 border border-zinc-200 text-sm text-zinc-900 placeholder:text-zinc-400 focus:outline-none focus:bg-white focus:ring-2 focus:ring-[#991B1B]/20 focus:border-[#991B1B]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                aria-label="Clear category search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-full text-zinc-400 hover:text-zinc-700"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Subcategory Filter Buttons */}
        {categorySubcategories.length > 0 && (
          <div
            role="tablist"
            aria-label={`${category.categoryName} subcategories`}
            className="flex items-center gap-2 overflow-x-auto pt-1 pb-0.5 border-t border-zinc-100"
          >
            <button
              type="button"
              role="tab"
              aria-selected={selectedSubcategoryId === 'all'}
              onClick={() => setSelectedSubcategoryId('all')}
              className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                selectedSubcategoryId === 'all'
                  ? 'bg-[#991B1B] text-white shadow-xs'
                  : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
              }`}
            >
              All ({categoryAllProducts.length})
            </button>
            {categorySubcategories.map((sub) => {
              const isSelected = selectedSubcategoryId === sub.subcategoryId;
              const subCount = categoryAllProducts.filter(
                (entry) => entry.product.subcategoryId === sub.subcategoryId
              ).length;
              return (
                <button
                  key={sub.subcategoryId}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  onClick={() => setSelectedSubcategoryId(sub.subcategoryId)}
                  className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    isSelected
                      ? 'bg-[#991B1B] text-white shadow-xs'
                      : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                  }`}
                >
                  {sub.subcategoryName}
                  {subCount > 0 ? ` (${subCount})` : ''}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 p-4 flex items-start gap-3 text-xs sm:text-sm text-red-800">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="rounded-2xl border border-zinc-200 bg-white p-10 text-center space-y-2.5">
          <Loader2 className="w-6 h-6 text-[#991B1B] animate-spin mx-auto" />
          <p className="text-xs sm:text-sm font-medium text-zinc-600">
            Loading {category.categoryName} stores and products...
          </p>
        </div>
      ) : (
        <>
          {/* Approved Stores Section */}
          <section aria-label={`Approved stores in ${category.categoryName}`} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base sm:text-lg font-bold text-zinc-900 flex items-center gap-2">
                <Store className="w-4 h-4 text-[#991B1B]" />
                <span>Stores in {category.categoryName}</span>
                <span className="text-xs font-medium text-zinc-500 tabular-nums">
                  ({visibleStores.length})
                </span>
              </h2>
            </div>

            {visibleStores.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-4 py-6 text-center space-y-1.5">
                <Store className="w-7 h-7 text-zinc-400 mx-auto" />
                <p className="text-sm font-semibold text-zinc-800">
                  {searchQuery
                    ? `No stores matching "${searchQuery}" in ${category.categoryName}`
                    : `No approved stores in ${category.categoryName} yet`}
                </p>
                <p className="text-xs text-zinc-500">
                  Approved Bailen sellers assigned to {category.categoryName} will appear here automatically.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {visibleStores.map((store) => {
                  const openNow = isStoreCurrentlyAcceptingOrders(store);
                  return (
                    <button
                      key={store.storeId}
                      type="button"
                      onClick={() => onSelectStore(store)}
                      className="group text-left bg-white rounded-2xl border border-zinc-200/90 shadow-xs hover:shadow-md hover:border-[#991B1B]/40 p-3.5 flex items-center gap-3.5 transition-all"
                    >
                      <div className="w-14 h-14 rounded-xl overflow-hidden border border-zinc-200 bg-zinc-900 shrink-0">
                        <FoodImage
                          src={store.logoUrl}
                          alt={`${store.name} logo`}
                          aspectClass="w-full h-full group-hover:scale-105 transition-transform duration-300"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-bold text-zinc-900 group-hover:text-[#991B1B] truncate transition-colors">
                            {store.name}
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide shrink-0 ${
                              openNow ? 'text-emerald-700' : 'text-zinc-400'
                            }`}
                          >
                            <span
                              className={`w-1.5 h-1.5 rounded-full ${
                                openNow ? 'bg-emerald-500' : 'bg-zinc-400'
                              }`}
                            />
                            {openNow ? 'OPEN' : 'CLOSED'}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-500 flex items-center gap-1 truncate">
                          <MapPin className="w-3 h-3 text-[#991B1B] shrink-0" />
                          <span className="truncate">Brgy. {store.barangay}, Bailen</span>
                        </p>
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="inline-flex items-center gap-1 font-semibold text-amber-600 tabular-nums">
                            <Star className="w-3 h-3 fill-amber-500 text-amber-500 shrink-0" />
                            {store.ratingCount > 0
                              ? `${store.ratingAverage.toFixed(1)} (${store.ratingCount})`
                              : 'New Store'}
                          </span>
                          <span className="inline-flex items-center gap-0.5 font-semibold text-[#991B1B] group-hover:underline">
                            Visit Store <ArrowRight className="w-3 h-3" />
                          </span>
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </section>

          {/* Products Section */}
          <section aria-label={`Products in ${category.categoryName}`} className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-base sm:text-lg font-bold text-zinc-900 flex items-center gap-2">
                <UtensilsCrossed className="w-4 h-4 text-[#991B1B]" />
                <span>
                  {activeSubcategoryLabel
                    ? `${activeSubcategoryLabel} Products`
                    : `${category.categoryName} Products`}
                </span>
                <span className="text-xs font-medium text-zinc-500 tabular-nums">
                  ({visibleProducts.length})
                </span>
              </h2>
            </div>

            {visibleProducts.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-zinc-300 bg-white px-5 py-10 text-center space-y-2.5">
                <UtensilsCrossed className="w-8 h-8 text-zinc-400 mx-auto" />
                <p className="text-sm sm:text-base font-semibold text-zinc-900">
                  {searchQuery
                    ? `No products matching "${searchQuery}" in ${
                        activeSubcategoryLabel || category.categoryName
                      }.`
                    : activeSubcategoryLabel
                    ? `No ${activeSubcategoryLabel} products available yet.`
                    : 'No products available in this category yet.'}
                </p>
                {(searchQuery || selectedSubcategoryId !== 'all') && (
                  <div className="flex flex-wrap items-center justify-center gap-3">
                    {searchQuery && (
                      <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#991B1B] hover:underline"
                      >
                        Clear search filter
                      </button>
                    )}
                    {selectedSubcategoryId !== 'all' && (
                      <button
                        type="button"
                        onClick={() => setSelectedSubcategoryId('all')}
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#991B1B] hover:underline"
                      >
                        Show all {category.categoryName} items
                      </button>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3 sm:gap-4">
                {visibleProducts.map(({ product, store }) => {
                  const storeOpen = isStoreCurrentlyAcceptingOrders(store);
                  const productSubLabel = getSubcategoryLabel(
                    subcategories,
                    product.subcategoryId
                  );
                  const promoBadge = getBestDishPromoBadge(
                    activePromos,
                    product.id,
                    store.storeId,
                    product.price
                  );
                  const hasCustomizations =
                    Boolean(product.customizationEnabled) &&
                    (product.customizationGroups?.length ?? 0) > 0;
                  const canAddToCart = !isPreLaunchMode && product.isAvailable && storeOpen;

                  return (
                    <article
                      key={product.id}
                      className="bg-white rounded-2xl border border-zinc-200/90 shadow-xs hover:shadow-md hover:border-[#991B1B]/35 transition-all flex flex-col overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setSelectedDetail({ product, store })}
                        className="relative aspect-[4/3] w-full bg-[#141416] overflow-hidden text-left group shrink-0"
                      >
                        <FoodImage
                          src={product.imageUrl}
                          alt={product.name}
                          aspectClass="w-full h-full"
                          className={
                            !product.isAvailable
                              ? 'brightness-75 grayscale-[35%]'
                              : 'group-hover:scale-105 transition-transform duration-300'
                          }
                        />
                        {!product.isAvailable && (
                          <div className="absolute inset-0 bg-black/45 flex items-center justify-center p-2 pointer-events-none">
                            <span className="px-2.5 sm:px-3 py-1 rounded-lg bg-[#991B1B] text-white text-[10px] sm:text-xs font-extrabold uppercase tracking-widest shadow-md border border-white/25">
                              SOLD OUT
                            </span>
                          </div>
                        )}
                        {promoBadge && product.isAvailable && (
                          <span
                            className={`absolute top-2 left-2 rounded-md px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide shadow ${
                              promoBadge.isFreeShipping
                                ? 'bg-emerald-600 text-white'
                                : 'bg-[#991B1B] text-white'
                            }`}
                          >
                            {promoBadge.badgeText}
                          </span>
                        )}
                      </button>

                      <div className="p-3 sm:p-3.5 flex-1 flex flex-col justify-between gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => setSelectedDetail({ product, store })}
                          className="text-left space-y-1 min-w-0"
                        >
                          <h3 className="text-xs sm:text-sm font-bold text-zinc-900 hover:text-[#991B1B] transition-colors leading-snug line-clamp-2">
                            {product.name}
                          </h3>
                          <p className="text-[11px] text-zinc-500 truncate flex items-center gap-1">
                            <span
                              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                storeOpen ? 'bg-emerald-500' : 'bg-zinc-400'
                              }`}
                            />
                            <span className="truncate">
                              {store.name}
                              {productSubLabel ? ` · ${productSubLabel}` : ''}
                            </span>
                          </p>
                          {hasCustomizations && (
                            <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-amber-700">
                              <SlidersHorizontal className="w-2.5 h-2.5" />
                              Customizable
                            </span>
                          )}
                        </button>

                        <div className="space-y-2 pt-2 border-t border-zinc-100">
                          <div className="flex items-baseline gap-1.5">
                            <span className="font-mono-num text-sm sm:text-base font-bold text-[#991B1B] tabular-nums">
                              {promoBadge && !promoBadge.isFreeShipping
                                ? formatPeso(promoBadge.discountedPrice)
                                : formatPeso(product.price)}
                            </span>
                            {promoBadge && !promoBadge.isFreeShipping && (
                              <span className="text-[10px] text-zinc-400 line-through tabular-nums">
                                {formatPeso(promoBadge.originalPrice)}
                              </span>
                            )}
                          </div>

                          <button
                            type="button"
                            disabled={!canAddToCart}
                            onClick={() => onAddVendorProduct(product, store)}
                            className="w-full min-h-[38px] px-3 py-1.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50 disabled:bg-zinc-200 disabled:text-zinc-600 disabled:cursor-not-allowed"
                          >
                            <ShoppingBag className="w-3.5 h-3.5 shrink-0" />
                            <span className="truncate">
                              {isPreLaunchMode
                                ? 'Coming Soon'
                                : !product.isAvailable
                                ? 'Sold Out'
                                : !storeOpen
                                ? 'Store Closed'
                                : hasCustomizations
                                ? 'Customize & Add'
                                : 'Add to Cart'}
                            </span>
                          </button>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </>
      )}

      {/* Product Detail Quick Modal */}
      {liveSelectedDetail && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-[2px] p-0 sm:p-4"
          onClick={() => setSelectedDetail(null)}
          role="dialog"
          aria-modal="true"
          aria-label={liveSelectedDetail.product.name}
        >
          <div
            className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-2xl border border-zinc-200 max-h-[90dvh] flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="relative h-48 sm:h-56 bg-[#141416] shrink-0">
              <FoodImage
                src={liveSelectedDetail.product.imageUrl}
                alt={liveSelectedDetail.product.name}
                aspectClass="w-full h-full"
                className={!liveSelectedDetail.product.isAvailable ? 'brightness-75 grayscale-[35%]' : ''}
              />
              {!liveSelectedDetail.product.isAvailable && (
                <div className="absolute inset-0 bg-black/45 flex items-center justify-center pointer-events-none">
                  <span className="px-3.5 py-1.5 rounded-lg bg-[#991B1B] text-white text-xs font-extrabold uppercase tracking-widest border border-white/25">
                    SOLD OUT
                  </span>
                </div>
              )}
              <button
                type="button"
                onClick={() => setSelectedDetail(null)}
                aria-label="Close product details"
                className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <h3 className="font-display text-lg font-bold text-zinc-900 leading-tight">
                    {liveSelectedDetail.product.name}
                  </h3>
                  <p className="text-xs text-zinc-500">
                    {category.categoryName}
                    {getSubcategoryLabel(subcategories, liveSelectedDetail.product.subcategoryId)
                      ? ` · ${getSubcategoryLabel(
                          subcategories,
                          liveSelectedDetail.product.subcategoryId
                        )}`
                      : ''}
                    {liveSelectedDetail.product.servingSize
                      ? ` · ${liveSelectedDetail.product.servingSize}`
                      : ''}
                  </p>
                </div>
                <span className="text-lg font-bold text-[#991B1B] tabular-nums shrink-0">
                  {formatPeso(liveSelectedDetail.product.price)}
                </span>
              </div>

              {liveSelectedDetail.product.description && (
                <p className="text-sm text-zinc-600 leading-relaxed">
                  {liveSelectedDetail.product.description}
                </p>
              )}

              <div className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-lg overflow-hidden border border-zinc-200 bg-zinc-900 shrink-0">
                    <FoodImage
                      src={liveSelectedDetail.store.logoUrl}
                      alt={liveSelectedDetail.store.name}
                      aspectClass="w-full h-full"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs sm:text-sm font-bold text-zinc-900 truncate">
                      {liveSelectedDetail.store.name}
                    </p>
                    <p className="text-[11px] text-zinc-500 truncate">
                      Brgy. {liveSelectedDetail.store.barangay}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const s = liveSelectedDetail.store;
                    setSelectedDetail(null);
                    onSelectStore(s);
                  }}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#991B1B] hover:underline shrink-0"
                >
                  Visit Store <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                disabled={
                  isPreLaunchMode ||
                  !liveSelectedDetail.product.isAvailable ||
                  !isStoreCurrentlyAcceptingOrders(liveSelectedDetail.store)
                }
                onClick={() => {
                  onAddVendorProduct(liveSelectedDetail.product, liveSelectedDetail.store);
                  setSelectedDetail(null);
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <ShoppingBag className="w-4 h-4" />
                {isPreLaunchMode
                  ? 'Coming Soon – Official Launch in January 2027'
                  : !liveSelectedDetail.product.isAvailable
                  ? 'Sold Out'
                  : !isStoreCurrentlyAcceptingOrders(liveSelectedDetail.store)
                  ? 'Store Currently Closed'
                  : liveSelectedDetail.product.customizationEnabled &&
                    (liveSelectedDetail.product.customizationGroups?.length ?? 0) > 0
                  ? `Customize & Add · ${formatPeso(liveSelectedDetail.product.price)}`
                  : `Add to Cart · ${formatPeso(liveSelectedDetail.product.price)}`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
