import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Edit3,
  ExternalLink,
  Eye,
  FileText,
  Layers,
  Loader2,
  MapPin,
  Megaphone,
  PauseCircle,
  PlayCircle,
  Search,
  ShieldCheck,
  Sparkles,
  Star,
  Store,
  Tag,
  X,
  XCircle,
} from 'lucide-react';
import { BAILEN_BARANGAYS, formatBailenBarangayDisplay, OUTSIDE_SERVICE_AREA_MESSAGE } from '../lib/bailen';
import { isPointInBailenPolygon } from '../lib/deliveryCoverage';
import { buildGoogleMapsPinUrl } from '../lib/maps';
import {
  adminApproveStoreApplication,
  adminBroadcastToSellers,
  adminRejectStoreApplication,
  adminRequestAdditionalStoreDocs,
  adminUpdateStoreFeatured,
  adminUpdateStoreInfo,
  adminUpdateStoreStatus,
  isStoreEligibleForMarketplace,
  isStoreFeaturedOnHomepage,
  subscribeToAllStoreApplicationsAdmin,
  subscribeToAllStoresAdmin,
} from '../lib/marketplace';
import {
  DEFAULT_MAIN_CATEGORIES,
  adminReviewCategoryChangeRequest,
  adminUpdateStoreBusinessCategories,
  getMainCategoryById,
  resolveStoreBusinessCategories,
  subscribeToMainCategories,
} from '../lib/marketplaceCategories';
import { adminReinstateSuspendedStore } from '../lib/sellerGovernance';
import {
  STORE_CATEGORIES,
  type MainProductCategory,
  type MarketplaceStore,
  type StoreApplication,
} from '../types';
import { AdminMainCategoriesPanel } from './AdminMainCategoriesPanel';
import { FoodImage } from './FoodImage';

type StoreFilter =
  | 'all'
  | 'pending'
  | 'docs_requested'
  | 'category_requests'
  | 'approved'
  | 'featured'
  | 'suspended_inactive'
  | 'rejected';

interface AdminStoreManagementPanelProps {
  adminUid: string;
  initialFilter?: StoreFilter | null;
  initialStoreId?: string | null;
  initialApplicationId?: string | null;
  onConsumeDeepLink?: () => void;
  onPendingCountChange?: (count: number) => void;
}

