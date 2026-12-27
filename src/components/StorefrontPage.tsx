import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  Loader2,
  MapPin,
  MessageSquare,
  Plus,
  SlidersHorizontal,
  Star,
  Store,
  Tag,
  UtensilsCrossed,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  isStoreCurrentlyAcceptingOrders,
  submitStoreReview,
  subscribeToStoreCategories,
  subscribeToStoreProducts,
  subscribeToStoreReviews,
} from '../lib/marketplace';
import { formatUnreadBadgeCount } from '../lib/storeMessaging';
import {
  formatPromoBadgeLabel,
  getBestDishPromoBadge,
  getStoreActivePromos,
  subscribeToPublicActivePromos,
} from '../lib/promoService';
import type {
  MarketplaceStore,
  Order,
  PromoCode,
  StoreConversation,
  StoreReview,
  VendorCategory,
  VendorProduct,
} from '../types';
import { FoodImage } from './FoodImage';
import { StoreChatThread } from './StoreChatThread';

interface StorefrontPageProps {
  store: MarketplaceStore;
  customerOrders?: Order[];
  existingConversation?: StoreConversation | null;
  onBack: () => void;
  onAddProduct: (product: VendorProduct, store: MarketplaceStore) => void;
  onRequireAuth: () => void;
  onMessageStore?: (store: MarketplaceStore) => void;
  onOpenSellerMessages?: () => void;
  onChatError?: (title: string, body: string) => void;
}

