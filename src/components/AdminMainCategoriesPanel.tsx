import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Edit3,
  Eye,
  EyeOff,
  FolderSync,
  LayoutGrid,
  Layers,
  Loader2,
  PackageCheck,
  Plus,
  Search,
  Store,
  Tags,
  Trash2,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import {
  subscribeToAllMarketplaceProducts,
  subscribeToAllStoresAdmin,
} from '../lib/marketplace';
import {
  DEFAULT_HOMEPAGE_CATEGORY_SETTINGS,
  DEFAULT_MAIN_CATEGORIES,
  DEFAULT_SUBCATEGORIES,
  MAIN_CATEGORY_ICON_PRESETS,
  adminAssignProductMainAndSubcategory,
  adminBackfillLegacyProductCategories,
  adminDeleteMainCategory,
  adminDeleteSubcategory,
  adminReorderMainCategories,
  adminReorderSubcategories,
  adminSaveHomepageCategorySettings,
  adminSaveMainCategory,
  adminSaveSubcategory,
  adminToggleMainCategoryActive,
  adminToggleSubcategoryActive,
  canDeleteSubcategorySafely,
  computeCategoryMetrics,
  computeSubcategoryProductCounts,
  filterSubcategoriesByParent,
  getMainCategoryById,
  getSubcategoryById,
  resolveHomepageCategories,
  subscribeToHomepageCategorySettings,
  subscribeToMainCategories,
  subscribeToSubcategories,
  syncMissingDefaultCategoriesAndSubcategories,
} from '../lib/marketplaceCategories';
import type {
  HomepageCategoryDisplaySettings,
  MainProductCategory,
  MainSubcategory,
  MarketplaceStore,
  VendorProduct,
} from '../types';

type AdminCategorySubTab = 'main' | 'subcategories' | 'homepage' | 'assignments';

interface AdminMainCategoriesPanelProps {
  adminUid?: string;
  stores?: MarketplaceStore[];
  products?: VendorProduct[];
  onNotify?: (text: string, tone?: 'success' | 'error') => void;
}

