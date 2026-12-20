import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  Store,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { getTimestampMs } from '../lib/catalog';
import {
  FSMEDIA_PREFIX,
  getCachedMediaDataUrl,
  resolveMediaAssetUrl,
} from '../lib/catalogSync';
import {
  isStoreCurrentlyAcceptingOrders,
  isStoreEligibleForMarketplace,
  isStoreFeaturedOnHomepage,
  subscribeToFeaturedStores,
  subscribeToPopularVendorProducts,
} from '../lib/marketplace';
import {
  getBestDishPromoBadge,
  subscribeToPublicActivePromos,
} from '../lib/promoService';
import type { MarketplaceStore, PromoCode, VendorProduct } from '../types';
import { useAuth } from '../context/AuthContext';
import { FoodImage } from './FoodImage';

interface MarketplaceHomeProps {
  stores: MarketplaceStore[];
  vendorProducts: VendorProduct[];
  onSelectStore: (store: MarketplaceStore) => void;
  onJumpToFlagshipMenu: () => void;
  onAddVendorProduct: (product: VendorProduct, store: MarketplaceStore) => void;
  onOpenStoreRegistration: (initialView?: 'form' | 'tracking') => void;
  onOpenSellerDashboard: () => void;
}

function formatPeso(amount: number): string {
  return `₱${Number(amount || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function MarketplaceHome({
  stores,
  vendorProducts,
  onSelectStore,
  onJumpToFlagshipMenu,
  onAddVendorProduct,
  onOpenStoreRegistration,
}: MarketplaceHomeProps) {

  // Strict guard: only APPROVED + active stores appear in marketplace
  const approvedStores = useMemo(
    () => stores.filter(isStoreEligibleForMarketplace),
    [stores]
  );

  const storeById = useMemo(() => {
    const map = new Map<string, MarketplaceStore>();
    for (const s of approvedStores) map.set(s.storeId, s);
    return map;
  }, [approvedStores]);

  // Section 1: Featured Stores — dedicated real-time Firebase query (APPROVED + ACTIVE + FEATURED only)
  const [featuredStoresRaw, setFeaturedStoresRaw] = useState<MarketplaceStore[]>([]);
  useEffect(() => {
    const unsubscribe = subscribeToFeaturedStores(setFeaturedStoresRaw);
    return () => unsubscribe();
  }, []);

  const featuredStores = useMemo(
    () =>
      featuredStoresRaw
        .filter(isStoreFeaturedOnHomepage)
        .sort((a, b) => a.featuredPriority - b.featuredPriority),
    [featuredStoresRaw]
  );

  // Section 2: All Stores in Bailen — separate real-time Firebase query (all APPROVED + ACTIVE stores)

  // Section 3: Popular Food from Bailen Partner Stores — dedicated live Firebase query (AVAILABLE only)
  const [popularProductsRaw, setPopularProductsRaw] = useState<VendorProduct[]>([]);
  const [popularProductsLoaded, setPopularProductsLoaded] = useState(false);
  const [selectedFoodDetail, setSelectedFoodDetail] = useState<{
    product: VendorProduct;
    store: MarketplaceStore;
  } | null>(null);

  const [activePromos, setActivePromos] = useState<PromoCode[]>([]);

  useEffect(() => {
    const unsubscribe = subscribeToPopularVendorProducts((items) => {
      setPopularProductsRaw(items);
      setPopularProductsLoaded(true);
    });
    const unsubPromos = subscribeToPublicActivePromos(setActivePromos);
    return () => {
      unsubscribe();
      unsubPromos();
    };
  }, []);

  // Only include AVAILABLE products from APPROVED + ACTIVE partner stores
  const eligiblePopularProducts = useMemo(() => {
    const source = popularProductsLoaded ? popularProductsRaw : vendorProducts;
    return source
      .filter((p) => {
        if (!p.isAvailable) return false;
        const s = storeById.get(p.storeId);
        return Boolean(s && isStoreEligibleForMarketplace(s));
      })
      .sort(
        (a, b) =>
          Number(b.orderCount || 0) - Number(a.orderCount || 0) ||
          getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt) ||
          a.name.localeCompare(b.name)
      );
  }, [popularProductsLoaded, popularProductsRaw, vendorProducts, storeById]);

  const hasCompletedOrderHistory = useMemo(
    () => eligiblePopularProducts.some((p) => Number(p.orderCount || 0) > 0),
    [eligiblePopularProducts]
  );

  const popularFoodItems = useMemo(
    () => eligiblePopularProducts.slice(0, 24),
    [eligiblePopularProducts]
  );

  // Keep open Product Details modal synced with live Firebase updates (or close if unavailable/store removed)
  const activeFoodDetail = useMemo(() => {
    if (!selectedFoodDetail) return null;
    const liveStore = storeById.get(selectedFoodDetail.store.storeId);
    const liveProduct = eligiblePopularProducts.find(
      (p) => p.id === selectedFoodDetail.product.id
    );
    if (!liveStore || !liveProduct) return null;
    return { product: liveProduct, store: liveStore };
  }, [selectedFoodDetail, storeById, eligiblePopularProducts]);

  return (
    <section className="space-y-7 pb-6 border-b border-zinc-200">
      {/* Section 1: Featured Stores — Compact Horizontal Carousel (Dedicated Firebase Featured Query) */}
      <CompactStoreCarousel
        title="Featured Stores"
        subtitle={
          featuredStores.length > 0
            ? `${featuredStores.length} ${featuredStores.length === 1 ? 'featured store' : 'featured stores'} in Bailen`
            : 'Verified Bailen partner highlights'
        }
        ariaLabel="Featured stores carousel"
        stores={featuredStores}
        onSelectStore={onSelectStore}
        emptyState={
          <div className="rounded-xl border border-dashed border-zinc-300 bg-white px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-[#991B1B]/10 text-[#991B1B] flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-900">
                  No featured stores right now
                </p>
                <p className="text-xs text-zinc-500">
                  Approved Bailen partner stores featured by admin will appear here automatically.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onJumpToFlagshipMenu}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#991B1B] hover:text-[#7F1D1D] hover:underline shrink-0 self-start sm:self-center"
            >
              Browse Bailen Food Hub Menu
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        }
      />

      {/* Section 2: All Stores in Bailen — Same Compact Horizontal Carousel (Dedicated Firebase Approved Stores Query) */}
      <CompactStoreCarousel
        title={`All Stores in Bailen (${approvedStores.length})`}
        subtitle={
          approvedStores.length > 0
            ? `${approvedStores.length} approved ${approvedStores.length === 1 ? 'store' : 'stores'} across Bailen, Cavite`
            : 'Approved local food stores in General Emilio Aguinaldo (Bailen)'
        }
        ariaLabel="All stores in Bailen carousel"
        stores={approvedStores}
        onSelectStore={onSelectStore}
        emptyState={
          <div className="rounded-xl border border-dashed border-zinc-300 bg-white px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-[#991B1B]/10 text-[#991B1B] flex items-center justify-center shrink-0">
                <Store className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-900">
                  No approved stores in Bailen yet
                </p>
                <p className="text-xs text-zinc-500">
                  Own a local food business in Bailen? Register your store and it will appear here automatically once approved.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onOpenStoreRegistration('form')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#991B1B] hover:text-[#7F1D1D] hover:underline shrink-0 self-start sm:self-center"
            >
              Register Your Store
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        }
      />

      {/* Section 3: Popular Food from Bailen Partner Stores — Compact Horizontal Carousel */}
      <PopularFoodCarousel
        title="Popular Food from Bailen Partner Stores"
        subtitle={
          popularFoodItems.length > 0
            ? hasCompletedOrderHistory
              ? 'Ranked by completed orders across approved Bailen stores'
              : 'Recently added available dishes from approved Bailen stores'
            : 'Available dishes from approved Bailen partner stores'
        }
        products={popularFoodItems}
        storeById={storeById}
        activePromos={activePromos}
        onSelectProduct={(product, store) => setSelectedFoodDetail({ product, store })}
        emptyState={
          <div className="rounded-xl border border-dashed border-zinc-300 bg-white px-4 py-4 sm:px-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-lg bg-[#991B1B]/10 text-[#991B1B] flex items-center justify-center shrink-0">
                <UtensilsCrossed className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-zinc-900">
                  No popular partner dishes available yet
                </p>
                <p className="text-xs text-zinc-500">
                  Available dishes from approved Bailen partner stores will appear here automatically as they are added and ordered.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onJumpToFlagshipMenu}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#991B1B] hover:text-[#7F1D1D] hover:underline shrink-0 self-start sm:self-center"
            >
              Browse Bailen Food Hub Menu
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        }
      />

      {/* Product Details Modal for Popular Partner Food */}
      {activeFoodDetail && (
        <PartnerProductDetailsModal
          product={activeFoodDetail.product}
          store={activeFoodDetail.store}
          onClose={() => setSelectedFoodDetail(null)}
          onAddToCart={(product, store) => {
            setSelectedFoodDetail(null);
            onAddVendorProduct(product, store);
          }}
          onVisitStore={(store) => {
            setSelectedFoodDetail(null);
            onSelectStore(store);
          }}
        />
      )}
    </section>
  );
}

function CompactStoreCarousel({
  title,
  subtitle,
  ariaLabel,
  stores,
  onSelectStore,
  emptyState,
}: {
  title: string;
  subtitle: string;
  ariaLabel: string;
  stores: MarketplaceStore[];
  onSelectStore: (store: MarketplaceStore) => void;
  emptyState: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = trackRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScrollLeft - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    updateScrollState();
    if (!el) return;

    const handleScroll = () => updateScrollState();
    el.addEventListener('scroll', handleScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollState());
      ro.observe(el);
    } else {
      window.addEventListener('resize', handleScroll);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      if (ro) {
        ro.disconnect();
      } else {
        window.removeEventListener('resize', handleScroll);
      }
    };
  }, [stores.length, updateScrollState]);

  const scrollCarousel = useCallback((direction: 'prev' | 'next') => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(240, Math.round(el.clientWidth * 0.72));
    el.scrollBy({
      left: direction === 'next' ? distance : -distance,
      behavior: 'smooth',
    });
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg sm:text-xl font-bold text-zinc-900 tracking-tight">
            {title}
          </h3>
          <p className="text-xs text-zinc-500">{subtitle}</p>
        </div>

        {stores.length > 0 && (
          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollCarousel('prev')}
              disabled={!canScrollLeft}
              aria-label={`Scroll ${title.toLowerCase()} left`}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-700 shadow-xs hover:border-[#991B1B]/40 hover:text-[#991B1B] hover:bg-red-50/40 disabled:opacity-35 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel('next')}
              disabled={!canScrollRight}
              aria-label={`Scroll ${title.toLowerCase()} right`}
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-700 shadow-xs hover:border-[#991B1B]/40 hover:text-[#991B1B] hover:bg-red-50/40 disabled:opacity-35 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {stores.length === 0 ? (
        emptyState
      ) : (
        <div className="relative">
          <div
            ref={trackRef}
            role="region"
            aria-label={ariaLabel}
            className="flex items-stretch gap-2.5 sm:gap-3 carousel-scroll-x snap-x snap-proximity no-scrollbar -mx-3 px-3 sm:mx-0 sm:px-0.5 py-1"
          >
            {stores.map((store) => {
              const openNow = isStoreCurrentlyAcceptingOrders(store);
              return (
                <button
                  key={store.storeId}
                  type="button"
                  onClick={() => onSelectStore(store)}
                  className="group snap-start shrink-0 w-[144px] min-w-[144px] sm:w-[208px] sm:min-w-[208px] md:w-[228px] md:min-w-[228px] lg:w-[244px] lg:min-w-[244px] text-left rounded-xl bg-white border border-zinc-200/90 shadow-sm hover:shadow-md hover:border-[#991B1B]/35 transition-all duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.985] p-2 sm:p-2.5 flex items-center gap-2 sm:gap-3 touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B] focus-visible:ring-offset-1"
                >
                  <StoreLogoThumb src={store.logoUrl} alt={store.name} />

                  <div className="min-w-0 flex-1 flex flex-col justify-center gap-0.5">
                    <span className="text-xs sm:text-[13px] font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors truncate leading-snug">
                      {store.name}
                    </span>
                    <span className="text-[11px] text-zinc-500 truncate leading-snug">
                      {store.category}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 text-[10px] tracking-wide leading-none pt-0.5 ${
                        openNow
                          ? 'font-bold text-emerald-700'
                          : 'font-semibold text-zinc-400'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          openNow ? 'bg-emerald-500' : 'bg-zinc-400'
                        }`}
                        aria-hidden="true"
                      />
                      {openNow ? 'OPEN' : 'CLOSED'}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function StoreLogoThumb({ src, alt }: { src?: string; alt: string }) {
  const isFirestoreMedia = Boolean(src && src.startsWith(FSMEDIA_PREFIX));
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(() => {
    if (!src) return null;
    if (isFirestoreMedia) return getCachedMediaDataUrl(src);
    return src;
  });
  const [loading, setLoading] = useState<boolean>(
    () => Boolean(isFirestoreMedia && !getCachedMediaDataUrl(src))
  );
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    if (!src) {
      setResolvedSrc(null);
      setLoading(false);
      return;
    }
    if (!src.startsWith(FSMEDIA_PREFIX)) {
      setResolvedSrc(src);
      setLoading(false);
      return;
    }
    const cached = getCachedMediaDataUrl(src);
    if (cached) {
      setResolvedSrc(cached);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setResolvedSrc(null);
    void resolveMediaAssetUrl(src).then((url) => {
      if (cancelled) return;
      if (url) {
        setResolvedSrc(url);
        setFailed(false);
      } else {
        setFailed(true);
      }
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [src]);

  if (loading) {
    return (
      <div
        className="w-10 h-10 sm:w-12 sm:h-12 rounded-lg shrink-0 bg-zinc-200 animate-pulse"
        aria-hidden="true"
      />
    );
  }

  if (!resolvedSrc || failed) {
    return (
      <div
        className="w-10 h-10 sm:w-12 sm:h-12 rounded-lg shrink-0 bg-gradient-to-br from-[#141416] via-[#2B0C0C] to-[#7F1D1D] border border-zinc-800/40 flex items-center justify-center text-amber-400"
        aria-hidden="true"
      >
        <Store className="w-4 h-4 sm:w-5 sm:h-5" />
      </div>
    );
  }

  return (
    <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-lg shrink-0 overflow-hidden border border-zinc-200/80 bg-[#141416]">
      <img
        src={resolvedSrc}
        alt={alt}
        loading="lazy"
        draggable={false}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover select-none group-hover:scale-105 transition-transform duration-300"
      />
    </div>
  );
}

function PopularFoodCarousel({
  title,
  subtitle,
  products,
  storeById,
  activePromos,
  onSelectProduct,
  emptyState,
}: {
  title: string;
  subtitle: string;
  products: VendorProduct[];
  storeById: Map<string, MarketplaceStore>;
  activePromos: PromoCode[];
  onSelectProduct: (product: VendorProduct, store: MarketplaceStore) => void;
  emptyState: ReactNode;
}) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateScrollState = useCallback(() => {
    const el = trackRef.current;
    if (!el) {
      setCanScrollLeft(false);
      setCanScrollRight(false);
      return;
    }
    const maxScrollLeft = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 4);
    setCanScrollRight(maxScrollLeft - el.scrollLeft > 4);
  }, []);

  useEffect(() => {
    const el = trackRef.current;
    updateScrollState();
    if (!el) return;

    const handleScroll = () => updateScrollState();
    el.addEventListener('scroll', handleScroll, { passive: true });

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateScrollState());
      ro.observe(el);
    } else {
      window.addEventListener('resize', handleScroll);
    }

    return () => {
      el.removeEventListener('scroll', handleScroll);
      if (ro) {
        ro.disconnect();
      } else {
        window.removeEventListener('resize', handleScroll);
      }
    };
  }, [products.length, updateScrollState]);

  const scrollCarousel = useCallback((direction: 'prev' | 'next') => {
    const el = trackRef.current;
    if (!el) return;
    const distance = Math.max(240, Math.round(el.clientWidth * 0.72));
    el.scrollBy({
      left: direction === 'next' ? distance : -distance,
      behavior: 'smooth',
    });
  }, []);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-display text-lg sm:text-xl font-bold text-zinc-900 tracking-tight">
            {title}
          </h3>
          <p className="text-xs text-zinc-500">{subtitle}</p>
        </div>

        {products.length > 0 && (
          <div className="hidden md:flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => scrollCarousel('prev')}
              disabled={!canScrollLeft}
              aria-label="Scroll popular food left"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-700 shadow-xs hover:border-[#991B1B]/40 hover:text-[#991B1B] hover:bg-red-50/40 disabled:opacity-35 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => scrollCarousel('next')}
              disabled={!canScrollRight}
              aria-label="Scroll popular food right"
              className="inline-flex items-center justify-center w-8 h-8 rounded-lg border border-zinc-200 bg-white text-zinc-700 shadow-xs hover:border-[#991B1B]/40 hover:text-[#991B1B] hover:bg-red-50/40 disabled:opacity-35 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B]"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {products.length === 0 ? (
        emptyState
      ) : (
        <div className="relative">
          <div
            ref={trackRef}
            role="region"
            aria-label="Popular food from Bailen partner stores carousel"
            className="flex items-stretch gap-2.5 sm:gap-3 carousel-scroll-x snap-x snap-proximity no-scrollbar -mx-3 px-3 sm:mx-0 sm:px-0.5 py-1"
          >
            {products.map((product) => {
              const store = storeById.get(product.storeId);
              if (!store) return null;
              const openNow = isStoreCurrentlyAcceptingOrders(store);
              const promoBadge = getBestDishPromoBadge(
                activePromos,
                product.id,
                store.storeId,
                product.price
              );
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => onSelectProduct(product, store)}
                  className="group snap-start shrink-0 w-[138px] min-w-[138px] sm:w-[176px] sm:min-w-[176px] md:w-[192px] md:min-w-[192px] lg:w-[208px] lg:min-w-[208px] text-left rounded-xl bg-white border border-zinc-200/90 shadow-sm hover:shadow-md hover:border-[#991B1B]/35 transition-all duration-200 ease-out hover:-translate-y-0.5 active:scale-[0.985] overflow-hidden flex flex-col touch-manipulation select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#991B1B] focus-visible:ring-offset-1"
                >
                  <div className="relative h-24 sm:h-28 w-full bg-[#141416] overflow-hidden shrink-0">
                    <FoodImage
                      src={product.imageUrl}
                      alt={product.name}
                      aspectClass="w-full h-full"
                      className="group-hover:scale-105 transition-transform duration-300"
                    />
                    {promoBadge && (
                      <span
                        className={`absolute top-1.5 left-1.5 rounded px-1.5 py-0.5 text-[9px] font-extrabold uppercase tracking-wide shadow ${
                          promoBadge.isFreeShipping
                            ? 'bg-emerald-600 text-white'
                            : 'bg-[#991B1B] text-white'
                        }`}
                      >
                        {promoBadge.badgeText}
                      </span>
                    )}
                  </div>

                  <div className="p-2 sm:p-2.5 flex-1 flex flex-col gap-0.5">
                    <span className="text-xs sm:text-[13px] font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors truncate leading-snug">
                      {product.name}
                    </span>
                    <span className="text-[11px] text-zinc-500 truncate leading-snug">
                      {store.name}
                    </span>

                    <div className="pt-1.5 mt-auto flex items-center justify-between gap-1.5">
                      <div className="flex items-baseline gap-1 min-w-0">
                        <span className="text-xs sm:text-[13px] font-bold text-[#991B1B] tabular-nums leading-none">
                          {promoBadge && !promoBadge.isFreeShipping
                            ? formatPeso(promoBadge.discountedPrice)
                            : formatPeso(product.price)}
                        </span>
                        {promoBadge && !promoBadge.isFreeShipping && (
                          <span className="text-[9.5px] text-zinc-400 line-through tabular-nums leading-none">
                            {formatPeso(promoBadge.originalPrice)}
                          </span>
                        )}
                      </div>
                      <span
                        className={`inline-flex items-center gap-1 text-[9.5px] tracking-wide leading-none shrink-0 ${
                          openNow
                            ? 'font-bold text-emerald-700'
                            : 'font-semibold text-zinc-400'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            openNow ? 'bg-emerald-500' : 'bg-zinc-400'
                          }`}
                          aria-hidden="true"
                        />
                        {openNow ? 'OPEN' : 'CLOSED'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

function PartnerProductDetailsModal({
  product,
  store,
  onClose,
  onAddToCart,
  onVisitStore,
}: {
  product: VendorProduct;
  store: MarketplaceStore;
  onClose: () => void;
  onAddToCart: (product: VendorProduct, store: MarketplaceStore) => void;
  onVisitStore: (store: MarketplaceStore) => void;
}) {
  const { isPreLaunchMode } = useAuth();
  const openNow = isStoreCurrentlyAcceptingOrders(store);
  const completedOrders = Number(product.orderCount || 0);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-[2px] p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={product.name}
    >
      <div
        className="w-full sm:max-w-md bg-white rounded-t-2xl sm:rounded-2xl overflow-hidden shadow-2xl border border-zinc-200 max-h-[90dvh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="relative h-48 sm:h-56 bg-[#141416] shrink-0">
          <FoodImage src={product.imageUrl} alt={product.name} aspectClass="w-full h-full" />
          <button
            type="button"
            onClick={onClose}
            aria-label="Close product details"
            className="absolute top-3 right-3 w-9 h-9 rounded-full bg-black/65 hover:bg-black/85 text-white flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h3 className="font-display text-lg sm:text-xl font-bold text-zinc-900 leading-tight">
                {product.name}
              </h3>
              <p className="text-xs text-zinc-500">
                {product.category}
                {product.servingSize ? ` · ${product.servingSize}` : ''}
                {completedOrders > 0
                  ? ` · ${completedOrders} ${completedOrders === 1 ? 'completed order' : 'completed orders'}`
                  : ''}
              </p>
            </div>
            <span className="text-lg font-bold text-[#991B1B] tabular-nums shrink-0">
              {formatPeso(product.price)}
            </span>
          </div>

          {product.description && (
            <p className="text-sm text-zinc-600 leading-relaxed">{product.description}</p>
          )}

          {/* Partner Store Info */}
          <div className="rounded-xl border border-zinc-200 bg-zinc-50/80 p-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <StoreLogoThumb src={store.logoUrl} alt={store.name} />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-zinc-900 truncate">{store.name}</p>
                <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                  <span className="truncate">Brgy. {store.barangay}</span>
                  <span aria-hidden="true">·</span>
                  <span
                    className={`inline-flex items-center gap-1 text-[10px] tracking-wide shrink-0 ${
                      openNow ? 'font-bold text-emerald-700' : 'font-semibold text-zinc-400'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        openNow ? 'bg-emerald-500' : 'bg-zinc-400'
                      }`}
                      aria-hidden="true"
                    />
                    {openNow ? 'OPEN' : 'CLOSED'}
                  </span>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onVisitStore(store)}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#991B1B] hover:text-[#7F1D1D] hover:underline shrink-0"
            >
              Visit Store
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="pt-1 flex flex-col gap-2">
            {isPreLaunchMode ? (
              <button
                type="button"
                disabled
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-100 border border-amber-200 text-amber-950 text-xs sm:text-sm font-bold cursor-not-allowed"
              >
                Coming Soon – Official Launch in January 2027
              </button>
            ) : (
              <button
                type="button"
                disabled={!openNow}
                onClick={() => onAddToCart(product, store)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
              >
                <ShoppingBag className="w-4 h-4" />
                {openNow
                  ? product.customizationEnabled && (product.customizationGroups?.length ?? 0) > 0
                    ? `Customize & Add · ${formatPeso(product.price)}`
                    : `Add to Delivery Bag · ${formatPeso(product.price)}`
                  : 'Store Currently Closed'}
              </button>
            )}
            {!openNow && !isPreLaunchMode && (
              <p className="text-[11px] text-center text-zinc-500">
                {store.temporaryClosureReason ||
                  `Operating hours: ${store.operatingHours || 'Check store page for schedule'}`}
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