function formatPeso(amount: number): string {
  return `₱${Number(amount || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatDate(value: unknown): string {
  if (!value) return 'Just now';
  if (
    typeof value === 'object' &&
    value !== null &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toLocaleDateString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  }
  return 'Recently';
}

export function StorefrontPage({
  store,
  customerOrders = [],
  existingConversation = null,
  onBack,
  onAddProduct,
  onRequireAuth,
  onMessageStore,
  onOpenSellerMessages,
  onChatError,
}: StorefrontPageProps) {
  const { user, profile, isPreLaunchMode } = useAuth();
  const [section, setSection] = useState<'menu' | 'info' | 'reviews' | 'chat'>('menu');
  const [products, setProducts] = useState<VendorProduct[]>([]);
  const [categories, setCategories] = useState<VendorCategory[]>([]);
  const [reviews, setReviews] = useState<StoreReview[]>([]);
  const [loadingMenu, setLoadingMenu] = useState(true);
  const [selectedCategory, setSelectedCategory] = useState<string>('All');
  const [chatErrorMsg, setChatErrorMsg] = useState<string | null>(null);
  const [activePromos, setActivePromos] = useState<PromoCode[]>([]);

  // Review form
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewMsg, setReviewMsg] = useState<string | null>(null);

  useEffect(() => {
    setLoadingMenu(true);
    const unsubProd = subscribeToStoreProducts(
      store.storeId,
      (list) => {
        setProducts(list);
        setLoadingMenu(false);
      },
      () => setLoadingMenu(false)
    );
    const unsubCat = subscribeToStoreCategories(store.storeId, setCategories);
    const unsubRev = subscribeToStoreReviews(store.storeId, setReviews);
    const unsubPromos = subscribeToPublicActivePromos(setActivePromos);
    return () => {
      unsubProd();
      unsubCat();
      unsubRev();
      unsubPromos();
    };
  }, [store.storeId]);

  const storePromos = useMemo(
    () => getStoreActivePromos(activePromos, store.storeId),
    [activePromos, store.storeId]
  );

  const categoryTabs = useMemo(() => {
    const names = new Set<string>();
    for (const c of categories) {
      if (c.isActive) names.add(c.name);
    }
    for (const p of products) {
      if (p.category) names.add(p.category);
    }
    return ['All', ...Array.from(names)];
  }, [categories, products]);

  const visibleProducts = useMemo(() => {
    if (selectedCategory === 'All') return products;
    return products.filter((p) => p.category === selectedCategory);
  }, [products, selectedCategory]);

  const acceptingOrders = isStoreCurrentlyAcceptingOrders(store);

  const storeUnreadCount = useMemo(() => {
    if (!user || user.uid === store.ownerUid || !existingConversation) return 0;
    return Math.max(0, Math.floor(Number(existingConversation.unreadCustomerCount) || 0));
  }, [user, store.ownerUid, existingConversation]);

  const storeUnreadBadge = formatUnreadBadgeCount(storeUnreadCount);

  const handleSubmitReview = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) {
      onRequireAuth();
      return;
    }
    setSubmittingReview(true);
    setReviewMsg(null);
    try {
      await submitStoreReview({
        store,
        customerId: user.uid,
        customerName: profile?.displayName || user.displayName || 'Bailen Customer',
        rating,
        comment,
      });
      setComment('');
      setReviewMsg('Thank you! Your review has been posted.');
    } catch (err) {
      setReviewMsg(err instanceof Error ? err.message : 'Unable to save review.');
    } finally {
      setSubmittingReview(false);
    }
  };

  const isOwnStore = Boolean(user && store.ownerUid && user.uid === store.ownerUid);
  const canMessageStore =
    store.approvalStatus === 'APPROVED' &&
    Boolean(store.isActive) &&
    !isOwnStore;

  const handleMessageStoreClick = () => {
    if (isOwnStore) {
      if (onOpenSellerMessages) {
        onOpenSellerMessages();
      } else {
        setSection('chat');
      }
      return;
    }
    if (!user) {
      onRequireAuth();
      return;
    }
    if (onMessageStore) {
      onMessageStore(store);
      return;
    }
    setSection('chat');
  };

  return (
    <div className="space-y-6">
      {/* Top Back Bar with Direct Message Icon */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-2 text-xs sm:text-sm font-semibold text-zinc-700 hover:text-[#991B1B] transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          Back to Bailen Marketplace
        </button>

        {(canMessageStore || isOwnStore) && (
          <button
            type="button"
            onClick={handleMessageStoreClick}
            aria-label={
              isOwnStore
                ? 'Open Store Messages'
                : storeUnreadCount > 0
                ? `Message ${store.name} (${storeUnreadCount} unread)`
                : `Message ${store.name}`
            }
            title={isOwnStore ? 'Open Store Messages' : `Message ${store.name}`}
            className="relative min-h-[38px] px-3 py-1.5 rounded-xl bg-white border border-zinc-200 hover:border-[#991B1B]/50 hover:bg-red-50/40 text-zinc-800 hover:text-[#991B1B] text-xs font-semibold inline-flex items-center gap-1.5 shadow-xs transition-colors shrink-0"
          >
            <MessageSquare className="w-4 h-4 text-[#991B1B]" />
            <span>{isOwnStore ? 'Messages' : 'Message'}</span>
            {storeUnreadBadge && (
              <span
                aria-label={`${storeUnreadCount} unread message${storeUnreadCount === 1 ? '' : 's'} from ${store.name}`}
                className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white ring-2 ring-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shadow-xs"
              >
                {storeUnreadBadge}
              </span>
            )}
          </button>
        )}
      </div>

      {/* Storefront Hero Banner */}
      <section
        aria-label={`${store.name} header`}
        className="rounded-3xl overflow-hidden border border-zinc-200 bg-white shadow-sm"
      >
        {/* Separate Fixed-Height Responsive Cover Photo Section */}
        <div className="relative z-0 w-full h-44 sm:h-60 md:h-64 overflow-hidden bg-zinc-900">
          <FoodImage
            src={store.coverPhotoUrl}
            alt={`${store.name} cover photo`}
            aspectClass="w-full h-full"
          />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-black/20 to-transparent" />
          <div className="absolute top-3.5 right-3.5 sm:top-4 sm:right-4 z-10">
            <span
              className={`inline-flex items-center px-3 py-1 rounded-lg text-xs font-bold uppercase tracking-wide shadow-sm ${
                acceptingOrders
                  ? 'bg-emerald-600 text-white'
                  : 'bg-zinc-900/90 text-red-300 border border-red-400/40'
              }`}
            >
              {store.temporaryClosure
                ? 'Temporarily Closed'
                : store.isOpen
                ? 'Open Now'
                : 'Closed'}
            </span>
          </div>
        </div>

        {/* Separate Store Information Section Below Cover Photo */}
        <div className="relative z-10 bg-white px-4 sm:px-7 pt-5 sm:pt-6 pb-6 border-t border-zinc-100">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 sm:gap-5">
            <div className="flex items-end gap-3.5 sm:gap-4 min-w-0 flex-1">
              <div className="w-16 h-16 sm:w-20 sm:h-20 md:w-24 md:h-24 rounded-2xl overflow-hidden border-2 border-zinc-200 bg-zinc-900 shadow-md shrink-0">
                <FoodImage
                  src={store.logoUrl}
                  alt={`${store.name} logo`}
                  aspectClass="w-full h-full"
                />
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <h1 className="font-display text-xl sm:text-2xl md:text-3xl font-bold text-zinc-900 leading-tight break-words [overflow-wrap:anywhere]">
                  {store.name}
                </h1>
                <p className="text-xs sm:text-sm text-zinc-600 flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-[#991B1B]">{store.category}</span>
                  <span aria-hidden="true">·</span>
                  <span>Brgy. {store.barangay}, Bailen</span>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-600 tabular-nums">
                    <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500 shrink-0" />
                    {store.ratingCount > 0
                      ? `${store.ratingAverage.toFixed(1)} (${store.ratingCount})`
                      : 'New Store'}
                  </span>
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center lg:flex-col lg:items-end gap-2.5 sm:gap-3 shrink-0">
              <div className="flex items-center gap-1.5 text-xs sm:text-sm text-zinc-600">
                <Clock className="w-4 h-4 text-[#991B1B] shrink-0" />
                <span className="tabular-nums">{store.operatingHours}</span>
              </div>

              {(canMessageStore || isOwnStore) && (
                <button
                  type="button"
                  onClick={handleMessageStoreClick}
                  className="relative min-h-[44px] w-full sm:w-auto px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2 shadow-xs transition-colors whitespace-nowrap shrink-0"
                >
                  <MessageSquare className="w-4 h-4 shrink-0" />
                  <span>{isOwnStore ? 'Store Messages' : 'Message Store'}</span>
                  {storeUnreadBadge && (
                    <span
                      aria-label={`${storeUnreadCount} unread message${storeUnreadCount === 1 ? '' : 's'} from ${store.name}`}
                      className="min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white ring-2 ring-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shadow-xs"
                    >
                      {storeUnreadBadge}
                    </span>
                  )}
                </button>
              )}
            </div>
          </div>

          <p className="text-sm text-zinc-700 mt-4 leading-relaxed max-w-3xl">
            {store.description}
          </p>

          {!acceptingOrders && (
            <div className="mt-4 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-950 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>
                {store.temporaryClosure && store.temporaryClosureReason
                  ? `Temporarily Closed: ${store.temporaryClosureReason}`
                  : 'This store is currently closed and not accepting new orders right now. You can still browse their menu.'}
              </span>
            </div>
          )}

          {/* Storefront Section Tabs */}
          <div className="flex items-center gap-1 mt-5 pt-4 border-t border-zinc-200 carousel-scroll-x no-scrollbar">
            {(
              [
                ['menu', `Menu (${products.length})`],
                ['info', 'Store Info'],
                ['reviews', `Reviews (${reviews.length})`],
                ['chat', 'Message Store'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSection(key)}
                className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors ${
                  section === key
                    ? 'bg-[#991B1B] text-white'
                    : 'text-zinc-600 hover:text-zinc-900 hover:bg-zinc-100'
                }`}
              >
                {key === 'chat' && <MessageSquare className="w-3.5 h-3.5 shrink-0" />}
                <span>{label}</span>
                {key === 'chat' && storeUnreadBadge && (
                  <span
                    aria-label={`${storeUnreadCount} unread message${storeUnreadCount === 1 ? '' : 's'}`}
                    className={`min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white font-mono-num text-[10px] font-bold leading-none flex items-center justify-center shadow-xs ${
                      section === 'chat' ? 'ring-1 ring-white/40' : ''
                    }`}
                  >
                    {storeUnreadBadge}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Section: MENU */}
      {section === 'menu' && (
        <div className="space-y-4">
          {categoryTabs.length > 1 && (
            <div className="flex items-center gap-2 carousel-scroll-x no-scrollbar pb-1">
              {categoryTabs.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap transition-colors ${
                    selectedCategory === cat
                      ? 'bg-zinc-900 text-white'
                      : 'bg-white border border-zinc-200 text-zinc-700 hover:border-zinc-400'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          )}

          {storePromos.length > 0 && (
            <div className="mb-4 flex gap-2.5 overflow-x-auto pb-1">
              {storePromos.map((promo) => (
                <div
                  key={promo.code}
                  className="shrink-0 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-left"
                >
                  <div className="flex items-center gap-2">
                    <Tag className="h-3.5 w-3.5 text-rose-600" />
                    <span className="font-mono text-xs font-extrabold text-rose-800">
                      {promo.code}
                    </span>
                    <span className="rounded bg-rose-600 px-1.5 py-0.5 text-[10px] font-bold text-white">
                      {formatPromoBadgeLabel(promo)}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] font-medium text-rose-900">{promo.title}</p>
                  <p className="text-[10px] text-rose-700/90">
                    {promo.minOrderAmount > 0
                      ? `Min. order ${formatPeso(promo.minOrderAmount)}`
                      : 'No minimum spend'}
                    {promo.expiresAtMs > 0
                      ? ` · Ends ${new Date(promo.expiresAtMs).toLocaleDateString('en-PH')}`
                      : ''}
                  </p>
                </div>
              ))}
            </div>
          )}

          {loadingMenu ? (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
              {[1, 2, 3, 4].map((n) => (
                <div
                  key={n}
                  className="min-w-0 bg-white border border-zinc-200/90 rounded-2xl shadow-sm overflow-hidden animate-pulse flex flex-col"
                >
                  <div className="aspect-square bg-zinc-200" />
                  <div className="p-3 sm:p-4 space-y-2.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-2">
                      <div className="h-2.5 w-16 bg-zinc-200 rounded" />
                      <div className="h-4 w-full bg-zinc-200 rounded" />
                      <div className="h-3 w-4/5 bg-zinc-100 rounded" />
                    </div>
                    <div className="pt-2.5 border-t border-zinc-100 space-y-2">
                      <div className="h-4 w-20 bg-zinc-200 rounded" />
                      <div className="h-9 w-full bg-zinc-200 rounded-xl" />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : visibleProducts.length === 0 ? (
            <div className="rounded-2xl border border-zinc-200 bg-white p-12 text-center space-y-2">
              <UtensilsCrossed className="w-8 h-8 text-zinc-400 mx-auto" />
              <p className="text-sm font-semibold text-zinc-800">No dishes listed yet</p>
              <p className="text-xs text-zinc-500">
                Check back shortly as {store.name} finishes adding dishes to their menu.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4 lg:gap-5">
              {visibleProducts.map((product) => {
                const hasCustomizations =
                  Boolean(product.customizationEnabled) &&
                  Array.isArray(product.customizationGroups) &&
                  product.customizationGroups.length > 0;
                const canOrder = !isPreLaunchMode && acceptingOrders && product.isAvailable;
                const promoBadge = getBestDishPromoBadge(
                  storePromos,
                  product.id,
                  store.storeId,
                  product.price
                );

                return (
                  <article
                    key={product.id}
                    className={`min-w-0 bg-white border rounded-2xl shadow-sm overflow-hidden flex flex-col transition-all duration-200 ${
                      !product.isAvailable
                        ? 'border-zinc-200/80'
                        : 'border-zinc-200/90 hover:-translate-y-0.5 hover:shadow-md'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!canOrder}
                      onClick={() => canOrder && onAddProduct(product, store)}
                      className="relative w-full text-left focus:outline-none group overflow-hidden bg-zinc-100 disabled:cursor-default"
                    >
                      <FoodImage
                        src={product.imageUrl}
                        alt={product.name}
                        aspectClass="aspect-square"
                        className={
                          !product.isAvailable
                            ? 'brightness-75 grayscale-[35%]'
                            : 'group-hover:scale-[1.03] transition-transform duration-300'
                        }
                      />
                      {promoBadge && product.isAvailable && (
                        <span
                          className={`absolute top-2 left-2 rounded-md px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide shadow ${
                            promoBadge.isFreeShipping
                              ? 'bg-emerald-600 text-white'
                              : 'bg-[#991B1B] text-white'
                          }`}
                        >
                          {promoBadge.badgeText}
                        </span>
                      )}
                      {!product.isAvailable && (
                        <div className="absolute inset-0 bg-black/45 flex items-center justify-center p-2 pointer-events-none">
                          <span className="px-2.5 sm:px-3.5 py-1 sm:py-1.5 rounded-lg bg-[#991B1B] text-white text-[10px] sm:text-xs font-extrabold uppercase tracking-widest shadow-md border border-white/25">
                            SOLD OUT
                          </span>
                        </div>
                      )}
                    </button>

                    <div className="p-3 sm:p-4 flex-1 flex flex-col justify-between gap-2.5 sm:gap-3 min-w-0">
                      <button
                        type="button"
                        disabled={!canOrder}
                        onClick={() => canOrder && onAddProduct(product, store)}
                        className="space-y-1 text-left focus:outline-none group min-w-0 disabled:cursor-default"
                      >
                        <div className="flex items-center justify-between gap-1.5 text-[10px] sm:text-[11px] leading-tight">
                          <span className="font-semibold uppercase tracking-wide text-zinc-500 truncate">
                            {product.category}
                          </span>
                          <span
                            className={`font-bold shrink-0 ${
                              product.isAvailable
                                ? 'text-emerald-700'
                                : 'text-[#991B1B] uppercase tracking-wide'
                            }`}
                          >
                            {product.isAvailable ? 'Available' : 'Sold Out'}
                          </span>
                        </div>

                        <h3 className="text-[13px] sm:text-[15px] font-bold text-zinc-900 group-hover:text-[#991B1B] transition-colors leading-snug line-clamp-2">
                          {product.name}
                        </h3>

                        <p className="text-[11px] sm:text-xs text-zinc-500 leading-relaxed line-clamp-2">
                          {product.description}
                        </p>

                        {(product.servingSize || hasCustomizations) && (
                          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 pt-0.5 text-[10px] sm:text-[11px] text-zinc-400">
                            {product.servingSize && (
                              <span className="truncate max-w-full">{product.servingSize}</span>
                            )}
                            {product.servingSize && hasCustomizations && (
                              <span aria-hidden="true">·</span>
                            )}
                            {hasCustomizations && (
                              <span className="text-amber-700 font-semibold truncate">
                                Customizable
                              </span>
                            )}
                          </div>
                        )}
                      </button>

                      <div className="pt-2.5 border-t border-zinc-100 flex flex-col gap-2 min-w-0">
                        <div className="flex items-baseline justify-between gap-1.5 min-w-0">
                          <div className="flex items-baseline gap-1.5 min-w-0">
                            <span className="font-mono-num text-sm sm:text-base font-bold text-[#991B1B] tabular-nums truncate">
                              {promoBadge && !promoBadge.isFreeShipping
                                ? formatPeso(promoBadge.discountedPrice)
                                : formatPeso(product.price)}
                            </span>
                            {promoBadge && !promoBadge.isFreeShipping && (
                              <span className="font-mono-num text-[10px] sm:text-xs text-zinc-400 line-through tabular-nums">
                                {formatPeso(promoBadge.originalPrice)}
                              </span>
                            )}
                          </div>
                          {promoBadge ? (
                            <span className="text-[9.5px] font-mono font-bold text-rose-700 shrink-0">
                              {promoBadge.promo.code}
                            </span>
                          ) : hasCustomizations ? (
                            <span className="text-[10px] text-zinc-400 shrink-0">Base price</span>
                          ) : null}
                        </div>

                        {isPreLaunchMode ? (
                          <button
                            type="button"
                            disabled
                            className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-amber-100 border border-amber-200 text-amber-900 text-[11px] sm:text-xs font-bold cursor-not-allowed flex items-center justify-center"
                          >
                            Pre-Launch · Jan 2027
                          </button>
                        ) : !product.isAvailable ? (
                          <button
                            type="button"
                            disabled
                            className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-zinc-200 text-zinc-500 text-[11px] sm:text-xs font-extrabold uppercase tracking-wider cursor-not-allowed flex items-center justify-center"
                          >
                            SOLD OUT
                          </button>
                        ) : !acceptingOrders ? (
                          <button
                            type="button"
                            disabled
                            className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-zinc-200 text-zinc-500 text-[11px] sm:text-xs font-bold cursor-not-allowed flex items-center justify-center"
                          >
                            Store Closed
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onAddProduct(product, store)}
                            className="w-full min-h-[38px] sm:min-h-[40px] px-2.5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold transition-colors flex items-center justify-center gap-1.5"
                          >
                            {hasCustomizations ? (
                              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                            ) : (
                              <Plus className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                            )}
                            <span className="truncate">
                              {hasCustomizations ? 'Customize' : 'Add to Cart'}
                            </span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Section: STORE INFO */}
      {section === 'info' && (
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 grid sm:grid-cols-2 gap-5 text-sm">
          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Store className="w-3.5 h-3.5 text-[#991B1B]" />
              Category &amp; Specialties
            </span>
            <p className="font-semibold text-zinc-900">{store.category}</p>
            <p className="text-zinc-600 text-xs">{store.specialties}</p>
          </div>

          <div className="space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-[#991B1B]" />
              Operating Hours
            </span>
            <p className="font-semibold text-zinc-900">{store.operatingHours}</p>
            <p className="text-xs text-zinc-500">
              Status: {acceptingOrders ? 'Currently Accepting Orders' : 'Currently Closed'}
            </p>
          </div>

          <div className="sm:col-span-2 space-y-1">
            <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#991B1B]" />
              Bailen Kitchen Location
            </span>
            <p className="font-semibold text-zinc-900">{store.completeAddress}</p>
            <p className="text-xs text-zinc-500">
              Delivery across all 14 barangays of General Emilio Aguinaldo (Bailen), Cavite · Cash
              on Delivery (COD)
            </p>
          </div>
        </div>
      )}

      {/* Section: REVIEWS */}
      {section === 'reviews' && (
        <div className="grid lg:grid-cols-12 gap-5">
          <form
            onSubmit={handleSubmitReview}
            className="lg:col-span-5 rounded-2xl border border-zinc-200 bg-white p-5 space-y-4 h-fit"
          >
            <h3 className="font-display text-lg font-bold text-zinc-900">Leave a Store Review</h3>
            <div className="flex items-center gap-1.5">
              {[1, 2, 3, 4, 5].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setRating(star)}
                  className="p-1"
                  aria-label={`Rate ${star} stars`}
                >
                  <Star
                    className={`w-6 h-6 ${
                      star <= rating
                        ? 'fill-amber-400 text-amber-500'
                        : 'text-zinc-300 hover:text-amber-300'
                    }`}
                  />
                </button>
              ))}
              <span className="ml-2 text-xs font-semibold text-zinc-600">{rating} / 5</span>
            </div>

            <textarea
              rows={3}
              maxLength={400}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder="Share your experience with their food quality and service..."
              className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-300 text-sm text-zinc-900 focus:outline-none focus:border-[#991B1B] resize-none"
            />

            {reviewMsg && <p className="text-xs font-medium text-emerald-700">{reviewMsg}</p>}

            <button
              type="submit"
              disabled={submittingReview}
              className="w-full py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-sm font-semibold disabled:opacity-60"
            >
              {submittingReview ? 'Submitting...' : user ? 'Submit Review' : 'Sign In to Review'}
            </button>
          </form>

          <div className="lg:col-span-7 rounded-2xl border border-zinc-200 bg-white divide-y divide-zinc-200 overflow-hidden">
            {reviews.length === 0 ? (
              <div className="p-10 text-center text-xs text-zinc-500">
                No reviews yet for {store.name}. Be the first to rate their food!
              </div>
            ) : (
              reviews.map((rev) => (
                <div key={rev.reviewId} className="p-4 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-zinc-900">{rev.customerName}</span>
                    <span className="text-xs text-zinc-400">{formatDate(rev.createdAt)}</span>
                  </div>
                  <div className="flex items-center gap-0.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <Star
                        key={s}
                        className={`w-3.5 h-3.5 ${
                          s <= rev.rating ? 'fill-amber-400 text-amber-500' : 'text-zinc-200'
                        }`}
                      />
                    ))}
                  </div>
                  {rev.comment && (
                    <p className="text-xs sm:text-sm text-zinc-700 leading-relaxed">{rev.comment}</p>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Section: MESSAGE STORE */}
      {section === 'chat' && (
        <div className="max-w-3xl space-y-3">
          {chatErrorMsg && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-xs text-red-800">
              {chatErrorMsg}
            </div>
          )}

          {!user ? (
            <div className="rounded-2xl border border-zinc-200 bg-white overflow-hidden">
              <div className="px-5 py-3.5 border-b border-zinc-200 flex items-center gap-2 bg-[#141416] text-white">
                <MessageSquare className="w-4 h-4 text-amber-400" />
                <h3 className="text-sm font-bold">Direct Message to {store.name}</h3>
              </div>
              <div className="p-8 text-center space-y-3">
                <p className="text-sm text-zinc-600 max-w-md mx-auto">
                  Sign in to message {store.name} directly about dish availability, ingredients,
                  menu options, or your orders.
                </p>
                <button
                  type="button"
                  onClick={onRequireAuth}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs sm:text-sm font-semibold transition-colors"
                >
                  Sign In to Message Store
                </button>
              </div>
            </div>
          ) : (
            <StoreChatThread
              store={store}
              existingConversation={existingConversation}
              customerId={user.uid}
              customerName={profile?.displayName || user.displayName || 'Bailen Customer'}
              customerPhotoUrl={profile?.photoURL || user.photoURL || ''}
              orders={customerOrders}
              compactHeight
              isVisible={section === 'chat'}
              onError={(title, body) => {
                setChatErrorMsg(`${title}: ${body}`);
                onChatError?.(title, body);
              }}
            />
          )}
        </div>
      )}
    </div>
  );
}