export function AdminMainCategoriesPanel({
  adminUid: explicitAdminUid,
  stores: externalStores,
  products: externalProducts,
  onNotify,
}: AdminMainCategoriesPanelProps) {
  const { user } = useAuth();
  const effectiveAdminUid = explicitAdminUid || user?.uid || '';

  const [activeSubTab, setActiveSubTab] = useState<AdminCategorySubTab>('main');
  const [categories, setCategories] = useState<MainProductCategory[]>(DEFAULT_MAIN_CATEGORIES);
  const [subcategories, setSubcategories] = useState<MainSubcategory[]>(DEFAULT_SUBCATEGORIES);
  const [homepageSettings, setHomepageSettings] =
    useState<HomepageCategoryDisplaySettings>(DEFAULT_HOMEPAGE_CATEGORY_SETTINGS);
  const [internalStores, setInternalStores] = useState<MarketplaceStore[]>([]);
  const [internalProducts, setInternalProducts] = useState<VendorProduct[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingDefaults, setSyncingDefaults] = useState(false);
  const autoSyncedRef = useRef(false);

  // Main Category Create / Edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [catName, setCatName] = useState('');
  const [catIcon, setCatIcon] = useState('🍽️');
  const [catOrder, setCatOrder] = useState('13');
  const [catActive, setCatActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<MainProductCategory | null>(null);
  const [backfilling, setBackfilling] = useState(false);

  // Subcategory Create / Edit & Filter state
  const [subFilterParentId, setSubFilterParentId] = useState<string>('all');
  const [subSearch, setSubSearch] = useState('');
  const [editingSubId, setEditingSubId] = useState<string | null>(null);
  const [subParentId, setSubParentId] = useState<string>(DEFAULT_MAIN_CATEGORIES[0].categoryId);
  const [subName, setSubName] = useState('');
  const [subOrder, setSubOrder] = useState('1');
  const [subActive, setSubActive] = useState(true);
  const [savingSub, setSavingSub] = useState(false);
  const [busySubId, setBusySubId] = useState<string | null>(null);
  const [deleteSubTarget, setDeleteSubTarget] = useState<MainSubcategory | null>(null);

  // Homepage Display Settings Draft state
  const [hpMaxCount, setHpMaxCount] = useState<number>(8);
  const [hpShowViewAll, setHpShowViewAll] = useState<boolean>(true);
  const [hpHiddenIds, setHpHiddenIds] = useState<string[]>([]);
  const [hpOrderIds, setHpOrderIds] = useState<string[]>([]);
  const [hpDirty, setHpDirty] = useState(false);
  const [savingHp, setSavingHp] = useState(false);

  // Product Assignment state
  const [assignSearch, setAssignSearch] = useState('');
  const [assignMainFilter, setAssignMainFilter] = useState<string>('all');
  const [assignSubFilter, setAssignSubFilter] = useState<string>('all');
  const [assignDrafts, setAssignDrafts] = useState<
    Record<string, { mainCatId: string; subCatId: string }>
  >({});
  const [savingAssignProductId, setSavingAssignProductId] = useState<string | null>(null);

  const [localBanner, setLocalBanner] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const notify = (text: string, tone: 'success' | 'error' = 'success') => {
    setLocalBanner({ kind: tone === 'success' ? 'ok' : 'err', text });
    onNotify?.(text, tone);
  };

  useEffect(() => {
    const unsubCats = subscribeToMainCategories(
      (list) => {
        setCategories(list);
        setLoading(false);
      },
      { activeOnly: false }
    );
    const unsubSubs = subscribeToSubcategories(
      (list) => {
        setSubcategories(list);
      },
      { activeOnly: false }
    );
    const unsubHp = subscribeToHomepageCategorySettings((settings) => {
      setHomepageSettings(settings);
      setHpMaxCount(settings.maxHomepageCategories);
      setHpShowViewAll(settings.showViewAllButton);
      setHpHiddenIds(settings.hiddenHomepageCategoryIds);
      setHpOrderIds(settings.homepageCategoryOrder);
      setHpDirty(false);
    });
    const unsubStores = externalStores
      ? undefined
      : subscribeToAllStoresAdmin(setInternalStores);
    const unsubProds = externalProducts
      ? undefined
      : subscribeToAllMarketplaceProducts(setInternalProducts);

    return () => {
      unsubCats();
      unsubSubs();
      unsubHp();
      unsubStores?.();
      unsubProds?.();
    };
  }, [Boolean(externalStores), Boolean(externalProducts)]);

  // Auto-sync missing 12 official categories & 78 subcategories non-destructively once when Admin opens panel
  useEffect(() => {
    if (!effectiveAdminUid || autoSyncedRef.current) return;
    if (homepageSettings.seeded12DefaultsAtMs > 0) {
      autoSyncedRef.current = true;
      return;
    }
    autoSyncedRef.current = true;
    void syncMissingDefaultCategoriesAndSubcategories(effectiveAdminUid).catch(() => {
      // Non-fatal: manual Sync button remains available
    });
  }, [effectiveAdminUid, homepageSettings.seeded12DefaultsAtMs]);

  const stores = externalStores || internalStores;
  const products = externalProducts || internalProducts;
  const activeProducts = useMemo(() => products.filter((p) => !p.isDeleted), [products]);

  const metricsMap = useMemo(
    () => computeCategoryMetrics(categories, stores, products),
    [categories, stores, products]
  );

  const subProductCounts = useMemo(
    () => computeSubcategoryProductCounts(subcategories, products),
    [subcategories, products]
  );

  const missingCategoryProductsCount = useMemo(
    () => activeProducts.filter((p) => !p.productCategoryId).length,
    [activeProducts]
  );

  const storeNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of stores) {
      map.set(s.storeId, s.name);
    }
    return map;
  }, [stores]);

  // --- Sync 12 Defaults Action ---
  const handleSyncDefaults = async () => {
    if (syncingDefaults) return;
    setSyncingDefaults(true);
    try {
      const res = await syncMissingDefaultCategoriesAndSubcategories(effectiveAdminUid);
      notify(
        res.addedCategories > 0 || res.addedSubcategories > 0
          ? `Synced ${res.addedCategories} new main categories and ${res.addedSubcategories} new subcategories without overwriting existing data.`
          : 'All 12 default categories and 78 subcategories are already synced.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to sync default categories.', 'error');
    } finally {
      setSyncingDefaults(false);
    }
  };

  // --- Main Category Handlers ---
  const resetForm = () => {
    setEditingId(null);
    setCatName('');
    setCatIcon('🍽️');
    setCatOrder(String(categories.length + 1));
    setCatActive(true);
  };

  const startEdit = (cat: MainProductCategory) => {
    setEditingId(cat.categoryId);
    setCatName(cat.categoryName);
    setCatIcon(cat.categoryIcon);
    setCatOrder(String(cat.displayOrder));
    setCatActive(cat.isActive);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await adminSaveMainCategory({
        existingCategoryId: editingId || undefined,
        categoryName: catName,
        categoryIcon: catIcon,
        displayOrder: Number(catOrder) || categories.length + 1,
        isActive: catActive,
      });
      notify(
        editingId
          ? `Updated category "${catName.trim()}".`
          : `Added main category "${catName.trim()}".`,
        'success'
      );
      resetForm();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save category.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (cat: MainProductCategory) => {
    if (busyId) return;
    setBusyId(cat.categoryId);
    try {
      await adminToggleMainCategoryActive(cat.categoryId, !cat.isActive);
      notify(
        !cat.isActive
          ? `"${cat.categoryName}" enabled and live on Customer Homepage.`
          : `"${cat.categoryName}" disabled and hidden from Customer Homepage.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update category status.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleMoveMainCategory = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= categories.length || busyId) return;
    const reordered = [...categories];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(targetIdx, 0, moved);
    setBusyId(moved.categoryId);
    try {
      await adminReorderMainCategories(reordered.map((c) => c.categoryId));
      notify(`Updated display order for "${moved.categoryName}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reorder category.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || busyId) return;
    setBusyId(deleteTarget.categoryId);
    try {
      await adminDeleteMainCategory(deleteTarget.categoryId);
      notify(`Deleted category "${deleteTarget.categoryName}".`, 'success');
      if (editingId === deleteTarget.categoryId) {
        resetForm();
      }
      setDeleteTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to delete category.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleBackfillLegacy = async () => {
    if (backfilling) return;
    setBackfilling(true);
    try {
      const updated = await adminBackfillLegacyProductCategories(products, stores);
      notify(
        updated > 0
          ? `Assigned marketplace categories to ${updated} legacy product${updated === 1 ? '' : 's'}.`
          : 'All existing products already have a Marketplace Product Category.',
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to assign legacy products.', 'error');
    } finally {
      setBackfilling(false);
    }
  };

  // --- Subcategory Handlers ---
  const filteredSubcategories = useMemo(() => {
    const term = subSearch.trim().toLowerCase();
    return subcategories
      .filter((sub) => {
        if (subFilterParentId !== 'all' && sub.parentCategoryId !== subFilterParentId) {
          return false;
        }
        if (term) {
          const parentName =
            getMainCategoryById(categories, sub.parentCategoryId)?.categoryName.toLowerCase() || '';
          return (
            sub.subcategoryName.toLowerCase().includes(term) ||
            parentName.includes(term)
          );
        }
        return true;
      })
      .sort((a, b) => {
        if (subFilterParentId === 'all') {
          const catA = getMainCategoryById(categories, a.parentCategoryId)?.displayOrder ?? 999;
          const catB = getMainCategoryById(categories, b.parentCategoryId)?.displayOrder ?? 999;
          if (catA !== catB) return catA - catB;
        }
        return (
          (a.displayOrder ?? 0) - (b.displayOrder ?? 0) ||
          a.subcategoryName.localeCompare(b.subcategoryName)
        );
      });
  }, [subcategories, categories, subFilterParentId, subSearch]);

  const resetSubForm = () => {
    setEditingSubId(null);
    const parentId =
      subFilterParentId !== 'all'
        ? subFilterParentId
        : categories[0]?.categoryId || DEFAULT_MAIN_CATEGORIES[0].categoryId;
    setSubParentId(parentId);
    setSubName('');
    const siblings = filterSubcategoriesByParent(subcategories, parentId);
    setSubOrder(String(siblings.length + 1));
    setSubActive(true);
  };

  const startEditSub = (sub: MainSubcategory) => {
    setEditingSubId(sub.subcategoryId);
    setSubParentId(sub.parentCategoryId);
    setSubName(sub.subcategoryName);
    setSubOrder(String(sub.displayOrder));
    setSubActive(sub.isActive);
  };

  const handleSaveSubSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (savingSub) return;
    setSavingSub(true);
    try {
      await adminSaveSubcategory({
        existingSubcategoryId: editingSubId || undefined,
        parentCategoryId: subParentId,
        subcategoryName: subName,
        displayOrder: Number(subOrder) || 1,
        isActive: subActive,
      });
      notify(
        editingSubId
          ? `Updated subcategory "${subName.trim()}".`
          : `Added subcategory "${subName.trim()}".`,
        'success'
      );
      resetSubForm();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save subcategory.', 'error');
    } finally {
      setSavingSub(false);
    }
  };

  const handleToggleSubActive = async (sub: MainSubcategory) => {
    if (busySubId) return;
    setBusySubId(sub.subcategoryId);
    try {
      await adminToggleSubcategoryActive(sub.subcategoryId, !sub.isActive);
      notify(
        !sub.isActive
          ? `"${sub.subcategoryName}" enabled.`
          : `"${sub.subcategoryName}" disabled.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to update subcategory.', 'error');
    } finally {
      setBusySubId(null);
    }
  };

  const handleMoveSubcategory = async (sub: MainSubcategory, delta: -1 | 1) => {
    if (busySubId) return;
    const siblings = filterSubcategoriesByParent(subcategories, sub.parentCategoryId);
    const currentIndex = siblings.findIndex((item) => item.subcategoryId === sub.subcategoryId);
    const targetIdx = currentIndex + delta;
    if (currentIndex < 0 || targetIdx < 0 || targetIdx >= siblings.length) return;
    const reordered = [...siblings];
    const [moved] = reordered.splice(currentIndex, 1);
    reordered.splice(targetIdx, 0, moved);
    setBusySubId(sub.subcategoryId);
    try {
      await adminReorderSubcategories(reordered.map((item) => item.subcategoryId));
      notify(`Updated order for "${moved.subcategoryName}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to reorder subcategory.', 'error');
    } finally {
      setBusySubId(null);
    }
  };

  const handleConfirmDeleteSub = async () => {
    if (!deleteSubTarget || busySubId) return;
    setBusySubId(deleteSubTarget.subcategoryId);
    try {
      await adminDeleteSubcategory(deleteSubTarget.subcategoryId, products);
      notify(`Deleted subcategory "${deleteSubTarget.subcategoryName}".`, 'success');
      if (editingSubId === deleteSubTarget.subcategoryId) {
        resetSubForm();
      }
      setDeleteSubTarget(null);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Cannot delete subcategory.', 'error');
    } finally {
      setBusySubId(null);
    }
  };

  // --- Homepage Display Draft Helpers ---
  const draftHomepageSettings: HomepageCategoryDisplaySettings = useMemo(
    () => ({
      settingId: 'homepage_categories',
      maxHomepageCategories: hpMaxCount,
      hiddenHomepageCategoryIds: hpHiddenIds,
      homepageCategoryOrder: hpOrderIds,
      showViewAllButton: hpShowViewAll,
      seeded12DefaultsAtMs: homepageSettings.seeded12DefaultsAtMs,
      updatedByAdminUid: effectiveAdminUid || 'admin',
    }),
    [hpMaxCount, hpHiddenIds, hpOrderIds, hpShowViewAll, homepageSettings.seeded12DefaultsAtMs, effectiveAdminUid]
  );

  const previewResolution = useMemo(
    () => resolveHomepageCategories(categories, draftHomepageSettings),
    [categories, draftHomepageSettings]
  );

  const orderedActiveForHomepageConfig = useMemo(() => {
    const active = categories.filter((c) => c.isActive);
    const rank = new Map<string, number>();
    hpOrderIds.forEach((id, idx) => rank.set(id, idx));
    return [...active].sort((a, b) => {
      const rA = rank.has(a.categoryId) ? (rank.get(a.categoryId) as number) : 10000 + a.displayOrder;
      const rB = rank.has(b.categoryId) ? (rank.get(b.categoryId) as number) : 10000 + b.displayOrder;
      return rA - rB;
    });
  }, [categories, hpOrderIds]);

  const handleMoveHomepageCategory = (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= orderedActiveForHomepageConfig.length) return;
    const ids = orderedActiveForHomepageConfig.map((c) => c.categoryId);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved);
    setHpOrderIds(ids);
    setHpDirty(true);
  };

  const handleToggleHomepageVisibility = (categoryId: string) => {
    setHpHiddenIds((prev) =>
      prev.includes(categoryId)
        ? prev.filter((id) => id !== categoryId)
        : [...prev, categoryId]
    );
    setHpDirty(true);
  };

  const handleSaveHomepageSettings = async () => {
    if (savingHp) return;
    setSavingHp(true);
    try {
      await adminSaveHomepageCategorySettings({
        adminUid: effectiveAdminUid || 'admin',
        maxHomepageCategories: hpMaxCount,
        hiddenHomepageCategoryIds: hpHiddenIds,
        homepageCategoryOrder:
          hpOrderIds.length > 0
            ? hpOrderIds
            : orderedActiveForHomepageConfig.map((c) => c.categoryId),
        showViewAllButton: hpShowViewAll,
      });
      setHpDirty(false);
      notify('Saved Homepage Shop-by-Category display settings.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save homepage settings.', 'error');
    } finally {
      setSavingHp(false);
    }
  };

  // --- Product Assignment Helpers ---
  const filterSubOptions = useMemo(() => {
    if (assignMainFilter === 'all' || assignMainFilter === 'unassigned') return [];
    return filterSubcategoriesByParent(subcategories, assignMainFilter);
  }, [subcategories, assignMainFilter]);

  const filteredAssignmentProducts = useMemo(() => {
    const term = assignSearch.trim().toLowerCase();
    return activeProducts
      .filter((prod) => {
        if (assignMainFilter === 'unassigned') {
          if (prod.productCategoryId) return false;
        } else if (assignMainFilter !== 'all' && prod.productCategoryId !== assignMainFilter) {
          return false;
        }
        if (assignSubFilter === 'unassigned') {
          if (prod.subcategoryId) return false;
        } else if (assignSubFilter !== 'all' && prod.subcategoryId !== assignSubFilter) {
          return false;
        }
        if (term) {
          const sName = (storeNameById.get(prod.storeId) || prod.storeName || '').toLowerCase();
          return (
            prod.name.toLowerCase().includes(term) ||
            sName.includes(term) ||
            (prod.category || '').toLowerCase().includes(term)
          );
        }
        return true;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [activeProducts, assignMainFilter, assignSubFilter, assignSearch, storeNameById]);

  const handleSaveProductAssignment = async (product: VendorProduct) => {
    const draft = assignDrafts[product.id];
    if (!draft || savingAssignProductId) return;
    setSavingAssignProductId(product.id);
    try {
      await adminAssignProductMainAndSubcategory({
        productId: product.id,
        productCategoryId: draft.mainCatId,
        subcategoryId: draft.subCatId || '',
      });
      setAssignDrafts((prev) => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
      notify(`Updated category assignment for "${product.name}".`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to reassign product.', 'error');
    } finally {
      setSavingAssignProductId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header & Global Sync Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
            <Layers className="w-4 h-4 text-amber-400" />
            <span>Marketplace Categories &amp; Subcategories</span>
          </h3>
          <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
            {categories.length} Main Categories ({categories.filter((c) => c.isActive).length} active) ·{' '}
            {subcategories.length} Subcategories · Homepage shows{' '}
            {previewResolution.visibleOnHomepage.length} before View All
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={syncingDefaults}
            onClick={() => void handleSyncDefaults()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-amber-300 disabled:opacity-50"
          >
            {syncingDefaults ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderSync className="w-3.5 h-3.5" />
            )}
            <span>Sync 12 Categories &amp; Subcategories</span>
          </button>

          {missingCategoryProductsCount > 0 && (
            <button
              type="button"
              disabled={backfilling}
              onClick={() => void handleBackfillLegacy()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-xs font-semibold text-amber-300 disabled:opacity-50"
            >
              {backfilling ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <FolderSync className="w-3.5 h-3.5" />
              )}
              <span>
                Assign Legacy Products ({missingCategoryProductsCount})
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Section Sub-Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Category management views"
        className="flex items-center gap-1.5 p-1 rounded-xl bg-zinc-950 border border-zinc-800 overflow-x-auto"
      >
        {(
          [
            { id: 'main', label: `Main Categories (${categories.length})`, icon: Layers },
            { id: 'subcategories', label: `Subcategories (${subcategories.length})`, icon: Tags },
            { id: 'homepage', label: 'Homepage Display', icon: LayoutGrid },
            { id: 'assignments', label: `Product Assignments (${activeProducts.length})`, icon: PackageCheck },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = activeSubTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveSubTab(tab.id)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                active
                  ? 'bg-[#991B1B] text-white shadow-xs'
                  : 'text-zinc-400 hover:text-white hover:bg-zinc-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {localBanner && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-xs flex items-center justify-between gap-3 ${
            localBanner.kind === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
              : 'border-red-500/40 bg-red-950/40 text-red-200'
          }`}
        >
          <span>{localBanner.text}</span>
          <button
            type="button"
            onClick={() => setLocalBanner(null)}
            className="opacity-70 hover:opacity-100"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* TAB 1: MAIN CATEGORIES */}
      {activeSubTab === 'main' && (
        <div className="space-y-5">
          <form
            onSubmit={(e) => void handleSubmit(e)}
            className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                {editingId ? (
                  <>
                    <Edit3 className="w-4 h-4 text-amber-400" />
                    <span>Edit Main Category</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-amber-400" />
                    <span>Add New Main Category</span>
                  </>
                )}
              </h4>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs font-medium text-zinc-400 hover:text-white"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-5">
                <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                  Category Name *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={50}
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  placeholder="e.g., Fresh Produce, Bakery & Drinks"
                  className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                  Icon / Emoji *
                </label>
                <input
                  type="text"
                  required
                  maxLength={12}
                  value={catIcon}
                  onChange={(e) => setCatIcon(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-center text-base text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                  Order
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={catOrder}
                  onChange={(e) => setCatOrder(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white tabular-nums focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="md:col-span-3 flex items-center gap-2">
                <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={catActive}
                    onChange={(e) => setCatActive(e.target.checked)}
                    className="accent-[#991B1B]"
                  />
                  <span>Active</span>
                </label>
                <button
                  type="submit"
                  disabled={saving || catName.trim().length < 2}
                  className="flex-1 py-2 px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingId ? 'Save' : 'Add Category'}</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 pt-1">
              <span className="text-[11px] text-zinc-500 mr-1">Icon Presets:</span>
              {MAIN_CATEGORY_ICON_PRESETS.map((preset) => (
                <button
                  key={preset.icon}
                  type="button"
                  title={preset.label}
                  onClick={() => setCatIcon(preset.icon)}
                  className={`w-8 h-8 rounded-lg border text-base flex items-center justify-center transition-colors ${
                    catIcon === preset.icon
                      ? 'border-amber-400 bg-amber-500/20'
                      : 'border-zinc-800 bg-zinc-900 hover:border-zinc-700'
                  }`}
                >
                  {preset.icon}
                </button>
              ))}
            </div>
          </form>

          {loading ? (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-8 flex items-center justify-center gap-2 text-xs text-zinc-400">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              Loading marketplace main categories...
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              {categories.map((cat, idx) => {
                const metrics = metricsMap.get(cat.categoryId) || {
                  approvedSellerCount: 0,
                  productCount: 0,
                };
                const subCount = filterSubcategoriesByParent(subcategories, cat.categoryId).length;
                const isBusy = busyId === cat.categoryId;

                return (
                  <div
                    key={cat.categoryId}
                    className={`rounded-2xl border p-4 flex flex-col justify-between gap-3 transition-colors ${
                      cat.isActive
                        ? 'border-zinc-800 bg-zinc-900/70'
                        : 'border-zinc-800/60 bg-zinc-950/60 opacity-75'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-11 h-11 rounded-xl bg-zinc-950 border border-zinc-700 flex items-center justify-center text-2xl shrink-0">
                          {cat.categoryIcon}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <h4 className="text-sm font-bold text-white truncate">
                              {cat.categoryName}
                            </h4>
                            <span className="text-[10px] font-mono text-zinc-500 shrink-0 tabular-nums">
                              #{cat.displayOrder}
                            </span>
                          </div>
                          <p className="text-[11px] text-zinc-400 truncate tabular-nums">
                            {subCount} {subCount === 1 ? 'subcategory' : 'subcategories'} · {cat.categoryId}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide border shrink-0 ${
                          cat.isActive
                            ? 'bg-emerald-950/60 border-emerald-500/40 text-emerald-300'
                            : 'bg-zinc-900 border-zinc-700 text-zinc-400'
                        }`}
                      >
                        {cat.isActive ? 'Active' : 'Disabled'}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 px-3 py-2 flex items-center justify-between text-xs">
                        <span className="text-zinc-400 flex items-center gap-1.5">
                          <Store className="w-3.5 h-3.5 text-amber-400" />
                          Approved Sellers
                        </span>
                        <strong className="text-white tabular-nums">
                          {metrics.approvedSellerCount}
                        </strong>
                      </div>
                      <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 px-3 py-2 flex items-center justify-between text-xs">
                        <span className="text-zinc-400 flex items-center gap-1.5">
                          <UtensilsCrossed className="w-3.5 h-3.5 text-emerald-400" />
                          Products
                        </span>
                        <strong className="text-white tabular-nums">{metrics.productCount}</strong>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy || idx === 0}
                          title="Move Up"
                          onClick={() => void handleMoveMainCategory(idx, -1)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-35"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || idx === categories.length - 1}
                          title="Move Down"
                          onClick={() => void handleMoveMainCategory(idx, 1)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-35"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEdit(cat)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
                        >
                          <Edit3 className="w-3 h-3" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleActive(cat)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 disabled:opacity-50"
                        >
                          {cat.isActive ? (
                            <>
                              <EyeOff className="w-3 h-3 text-amber-400" />
                              <span>Disable</span>
                            </>
                          ) : (
                            <>
                              <Eye className="w-3 h-3 text-emerald-400" />
                              <span>Enable</span>
                            </>
                          )}
                        </button>
                      </div>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setDeleteTarget(cat)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-500/30 text-xs font-semibold text-red-300 disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>Delete</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 2: SUBCATEGORIES MANAGEMENT */}
      {activeSubTab === 'subcategories' && (
        <div className="space-y-5">
          {/* Create / Edit Subcategory Form */}
          <form
            onSubmit={(e) => void handleSaveSubSubmit(e)}
            className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 sm:p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-sm font-bold text-white flex items-center gap-2">
                {editingSubId ? (
                  <>
                    <Edit3 className="w-4 h-4 text-amber-400" />
                    <span>Edit Subcategory</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-amber-400" />
                    <span>Add New Subcategory</span>
                  </>
                )}
              </h4>
              {editingSubId && (
                <button
                  type="button"
                  onClick={resetSubForm}
                  className="text-xs font-medium text-zinc-400 hover:text-white"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
              <div className="md:col-span-4">
                <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                  Parent Main Category *
                </label>
                <select
                  required
                  value={subParentId}
                  onChange={(e) => setSubParentId(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-400"
                >
                  {categories.map((cat) => (
                    <option key={cat.categoryId} value={cat.categoryId}>
                      {cat.categoryIcon} {cat.categoryName}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-4">
                <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                  Subcategory Name *
                </label>
                <input
                  type="text"
                  required
                  minLength={2}
                  maxLength={60}
                  value={subName}
                  onChange={(e) => setSubName(e.target.value)}
                  placeholder="e.g., Silog Meals, Milk Tea, Pandesal"
                  className="w-full px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="md:col-span-1">
                <label className="block text-[11px] font-semibold text-zinc-300 mb-1">
                  Order
                </label>
                <input
                  type="number"
                  min={1}
                  max={999}
                  value={subOrder}
                  onChange={(e) => setSubOrder(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white tabular-nums focus:outline-none focus:border-amber-400"
                />
              </div>

              <div className="md:col-span-3 flex items-center gap-2">
                <label className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-zinc-200 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={subActive}
                    onChange={(e) => setSubActive(e.target.checked)}
                    className="accent-[#991B1B]"
                  />
                  <span>Active</span>
                </label>
                <button
                  type="submit"
                  disabled={savingSub || subName.trim().length < 2}
                  className="flex-1 py-2 px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  {savingSub && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingSubId ? 'Save' : 'Add'}</span>
                </button>
              </div>
            </div>
          </form>

          {/* Subcategory Filter Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={subFilterParentId}
                onChange={(e) => {
                  const next = e.target.value;
                  setSubFilterParentId(next);
                  if (!editingSubId && next !== 'all') {
                    setSubParentId(next);
                  }
                }}
                aria-label="Filter subcategories by parent main category"
                className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-400"
              >
                <option value="all">
                  All Main Categories ({subcategories.length})
                </option>
                {categories.map((cat) => {
                  const count = filterSubcategoriesByParent(subcategories, cat.categoryId).length;
                  return (
                    <option key={cat.categoryId} value={cat.categoryId}>
                      {cat.categoryIcon} {cat.categoryName} ({count})
                    </option>
                  );
                })}
              </select>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={subSearch}
                  onChange={(e) => setSubSearch(e.target.value)}
                  placeholder="Search subcategory..."
                  className="pl-8 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
                />
              </div>
            </div>

            <span className="text-xs text-zinc-400 tabular-nums">
              Showing {filteredSubcategories.length} subcategories
            </span>
          </div>

          {/* Subcategories List */}
          {filteredSubcategories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-400">
              No subcategories match the current filter.
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {filteredSubcategories.map((sub) => {
                const parentCat = getMainCategoryById(categories, sub.parentCategoryId);
                const usage = subProductCounts.get(sub.subcategoryId) || 0;
                const safeCheck = canDeleteSubcategorySafely(sub.subcategoryId, products);
                const siblings = filterSubcategoriesByParent(subcategories, sub.parentCategoryId);
                const siblingIdx = siblings.findIndex(
                  (item) => item.subcategoryId === sub.subcategoryId
                );
                const isBusy = busySubId === sub.subcategoryId;

                return (
                  <div
                    key={sub.subcategoryId}
                    className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2.5 ${
                      sub.isActive
                        ? 'border-zinc-800 bg-zinc-900/70'
                        : 'border-zinc-800/60 bg-zinc-950/60 opacity-70'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-1.5">
                          <h5 className="text-xs sm:text-sm font-bold text-white truncate">
                            {sub.subcategoryName}
                          </h5>
                          <span className="text-[10px] font-mono text-zinc-500 tabular-nums">
                            #{sub.displayOrder}
                          </span>
                        </div>
                        <p className="text-[11px] text-zinc-400 truncate">
                          {parentCat ? `${parentCat.categoryIcon} ${parentCat.categoryName}` : sub.parentCategoryId}
                        </p>
                      </div>

                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase shrink-0 ${
                          sub.isActive
                            ? 'bg-emerald-950/60 border border-emerald-500/40 text-emerald-300'
                            : 'bg-zinc-900 border border-zinc-700 text-zinc-400'
                        }`}
                      >
                        {sub.isActive ? 'Active' : 'Disabled'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-zinc-800/70 text-[11px]">
                      <span className="text-zinc-400 tabular-nums">
                        {usage} {usage === 1 ? 'product' : 'products'}
                      </span>

                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={isBusy || siblingIdx <= 0}
                          title="Move Up"
                          onClick={() => void handleMoveSubcategory(sub, -1)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-35"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || siblingIdx === siblings.length - 1}
                          title="Move Down"
                          onClick={() => void handleMoveSubcategory(sub, 1)}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-35"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditSub(sub)}
                          title="Edit Subcategory"
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200"
                        >
                          <Edit3 className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleSubActive(sub)}
                          title={sub.isActive ? 'Disable Subcategory' : 'Enable Subcategory'}
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-50"
                        >
                          {sub.isActive ? (
                            <EyeOff className="w-3 h-3 text-amber-400" />
                          ) : (
                            <Eye className="w-3 h-3 text-emerald-400" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !safeCheck.safe}
                          title={
                            safeCheck.safe
                              ? 'Delete Subcategory'
                              : `Cannot delete while ${safeCheck.productCount} active product${safeCheck.productCount === 1 ? ' uses' : 's use'} it`
                          }
                          onClick={() => setDeleteSubTarget(sub)}
                          className="p-1.5 rounded-lg bg-red-950/40 hover:bg-red-950/70 border border-red-500/30 text-red-300 disabled:opacity-35"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: HOMEPAGE DISPLAY SETTINGS */}
      {activeSubTab === 'homepage' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 sm:p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <LayoutGrid className="w-4 h-4 text-amber-400" />
                  <span>Customer Homepage &ldquo;Shop by Category&rdquo; Display</span>
                </h4>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Control how many categories appear on the Homepage (default 8) before customers tap
                  &ldquo;View All Categories&rdquo;.
                </p>
              </div>

              <button
                type="button"
                disabled={savingHp || !hpDirty}
                onClick={() => void handleSaveHomepageSettings()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-xs font-semibold text-white"
              >
                {savingHp ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5" />
                )}
                <span>Save Homepage Settings</span>
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 pt-2 border-t border-zinc-800/80">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Categories Displayed on Homepage (1–24)
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    min={1}
                    max={24}
                    value={hpMaxCount}
                    onChange={(e) => {
                      const val = Math.max(1, Math.min(24, Number(e.target.value) || 8));
                      setHpMaxCount(val);
                      setHpDirty(true);
                    }}
                    className="w-24 px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-sm text-white tabular-nums focus:outline-none focus:border-amber-400"
                  />
                  {[4, 8, 12].map((presetCount) => (
                    <button
                      key={presetCount}
                      type="button"
                      onClick={() => {
                        setHpMaxCount(presetCount);
                        setHpDirty(true);
                      }}
                      className={`px-3 py-2 rounded-xl border text-xs font-semibold tabular-nums ${
                        hpMaxCount === presetCount
                          ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                          : 'border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-white'
                      }`}
                    >
                      {presetCount}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center">
                <label className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-zinc-200 cursor-pointer w-full">
                  <input
                    type="checkbox"
                    checked={hpShowViewAll}
                    onChange={(e) => {
                      setHpShowViewAll(e.target.checked);
                      setHpDirty(true);
                    }}
                    className="accent-[#991B1B]"
                  />
                  <span>Show &ldquo;View All Categories&rdquo; button on Customer Homepage</span>
                </label>
              </div>
            </div>

            {/* Priority & Homepage Visibility Order */}
            <div className="space-y-2 pt-2 border-t border-zinc-800/80">
              <div className="flex items-center justify-between text-xs text-zinc-400">
                <span>
                  Homepage Order &amp; Visibility (Top {hpMaxCount} visible on homepage; remaining active categories appear in &ldquo;View All Categories&rdquo;)
                </span>
                <span className="tabular-nums font-semibold text-amber-300">
                  {previewResolution.visibleOnHomepage.length} shown on Homepage
                </span>
              </div>

              <div className="grid sm:grid-cols-2 gap-2">
                {orderedActiveForHomepageConfig.map((cat, idx) => {
                  const isHiddenFromHomepage = hpHiddenIds.includes(cat.categoryId);
                  const isShownOnHomepage = previewResolution.visibleOnHomepage.some(
                    (c) => c.categoryId === cat.categoryId
                  );

                  return (
                    <div
                      key={cat.categoryId}
                      className={`rounded-xl border px-3 py-2.5 flex items-center justify-between gap-2 ${
                        isShownOnHomepage
                          ? 'border-emerald-500/35 bg-emerald-950/15'
                          : 'border-zinc-800 bg-zinc-900/60'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="text-xs font-mono text-zinc-500 w-5 text-center tabular-nums">
                          {idx + 1}
                        </span>
                        <span className="text-lg shrink-0">{cat.categoryIcon}</span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">{cat.categoryName}</p>
                          <p className="text-[10px] text-zinc-400">
                            {isShownOnHomepage
                              ? 'Shown on Homepage'
                              : isHiddenFromHomepage
                              ? 'Hidden from Homepage (View All only)'
                              : 'Overflow to View All Categories'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={() => handleMoveHomepageCategory(idx, -1)}
                          title="Move Earlier"
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-35"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={idx === orderedActiveForHomepageConfig.length - 1}
                          onClick={() => handleMoveHomepageCategory(idx, 1)}
                          title="Move Later"
                          className="p-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 disabled:opacity-35"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleToggleHomepageVisibility(cat.categoryId)}
                          title={
                            isHiddenFromHomepage
                              ? 'Show on Homepage'
                              : 'Hide from Homepage (Keep in View All)'
                          }
                          className={`px-2 py-1 rounded-lg text-[10px] font-semibold border ${
                            !isHiddenFromHomepage
                              ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-300'
                              : 'border-zinc-700 bg-zinc-800 text-zinc-400'
                          }`}
                        >
                          {!isHiddenFromHomepage ? 'Homepage' : 'View All'}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: PRODUCT CATEGORY & SUBCATEGORY ASSIGNMENTS */}
      {activeSubTab === 'assignments' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={assignSearch}
                onChange={(e) => setAssignSearch(e.target.value)}
                placeholder="Search product or store..."
                className="w-full pl-8 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <select
              value={assignMainFilter}
              onChange={(e) => {
                setAssignMainFilter(e.target.value);
                setAssignSubFilter('all');
              }}
              className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="all">All Main Categories ({activeProducts.length})</option>
              <option value="unassigned">
                Unassigned Main Category ({missingCategoryProductsCount})
              </option>
              {categories.map((cat) => (
                <option key={cat.categoryId} value={cat.categoryId}>
                  {cat.categoryIcon} {cat.categoryName}
                </option>
              ))}
            </select>

            <select
              value={assignSubFilter}
              onChange={(e) => setAssignSubFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white focus:outline-none focus:border-amber-400"
            >
              <option value="all">All Subcategories</option>
              <option value="unassigned">No Subcategory Assigned</option>
              {filterSubOptions.map((sub) => (
                <option key={sub.subcategoryId} value={sub.subcategoryId}>
                  {sub.subcategoryName}
                </option>
              ))}
            </select>
          </div>

          {filteredAssignmentProducts.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-zinc-800 bg-zinc-950/60 p-8 text-center text-xs text-zinc-400">
              No marketplace products match the selected filter.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredAssignmentProducts.map((product) => {
                const draft = assignDrafts[product.id];
                const currentMainId = draft?.mainCatId ?? (product.productCategoryId || categories[0]?.categoryId || '');
                const currentSubId = draft ? draft.subCatId : (product.subcategoryId || '');
                const availSubs = filterSubcategoriesByParent(subcategories, currentMainId);
                const isDirty = Boolean(
                  draft &&
                    (draft.mainCatId !== (product.productCategoryId || '') ||
                      draft.subCatId !== (product.subcategoryId || ''))
                );
                const isSavingRow = savingAssignProductId === product.id;

                return (
                  <div
                    key={product.id}
                    className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-xs sm:text-sm font-bold text-white truncate">
                        {product.name}
                      </p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {storeNameById.get(product.storeId) || product.storeName || product.storeId}
                        {product.subcategoryId
                          ? ` · ${
                              getSubcategoryById(subcategories, product.subcategoryId)
                                ?.subcategoryName || product.subcategoryId
                            }`
                          : ''}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        value={currentMainId}
                        onChange={(e) => {
                          const nextMain = e.target.value;
                          const nextSubs = filterSubcategoriesByParent(subcategories, nextMain, {
                            activeOnly: true,
                          });
                          setAssignDrafts((prev) => ({
                            ...prev,
                            [product.id]: {
                              mainCatId: nextMain,
                              subCatId: nextSubs[0]?.subcategoryId || '',
                            },
                          }));
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white"
                      >
                        {categories.map((cat) => (
                          <option key={cat.categoryId} value={cat.categoryId}>
                            {cat.categoryIcon} {cat.categoryName}
                          </option>
                        ))}
                      </select>

                      <select
                        value={currentSubId}
                        onChange={(e) => {
                          const nextSub = e.target.value;
                          setAssignDrafts((prev) => ({
                            ...prev,
                            [product.id]: {
                              mainCatId: currentMainId,
                              subCatId: nextSub,
                            },
                          }));
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-xs text-white"
                      >
                        <option value="">No Subcategory</option>
                        {availSubs.map((sub) => (
                          <option key={sub.subcategoryId} value={sub.subcategoryId}>
                            {sub.subcategoryName}
                          </option>
                        ))}
                      </select>

                      <button
                        type="button"
                        disabled={!isDirty || isSavingRow}
                        onClick={() => void handleSaveProductAssignment(product)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-40 text-xs font-semibold text-white"
                      >
                        {isSavingRow && <Loader2 className="w-3 h-3 animate-spin" />}
                        <span>Save</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Confirm Delete Main Category Dialog */}
      {deleteTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl">
            <h4 className="text-base font-bold text-white">
              Delete Category &quot;{deleteTarget.categoryName}&quot;?
            </h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              This removes the category from the Homepage Shop-by-Category list. Stores and products
              referencing it will remain in the database until reassigned, or you can Disable the
              category instead to hide it safely.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === deleteTarget.categoryId}
                onClick={() => void handleConfirmDelete()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busyId === deleteTarget.categoryId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Subcategory Dialog */}
      {deleteSubTarget && (
        <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl">
            <h4 className="text-base font-bold text-white">
              Delete Subcategory &quot;{deleteSubTarget.subcategoryName}&quot;?
            </h4>
            <p className="text-xs text-zinc-400 leading-relaxed">
              No active products currently reference this subcategory. You can also Disable it instead
              if you might re-enable it later.
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteSubTarget(null)}
                className="px-4 py-2 rounded-xl border border-zinc-700 text-xs font-medium text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busySubId === deleteSubTarget.subcategoryId}
                onClick={() => void handleConfirmDeleteSub()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold disabled:opacity-50"
              >
                {busySubId === deleteSubTarget.subcategoryId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
