import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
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

export function categoryNameToId(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `cat_${slug || Date.now().toString(36)}`.slice(0, 80);
}

export function getDefaultCategoryItems(): MenuCategoryItem[] {
  return MENU_CATEGORIES.map((name, idx) => ({
    id: categoryNameToId(name),
    name,
    sortOrder: (idx + 1) * 10,
    isActive: true,
    createdAt: null,
    updatedAt: null,
  }));
}

export function normalizeFirestoreMenuItem(id: string, raw: Record<string, unknown>): MenuItem {
  const sortOrder = Number(raw.sortOrder ?? 10);
  const featuredSortOrder = Number(raw.featuredSortOrder ?? sortOrder ?? 10);
  return {
    id: String(raw.id || id),
    createdBy: 'admin',
    storeId: FLAGSHIP_STORE_ID,
    storeName: String(raw.storeName || FLAGSHIP_STORE_NAME),
    name: String(raw.name || ''),
    category: String(raw.category || 'Bukhari'),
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
  return {
    id: String(raw.id || id),
    name: String(raw.name || ''),
    sortOrder: Number(raw.sortOrder ?? 100),
    isActive: Boolean(raw.isActive ?? true),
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
        .filter((c) => c.name.trim().length >= 2 && c.isActive)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onUpdate(items.length > 0 ? items : getDefaultCategoryItems(), true);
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
  const safeSortOrder = Math.max(0, Math.min(10000, Math.floor(Number(item.sortOrder ?? 10))));
  const safeFeaturedOrder = Math.max(
    0,
    Math.min(10000, Math.floor(Number(item.featuredSortOrder ?? safeSortOrder)))
  );
  const mutableFields = {
    createdBy: 'admin' as const,
    storeId: FLAGSHIP_STORE_ID,
    storeName: FLAGSHIP_STORE_NAME,
    name: sanitizeStr(item.name, 100),
    category: cleanCategory.length >= 2 ? cleanCategory : 'Bukhari',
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
    for (const cat of defaults) {
      await setDoc(doc(db, 'menuCategories', cat.id), {
        id: cat.id,
        name: cat.name,
        sortOrder: cat.sortOrder,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Firestore default categories seed note:', err);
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
  const id = categoryNameToId(cleaned);
  const path = `menuCategories/${id}`;
  const docRef = doc(db, 'menuCategories', id);
  const safeOrder = Math.max(0, Math.min(1000, Math.floor(sortOrder)));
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
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return { id, name: cleaned, sortOrder: safeOrder, isActive: true, createdAt: null, updatedAt: null };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function deleteCategoryFromFirestore(categoryId: string): Promise<void> {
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

  const mutableFields: Record<string, unknown> = {
    title: sanitizeStr(slide.title || '', 120),
    subtitle: sanitizeStr(slide.subtitle || '', 240),
    mediaType: slide.mediaType === 'video' ? 'video' : 'image',
    mediaUrl: sanitizeStr(slide.mediaUrl, 1000),
    originalMediaUrl: cleanOriginalUrl,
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
