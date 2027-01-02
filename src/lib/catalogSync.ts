import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { apiRequest, isNativeBundledApp } from './api';
import { sanitizeStr } from './catalog';
import { normalizeCustomizationGroups } from './customization';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  MENU_CATEGORIES,
  type AdSlide,
  type MenuCategoryItem,
  type MenuItem,
} from '../types';

export const PERMANENT_ALL_CATEGORY_ID = 'cat_all';

export function normalizeCategoryNameKey(name?: string | null): string {
  return String(name || '')
    .trim()
    .toLowerCase();
}

export function isPermanentAllCategory(
  cat?: Pick<MenuCategoryItem, 'id' | 'name' | 'isPermanent'> | null
): boolean {
  if (!cat) return false;
  return (
    cat.id === PERMANENT_ALL_CATEGORY_ID ||
    Boolean(cat.isPermanent) ||
    normalizeCategoryNameKey(cat.name) === 'all'
  );
}

export function categoryNameToId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `cat_${slug || Date.now().toString(36)}`.slice(0, 80);
}

export function resolveDishCategory(
  dish: { categoryId?: string; category?: string },
  categories: MenuCategoryItem[]
): MenuCategoryItem | null {
  if (!Array.isArray(categories) || categories.length === 0) return null;
  const rawId = String(dish.categoryId || '').trim();
  if (rawId) {
    const byId = categories.find((c) => c.id === rawId);
    if (byId) return byId;
  }
  const key = normalizeCategoryNameKey(dish.category);
  if (key) {
    const byName = categories.find((c) => normalizeCategoryNameKey(c.name) === key);
    if (byName) return byName;
  }
  return null;
}

export function resolveDishCategoryId(
  dish: { categoryId?: string; category?: string },
  categories: MenuCategoryItem[]
): string {
  const matched = resolveDishCategory(dish, categories);
  if (matched) return matched.id;
  const rawId = String(dish.categoryId || '').trim();
  if (rawId) return rawId;
  return dish.category ? categoryNameToId(dish.category) : '';
}

export function dishMatchesCategory(
  dish: { categoryId?: string; category?: string },
  category: MenuCategoryItem,
  allCategories?: MenuCategoryItem[]
): boolean {
  if (isPermanentAllCategory(category)) return true;
  const rawId = String(dish.categoryId || '').trim();
  if (rawId) {
    if (rawId === category.id) return true;
    // If dish explicitly points to another known category ID, don't fallback-match by stale name
    if (allCategories && allCategories.some((c) => c.id === rawId)) {
      return false;
    }
  }
  return normalizeCategoryNameKey(dish.category) === normalizeCategoryNameKey(category.name);
}

export function getDishDisplayCategoryName(
  dish: { categoryId?: string; category?: string },
  categories: MenuCategoryItem[]
): string {
  const matched = resolveDishCategory(dish, categories);
  if (matched && !isPermanentAllCategory(matched)) {
    return matched.name;
  }
  return String(dish.category || '').trim();
}

export function getDefaultCategoryItems(): MenuCategoryItem[] {
  return MENU_CATEGORIES.map((name, idx) => ({
    id: categoryNameToId(name),
    name,
    sortOrder: (idx + 1) * 10,
    isActive: true,
    imageUrl: '',
    isPermanent: false,
    createdAt: null,
    updatedAt: null,
  }));
}

