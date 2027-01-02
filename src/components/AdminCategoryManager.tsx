import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Edit3,
  Eye,
  EyeOff,
  FolderSync,
  GripVertical,
  Image as ImageIcon,
  Layers,
  Loader2,
  Lock,
  Plus,
  Search,
  Sparkles,
  Tag,
  Trash2,
  Upload,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import {
  assignDishCategoryInFirestore,
  createMenuCategoryInFirestore,
  dishMatchesCategory,
  getDishDisplayCategoryName,
  isPermanentAllCategory,
  migrateCategoriesFromDishes,
  PERMANENT_ALL_CATEGORY_ID,
  reassignAndDeleteMenuCategoryInFirestore,
  reorderMenuCategoriesInFirestore,
  subscribeToAllCategories,
  subscribeToLiveMenuItems,
  toggleMenuCategoryVisibilityInFirestore,
  updateMenuCategoryInFirestore,
  uploadMenuDishPhoto,
} from '../lib/catalogSync';
import { formatPhp, subscribeToAllFeaturedDishes } from '../lib/featuredMenu';
import { formatUserFriendlyError } from '../lib/firebase';
import { subscribeToAllMarketplaceProducts } from '../lib/marketplace';
import {
  FLAGSHIP_STORE_NAME,
  type FeaturedDishListing,
  type MenuCategoryItem,
  type MenuItem,
  type VendorProduct,
} from '../types';
import { AdminMainCategoriesPanel } from './AdminMainCategoriesPanel';
import { FoodImage } from './FoodImage';

interface AdminCategoryManagerProps {
  onNotify: (text: string, tone?: 'success' | 'error') => void;
}

type DishSourceFilter = 'all' | 'menuItems' | 'products' | 'featuredDishes';

interface UnifiedAssignableDish {
  key: string;
  collectionName: 'menuItems' | 'products' | 'featuredDishes';
  docId: string;
  name: string;
  storeName: string;
  price: number;
  imageUrl: string;
  categoryId?: string;
  category: string;
  sourceLabel: string;
  isAvailable: boolean;
}