function formatTimestamp(val: unknown): string {
  if (!val) return '—';
  if (
    typeof val === 'object' &&
    val !== null &&
    'toDate' in val &&
    typeof (val as { toDate: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toLocaleString('en-PH', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  }
  return '—';
}

export function AdminStoreManagementPanel({
  adminUid,
  initialFilter = null,
  initialStoreId = null,
  initialApplicationId = null,
  onConsumeDeepLink,
  onPendingCountChange,
}: AdminStoreManagementPanelProps) {
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [applications, setApplications] = useState<StoreApplication[]>([]);
  const [mainCategories, setMainCategories] = useState<MainProductCategory[]>(DEFAULT_MAIN_CATEGORIES);
  const [viewMode, setViewMode] = useState<'stores' | 'main_categories'>('stores');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<StoreFilter>(initialFilter || 'all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [search, setSearch] = useState('');

  const [selectedStoreId, setSelectedStoreId] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Action prompts inside inspection modal
  const [rejectReason, setRejectReason] = useState('');
  const [docsNote, setDocsNote] = useState('');
  const [suspendReason, setSuspendReason] = useState('');
  const [activePrompt, setActivePrompt] = useState<'reject' | 'docs' | 'suspend' | 'edit' | null>(
    null
  );

  // Business Category Admin Controls
  const [editBusinessCategories, setEditBusinessCategories] = useState<string[]>([]);
  const [categoryRejectReason, setCategoryRejectReason] = useState('');
  const [showCategoryRejectInput, setShowCategoryRejectInput] = useState(false);

  // Featured controls
  const [featuredPriorityInput, setFeaturedPriorityInput] = useState('10');

  // Edit form
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editCategory, setEditCategory] = useState<string>(STORE_CATEGORIES[0]);
  const [editSpecialties, setEditSpecialties] = useState('');
  const [editHours, setEditHours] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editBarangay, setEditBarangay] = useState<string>(BAILEN_BARANGAYS[0]);
  const [editStreet, setEditStreet] = useState('');

  // Image lightbox
  const [lightboxImage, setLightboxImage] = useState<{ src: string; title: string } | null>(null);

  // Broadcast to Sellers
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastTitle, setBroadcastTitle] = useState('');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const [broadcasting, setBroadcasting] = useState(false);

  useEffect(() => {
    let loadedStores = false;
    let loadedApps = false;
    const unsubStores = subscribeToAllStoresAdmin(
      (list) => {
        setStores(list);
        loadedStores = true;
        if (loadedStores && loadedApps) setLoading(false);
      },
      () => setLoading(false)
    );
    const unsubApps = subscribeToAllStoreApplicationsAdmin(
      (list) => {
        setApplications(list);
        loadedApps = true;
        if (loadedStores && loadedApps) setLoading(false);
      },
      () => setLoading(false)
    );
    const unsubMainCats = subscribeToMainCategories((cats) => {
      if (cats.length > 0) setMainCategories(cats);
    });
    return () => {
      unsubStores();
      unsubApps();
      unsubMainCats();
    };
  }, []);

  const appByStoreId = useMemo(() => {
    const map = new Map<string, StoreApplication>();
    for (const app of applications) {
      if (!map.has(app.storeId)) {
        map.set(app.storeId, app);
      }
    }
    return map;
  }, [applications]);

  const counts = useMemo(() => {
    let pending = 0;
    let docsRequested = 0;
    let categoryRequests = 0;
    let approved = 0;
    let featured = 0;
    let suspendedInactive = 0;
    let rejected = 0;

    for (const s of stores) {
      const app = appByStoreId.get(s.storeId);
      if (app?.status === 'DOCS_REQUESTED') docsRequested += 1;
      if (s.pendingCategoryRequest?.status === 'PENDING') categoryRequests += 1;
      if (s.approvalStatus === 'PENDING') pending += 1;
      else if (s.approvalStatus === 'APPROVED' && s.isActive) {
        approved += 1;
        if (isStoreFeaturedOnHomepage(s)) featured += 1;
      } else if (s.approvalStatus === 'SUSPENDED' || s.approvalStatus === 'INACTIVE') {
        suspendedInactive += 1;
      } else if (s.approvalStatus === 'REJECTED') {
        rejected += 1;
      }
    }
    return {
      pending,
      docsRequested,
      categoryRequests,
      approved,
      featured,
      suspendedInactive,
      rejected,
    };
  }, [stores, appByStoreId]);

  useEffect(() => {
    onPendingCountChange?.(counts.pending);
  }, [counts.pending, onPendingCountChange]);

  const filteredStores = useMemo(() => {
    const q = search.trim().toLowerCase();
    return stores.filter((s) => {
      const app = appByStoreId.get(s.storeId);
      if (filter === 'pending' && s.approvalStatus !== 'PENDING') return false;
      if (filter === 'docs_requested' && app?.status !== 'DOCS_REQUESTED') return false;
      if (filter === 'category_requests' && s.pendingCategoryRequest?.status !== 'PENDING') {
        return false;
      }
      if (filter === 'approved' && !(s.approvalStatus === 'APPROVED' && s.isActive)) return false;
      if (filter === 'featured' && !isStoreFeaturedOnHomepage(s)) return false;
      if (
        filter === 'suspended_inactive' &&
        s.approvalStatus !== 'SUSPENDED' &&
        s.approvalStatus !== 'INACTIVE'
      ) {
        return false;
      }
      if (filter === 'rejected' && s.approvalStatus !== 'REJECTED') return false;

      if (categoryFilter !== 'all') {
        const cats = resolveStoreBusinessCategories(s);
        if (!cats.includes(categoryFilter)) return false;
      }

      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.barangay.toLowerCase().includes(q) ||
        s.category.toLowerCase().includes(q) ||
        s.ownerEmail.toLowerCase().includes(q)
      );
    });
  }, [stores, appByStoreId, filter, categoryFilter, search]);

  const selectedStore = useMemo(
    () => stores.find((s) => s.storeId === selectedStoreId) || null,
    [stores, selectedStoreId]
  );
  const selectedApp = selectedStore ? appByStoreId.get(selectedStore.storeId) || null : null;

  const openInspector = (store: MarketplaceStore) => {
    setSelectedStoreId(store.storeId);
    setActivePrompt(null);
    setRejectReason('');
    setDocsNote('');
    setSuspendReason('');
    setCategoryRejectReason('');
    setShowCategoryRejectInput(false);
    setEditBusinessCategories(resolveStoreBusinessCategories(store));
    setFeedback(null);
    setFeaturedPriorityInput(String(store.featuredPriority || 10));
    setEditName(store.name);
    setEditDesc(store.description);
    setEditCategory(store.category || STORE_CATEGORIES[0]);
    setEditSpecialties(store.specialties);
    setEditHours(store.operatingHours);
    setEditPhone(store.ownerPhone);
    setEditBarangay(store.barangay || BAILEN_BARANGAYS[0]);
    setEditStreet(store.streetAddress);
  };

  useEffect(() => {
    if (initialFilter) {
      setFilter(initialFilter);
    }
  }, [initialFilter]);

  useEffect(() => {
    if (!initialStoreId && !initialApplicationId) return;
    if (stores.length === 0) return;

    const matchedByApp = initialApplicationId
      ? applications.find((a) => a.applicationId === initialApplicationId)
      : undefined;
    const targetStoreId = initialStoreId || matchedByApp?.storeId || '';
    if (!targetStoreId) return;

    const matchedStore = stores.find((s) => s.storeId === targetStoreId);
    if (!matchedStore) return;

    if (matchedStore.approvalStatus === 'PENDING') {
      setFilter('pending');
    }
    setSelectedStoreId(matchedStore.storeId);
    setActivePrompt(null);
    setRejectReason('');
    setDocsNote('');
    setSuspendReason('');
    setCategoryRejectReason('');
    setShowCategoryRejectInput(false);
    setEditBusinessCategories(resolveStoreBusinessCategories(matchedStore));
    setFeedback(null);
    setFeaturedPriorityInput(String(matchedStore.featuredPriority || 10));
    setEditName(matchedStore.name);
    setEditDesc(matchedStore.description);
    setEditCategory(matchedStore.category || STORE_CATEGORIES[0]);
    setEditSpecialties(matchedStore.specialties);
    setEditHours(matchedStore.operatingHours);
    setEditPhone(matchedStore.ownerPhone);
    setEditBarangay(matchedStore.barangay || BAILEN_BARANGAYS[0]);
    setEditStreet(matchedStore.streetAddress);
    onConsumeDeepLink?.();
  }, [initialStoreId, initialApplicationId, stores, applications, onConsumeDeepLink]);

  const toggleEditBusinessCategory = (categoryId: string) => {
    setEditBusinessCategories((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId]
    );
  };

  const runAction = async (key: string, fn: () => Promise<void>, successMsg: string) => {
    setBusyAction(key);
    setFeedback(null);
    try {
      await fn();
      setFeedback({ kind: 'ok', text: successMsg });
      setActivePrompt(null);
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Action failed. Please try again.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleBroadcastSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setBroadcasting(true);
    setFeedback(null);
    try {
      const sentCount = await adminBroadcastToSellers({
        stores,
        title: broadcastTitle,
        message: broadcastMessage,
      });
      setBroadcastOpen(false);
      setBroadcastTitle('');
      setBroadcastMessage('');
      setFeedback({
        kind: 'ok',
        text: `Announcement sent to ${sentCount} approved Bailen store${sentCount === 1 ? '' : 's'}.`,
      });
    } catch (err) {
      setFeedback({
        kind: 'err',
        text: err instanceof Error ? err.message : 'Failed to send announcement.',
      });
    } finally {
      setBroadcasting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-serif text-xl sm:text-2xl font-bold text-white">
            Store &amp; Marketplace Management
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-0.5">
            Review Bailen food store applications, manage Homepage Main Categories, verify seller
            categories, and control Featured Stores.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => setViewMode('stores')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                viewMode === 'stores'
                  ? 'bg-[#991B1B] text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>Stores ({stores.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('main_categories')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                viewMode === 'main_categories'
                  ? 'bg-[#991B1B] text-white'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Main Categories ({mainCategories.length})</span>
            </button>
          </div>
          <button
            type="button"
            onClick={() => setBroadcastOpen(true)}
            disabled={counts.approved === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 text-xs sm:text-sm font-semibold disabled:opacity-40 transition-colors"
          >
            <Megaphone className="w-4 h-4" />
            Announce ({counts.approved})
          </button>
        </div>
      </div>

      {viewMode === 'main_categories' ? (
        <AdminMainCategoriesPanel
          stores={stores}
          onNotify={(text, tone) =>
            setFeedback({ kind: tone === 'error' ? 'err' : 'ok', text })
          }
        />
      ) : (
        <>
          {/* KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Pending Approval</span>
                <Clock className="w-4 h-4 text-amber-400" />
              </div>
              <p className="mt-2 text-2xl font-bold text-amber-300 tabular-nums">{counts.pending}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Approved &amp; Live</span>
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
              </div>
              <p className="mt-2 text-2xl font-bold text-emerald-300 tabular-nums">{counts.approved}</p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Category Requests</span>
                <Tag className="w-4 h-4 text-amber-400" />
              </div>
              <p className="mt-2 text-2xl font-bold text-amber-300 tabular-nums">
                {counts.categoryRequests}
              </p>
            </div>
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>Suspended / Inactive</span>
                <PauseCircle className="w-4 h-4 text-red-400" />
              </div>
              <p className="mt-2 text-2xl font-bold text-zinc-300 tabular-nums">
                {counts.suspendedInactive}
              </p>
            </div>
          </div>

          {feedback && !selectedStore && (
            <div
              className={`rounded-xl border px-4 py-3 text-xs sm:text-sm flex items-center justify-between gap-3 ${
                feedback.kind === 'ok'
                  ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
                  : 'border-red-500/40 bg-red-950/40 text-red-200'
              }`}
            >
              <span>{feedback.text}</span>
              <button type="button" onClick={() => setFeedback(null)} className="text-current opacity-70 hover:opacity-100">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Filter & Search Bar */}
          <div className="flex flex-col gap-3">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                {(
                  [
                    ['all', `All (${stores.length})`],
                    ['pending', `Pending (${counts.pending})`],
                    ['docs_requested', `Docs Req (${counts.docsRequested})`],
                    ['category_requests', `Cat Requests (${counts.categoryRequests})`],
                    ['approved', `Approved (${counts.approved})`],
                    ['featured', `Featured (${counts.featured})`],
                    ['suspended_inactive', `Suspended/Inactive (${counts.suspendedInactive})`],
                    ['rejected', `Rejected (${counts.rejected})`],
                  ] as [StoreFilter, string][]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                      filter === key
                        ? 'bg-[#991B1B] text-white'
                        : 'bg-zinc-900 text-zinc-400 hover:text-zinc-200 border border-zinc-800'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <select
                  aria-label="Filter stores by Main Category"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-400"
                >
                  <option value="all">All Categories</option>
                  {mainCategories.map((cat) => (
                    <option key={cat.categoryId} value={cat.categoryId}>
                      {cat.categoryIcon} {cat.categoryName}
                    </option>
                  ))}
                </select>
                <div className="relative w-full lg:w-64">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search store, owner, barangay..."
                    className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
              </div>
            </div>
          </div>

      {/* Store List */}
      {loading ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-12 flex items-center justify-center gap-2 text-sm text-zinc-400">
          <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
          Loading marketplace stores...
        </div>
      ) : filteredStores.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/40 p-12 text-center space-y-2">
          <Store className="w-9 h-9 text-zinc-600 mx-auto" />
          <p className="text-sm font-medium text-zinc-300">No stores match this view.</p>
          <p className="text-xs text-zinc-500">
            New local food store registrations from Bailen will appear here in real time.
          </p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {filteredStores.map((store) => {
            const app = appByStoreId.get(store.storeId);
            const featuredLive = isStoreFeaturedOnHomepage(store);
            const eligible = isStoreEligibleForMarketplace(store);

            return (
              <div
                key={store.storeId}
                className="rounded-2xl border border-zinc-800 bg-zinc-900/70 overflow-hidden flex flex-col hover:border-zinc-700 transition-colors"
              >
                <div className="relative h-32 bg-zinc-950">
                  <FoodImage
                    src={store.coverPhotoUrl}
                    alt={store.name}
                    aspectClass="w-full h-full"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-zinc-950 via-zinc-950/35 to-transparent" />
                  <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5">
                    {featuredLive && (
                      <span className="px-2 py-0.5 rounded-md bg-amber-500 text-zinc-950 text-[11px] font-bold flex items-center gap-1">
                        <Sparkles className="w-3 h-3" />
                        Featured #{store.featuredPriority}
                      </span>
                    )}
                    <span
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold uppercase tracking-wide border ${
                        store.approvalStatus === 'APPROVED' && store.isActive
                          ? 'bg-emerald-950/85 border-emerald-500/40 text-emerald-300'
                          : store.approvalStatus === 'PENDING'
                          ? 'bg-amber-950/85 border-amber-500/40 text-amber-300'
                          : 'bg-red-950/85 border-red-500/40 text-red-300'
                      }`}
                    >
                      {app?.status === 'DOCS_REQUESTED' ? 'Docs Requested' : store.approvalStatus}
                    </span>
                  </div>
                </div>

                <div className="p-4 flex-1 flex flex-col gap-3">
                  <div className="flex items-start gap-3">
                    <div className="w-12 h-12 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-950 shrink-0 -mt-8 relative z-10 shadow-lg">
                      <FoodImage src={store.logoUrl} alt={store.name} aspectClass="w-full h-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-base font-bold text-white truncate">{store.name}</h3>
                      <p className="text-xs text-zinc-400 truncate">
                        {store.category} · Brgy. {store.barangay}
                      </p>
                    </div>
                  </div>

                  <p className="text-xs text-zinc-300 line-clamp-2">{store.description}</p>

                  {/* Main Business Category Badges & Pending Category Request Indicator */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {resolveStoreBusinessCategories(store).map((catId) => {
                      const cat = getMainCategoryById(mainCategories, catId);
                      return (
                        <span
                          key={catId}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-zinc-950 border border-zinc-800 text-[10px] font-semibold text-zinc-200"
                        >
                          <span>{cat?.categoryIcon || '🏷️'}</span>
                          <span>{cat?.categoryName || catId}</span>
                        </span>
                      );
                    })}
                    {store.pendingCategoryRequest?.status === 'PENDING' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/20 border border-amber-500/40 text-[10px] font-bold text-amber-300">
                        Category Request Pending
                      </span>
                    )}
                  </div>

                  <div className="text-[11px] text-zinc-400 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>Owner: {store.ownerName}</span>
                    <span>·</span>
                    <span>{store.ownerPhone}</span>
                    {eligible && (
                      <>
                        <span>·</span>
                        <span className={store.isOpen && !store.temporaryClosure ? 'text-emerald-400' : 'text-zinc-500'}>
                          {store.isOpen && !store.temporaryClosure ? 'Open' : 'Closed'}
                        </span>
                      </>
                    )}
                    {store.ratingCount > 0 && (
                      <>
                        <span>·</span>
                        <span className="inline-flex items-center gap-0.5 text-amber-300 tabular-nums">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {store.ratingAverage.toFixed(1)} ({store.ratingCount})
                        </span>
                      </>
                    )}
                    <span>·</span>
                    <span
                      className={
                        store.termsAccepted
                          ? 'text-emerald-400 font-medium'
                          : 'text-zinc-400'
                      }
                    >
                      {store.termsAccepted
                        ? `Terms v${store.acceptedTermsVersion || '1.0'} ✓`
                        : 'Legacy Terms'}
                    </span>
                    <span>·</span>
                    <span
                      className={
                        (store.strikeCount || 0) >= 3
                          ? 'text-red-400 font-bold'
                          : (store.strikeCount || 0) > 0
                          ? 'text-amber-300 font-semibold'
                          : 'text-zinc-400'
                      }
                    >
                      Strikes: {store.strikeCount || 0}/3
                    </span>
                  </div>

                  <div className="pt-2 mt-auto border-t border-zinc-800/80 flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => openInspector(store)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-white transition-colors"
                    >
                      <Eye className="w-3.5 h-3.5 text-amber-400" />
                      Inspect &amp; Manage
                    </button>

                    <div className="flex items-center gap-1.5">
                      {store.approvalStatus === 'PENDING' && (() => {
                        const storeGpsInside =
                          typeof store.latitude === 'number' &&
                          typeof store.longitude === 'number' &&
                          isPointInBailenPolygon(store.latitude, store.longitude);
                        return (
                          <button
                            type="button"
                            disabled={!storeGpsInside || busyAction === `approve_${store.storeId}`}
                            title={
                              storeGpsInside
                                ? 'Approve store'
                                : OUTSIDE_SERVICE_AREA_MESSAGE
                            }
                            onClick={() =>
                              void runAction(
                                `approve_${store.storeId}`,
                                () =>
                                  adminApproveStoreApplication({
                                    store,
                                    application: app,
                                    adminUid,
                                  }),
                                `"${store.name}" approved and Seller Dashboard activated!`
                              )
                            }
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                          >
                            {busyAction === `approve_${store.storeId}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            {storeGpsInside ? 'Approve' : 'Outside Bailen'}
                          </button>
                        );
                      })()}

                      {eligible && (
                        <button
                          type="button"
                          disabled={busyAction === `feat_${store.storeId}`}
                          onClick={() =>
                            void runAction(
                              `feat_${store.storeId}`,
                              () =>
                                adminUpdateStoreFeatured({
                                  store,
                                  isFeatured: !featuredLive,
                                  featuredActive: !featuredLive,
                                  featuredPriority: store.featuredPriority || 10,
                                }),
                              !featuredLive
                                ? `"${store.name}" added to Featured Stores.`
                                : `"${store.name}" removed from Featured Stores.`
                            )
                          }
                          className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                            featuredLive
                              ? 'bg-amber-500/20 border-amber-500/40 text-amber-300 hover:bg-amber-500/30'
                              : 'bg-zinc-950 border-zinc-700 text-zinc-300 hover:border-amber-500/50 hover:text-amber-300'
                          }`}
                        >
                          <Sparkles className="w-3.5 h-3.5" />
                          {featuredLive ? 'Unfeature' : 'Feature'}
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
        </>
      )}

      {/* Store Detail & Governance Modal */}
      {selectedStore && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-2 sm:p-4">
          <div className="relative w-full max-w-3xl max-h-[92vh] flex flex-col rounded-2xl border border-zinc-800 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-800 bg-zinc-950/90">
              <div className="min-w-0">
                <h3 className="font-serif text-lg font-bold text-white truncate">
                  {selectedStore.name}
                </h3>
                <p className="text-xs text-zinc-400">
                  Status: <strong className="text-amber-300">{selectedStore.approvalStatus}</strong> ·
                  Registered {formatTimestamp(selectedStore.createdAt)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStoreId(null)}
                className="p-2 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-5">
              {feedback && (
                <div
                  className={`rounded-xl border px-4 py-3 text-xs sm:text-sm ${
                    feedback.kind === 'ok'
                      ? 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                      : 'border-red-500/40 bg-red-950/40 text-red-200'
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              {/* Uploaded Photos & Permit Inspection */}
              <div className="grid sm:grid-cols-3 gap-3">
                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({ src: selectedStore.logoUrl, title: `${selectedStore.name} — Logo` })
                  }
                  className="group text-left rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden"
                >
                  <div className="h-28 overflow-hidden">
                    <FoodImage
                      src={selectedStore.logoUrl}
                      alt="Store logo"
                      aspectClass="w-full h-full group-hover:scale-105 transition-transform"
                    />
                  </div>
                  <div className="px-3 py-2 text-[11px] text-zinc-300 font-medium">
                    Store Logo (Tap to enlarge)
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setLightboxImage({
                      src: selectedStore.coverPhotoUrl,
                      title: `${selectedStore.name} — Cover Photo`,
                    })
                  }
                  className="group text-left rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden"
                >
                  <div className="h-28 overflow-hidden">
                    <FoodImage
                      src={selectedStore.coverPhotoUrl}
                      alt="Store cover"
                      aspectClass="w-full h-full group-hover:scale-105 transition-transform"
                    />
                  </div>
                  <div className="px-3 py-2 text-[11px] text-zinc-300 font-medium">
                    Cover Photo (Tap to enlarge)
                  </div>
                </button>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950 overflow-hidden flex flex-col">
                  {selectedStore.businessPermitUrl ? (
                    <button
                      type="button"
                      onClick={() =>
                        setLightboxImage({
                          src: selectedStore.businessPermitUrl,
                          title: `${selectedStore.name} — Business Permit`,
                        })
                      }
                      className="group text-left flex-1 flex flex-col"
                    >
                      <div className="h-28 overflow-hidden w-full">
                        <FoodImage
                          src={selectedStore.businessPermitUrl}
                          alt="Business permit"
                          aspectClass="w-full h-full group-hover:scale-105 transition-transform"
                        />
                      </div>
                      <div className="px-3 py-2 text-[11px] text-emerald-300 font-medium">
                        Business Permit (Tap to inspect)
                      </div>
                    </button>
                  ) : (
                    <div className="flex-1 h-28 flex flex-col items-center justify-center p-3 text-center">
                      <FileText className="w-6 h-6 text-zinc-600 mb-1" />
                      <span className="text-[11px] text-zinc-500">No business permit uploaded</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Store Details Grid */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 grid sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <span className="text-zinc-500 block">Owner Name</span>
                  <span className="text-white font-medium">{selectedStore.ownerName}</span>
                </div>
                <div>
                  <span className="text-zinc-500 block">Owner Contact</span>
                  <span className="text-white font-medium">
                    {selectedStore.ownerPhone} · {selectedStore.ownerEmail}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-500 block">Category &amp; Specialties</span>
                  <span className="text-white font-medium">
                    {selectedStore.category} — {selectedStore.specialties}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-500 block">Operating Hours</span>
                  <span className="text-white font-medium">{selectedStore.operatingHours}</span>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-zinc-500 block">Complete Address</span>
                  <div className="flex flex-wrap items-center gap-2 mt-0.5">
                    <span className="text-white font-medium">{selectedStore.completeAddress}</span>
                    {selectedStore.latitude !== null && selectedStore.longitude !== null && (
                      <a
                        href={buildGoogleMapsPinUrl(selectedStore.latitude, selectedStore.longitude)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-amber-400 hover:underline"
                      >
                        <MapPin className="w-3.5 h-3.5" />
                        View GPS Pin
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    )}
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <span className="text-zinc-500 block">Description</span>
                  <p className="text-zinc-200 mt-0.5 leading-relaxed">{selectedStore.description}</p>
                </div>
                <div>
                  <span className="text-zinc-500 block">Seller Terms &amp; Compliance</span>
                  <span className="text-white font-medium">
                    {selectedStore.termsAccepted
                      ? `Accepted v${selectedStore.acceptedTermsVersion || '1.0'}`
                      : 'Legacy Registration'}{' '}
                    · Strikes: {selectedStore.strikeCount || 0}/3
                  </span>
                  {selectedStore.suspensionReason && (
                    <p className="text-red-300 mt-1">{selectedStore.suspensionReason}</p>
                  )}
                </div>
                {selectedApp?.additionalDocsResponseNote && (
                  <div className="sm:col-span-2 rounded-lg border border-amber-500/30 bg-amber-950/20 p-3">
                    <span className="text-amber-300 font-semibold block">
                      Applicant Response to Document Request:
                    </span>
                    <p className="text-amber-100 mt-0.5">{selectedApp.additionalDocsResponseNote}</p>
                  </div>
                )}
              </div>

              {/* Admin Business Categories & Pending Change Request Review */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Tag className="w-4 h-4 text-amber-400" />
                    <h4 className="text-sm font-semibold text-white">
                      Marketplace Business Categories
                    </h4>
                  </div>
                  <span className="text-[11px] font-medium text-zinc-400">
                    Status: {selectedStore.categoryApprovalStatus || 'PENDING'}
                  </span>
                </div>

                {/* Pending Seller Category Change Request Banner */}
                {selectedStore.pendingCategoryRequest?.status === 'PENDING' && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3.5 space-y-3">
                    <div className="space-y-1">
                      <p className="text-xs font-bold text-amber-200 flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5" />
                        Seller Requested Updated Business Categories
                      </p>
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {selectedStore.pendingCategoryRequest.requestedCategories.map((catId) => {
                          const cat = getMainCategoryById(mainCategories, catId);
                          return (
                            <span
                              key={catId}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-zinc-950 border border-amber-400/40 text-xs font-semibold text-amber-200"
                            >
                              <span>{cat?.categoryIcon || '🏷️'}</span>
                              <span>{cat?.categoryName || catId}</span>
                            </span>
                          );
                        })}
                      </div>
                      {selectedStore.pendingCategoryRequest.reason && (
                        <p className="text-xs text-amber-100/80 pt-1">
                          Seller note: {selectedStore.pendingCategoryRequest.reason}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(
                            'approve_cat_req',
                            async () => {
                              await adminReviewCategoryChangeRequest({
                                store: selectedStore,
                                approve: true,
                                adminUid,
                                categories: mainCategories,
                              });
                              setEditBusinessCategories(
                                selectedStore.pendingCategoryRequest?.requestedCategories || []
                              );
                            },
                            `Approved updated business categories for "${selectedStore.name}".`
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-50"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Approve Category Request
                      </button>

                      <button
                        type="button"
                        onClick={() => setShowCategoryRejectInput((prev) => !prev)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-300 text-xs font-semibold"
                      >
                        <XCircle className="w-3.5 h-3.5" />
                        Decline Request
                      </button>
                    </div>

                    {showCategoryRejectInput && (
                      <div className="flex flex-col sm:flex-row gap-2 pt-1">
                        <input
                          type="text"
                          value={categoryRejectReason}
                          onChange={(e) => setCategoryRejectReason(e.target.value)}
                          placeholder="Reason for declining category request..."
                          className="flex-1 px-3 py-2 rounded-lg bg-zinc-950 border border-red-500/40 text-xs text-white"
                        />
                        <button
                          type="button"
                          disabled={busyAction !== null}
                          onClick={() =>
                            void runAction(
                              'reject_cat_req',
                              () =>
                                adminReviewCategoryChangeRequest({
                                  store: selectedStore,
                                  approve: false,
                                  adminUid,
                                  rejectionReason: categoryRejectReason,
                                  categories: mainCategories,
                                }),
                              `Declined category change request for "${selectedStore.name}".`
                            )
                          }
                          className="px-3.5 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold shrink-0"
                        >
                          Confirm Decline
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {/* Direct Admin Category Assignment Checkboxes */}
                <div className="space-y-2">
                  <p className="text-[11px] text-zinc-400">
                    Assign or adjust the approved categories for this store (changes take effect
                    immediately on Customer Homepage Category pages):
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {mainCategories.map((cat) => {
                      const checked = editBusinessCategories.includes(cat.categoryId);
                      return (
                        <button
                          key={cat.categoryId}
                          type="button"
                          onClick={() => toggleEditBusinessCategory(cat.categoryId)}
                          className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs transition-colors ${
                            checked
                              ? 'border-amber-400 bg-amber-500/15 text-white'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-700'
                          }`}
                        >
                          <span className="flex items-center gap-1.5 min-w-0 truncate font-medium">
                            <span>{cat.categoryIcon}</span>
                            <span className="truncate">{cat.categoryName}</span>
                          </span>
                          <span
                            className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${
                              checked
                                ? 'bg-amber-400 border-amber-400 text-zinc-950'
                                : 'border-zinc-700 bg-zinc-900 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3 stroke-[3]" />
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={busyAction !== null || editBusinessCategories.length === 0}
                      onClick={() =>
                        void runAction(
                          'save_store_categories',
                          () =>
                            adminUpdateStoreBusinessCategories({
                              store: selectedStore,
                              businessCategories: editBusinessCategories,
                              application: selectedApp,
                              categories: mainCategories,
                            }),
                          `Updated business categories for "${selectedStore.name}".`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-white text-xs font-semibold border border-zinc-700 disabled:opacity-50"
                    >
                      Save Store Categories ({editBusinessCategories.length})
                    </button>
                  </div>
                </div>
              </div>

              {/* Featured Store Controls (Only when APPROVED & Active) */}
              <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Sparkles className="w-4 h-4 text-amber-400" />
                    <h4 className="text-sm font-semibold text-white">Featured Store Management</h4>
                  </div>
                  <span className="text-[11px] text-zinc-400">
                    {isStoreEligibleForMarketplace(selectedStore)
                      ? 'Eligible for Homepage Featured Section'
                      : 'Approve & activate store first'}
                  </span>
                </div>

                {isStoreEligibleForMarketplace(selectedStore) ? (
                  <div className="flex flex-wrap items-end gap-3">
                    <div>
                      <label className="block text-[11px] text-zinc-400 mb-1">
                        Priority Order (1 = First)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={999}
                        value={featuredPriorityInput}
                        onChange={(e) => setFeaturedPriorityInput(e.target.value)}
                        className="w-28 px-3 py-2 rounded-lg bg-zinc-950 border border-zinc-700 text-sm text-white tabular-nums focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          'feature_save',
                          () =>
                            adminUpdateStoreFeatured({
                              store: selectedStore,
                              isFeatured: true,
                              featuredActive: true,
                              featuredPriority: Number(featuredPriorityInput) || 10,
                            }),
                          `"${selectedStore.name}" is now Featured (Priority #${Number(featuredPriorityInput) || 10}).`
                        )
                      }
                      className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold transition-colors disabled:opacity-50"
                    >
                      {isStoreFeaturedOnHomepage(selectedStore)
                        ? 'Update Featured Priority'
                        : 'Activate in Featured Stores'}
                    </button>
                    {selectedStore.isFeatured && (
                      <button
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() =>
                          void runAction(
                            'unfeature',
                            () =>
                              adminUpdateStoreFeatured({
                                store: selectedStore,
                                isFeatured: false,
                                featuredActive: false,
                                featuredPriority: selectedStore.featuredPriority || 100,
                              }),
                            `"${selectedStore.name}" removed from Featured Stores.`
                          )
                        }
                        className="px-4 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold transition-colors"
                      >
                        Remove Featured
                      </button>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-zinc-500">
                    Suspended, inactive, pending, or rejected stores are automatically excluded from
                    Featured Stores.
                  </p>
                )}
              </div>

              {/* Governance Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                {selectedStore.approvalStatus !== 'APPROVED' && (() => {
                  const modalGpsInside =
                    typeof selectedStore.latitude === 'number' &&
                    typeof selectedStore.longitude === 'number' &&
                    isPointInBailenPolygon(selectedStore.latitude, selectedStore.longitude);
                  return (
                    <div className="flex flex-col gap-1.5">
                      {!modalGpsInside && (
                        <p className="text-[11px] font-medium text-red-400">
                          {OUTSIDE_SERVICE_AREA_MESSAGE} (Store GPS pin is missing or outside municipality.)
                        </p>
                      )}
                      <button
                        type="button"
                        disabled={!modalGpsInside || busyAction !== null}
                        onClick={() =>
                          void runAction(
                            'approve_modal',
                            () =>
                              adminApproveStoreApplication({
                                store: selectedStore,
                                application: selectedApp,
                                adminUid,
                              }),
                            `"${selectedStore.name}" approved! Seller role & dashboard are now active.`
                          )
                        }
                        className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold disabled:opacity-45 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        {modalGpsInside ? 'Approve Store' : 'Blocked: Outside Bailen GPS'}
                      </button>
                    </div>
                  );
                })()}

                {selectedStore.approvalStatus === 'PENDING' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActivePrompt(activePrompt === 'docs' ? null : 'docs')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 text-amber-300 text-xs font-semibold"
                    >
                      <FileText className="w-4 h-4" />
                      Request Docs
                    </button>
                    <button
                      type="button"
                      onClick={() => setActivePrompt(activePrompt === 'reject' ? null : 'reject')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-300 text-xs font-semibold"
                    >
                      <XCircle className="w-4 h-4" />
                      Reject
                    </button>
                  </>
                )}

                {selectedStore.approvalStatus === 'APPROVED' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setActivePrompt(activePrompt === 'suspend' ? null : 'suspend')}
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600/20 hover:bg-red-600/30 border border-red-500/40 text-red-300 text-xs font-semibold"
                    >
                      <PauseCircle className="w-4 h-4" />
                      Suspend Store
                    </button>
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() =>
                        void runAction(
                          'deactivate',
                          () =>
                            adminUpdateStoreStatus({
                              store: selectedStore,
                              nextStatus: 'INACTIVE',
                            }),
                          `"${selectedStore.name}" deactivated and hidden from the marketplace.`
                        )
                      }
                      className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold"
                    >
                      Deactivate
                    </button>
                  </>
                )}

                {selectedStore.approvalStatus === 'SUSPENDED' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'reinstate_suspended',
                        () =>
                          adminReinstateSuspendedStore({
                            store: selectedStore,
                            adminUid,
                            reason: 'Store reinstated after Admin inspection.',
                          }),
                        `"${selectedStore.name}" reinstated and restored to APPROVED.`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    <PlayCircle className="w-4 h-4" />
                    Reinstate Suspended Store
                  </button>
                )}

                {selectedStore.approvalStatus === 'INACTIVE' && (
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'reactivate',
                        () =>
                          adminUpdateStoreStatus({
                            store: selectedStore,
                            nextStatus: 'APPROVED',
                          }),
                        `"${selectedStore.name}" reactivated and restored to the marketplace.`
                      )
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold"
                  >
                    <PlayCircle className="w-4 h-4" />
                    Reactivate Store
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setActivePrompt(activePrompt === 'edit' ? null : 'edit')}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold"
                >
                  <Edit3 className="w-4 h-4" />
                  Edit Store Info
                </button>
              </div>

              {/* Inline Prompt Forms */}
              {activePrompt === 'reject' && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/30 p-4 space-y-3">
                  <label className="block text-xs font-semibold text-red-200">
                    Reason for Rejection (sent to applicant) *
                  </label>
                  <textarea
                    rows={2}
                    value={rejectReason}
                    onChange={(e) => setRejectReason(e.target.value)}
                    placeholder="e.g., Store address is outside Bailen, Cavite or logo/cover photos are unclear."
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-red-500/40 text-xs sm:text-sm text-white"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'reject_confirm',
                        () =>
                          adminRejectStoreApplication({
                            store: selectedStore,
                            application: selectedApp,
                            adminUid,
                            reason: rejectReason,
                          }),
                        `Application for "${selectedStore.name}" rejected and owner notified.`
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
                  >
                    Confirm Rejection
                  </button>
                </div>
              )}

              {activePrompt === 'docs' && (
                <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 p-4 space-y-3">
                  <label className="block text-xs font-semibold text-amber-200">
                    What additional document or clarification is needed? *
                  </label>
                  <textarea
                    rows={2}
                    value={docsNote}
                    onChange={(e) => setDocsNote(e.target.value)}
                    placeholder="e.g., Please upload a clear photo of your Barangay Business Clearance or Sanitary Permit."
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-amber-500/40 text-xs sm:text-sm text-white"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'docs_confirm',
                        () =>
                          adminRequestAdditionalStoreDocs({
                            store: selectedStore,
                            application: selectedApp,
                            adminUid,
                            note: docsNote,
                          }),
                        `Document request sent to "${selectedStore.name}".`
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold"
                  >
                    Send Document Request
                  </button>
                </div>
              )}

              {activePrompt === 'suspend' && (
                <div className="rounded-xl border border-red-500/40 bg-red-950/30 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold text-red-200">
                    <AlertTriangle className="w-4 h-4 text-red-400" />
                    Suspending removes this store from the marketplace &amp; Featured Stores immediately.
                  </div>
                  <input
                    type="text"
                    value={suspendReason}
                    onChange={(e) => setSuspendReason(e.target.value)}
                    placeholder="Reason for suspension (optional)"
                    className="w-full px-3 py-2 rounded-lg bg-zinc-950 border border-red-500/40 text-xs sm:text-sm text-white"
                  />
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'suspend_confirm',
                        () =>
                          adminUpdateStoreStatus({
                            store: selectedStore,
                            nextStatus: 'SUSPENDED',
                            reason: suspendReason,
                          }),
                        `"${selectedStore.name}" has been suspended.`
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-red-600 hover:bg-red-500 text-white text-xs font-semibold"
                  >
                    Confirm Suspension
                  </button>
                </div>
              )}

              {activePrompt === 'edit' && (
                <div className="rounded-xl border border-zinc-700 bg-zinc-950/80 p-4 space-y-3">
                  <h4 className="text-xs font-semibold uppercase tracking-wider text-amber-400">
                    Edit Store Information
                  </h4>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <input
                      type="text"
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      placeholder="Store Name"
                      className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <select
                      value={editCategory}
                      onChange={(e) => setEditCategory(e.target.value)}
                      className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    >
                      {STORE_CATEGORIES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editPhone}
                      onChange={(e) => setEditPhone(e.target.value)}
                      placeholder="Owner Mobile"
                      className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={editHours}
                      onChange={(e) => setEditHours(e.target.value)}
                      placeholder="Operating Hours"
                      className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <select
                      value={editBarangay}
                      onChange={(e) => setEditBarangay(e.target.value)}
                      className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    >
                      {BAILEN_BARANGAYS.map((b) => (
                        <option key={b} value={b}>
                          Brgy. {formatBailenBarangayDisplay(b)}
                        </option>
                      ))}
                    </select>
                    <input
                      type="text"
                      value={editStreet}
                      onChange={(e) => setEditStreet(e.target.value)}
                      placeholder="Street Address"
                      className="px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={editSpecialties}
                      onChange={(e) => setEditSpecialties(e.target.value)}
                      placeholder="Specialties"
                      className="sm:col-span-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                    <textarea
                      rows={2}
                      value={editDesc}
                      onChange={(e) => setEditDesc(e.target.value)}
                      placeholder="Description"
                      className="sm:col-span-2 px-3 py-2 rounded-lg bg-zinc-900 border border-zinc-700 text-xs text-white"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() =>
                      void runAction(
                        'edit_save',
                        () =>
                          adminUpdateStoreInfo(selectedStore.storeId, {
                            name: editName,
                            description: editDesc,
                            category: editCategory,
                            specialties: editSpecialties,
                            operatingHours: editHours,
                            ownerPhone: editPhone,
                            barangay: editBarangay,
                            streetAddress: editStreet,
                          }),
                        `Updated store details for "${editName}".`
                      )
                    }
                    className="px-4 py-2 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold"
                  >
                    Save Store Changes
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Broadcast Announcement to Sellers Modal */}
      {broadcastOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <form
            onSubmit={handleBroadcastSubmit}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-lg font-bold text-white">
                Send Announcement to Sellers
              </h3>
              <button
                type="button"
                onClick={() => setBroadcastOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-zinc-400">
              Delivers an official Bailen Food Hub Admin alert to all {counts.approved} approved
              Bailen partner stores.
            </p>
            <input
              type="text"
              required
              maxLength={120}
              value={broadcastTitle}
              onChange={(e) => setBroadcastTitle(e.target.value)}
              placeholder="Announcement title"
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white"
            />
            <textarea
              rows={4}
              required
              maxLength={500}
              value={broadcastMessage}
              onChange={(e) => setBroadcastMessage(e.target.value)}
              placeholder="Write your update for partner store owners..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-800 text-sm text-white resize-none"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setBroadcastOpen(false)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={broadcasting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] text-white text-xs font-semibold disabled:opacity-50"
              >
                {broadcasting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Send Announcement
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-black/90 p-4"
          onClick={() => setLightboxImage(null)}
        >
          <div
            className="relative max-w-3xl w-full rounded-2xl border border-zinc-800 bg-zinc-950 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-zinc-800">
              <span className="text-xs font-semibold text-white">{lightboxImage.title}</span>
              <button
                type="button"
                onClick={() => setLightboxImage(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-[78vh] overflow-auto bg-black flex items-center justify-center p-2">
              <FoodImage
                src={lightboxImage.src}
                alt={lightboxImage.title}
                aspectClass="w-full max-h-[72vh]"
                className="rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