export function normalizeFirestoreMenuItem(id: string, raw: Record<string, unknown>): MenuItem {
  const sortOrder = Number(raw.sortOrder ?? 10);
  const featuredSortOrder = Number(raw.featuredSortOrder ?? sortOrder ?? 10);
  const category = String(raw.category || 'Bukhari');
  const rawCatId = typeof raw.categoryId === 'string' ? raw.categoryId.trim() : '';
  return {
    id: String(raw.id || id),
    createdBy: 'admin',
    storeId: FLAGSHIP_STORE_ID,
    storeName: String(raw.storeName || FLAGSHIP_STORE_NAME),
    name: String(raw.name || ''),
    category,
    ...(rawCatId ? { categoryId: rawCatId } : {}),
    description: String(raw.description || ''),
    price: Number(raw.price ?? 0),
    servingSize: String(raw.servingSize || 'Good for 1'),
    imageUrl: String(raw.imageUrl || ''),
    isAvailable: Boolean(raw.isAvailable ?? true),
    isPublished: raw.isPublished === undefined ? true : Boolean(raw.isPublished),
    isFeatured: Boolean(raw.isFeatured ?? false),
    featuredVisible: raw.featuredVisible === undefined ? true : Boolean(raw.featuredVisible),
    featuredSortOrder: Number.isFinite(featuredSortOrder) ? featuredSortOrder : 10,
    sortOrder: Number.isFinite(sortOrder) ? sortOrder : 10,
    customizationEnabled: Boolean(raw.customizationEnabled),
    customizationGroups: normalizeCustomizationGroups(raw.customizationGroups),
    createdAt: (raw.createdAt as MenuItem['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as MenuItem['updatedAt']) ?? null,
  };
}

function normalizeFirestoreCategory(id: string, raw: Record<string, unknown>): MenuCategoryItem {
  const catId = String(raw.id || id);
  const name = String(raw.name || '');
  const permanent =
    catId === PERMANENT_ALL_CATEGORY_ID ||
    Boolean(raw.isPermanent) ||
    normalizeCategoryNameKey(name) === 'all';
  return {
    id: catId,
    name: permanent ? 'All' : name,
    sortOrder: permanent ? 0 : Number(raw.sortOrder ?? 100),
    isActive: permanent ? true : Boolean(raw.isActive ?? true),
    imageUrl: typeof raw.imageUrl === 'string' ? raw.imageUrl.trim() : '',
    isPermanent: permanent,
    createdAt: (raw.createdAt as MenuCategoryItem['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as MenuCategoryItem['updatedAt']) ?? null,
  };
}

function normalizeFirestoreAdSlide(id: string, raw: Record<string, unknown>): AdSlide {
  const mediaType = raw.mediaType === 'video' ? 'video' : 'image';
  const ctaTarget =
    raw.ctaTarget === 'messages' || raw.ctaTarget === 'orders' || raw.ctaTarget === 'none'
      ? raw.ctaTarget
      : 'menu';
  const imageFitMode =
    raw.imageFitMode === 'cover' || raw.imageFitMode === 'contain' || raw.imageFitMode === 'auto'
      ? raw.imageFitMode
      : 'auto';
  const rawFocalX = Number(raw.focalPointX);
  const rawFocalY = Number(raw.focalPointY);
  const rawWidth = Number(raw.mediaWidth);
  const rawHeight = Number(raw.mediaHeight);

  return {
    id: String(raw.id || id),
    title: String(raw.title || ''),
    subtitle: String(raw.subtitle || ''),
    mediaType,
    mediaUrl: String(raw.mediaUrl || ''),
    ...(typeof raw.originalMediaUrl === 'string' && raw.originalMediaUrl.trim()
      ? { originalMediaUrl: raw.originalMediaUrl.trim() }
      : {}),
    ...(typeof raw.storagePath === 'string' && raw.storagePath.trim()
      ? { storagePath: raw.storagePath.trim() }
      : {}),
    ...(typeof raw.videoMimeType === 'string' && raw.videoMimeType.trim()
      ? { videoMimeType: raw.videoMimeType.trim() }
      : {}),
    ...(typeof raw.videoFileName === 'string' && raw.videoFileName.trim()
      ? { videoFileName: raw.videoFileName.trim() }
      : {}),
    ...(Number.isFinite(Number(raw.videoSizeBytes)) && Number(raw.videoSizeBytes) > 0
      ? { videoSizeBytes: Math.round(Number(raw.videoSizeBytes)) }
      : {}),
    imageFitMode,
    focalPointX: Number.isFinite(rawFocalX) ? Math.min(100, Math.max(0, rawFocalX)) : 50,
    focalPointY: Number.isFinite(rawFocalY) ? Math.min(100, Math.max(0, rawFocalY)) : 50,
    ...(Number.isFinite(rawWidth) && rawWidth > 0 ? { mediaWidth: Math.round(rawWidth) } : {}),
    ...(Number.isFinite(rawHeight) && rawHeight > 0 ? { mediaHeight: Math.round(rawHeight) } : {}),
    ctaLabel: String(raw.ctaLabel || ''),
    ctaTarget,
    durationSeconds: Number(raw.durationSeconds ?? 5),
    sortOrder: Number(raw.sortOrder ?? 10),
    isActive: Boolean(raw.isActive ?? true),
    createdAt: (raw.createdAt as AdSlide['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as AdSlide['updatedAt']) ?? null,
  };
}

// === Real-Time Firestore Listeners (Single Shared Source of Truth) ===

export function subscribeToLiveMenuItems(
  onUpdate: (items: MenuItem[], hasDocs: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'menuItems'),
    (snap) => {
      if (snap.empty) {
        onUpdate([], false);
        return;
      }
      const items = snap.docs
        .map((d) => normalizeFirestoreMenuItem(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onUpdate(items, true);
    },
    (err) => {
      console.warn('Firestore menuItems real-time listener warning:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllCategories(
  onUpdate: (categories: MenuCategoryItem[], hasDocs: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'menuCategories'),
    (snap) => {
      if (snap.empty) {
        onUpdate([], false);
        return;
      }
      const items = snap.docs
        .map((d) => normalizeFirestoreCategory(d.id, d.data() as Record<string, unknown>))
        .filter((c) => c.name.trim().length >= 2)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onUpdate(items, true);
    },
    (err) => {
      console.warn('Firestore all menuCategories real-time listener warning:', err);
      onError?.(err);
    }
  );
}

export function subscribeToLiveCategories(
  onUpdate: (categories: MenuCategoryItem[], hasDocs: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'menuCategories'),
    (snap) => {
      if (snap.empty) {
        onUpdate(getDefaultCategoryItems(), false);
        return;
      }
      const items = snap.docs
        .map((d) => normalizeFirestoreCategory(d.id, d.data() as Record<string, unknown>))
        .filter((c) => c.name.trim().length >= 2 && c.isActive && !isPermanentAllCategory(c))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onUpdate(items, true);
    },
    (err) => {
      console.warn('Firestore menuCategories real-time listener warning:', err);
      onError?.(err);
    }
  );
}

export function subscribeToLiveAdSlides(
  onUpdate: (slides: AdSlide[], hasDocs: boolean) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'adSlides'),
    (snap) => {
      if (snap.empty) {
        onUpdate([], false);
        return;
      }
      const slides = snap.docs
        .map((d) => normalizeFirestoreAdSlide(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sortOrder - b.sortOrder);
      onUpdate(slides, true);
    },
    (err) => {
      console.warn('Firestore adSlides real-time listener warning:', err);
      onError?.(err);
    }
  );
}

// === Admin Firestore Mutations ===

export async function saveMenuItemToFirestore(item: MenuItem): Promise<void> {
  const path = `menuItems/${item.id}`;
  const docRef = doc(db, 'menuItems', item.id);
  const cleanCategory = sanitizeStr(item.category, 40);
  const resolvedCategory = cleanCategory.length >= 2 ? cleanCategory : 'Bukhari';
  const cleanCategoryId = sanitizeStr(item.categoryId || '', 128);
  const safeSortOrder = Math.max(0, Math.min(10000, Math.floor(Number(item.sortOrder ?? 10))));
  const safeFeaturedOrder = Math.max(
    0,
    Math.min(10000, Math.floor(Number(item.featuredSortOrder ?? safeSortOrder)))
  );
  const mutableFields: Record<string, unknown> = {
    createdBy: 'admin' as const,
    storeId: FLAGSHIP_STORE_ID,
    storeName: FLAGSHIP_STORE_NAME,
    name: sanitizeStr(item.name, 100),
    category: resolvedCategory,
    ...(cleanCategoryId ? { categoryId: cleanCategoryId } : {}),
    description: sanitizeStr(item.description, 300),
    price: Number(Number(item.price).toFixed(2)),
    servingSize: sanitizeStr(item.servingSize || 'Good for 1', 60) || 'Good for 1',
    imageUrl: sanitizeStr(item.imageUrl || '', 500),
    isAvailable: Boolean(item.isAvailable),
    isPublished: item.isPublished !== false,
    isFeatured: Boolean(item.isFeatured),
    featuredVisible: item.featuredVisible !== false,
    featuredSortOrder: safeFeaturedOrder,
    sortOrder: safeSortOrder,
    customizationEnabled: Boolean(item.customizationEnabled),
    customizationGroups: normalizeCustomizationGroups(item.customizationGroups),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      await updateDoc(docRef, mutableFields);
    } else {
      await setDoc(docRef, {
        id: item.id,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateAdminMenuItemFields(
  itemId: string,
  patch: Partial<
    Pick<MenuItem, 'isAvailable' | 'isPublished' | 'isFeatured' | 'featuredVisible' | 'featuredSortOrder'>
  >
): Promise<void> {
  const path = `menuItems/${itemId}`;
  const payload: Record<string, unknown> = {
    createdBy: 'admin',
    storeId: FLAGSHIP_STORE_ID,
    storeName: FLAGSHIP_STORE_NAME,
    updatedAt: serverTimestamp(),
  };
  if (patch.isAvailable !== undefined) payload.isAvailable = Boolean(patch.isAvailable);
  if (patch.isPublished !== undefined) payload.isPublished = Boolean(patch.isPublished);
  if (patch.isFeatured !== undefined) payload.isFeatured = Boolean(patch.isFeatured);
  if (patch.featuredVisible !== undefined) payload.featuredVisible = Boolean(patch.featuredVisible);
  if (patch.featuredSortOrder !== undefined) {
    payload.featuredSortOrder = Math.max(
      0,
      Math.min(10000, Math.floor(Number(patch.featuredSortOrder)))
    );
  }

  try {
    await updateDoc(doc(db, 'menuItems', itemId), payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reorderAdminFeaturedDishes(orderedIds: string[]): Promise<void> {
  await Promise.all(
    orderedIds.map((itemId, idx) =>
      updateAdminMenuItemFields(itemId, { featuredSortOrder: (idx + 1) * 10 })
    )
  );
}

export async function deleteMenuItemFromFirestore(itemId: string): Promise<void> {
  const path = `menuItems/${itemId}`;
  try {
    await deleteDoc(doc(db, 'menuItems', itemId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncMenuItemsToFirestoreIfNeeded(sqlItems: MenuItem[]): Promise<void> {
  if (!Array.isArray(sqlItems) || sqlItems.length === 0) return;
  try {
    const existingSnap = await getDocs(collection(db, 'menuItems'));
    const existingMap = new Map<string, Record<string, unknown>>();
    existingSnap.docs.forEach((d) => existingMap.set(d.id, d.data() as Record<string, unknown>));

    for (const item of sqlItems) {
      if (!existingMap.has(item.id)) {
        await saveMenuItemToFirestore(item);
      }
    }
  } catch (err) {
    console.warn('Firestore menu backfill check note:', err);
  }
}

export async function seedDefaultCategoriesIfEmpty(): Promise<void> {
  try {
    const existingSnap = await getDocs(collection(db, 'menuCategories'));
    if (!existingSnap.empty) return;
    const defaults = getDefaultCategoryItems();
    const batch = writeBatch(db);
    batch.set(doc(db, 'menuCategories', PERMANENT_ALL_CATEGORY_ID), {
      id: PERMANENT_ALL_CATEGORY_ID,
      name: 'All',
      sortOrder: 0,
      isActive: true,
      imageUrl: '',
      isPermanent: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    for (const cat of defaults) {
      batch.set(doc(db, 'menuCategories', cat.id), {
        id: cat.id,
        name: cat.name,
        sortOrder: cat.sortOrder,
        isActive: true,
        imageUrl: '',
        isPermanent: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    console.warn('Firestore default categories seed note:', err);
  }
}

export async function migrateCategoriesFromDishes(params?: {
  menuItems?: MenuItem[];
  extraCategoryNames?: string[];
}): Promise<{ createdCount: number; linkedDishesCount: number }> {
  let createdCount = 0;
  let linkedDishesCount = 0;
  try {
    const existingSnap = await getDocs(collection(db, 'menuCategories'));
    const existing = existingSnap.docs.map((d) =>
      normalizeFirestoreCategory(d.id, d.data() as Record<string, unknown>)
    );
    const seenKeys = new Set(existing.map((c) => normalizeCategoryNameKey(c.name)));
    let maxSort = existing.reduce((m, c) => Math.max(m, isPermanentAllCategory(c) ? 0 : c.sortOrder), 0);

    const batch = writeBatch(db);
    let batchOps = 0;

    if (!existing.some((c) => c.id === PERMANENT_ALL_CATEGORY_ID)) {
      batch.set(doc(db, 'menuCategories', PERMANENT_ALL_CATEGORY_ID), {
        id: PERMANENT_ALL_CATEGORY_ID,
        name: 'All',
        sortOrder: 0,
        isActive: true,
        imageUrl: '',
        isPermanent: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      seenKeys.add('all');
      batchOps += 1;
    }

    const candidateNames: string[] = [];
    if (existing.filter((c) => !isPermanentAllCategory(c)).length === 0) {
      candidateNames.push(...MENU_CATEGORIES);
    }
    if (params?.menuItems) {
      for (const item of params.menuItems) {
        if (item.category) candidateNames.push(item.category);
      }
    }
    if (params?.extraCategoryNames) {
      candidateNames.push(...params.extraCategoryNames);
    }

    const allKnownCategories = [...existing];
    for (const rawName of candidateNames) {
      const cleaned = sanitizeStr(rawName, 40);
      const key = normalizeCategoryNameKey(cleaned);
      if (cleaned.length < 2 || !key || key === 'all' || key === 'uncategorized' || seenKeys.has(key)) {
        continue;
      }
      seenKeys.add(key);
      maxSort += 10;
      const baseId = categoryNameToId(cleaned);
      const id = allKnownCategories.some((c) => c.id === baseId)
        ? `${baseId.slice(0, 60)}_${Math.random().toString(36).slice(2, 6)}`
        : baseId;
      const newCat: MenuCategoryItem = {
        id,
        name: cleaned,
        sortOrder: Math.min(1000, maxSort),
        isActive: true,
        imageUrl: '',
        isPermanent: false,
        createdAt: null,
        updatedAt: null,
      };
      allKnownCategories.push(newCat);
      batch.set(doc(db, 'menuCategories', id), {
        id,
        name: cleaned,
        sortOrder: newCat.sortOrder,
        isActive: true,
        imageUrl: '',
        isPermanent: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      createdCount += 1;
      batchOps += 1;
    }

    if (batchOps > 0) {
      await batch.commit();
    }

    // Link existing menuItems, featuredDishes, and products that lack categoryId to matching category IDs
    const collectionsToLink: Array<'menuItems' | 'featuredDishes' | 'products'> = [
      'menuItems',
      'featuredDishes',
      'products',
    ];
    for (const colName of collectionsToLink) {
      const snap = await getDocs(collection(db, colName));
      let linkBatch = writeBatch(db);
      let linkOps = 0;
      for (const d of snap.docs) {
        const data = d.data() as Record<string, unknown>;
        const existingCatId = String(data.categoryId || '').trim();
        const existingCatName = String(data.category || '').trim();
        if (existingCatId && allKnownCategories.some((c) => c.id === existingCatId)) {
          continue;
        }
        const matched = resolveDishCategory({ categoryId: existingCatId, category: existingCatName }, allKnownCategories);
        if (matched && !isPermanentAllCategory(matched)) {
          linkBatch.update(d.ref, {
            categoryId: matched.id,
            category: matched.name,
            updatedAt: serverTimestamp(),
          });
          linkedDishesCount += 1;
          linkOps += 1;
          if (linkOps >= 380) {
            await linkBatch.commit();
            linkBatch = writeBatch(db);
            linkOps = 0;
          }
        }
      }
      if (linkOps > 0) {
        await linkBatch.commit();
      }
    }
  } catch (err) {
    console.warn('Category migration note:', err);
  }
  return { createdCount, linkedDishesCount };
}

async function commitDocUpdatesInChunks(
  ops: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }>
): Promise<void> {
  if (ops.length === 0) return;
  for (let i = 0; i < ops.length; i += 380) {
    const chunk = ops.slice(i, i + 380);
    const batch = writeBatch(db);
    for (const item of chunk) {
      batch.update(item.ref, item.data);
    }
    await batch.commit();
  }
}

export async function createMenuCategoryInFirestore(params: {
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  imageUrl?: string;
}): Promise<MenuCategoryItem> {
  const cleaned = sanitizeStr(params.name, 40);
  const key = normalizeCategoryNameKey(cleaned);
  if (cleaned.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  if (key === 'all') {
    throw new Error('"All" is already the permanent default filter category.');
  }

  const existingSnap = await getDocs(collection(db, 'menuCategories'));
  const existing = existingSnap.docs.map((d) =>
    normalizeFirestoreCategory(d.id, d.data() as Record<string, unknown>)
  );

  const duplicate = existing.find((c) => normalizeCategoryNameKey(c.name) === key);
  if (duplicate) {
    throw new Error(`Category "${duplicate.name}" already exists.`);
  }

  const baseId = categoryNameToId(cleaned);
  const id = existing.some((c) => c.id === baseId)
    ? `${baseId.slice(0, 60)}_${Date.now().toString(36).slice(-4)}_${Math.random().toString(36).slice(2, 5)}`
    : baseId;

  const maxSort = existing.reduce((m, c) => Math.max(m, isPermanentAllCategory(c) ? 0 : c.sortOrder), 0);
  const safeOrder = Math.max(
    1,
    Math.min(1000, Math.floor(params.sortOrder ?? maxSort + 10))
  );
  const cleanImageUrl = sanitizeStr(params.imageUrl || '', 500);
  const isActive = params.isActive !== false;

  const path = `menuCategories/${id}`;
  try {
    await setDoc(doc(db, 'menuCategories', id), {
      id,
      name: cleaned,
      sortOrder: safeOrder,
      isActive,
      imageUrl: cleanImageUrl,
      isPermanent: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id,
      name: cleaned,
      sortOrder: safeOrder,
      isActive,
      imageUrl: cleanImageUrl,
      isPermanent: false,
      createdAt: null,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateMenuCategoryInFirestore(params: {
  category: MenuCategoryItem;
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  imageUrl?: string;
}): Promise<{ updatedDishesCount: number }> {
  const { category } = params;
  if (isPermanentAllCategory(category)) {
    throw new Error('"All" is the permanent default category and cannot be edited or hidden.');
  }

  const cleaned = sanitizeStr(params.name, 40);
  const key = normalizeCategoryNameKey(cleaned);
  if (cleaned.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  if (key === 'all') {
    throw new Error('"All" is reserved for the permanent default category.');
  }

  const existingSnap = await getDocs(collection(db, 'menuCategories'));
  const existing = existingSnap.docs.map((d) =>
    normalizeFirestoreCategory(d.id, d.data() as Record<string, unknown>)
  );

  const duplicate = existing.find(
    (c) => c.id !== category.id && normalizeCategoryNameKey(c.name) === key
  );
  if (duplicate) {
    throw new Error(`Another category named "${duplicate.name}" already exists.`);
  }

  const safeOrder = Math.max(
    1,
    Math.min(1000, Math.floor(params.sortOrder ?? category.sortOrder ?? 10))
  );
  const isActive = params.isActive !== undefined ? Boolean(params.isActive) : category.isActive;
  const cleanImageUrl = sanitizeStr(
    params.imageUrl !== undefined ? params.imageUrl : category.imageUrl || '',
    500
  );

  const path = `menuCategories/${category.id}`;
  const docRef = doc(db, 'menuCategories', category.id);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        name: cleaned,
        sortOrder: safeOrder,
        isActive,
        imageUrl: cleanImageUrl,
        isPermanent: false,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id: category.id,
        name: cleaned,
        sortOrder: safeOrder,
        isActive,
        imageUrl: cleanImageUrl,
        isPermanent: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // Keep all existing dish assignments linked to this stable category ID and sync display name
    const prevKey = normalizeCategoryNameKey(category.name);
    const updateOps: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
    const targetCols: Array<'menuItems' | 'featuredDishes' | 'products'> = [
      'menuItems',
      'featuredDishes',
      'products',
    ];
    for (const colName of targetCols) {
      const colSnap = await getDocs(collection(db, colName));
      for (const d of colSnap.docs) {
        const data = d.data() as Record<string, unknown>;
        const dCatId = String(data.categoryId || '').trim();
        const dCatKey = normalizeCategoryNameKey(String(data.category || ''));
        const matchesById = dCatId === category.id;
        const matchesByLegacyName = !dCatId && prevKey && dCatKey === prevKey;
        if (matchesById || matchesByLegacyName) {
          if (dCatId !== category.id || String(data.category || '') !== cleaned) {
            updateOps.push({
              ref: d.ref,
              data: {
                categoryId: category.id,
                category: cleaned,
                updatedAt: serverTimestamp(),
              },
            });
          }
        }
      }
    }
    await commitDocUpdatesInChunks(updateOps);
    return { updatedDishesCount: updateOps.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function toggleMenuCategoryVisibilityInFirestore(
  category: MenuCategoryItem,
  nextActive: boolean
): Promise<void> {
  if (isPermanentAllCategory(category)) {
    throw new Error('"All" is permanent and cannot be hidden or deactivated.');
  }
  const path = `menuCategories/${category.id}`;
  try {
    await updateDoc(doc(db, 'menuCategories', category.id), {
      isActive: Boolean(nextActive),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reorderMenuCategoriesInFirestore(
  orderedCategories: MenuCategoryItem[]
): Promise<void> {
  const cleanOrdered = orderedCategories.filter((c) => !isPermanentAllCategory(c));
  const ops = cleanOrdered.map((cat, idx) => ({
    ref: doc(db, 'menuCategories', cat.id),
    data: {
      sortOrder: Math.min(1000, (idx + 1) * 10),
      updatedAt: serverTimestamp(),
    },
  }));
  try {
    await commitDocUpdatesInChunks(ops);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, 'menuCategories');
  }
}

export async function assignDishCategoryInFirestore(params: {
  collectionName: 'menuItems' | 'products' | 'featuredDishes';
  docId: string;
  category: MenuCategoryItem;
}): Promise<void> {
  const { collectionName, docId, category } = params;
  if (isPermanentAllCategory(category)) {
    throw new Error('Select a specific food category rather than "All".');
  }
  const path = `${collectionName}/${docId}`;
  try {
    await updateDoc(doc(db, collectionName, docId), {
      categoryId: category.id,
      category: category.name,
      updatedAt: serverTimestamp(),
    });

    // If Admin reassigns a partner product, also sync any mirror entries in featuredDishes
    if (collectionName === 'products') {
      const fSnap = await getDocs(
        query(collection(db, 'featuredDishes'), where('productId', '==', docId))
      );
      if (!fSnap.empty) {
        const ops = fSnap.docs.map((d) => ({
          ref: d.ref,
          data: {
            categoryId: category.id,
            category: category.name,
            updatedAt: serverTimestamp(),
          },
        }));
        await commitDocUpdatesInChunks(ops);
      }
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function reassignAndDeleteMenuCategoryInFirestore(params: {
  category: MenuCategoryItem;
  targetCategory: MenuCategoryItem | null;
}): Promise<{ reassignedCount: number }> {
  const { category, targetCategory } = params;
  if (isPermanentAllCategory(category)) {
    throw new Error('"All" is the permanent default category and cannot be deleted.');
  }
  if (targetCategory && targetCategory.id === category.id) {
    throw new Error('Please choose a different destination category for existing dishes.');
  }

  const nextCategoryId = targetCategory ? targetCategory.id : '';
  const nextCategoryName = targetCategory ? targetCategory.name : 'Uncategorized';
  const catKey = normalizeCategoryNameKey(category.name);

  try {
    const updateOps: Array<{ ref: ReturnType<typeof doc>; data: Record<string, unknown> }> = [];
    const targetCols: Array<'menuItems' | 'featuredDishes' | 'products'> = [
      'menuItems',
      'featuredDishes',
      'products',
    ];
    for (const colName of targetCols) {
      const snap = await getDocs(collection(db, colName));
      for (const d of snap.docs) {
        const data = d.data() as Record<string, unknown>;
        const dCatId = String(data.categoryId || '').trim();
        const dCatKey = normalizeCategoryNameKey(String(data.category || ''));
        if (dCatId === category.id || (!dCatId && catKey && dCatKey === catKey)) {
          updateOps.push({
            ref: d.ref,
            data: {
              categoryId: nextCategoryId,
              category: nextCategoryName,
              updatedAt: serverTimestamp(),
            },
          });
        }
      }
    }

    await commitDocUpdatesInChunks(updateOps);
    await deleteDoc(doc(db, 'menuCategories', category.id));
    return { reassignedCount: updateOps.length };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `menuCategories/${category.id}`);
  }
}

export async function saveCategoryToFirestore(
  name: string,
  sortOrder = 70
): Promise<MenuCategoryItem> {
  const cleaned = sanitizeStr(name, 40);
  if (cleaned.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  if (normalizeCategoryNameKey(cleaned) === 'all') {
    throw new Error('"All" is reserved as the permanent default category.');
  }
  const id = categoryNameToId(cleaned);
  const path = `menuCategories/${id}`;
  const docRef = doc(db, 'menuCategories', id);
  const safeOrder = Math.max(1, Math.min(1000, Math.floor(sortOrder)));
  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      await updateDoc(docRef, {
        name: cleaned,
        sortOrder: safeOrder,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(docRef, {
        id,
        name: cleaned,
        sortOrder: safeOrder,
        isActive: true,
        imageUrl: '',
        isPermanent: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id,
      name: cleaned,
      sortOrder: safeOrder,
      isActive: true,
      imageUrl: '',
      isPermanent: false,
      createdAt: null,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCategoryFromFirestore(categoryId: string): Promise<void> {
  if (categoryId === PERMANENT_ALL_CATEGORY_ID) {
    throw new Error('"All" is permanent and cannot be deleted.');
  }
  const path = `menuCategories/${categoryId}`;
  try {
    await deleteDoc(doc(db, 'menuCategories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function saveAdSlideToFirestore(slide: AdSlide): Promise<void> {
  const path = `adSlides/${slide.id}`;
  const docRef = doc(db, 'adSlides', slide.id);
  const cleanOriginalUrl = sanitizeStr(slide.originalMediaUrl || '', 1000);
  const fitMode =
    slide.imageFitMode === 'cover' || slide.imageFitMode === 'contain'
      ? slide.imageFitMode
      : 'auto';
  const focalX = Number.isFinite(Number(slide.focalPointX))
    ? Math.round(Math.min(100, Math.max(0, Number(slide.focalPointX))))
    : 50;
  const focalY = Number.isFinite(Number(slide.focalPointY))
    ? Math.round(Math.min(100, Math.max(0, Number(slide.focalPointY))))
    : 50;
  const mediaWidth = Number.isFinite(Number(slide.mediaWidth))
    ? Math.max(0, Math.min(10000, Math.round(Number(slide.mediaWidth))))
    : 0;
  const mediaHeight = Number.isFinite(Number(slide.mediaHeight))
    ? Math.max(0, Math.min(10000, Math.round(Number(slide.mediaHeight))))
    : 0;

  const cleanStoragePath = sanitizeStr(slide.storagePath || '', 300);
  const cleanVideoMimeType = sanitizeStr(slide.videoMimeType || '', 80);
  const cleanVideoFileName = sanitizeStr(slide.videoFileName || '', 200);
  const videoSizeBytes = Number.isFinite(Number(slide.videoSizeBytes))
    ? Math.max(0, Math.round(Number(slide.videoSizeBytes)))
    : 0;

  const mutableFields: Record<string, unknown> = {
    title: sanitizeStr(slide.title || '', 120),
    subtitle: sanitizeStr(slide.subtitle || '', 240),
    mediaType: slide.mediaType === 'video' ? 'video' : 'image',
    mediaUrl: sanitizeStr(slide.mediaUrl, 1000),
    originalMediaUrl: cleanOriginalUrl,
    ...(slide.mediaType === 'video'
      ? {
          storagePath: cleanStoragePath,
          videoMimeType: cleanVideoMimeType,
          videoFileName: cleanVideoFileName,
          videoSizeBytes,
        }
      : {
          storagePath: '',
          videoMimeType: '',
          videoFileName: '',
          videoSizeBytes: 0,
        }),
    imageFitMode: fitMode,
    focalPointX: focalX,
    focalPointY: focalY,
    mediaWidth,
    mediaHeight,
    ctaLabel: sanitizeStr(slide.ctaLabel || '', 40),
    ctaTarget:
      slide.ctaTarget === 'messages' || slide.ctaTarget === 'orders' || slide.ctaTarget === 'none'
        ? slide.ctaTarget
        : 'menu',
    durationSeconds: Math.max(3, Math.min(20, Math.floor(Number(slide.durationSeconds || 5)))),
    sortOrder: Math.max(0, Math.min(999, Math.floor(Number(slide.sortOrder ?? 10)))),
    isActive: Boolean(slide.isActive),
    updatedAt: serverTimestamp(),
  };

  try {
    const existing = await getDoc(docRef);
    if (existing.exists()) {
      await updateDoc(docRef, mutableFields);
    } else {
      await setDoc(docRef, {
        id: slide.id,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteAdSlideFromFirestore(slideId: string): Promise<void> {
  const path = `adSlides/${slideId}`;
  try {
    await deleteDoc(doc(db, 'adSlides', slideId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function syncAdSlidesToFirestoreIfNeeded(sqlSlides: AdSlide[]): Promise<void> {
  if (!Array.isArray(sqlSlides) || sqlSlides.length === 0) return;
  try {
    const existingSnap = await getDocs(collection(db, 'adSlides'));
    const existingIds = new Set(existingSnap.docs.map((d) => d.id));
    for (const slide of sqlSlides) {
      if (!existingIds.has(slide.id)) {
        await saveAdSlideToFirestore(slide);
      }
    }
  } catch (err) {
    console.warn('Firestore adSlides backfill check note:', err);
  }
}

// === Shared Firestore Media Assets (Works across dev, preview, production, and installed PWAs) ===

export const FSMEDIA_PREFIX = 'fsmedia://';

const mediaDataUrlCache = new Map<string, string>();
const inflightMediaFetches = new Map<string, Promise<string | null>>();

export function getCachedMediaDataUrl(src?: string): string | null {
  if (!src || !src.startsWith(FSMEDIA_PREFIX)) return null;
  const assetId = src.slice(FSMEDIA_PREFIX.length).trim();
  return mediaDataUrlCache.get(assetId) || null;
}

export async function resolveMediaAssetUrl(src: string): Promise<string | null> {
  if (!src.startsWith(FSMEDIA_PREFIX)) return src;
  const assetId = src.slice(FSMEDIA_PREFIX.length).trim();
  if (!assetId) return null;

  const cached = mediaDataUrlCache.get(assetId);
  if (cached) return cached;

  const inflight = inflightMediaFetches.get(assetId);
  if (inflight) return inflight;

  const promise = (async () => {
    const assetRef = doc(db, 'mediaAssets', assetId);
    const extractValidDataUrl = (rawData: unknown): string | null => {
      const candidate = String((rawData as { dataUrl?: unknown } | undefined)?.dataUrl || '').trim();
      return /^data:image\/(jpeg|jpg|png|webp);base64,/.test(candidate) ? candidate : null;
    };

    try {
      const snap = await getDoc(assetRef);
      if (snap.exists()) {
        const valid = extractValidDataUrl(snap.data());
        if (valid) {
          mediaDataUrlCache.set(assetId, valid);
          return valid;
        }
      }
      // Fallback to server read if local cache was empty/stale
      const serverSnap = await getDocFromServer(assetRef);
      if (serverSnap.exists()) {
        const valid = extractValidDataUrl(serverSnap.data());
        if (valid) {
          mediaDataUrlCache.set(assetId, valid);
          return valid;
        }
      }
      return null;
    } catch (err) {
      // One short retry directly against the server on transient offline/network blips
      try {
        await new Promise((resolve) => setTimeout(resolve, 600));
        const retrySnap = await getDocFromServer(assetRef);
        if (retrySnap.exists()) {
          const valid = extractValidDataUrl(retrySnap.data());
          if (valid) {
            mediaDataUrlCache.set(assetId, valid);
            return valid;
          }
        }
      } catch (retryErr) {
        console.warn('Media asset server retry warning:', retryErr);
      }
      console.warn('Media asset fetch warning:', err);
      return null;
    } finally {
      inflightMediaFetches.delete(assetId);
    }
  })();

  inflightMediaFetches.set(assetId, promise);
  return promise;
}

async function compressImageBlobToDataUrl(blob: Blob): Promise<string> {
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not decode the selected photo.'));
      el.src = objectUrl;
    });

    const attempts: Array<{ maxDim: number; quality: number }> = [
      { maxDim: 960, quality: 0.84 },
      { maxDim: 800, quality: 0.78 },
      { maxDim: 680, quality: 0.72 },
      { maxDim: 560, quality: 0.65 },
    ];

    for (const { maxDim, quality } of attempts) {
      const scale = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
      const width = Math.max(1, Math.round((img.naturalWidth || maxDim) * scale));
      const height = Math.max(1, Math.round((img.naturalHeight || maxDim) * scale));

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image processing is unavailable in this browser.');

      // Paint subtle dark backdrop for transparent PNGs before JPEG encoding
      ctx.fillStyle = '#141416';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      const dataUrl = canvas.toDataURL('image/jpeg', quality);
      if (dataUrl.length <= 700_000) {
        return dataUrl;
      }
    }

    throw new Error('Dish photo is too large to compress. Please choose a smaller image.');
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function saveMediaAssetDataUrl(
  assetIdPrefix: string,
  dataUrl: string,
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' = 'image/jpeg'
): Promise<string> {
  const safePrefix = assetIdPrefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'img';
  const assetId = `${safePrefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `mediaAssets/${assetId}`;
  try {
    await setDoc(doc(db, 'mediaAssets', assetId), {
      id: assetId,
      mimeType,
      dataUrl,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    mediaDataUrlCache.set(assetId, dataUrl);
    return `${FSMEDIA_PREFIX}${assetId}`;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

async function saveCompressedPhotoToFirestore(dataUrl: string): Promise<string> {
  return saveMediaAssetDataUrl('dishimg', dataUrl, 'image/jpeg');
}

/**
 * Compresses and uploads a dish photo into shared Firestore /mediaAssets so it renders
 * immediately on every customer device, shared preview URL, and installed Chrome PWA.
 */
export async function uploadMenuDishPhoto(file: File): Promise<string> {
  const mime = file.type.toLowerCase();
  if (!['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)) {
    throw new Error('Please upload a JPG, PNG, or WebP dish photo.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Dish photo must be 10 MB or smaller.');
  }

  const compressedDataUrl = await compressImageBlobToDataUrl(file);
  return await saveCompressedPhotoToFirestore(compressedDataUrl);
}

/**
 * Migrates any legacy local-disk `/uploads/dish_*` menu item photo into shared Firestore
 * `/mediaAssets` so it immediately displays across all environments and installed PWAs.
 */
export async function migrateLegacyUploadedDishPhotos(items: MenuItem[]): Promise<boolean> {
  if (isNativeBundledApp()) return false;
  let migratedAny = false;
  for (const item of items) {
    if (!item.imageUrl || !item.imageUrl.startsWith('/uploads/')) continue;
    try {
      const resp = await fetch(item.imageUrl, { cache: 'no-store' });
      const contentType = resp.headers.get('content-type') || '';
      if (!resp.ok || !contentType.startsWith('image/')) continue;

      const blob = await resp.blob();
      const compressedDataUrl = await compressImageBlobToDataUrl(blob);
      const fsUrl = await saveCompressedPhotoToFirestore(compressedDataUrl);

      const updated = await apiRequest<MenuItem>(`/api/admin/menu/${item.id}`, {
        method: 'PUT',
        body: {
          name: item.name,
          category: item.category,
          description: item.description,
          price: item.price,
          servingSize: item.servingSize,
          imageUrl: fsUrl,
          isAvailable: item.isAvailable,
          isFeatured: item.isFeatured,
          sortOrder: item.sortOrder,
          customizationEnabled: Boolean(item.customizationEnabled),
          customizationGroups: normalizeCustomizationGroups(item.customizationGroups),
        },
        requireAuth: true,
      });
      await saveMenuItemToFirestore(updated);
      migratedAny = true;
    } catch (err) {
      console.warn('Legacy dish photo migration note:', err);
    }
  }
  return migratedAny;
}