export function AdminCategoryManager({ onNotify }: AdminCategoryManagerProps) {
  const [categories, setCategories] = useState<MenuCategoryItem[]>([]);
  const [menuItems, setMenuItems] = useState<MenuItem[]>([]);
  const [products, setProducts] = useState<VendorProduct[]>([]);
  const [featuredDishes, setFeaturedDishes] = useState<FeaturedDishListing[]>([]);
  const [mainTab, setMainTab] = useState<'featured_menu' | 'shop_by_category'>('featured_menu');
  const [loading, setLoading] = useState(true);

  const autoSeedTriggeredRef = useRef(false);
  const [syncingMigration, setSyncingMigration] = useState(false);

  // Add Category state
  const [newName, setNewName] = useState('');
  const [newImageUrl, setNewImageUrl] = useState('');
  const [newIsActive, setNewIsActive] = useState(true);
  const [uploadingNewImg, setUploadingNewImg] = useState(false);
  const [creatingCat, setCreatingCat] = useState(false);

  // Edit Category modal/inline state
  const [editTarget, setEditTarget] = useState<MenuCategoryItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editIsActive, setEditIsActive] = useState(true);
  const [uploadingEditImg, setUploadingEditImg] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete + Reassign modal state
  const [deleteTarget, setDeleteTarget] = useState<MenuCategoryItem | null>(null);
  const [reassignTargetId, setReassignTargetId] = useState<string>('uncategorized');
  const [deletingCat, setDeletingCat] = useState(false);

  // Drag & drop + quick action state
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  const [busyCatId, setBusyCatId] = useState<string | null>(null);
  const [reordering, setReordering] = useState(false);

  // Dish assignment panel state
  const [dishSearch, setDishSearch] = useState('');
  const [dishSourceFilter, setDishSourceFilter] = useState<DishSourceFilter>('all');
  const [dishCategoryFilter, setDishCategoryFilter] = useState<string>('all');
  const [assigningKey, setAssigningKey] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    let settled = false;
    const markSettled = () => {
      if (!settled) {
        settled = true;
        setLoading(false);
      }
    };

    const unsubCats = subscribeToAllCategories((list, hasDocs) => {
      setCategories(list);
      markSettled();
      if (!hasDocs && !autoSeedTriggeredRef.current) {
        autoSeedTriggeredRef.current = true;
        void migrateCategoriesFromDishes();
      }
    });
    const unsubMenu = subscribeToLiveMenuItems((items) => setMenuItems(items));
    const unsubProds = subscribeToAllMarketplaceProducts((list) => setProducts(list));
    const unsubFeatured = subscribeToAllFeaturedDishes((list) => setFeaturedDishes(list));

    const fallbackTimer = setTimeout(markSettled, 1500);
    return () => {
      clearTimeout(fallbackTimer);
      unsubCats();
      unsubMenu();
      unsubProds();
      unsubFeatured();
    };
  }, []);

  const permanentAllCategory = useMemo<MenuCategoryItem>(() => {
    const found = categories.find((c) => isPermanentAllCategory(c));
    return (
      found || {
        id: PERMANENT_ALL_CATEGORY_ID,
        name: 'All',
        sortOrder: 0,
        isActive: true,
        imageUrl: '',
        isPermanent: true,
      }
    );
  }, [categories]);

  const editableCategories = useMemo(
    () =>
      categories
        .filter((c) => !isPermanentAllCategory(c))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)),
    [categories]
  );

  // Unified list of dishes across Official Menu, Partner Products, and Featured Listings
  const unifiedDishes = useMemo<UnifiedAssignableDish[]>(() => {
    const list: UnifiedAssignableDish[] = [];
    for (const item of menuItems) {
      list.push({
        key: `menuItems_${item.id}`,
        collectionName: 'menuItems',
        docId: item.id,
        name: item.name,
        storeName: item.storeName || FLAGSHIP_STORE_NAME,
        price: item.price,
        imageUrl: item.imageUrl,
        categoryId: item.categoryId,
        category: item.category,
        sourceLabel: item.isFeatured ? 'Official Featured' : 'Official Menu',
        isAvailable: item.isAvailable,
      });
    }
    for (const prod of products) {
      list.push({
        key: `products_${prod.id}`,
        collectionName: 'products',
        docId: prod.id,
        name: prod.name,
        storeName: prod.storeName || 'Partner Store',
        price: prod.price,
        imageUrl: prod.imageUrl,
        categoryId: prod.categoryId,
        category: prod.category,
        sourceLabel: 'Partner Menu',
        isAvailable: prod.isAvailable,
      });
    }
    for (const f of featuredDishes) {
      if (f.status === 'removed') continue;
      list.push({
        key: `featuredDishes_${f.featuredId}`,
        collectionName: 'featuredDishes',
        docId: f.featuredId,
        name: f.dishName,
        storeName: f.storeName || 'Partner Store',
        price: f.price,
        imageUrl: f.imageUrl,
        categoryId: f.categoryId,
        category: f.category,
        sourceLabel: f.slotType === 'paid' ? 'Paid Featured' : 'Free Featured',
        isAvailable: f.isAvailable,
      });
    }
    return list;
  }, [menuItems, products, featuredDishes]);

  // Live dish counts per category across all collections
  const countsByCategoryId = useMemo(() => {
    const map = new Map<string, { official: number; partner: number; featured: number; total: number }>();
    for (const cat of editableCategories) {
      let official = 0;
      let partner = 0;
      let featured = 0;
      for (const dish of unifiedDishes) {
        if (dishMatchesCategory(dish, cat, categories)) {
          if (dish.collectionName === 'menuItems') official += 1;
          else if (dish.collectionName === 'products') partner += 1;
          else featured += 1;
        }
      }
      map.set(cat.id, { official, partner, featured, total: official + partner + featured });
    }
    return map;
  }, [editableCategories, unifiedDishes, categories]);

  const filteredDishes = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return unifiedDishes.filter((dish) => {
      if (dishSourceFilter !== 'all' && dish.collectionName !== dishSourceFilter) return false;
      if (dishCategoryFilter !== 'all') {
        if (dishCategoryFilter === 'uncategorized') {
          const matched = editableCategories.some((cat) => dishMatchesCategory(dish, cat, categories));
          if (matched) return false;
        } else {
          const targetCat = editableCategories.find((c) => c.id === dishCategoryFilter);
          if (targetCat && !dishMatchesCategory(dish, targetCat, categories)) return false;
        }
      }
      if (!q) return true;
      const displayCat = getDishDisplayCategoryName(dish, categories).toLowerCase();
      return (
        dish.name.toLowerCase().includes(q) ||
        dish.storeName.toLowerCase().includes(q) ||
        displayCat.includes(q)
      );
    });
  }, [unifiedDishes, dishSourceFilter, dishCategoryFilter, dishSearch, editableCategories, categories]);

  const handleUploadImage = async (
    e: ChangeEvent<HTMLInputElement>,
    target: 'new' | 'edit'
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (target === 'new') setUploadingNewImg(true);
    else setUploadingEditImg(true);

    try {
      const url = await uploadMenuDishPhoto(file);
      if (target === 'new') setNewImageUrl(url);
      else setEditImageUrl(url);
      onNotify('Category icon/image uploaded and ready.');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      if (target === 'new') setUploadingNewImg(false);
      else setUploadingEditImg(false);
    }
  };

  const handleSyncMigration = async () => {
    setSyncingMigration(true);
    try {
      const extraNames = Array.from(
        new Set([
          ...products.map((p) => p.category).filter(Boolean),
          ...featuredDishes.map((f) => f.category).filter(Boolean),
        ])
      );
      const result = await migrateCategoriesFromDishes({
        menuItems,
        extraCategoryNames: extraNames,
      });
      onNotify(
        `Category sync complete: ${result.createdCount} new categor${
          result.createdCount === 1 ? 'y' : 'ies'
        } added, ${result.linkedDishesCount} dish link${
          result.linkedDishesCount === 1 ? '' : 's'
        } updated.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSyncingMigration(false);
    }
  };

  const handleCreateCategory = async (e: FormEvent) => {
    e.preventDefault();
    if (creatingCat) return;
    setCreatingCat(true);
    try {
      const created = await createMenuCategoryInFirestore({
        name: newName,
        isActive: newIsActive,
        imageUrl: newImageUrl,
      });
      setNewName('');
      setNewImageUrl('');
      setNewIsActive(true);
      onNotify(
        `Added category "${created.name}" (${
          created.isActive ? 'visible live on Customer App' : 'saved as hidden'
        }).`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setCreatingCat(false);
    }
  };

  const openEditModal = (cat: MenuCategoryItem) => {
    if (isPermanentAllCategory(cat)) return;
    setEditTarget(cat);
    setEditName(cat.name);
    setEditImageUrl(cat.imageUrl || '');
    setEditIsActive(cat.isActive);
  };

  const handleSaveEdit = async (e: FormEvent) => {
    e.preventDefault();
    if (!editTarget || savingEdit) return;
    setSavingEdit(true);
    try {
      const { updatedDishesCount } = await updateMenuCategoryInFirestore({
        category: editTarget,
        name: editName,
        isActive: editIsActive,
        imageUrl: editImageUrl,
      });
      onNotify(
        `Updated category to "${editName.trim()}"${
          updatedDishesCount > 0 ? ` and synced ${updatedDishesCount} linked dish(es)` : ''
        }.`
      );
      setEditTarget(null);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleVisibility = async (cat: MenuCategoryItem) => {
    if (isPermanentAllCategory(cat) || busyCatId === cat.id) return;
    setBusyCatId(cat.id);
    try {
      const next = !cat.isActive;
      await toggleMenuCategoryVisibilityInFirestore(cat, next);
      onNotify(
        next
          ? `"${cat.name}" is now Active and visible in the Customer Featured Menu.`
          : `"${cat.name}" is now Hidden from the Customer Featured Menu.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyCatId(null);
    }
  };

  const applyNewOrder = async (nextList: MenuCategoryItem[]) => {
    setReordering(true);
    try {
      await reorderMenuCategoriesInFirestore(nextList);
      onNotify('Category display order updated live.');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setReordering(false);
    }
  };

  const handleMoveStep = async (index: number, delta: -1 | 1) => {
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= editableCategories.length || reordering) return;
    const nextList = [...editableCategories];
    const [moved] = nextList.splice(index, 1);
    nextList.splice(targetIdx, 0, moved);
    await applyNewOrder(nextList);
  };

  const handleDropOnCategory = async (targetCatId: string) => {
    if (!draggingId || draggingId === targetCatId || reordering) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const fromIdx = editableCategories.findIndex((c) => c.id === draggingId);
    const toIdx = editableCategories.findIndex((c) => c.id === targetCatId);
    setDraggingId(null);
    setDragOverId(null);
    if (fromIdx === -1 || toIdx === -1) return;
    const nextList = [...editableCategories];
    const [moved] = nextList.splice(fromIdx, 1);
    nextList.splice(toIdx, 0, moved);
    await applyNewOrder(nextList);
  };

  const openDeleteModal = (cat: MenuCategoryItem) => {
    if (isPermanentAllCategory(cat)) return;
    const firstAlternative = editableCategories.find((c) => c.id !== cat.id);
    setReassignTargetId(firstAlternative ? firstAlternative.id : 'uncategorized');
    setDeleteTarget(cat);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deletingCat) return;
    setDeletingCat(true);
    try {
      const targetCategory =
        reassignTargetId === 'uncategorized'
          ? null
          : editableCategories.find((c) => c.id === reassignTargetId) || null;
      const { reassignedCount } = await reassignAndDeleteMenuCategoryInFirestore({
        category: deleteTarget,
        targetCategory,
      });
      onNotify(
        `Deleted category "${deleteTarget.name}" safely. ${
          reassignedCount > 0
            ? `${reassignedCount} dish record(s) reassigned to "${
                targetCategory ? targetCategory.name : 'Uncategorized'
              }".`
            : 'No dishes needed reassignment.'
        }`
      );
      setDeleteTarget(null);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setDeletingCat(false);
    }
  };

  const handleAssignDishCategory = async (
    dish: UnifiedAssignableDish,
    nextCategoryId: string
  ) => {
    const targetCat = editableCategories.find((c) => c.id === nextCategoryId);
    if (!targetCat) return;
    setAssigningKey(dish.key);
    try {
      await assignDishCategoryInFirestore({
        collectionName: dish.collectionName,
        docId: dish.docId,
        category: targetCat,
      });
      onNotify(`Assigned "${dish.name}" to category "${targetCat.name}".`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setAssigningKey(null);
    }
  };

  if (loading) {
    return (
      <div className="py-12 flex flex-col items-center justify-center gap-3 text-zinc-400">
        <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
        <p className="text-xs">Loading Featured Menu Categories...</p>
      </div>
    );
  }

  const activeCount = editableCategories.filter((c) => c.isActive).length;
  const hiddenCount = editableCategories.length - activeCount;

  return (
    <div className="space-y-6">
      {/* Scope Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div className="inline-flex rounded-xl border border-zinc-800 bg-zinc-950 p-1">
          <button
            type="button"
            onClick={() => setMainTab('featured_menu')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              mainTab === 'featured_menu'
                ? 'bg-[#991B1B] text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Featured Menu Dish Tabs
          </button>
          <button
            type="button"
            onClick={() => setMainTab('shop_by_category')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              mainTab === 'shop_by_category'
                ? 'bg-[#991B1B] text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Shop by Category (Homepage)
          </button>
        </div>
        <span className="text-[11px] text-zinc-500">
          {mainTab === 'featured_menu'
            ? 'Controls dish tabs inside Featured Menu & Storefront menus'
            : 'Controls the 4+ main category icons on the Customer Homepage'}
        </span>
      </div>

      {mainTab === 'shop_by_category' ? (
        <AdminMainCategoriesPanel products={products} onNotify={onNotify} />
      ) : (
        <>
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-serif text-lg sm:text-xl font-bold text-white flex items-center gap-2">
            <Tag className="w-5 h-5 text-amber-400" />
            <span>Featured Menu Category Management</span>
          </h3>
          <p className="text-xs text-zinc-400 mt-1 max-w-2xl">
            Add, rename, reorder, show/hide, or delete category tabs shown in the Customer App
            Featured Menu and Seller Dish Upload dropdown. Changes sync in real time across all
            devices without an app update.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="px-3 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-300">
            Active: <strong className="text-emerald-300">{activeCount}</strong> · Hidden:{' '}
            <strong className="text-zinc-400">{hiddenCount}</strong>
          </span>
          <button
            type="button"
            disabled={syncingMigration}
            onClick={() => void handleSyncMigration()}
            className="px-3 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-xs font-semibold text-amber-300 flex items-center gap-1.5 disabled:opacity-50"
          >
            {syncingMigration ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FolderSync className="w-3.5 h-3.5" />
            )}
            <span>Sync Existing Dishes</span>
          </button>
        </div>
      </div>

      {/* Add New Category Card */}
      <form
        onSubmit={(e) => void handleCreateCategory(e)}
        className="rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 sm:p-5 space-y-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-sm font-bold text-white flex items-center gap-2">
            <Plus className="w-4 h-4 text-amber-400" />
            <span>Add New Featured Menu Category</span>
          </h4>
          <span className="text-[11px] text-zinc-500">
            Order #{editableCategories.length + 1} (can be reordered below)
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          <div className="md:col-span-5 space-y-1">
            <label className="block text-[11px] font-semibold text-zinc-300">
              Category Display Name *
            </label>
            <input
              type="text"
              required
              minLength={2}
              maxLength={40}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="e.g., Arabic Foods, Shawarma, Rice Meals..."
              className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs sm:text-sm text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
            />
          </div>

          <div className="md:col-span-5 space-y-1">
            <label className="block text-[11px] font-semibold text-zinc-300">
              Category Icon / Image (Optional)
            </label>
            <div className="flex items-center gap-2">
              {newImageUrl ? (
                <div className="w-10 h-10 rounded-xl overflow-hidden border border-zinc-700 shrink-0 relative">
                  <FoodImage src={newImageUrl} alt="New category" aspectClass="w-full h-full" />
                  <button
                    type="button"
                    onClick={() => setNewImageUrl('')}
                    aria-label="Clear category icon"
                    className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-black/80 text-white flex items-center justify-center"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ) : (
                <div className="w-10 h-10 rounded-xl border border-dashed border-zinc-700 bg-zinc-900 flex items-center justify-center shrink-0 text-zinc-500">
                  <ImageIcon className="w-4 h-4" />
                </div>
              )}
              <input
                type="text"
                maxLength={500}
                value={newImageUrl}
                onChange={(e) => setNewImageUrl(e.target.value)}
                placeholder="Paste image URL or upload →"
                className="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-zinc-900 border border-zinc-700 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
              />
              <label className="px-3 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer shrink-0 flex items-center gap-1.5">
                {uploadingNewImg ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                <span>Upload</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => void handleUploadImage(e, 'new')}
                  className="hidden"
                />
              </label>
            </div>
          </div>

          <div className="md:col-span-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={creatingCat || newName.trim().length < 2}
              className="w-full py-2.5 px-4 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              {creatingCat ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Plus className="w-4 h-4" />
              )}
              <span>Add Category</span>
            </button>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
          <input
            type="checkbox"
            checked={newIsActive}
            onChange={(e) => setNewIsActive(e.target.checked)}
            className="rounded border-zinc-600 bg-zinc-900 text-[#991B1B]"
          />
          <span>Activate &amp; show immediately on Customer Featured Menu</span>
        </label>
      </form>

      {/* Reorderable Category List */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 sm:p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-amber-400" />
              <span>Category Display Order &amp; Visibility ({editableCategories.length + 1})</span>
            </h4>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Drag rows using the handle or click Up/Down arrows to set the exact horizontal tab
              order in the Customer App.
            </p>
          </div>
          {reordering && (
            <span className="text-xs text-amber-300 flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Saving order...
            </span>
          )}
        </div>

        {/* Permanent Default 'All' Category (Locked) */}
        <div className="rounded-xl border border-amber-500/30 bg-amber-950/15 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-7 h-7 rounded-lg bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
              <Lock className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-bold text-white">{permanentAllCategory.name}</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-amber-500/20 text-amber-300 border border-amber-500/30">
                  Permanent Default
                </span>
                <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase bg-emerald-500/20 text-emerald-300">
                  Always Visible
                </span>
              </div>
              <p className="text-[11px] text-zinc-400 mt-0.5">
                Position #1 (Fixed) · Shows all available Featured &amp; Official dishes · Cannot be
                hidden or deleted
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-zinc-500">
            <span>Protected System Filter</span>
          </div>
        </div>

        {/* Editable / Reorderable Categories */}
        {editableCategories.length === 0 ? (
          <div className="rounded-xl border border-dashed border-zinc-800 p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-zinc-300">
              No custom Featured Menu categories configured yet
            </p>
            <p className="text-xs text-zinc-500">
              Add categories above or click &ldquo;Sync Existing Dishes&rdquo; to import categories
              from your menu.
            </p>
          </div>
        ) : (
          <div className="space-y-2">
            {editableCategories.map((cat, idx) => {
              const counts = countsByCategoryId.get(cat.id) || {
                official: 0,
                partner: 0,
                featured: 0,
                total: 0,
              };
              const isBusy = busyCatId === cat.id;
              const isDragging = draggingId === cat.id;
              const isDragOver = dragOverId === cat.id && draggingId !== cat.id;

              return (
                <div
                  key={cat.id}
                  draggable={!reordering}
                  onDragStart={() => setDraggingId(cat.id)}
                  onDragOver={(e) => {
                    e.preventDefault();
                    if (dragOverId !== cat.id) setDragOverId(cat.id);
                  }}
                  onDragLeave={() => {
                    if (dragOverId === cat.id) setDragOverId(null);
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    void handleDropOnCategory(cat.id);
                  }}
                  onDragEnd={() => {
                    setDraggingId(null);
                    setDragOverId(null);
                  }}
                  className={`rounded-xl border px-3.5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                    isDragOver
                      ? 'border-amber-400 bg-amber-950/20'
                      : cat.isActive
                      ? 'border-zinc-800 bg-zinc-900/70'
                      : 'border-zinc-800/70 bg-zinc-950/60 opacity-75'
                  } ${isDragging ? 'opacity-50 scale-[0.99]' : ''}`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      title="Drag to reorder"
                      className="cursor-grab active:cursor-grabbing text-zinc-500 hover:text-zinc-300 shrink-0"
                    >
                      <GripVertical className="w-4 h-4" />
                    </div>

                    <span className="w-6 h-6 rounded-md bg-zinc-800 text-zinc-300 text-[11px] font-mono font-bold flex items-center justify-center shrink-0">
                      {idx + 2}
                    </span>

                    {cat.imageUrl ? (
                      <div className="w-9 h-9 rounded-lg overflow-hidden border border-zinc-700 shrink-0">
                        <FoodImage src={cat.imageUrl} alt={cat.name} aspectClass="w-full h-full" />
                      </div>
                    ) : (
                      <div className="w-9 h-9 rounded-lg border border-zinc-800 bg-zinc-950 flex items-center justify-center shrink-0 text-zinc-500">
                        <Tag className="w-4 h-4" />
                      </div>
                    )}

                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-white truncate">{cat.name}</span>
                        <span
                          className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                            cat.isActive
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-zinc-800 text-zinc-400 border border-zinc-700'
                          }`}
                        >
                          {cat.isActive ? 'Visible' : 'Hidden'}
                        </span>
                      </div>
                      <p className="text-[11px] text-zinc-400 mt-0.5 truncate">
                        ID: <span className="font-mono text-zinc-500">{cat.id}</span> ·{' '}
                        {counts.official} official · {counts.partner} partner · {counts.featured}{' '}
                        featured
                      </p>
                    </div>
                  </div>

                  {/* Controls */}
                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={idx === 0 || reordering}
                      onClick={() => void handleMoveStep(idx, -1)}
                      aria-label={`Move ${cat.name} up`}
                      title="Move up"
                      className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === editableCategories.length - 1 || reordering}
                      onClick={() => void handleMoveStep(idx, 1)}
                      aria-label={`Move ${cat.name} down`}
                      title="Move down"
                      className="p-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-35 text-zinc-200"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleVisibility(cat)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold flex items-center gap-1 border transition-colors ${
                        cat.isActive
                          ? 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-200'
                          : 'bg-emerald-600/20 hover:bg-emerald-600/30 border-emerald-500/40 text-emerald-300'
                      }`}
                    >
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : cat.isActive ? (
                        <EyeOff className="w-3.5 h-3.5" />
                      ) : (
                        <Eye className="w-3.5 h-3.5" />
                      )}
                      <span>{cat.isActive ? 'Hide' : 'Show'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openEditModal(cat)}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-[11px] font-semibold text-amber-300 flex items-center gap-1"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>Edit</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => openDeleteModal(cat)}
                      className="px-2.5 py-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-[11px] font-semibold text-red-300 flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Category & Dish Assignment Section */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-sm font-bold text-white flex items-center gap-2">
              <UtensilsCrossed className="w-4 h-4 text-amber-400" />
              <span>Assign Dishes to Categories ({filteredDishes.length})</span>
            </h4>
            <p className="text-[11px] text-zinc-400 mt-0.5">
              Reassign existing Official Menu dishes, Partner Store dishes, and Featured Dish
              listings to any Admin category without touching dish prices or availability.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={dishSearch}
              onChange={(e) => setDishSearch(e.target.value)}
              placeholder="Search dish, store, or category..."
              className="w-full pl-9 pr-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#991B1B]"
            />
          </div>

          <select
            value={dishSourceFilter}
            onChange={(e) => setDishSourceFilter(e.target.value as DishSourceFilter)}
            aria-label="Filter dishes by source"
            className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
          >
            <option value="all">All Dish Sources ({unifiedDishes.length})</option>
            <option value="menuItems">Official House Menu ({menuItems.length})</option>
            <option value="products">Partner Store Products ({products.length})</option>
            <option value="featuredDishes">
              Partner Featured Listings ({featuredDishes.filter((f) => f.status !== 'removed').length})
            </option>
          </select>

          <select
            value={dishCategoryFilter}
            onChange={(e) => setDishCategoryFilter(e.target.value)}
            aria-label="Filter dishes by category"
            className="px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-200"
          >
            <option value="all">All Categories</option>
            {editableCategories.map((cat) => (
              <option key={cat.id} value={cat.id}>
                {cat.name} {!cat.isActive ? '(Hidden)' : ''}
              </option>
            ))}
            <option value="uncategorized">Uncategorized / Unlinked</option>
          </select>
        </div>

        {editableCategories.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 p-6 text-center text-xs text-zinc-400">
            Create at least one category above before assigning dishes.
          </div>
        ) : filteredDishes.length === 0 ? (
          <div className="rounded-xl border border-zinc-800 p-8 text-center text-xs text-zinc-400">
            No dishes match your current filter.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 max-h-[480px] overflow-y-auto pr-1">
            {filteredDishes.map((dish) => {
              const matchedCat = editableCategories.find((c) =>
                dishMatchesCategory(dish, c, categories)
              );
              const displayCat = getDishDisplayCategoryName(dish, categories) || 'Uncategorized';
              const isBusy = assigningKey === dish.key;

              return (
                <div
                  key={dish.key}
                  className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-3 flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-12 h-12 rounded-lg overflow-hidden bg-zinc-950 shrink-0">
                      <FoodImage src={dish.imageUrl} alt={dish.name} aspectClass="w-full h-full" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-300">
                          {dish.sourceLabel}
                        </span>
                        {!dish.isAvailable && (
                          <span className="text-[10px] font-bold uppercase text-red-400">
                            Sold Out
                          </span>
                        )}
                      </div>
                      <p className="text-xs font-bold text-white truncate mt-0.5">{dish.name}</p>
                      <p className="text-[11px] text-zinc-400 truncate">
                        {dish.storeName} · {formatPhp(dish.price)} ·{' '}
                        <span className="text-amber-300">{displayCat}</span>
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {isBusy && <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />}
                    <select
                      aria-label={`Assign category for ${dish.name}`}
                      disabled={isBusy}
                      value={matchedCat ? matchedCat.id : ''}
                      onChange={(e) => {
                        if (e.target.value) {
                          void handleAssignDishCategory(dish, e.target.value);
                        }
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-zinc-950 border border-zinc-700 text-[11px] font-semibold text-zinc-200 max-w-[140px]"
                    >
                      {!matchedCat && (
                        <option value="" disabled>
                          {displayCat}
                        </option>
                      )}
                      {editableCategories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} {!c.isActive ? '(Hidden)' : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Edit Category Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleSaveEdit(e)}
            className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-base font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-400" />
                <span>Edit Category</span>
              </h3>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 px-3 py-2 text-[11px] text-zinc-400">
              Stable Category ID:{' '}
              <span className="font-mono text-zinc-200">{editTarget.id}</span> (preserved so all
              existing dish assignments stay linked)
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-zinc-300">
                Category Display Name *
              </label>
              <input
                type="text"
                required
                minLength={2}
                maxLength={40}
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-sm text-white focus:outline-none focus:border-[#991B1B]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-300">
                Category Icon / Image (Optional)
              </label>
              <div className="flex items-center gap-2">
                {editImageUrl ? (
                  <div className="w-11 h-11 rounded-xl overflow-hidden border border-zinc-700 shrink-0 relative">
                    <FoodImage src={editImageUrl} alt={editName} aspectClass="w-full h-full" />
                    <button
                      type="button"
                      onClick={() => setEditImageUrl('')}
                      aria-label="Remove category image"
                      className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-black/80 text-white flex items-center justify-center"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ) : (
                  <div className="w-11 h-11 rounded-xl border border-dashed border-zinc-700 bg-zinc-950 flex items-center justify-center shrink-0 text-zinc-500">
                    <ImageIcon className="w-4 h-4" />
                  </div>
                )}
                <input
                  type="text"
                  maxLength={500}
                  value={editImageUrl}
                  onChange={(e) => setEditImageUrl(e.target.value)}
                  placeholder="Optional image URL..."
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white"
                />
                <label className="px-3 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200 cursor-pointer shrink-0 flex items-center gap-1">
                  {uploadingEditImg ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Upload className="w-3.5 h-3.5" />
                  )}
                  <span>Upload</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    onChange={(e) => void handleUploadImage(e, 'edit')}
                    className="hidden"
                  />
                </label>
              </div>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={editIsActive}
                onChange={(e) => setEditIsActive(e.target.checked)}
                className="rounded border-zinc-600 bg-zinc-900 text-[#991B1B]"
              />
              <span>Visible &amp; active on Customer App</span>
            </label>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEdit || editName.trim().length < 2}
                className="flex-1 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                {savingEdit ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Save Changes</span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Safe Delete + Dish Reassignment Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="font-serif text-base font-bold text-white">
                Delete Category &ldquo;{deleteTarget.name}&rdquo;?
              </h3>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="p-1 text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const affected = countsByCategoryId.get(deleteTarget.id) || {
                official: 0,
                partner: 0,
                featured: 0,
                total: 0,
              };
              return (
                <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-xs text-amber-200 space-y-1">
                  <p className="font-semibold">
                    No dishes will be deleted.
                  </p>
                  <p className="text-amber-200/80">
                    {affected.total > 0
                      ? `${affected.total} dish record(s) (${affected.official} official, ${affected.partner} partner, ${affected.featured} featured) currently belong to "${deleteTarget.name}" and will be reassigned automatically:`
                      : 'No dishes are currently linked to this category.'}
                  </p>
                </div>
              );
            })()}

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-zinc-300">
                Reassign linked dishes to:
              </label>
              <select
                value={reassignTargetId}
                onChange={(e) => setReassignTargetId(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white"
              >
                {editableCategories
                  .filter((c) => c.id !== deleteTarget.id)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} {!c.isActive ? '(Hidden)' : ''}
                    </option>
                  ))}
                <option value="uncategorized">Uncategorized (No specific category)</option>
              </select>
            </div>

            <div className="flex items-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="flex-1 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-200"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingCat}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                {deletingCat ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <>
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Reassign &amp; Delete</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
}
