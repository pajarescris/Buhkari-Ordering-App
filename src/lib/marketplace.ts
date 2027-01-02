import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import { BAILEN_MUNICIPALITY, BAILEN_PROVINCE, normalizeBailenBarangay } from './bailen';
import { assertPointInsideBailen } from './deliveryCoverage';
import { generateSafeId, getTimestampMs, sanitizeStr } from './catalog';
import { FSMEDIA_PREFIX } from './catalogSync';
import { normalizeCustomizationGroups } from './customization';
import { ensureApprovedSellerWallet, syncWalletOnStoreStatusChange } from './sellerWallet';
import {
  DEFAULT_SELLER_TERMS_VERSION,
  DEFAULT_SELLER_TERMS_VERSION_ID,
  buildSellerTermsAcceptanceId,
  buildSellerTermsAcceptanceRecordPayload,
} from './sellerLegal';
import {
  FIELD_LIMITS,
  type CategoryApprovalStatus,
  type MarketplaceStore,
  type ProductCustomizationGroup,
  type SellerNotification,
  type SellerNotificationType,
  type StoreApplication,
  type StoreApplicationStatus,
  type StoreApprovalStatus,
  type StoreCategoryChangeRequest,
  type StoreCustomerMessage,
  type StoreReview,
  type VendorCategory,
  type VendorProduct,
} from '../types';

function normalizeCatIdArray(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const id = sanitizeStr(String(item || ''), 128);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
    if (out.length >= 20) break;
  }
  return out;
}

function normalizeCatApprovalStatus(
  value: unknown,
  fallback: CategoryApprovalStatus = 'APPROVED'
): CategoryApprovalStatus {
  const upper = String(value || '').trim().toUpperCase();
  if (upper === 'APPROVED' || upper === 'PENDING' || upper === 'REJECTED') {
    return upper;
  }
  return fallback;
}

function normalizeCatChangeReq(raw: unknown): StoreCategoryChangeRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const requestedCategories = normalizeCatIdArray(obj.requestedCategories);
  if (requestedCategories.length === 0) return null;
  return {
    requestedCategories,
    reason: sanitizeStr(String(obj.reason || ''), 240),
    status: normalizeCatApprovalStatus(obj.status, 'PENDING'),
    requestedAtMs: Number(obj.requestedAtMs || 0),
    reviewedAtMs:
      typeof obj.reviewedAtMs === 'number' && Number.isFinite(obj.reviewedAtMs)
        ? obj.reviewedAtMs
        : null,
    reviewedByAdminUid: sanitizeStr(String(obj.reviewedByAdminUid || ''), 128),
    rejectionReason: sanitizeStr(String(obj.rejectionReason || ''), 240),
  };
}

// === Normalizers ===

export function normalizeStoreApprovalStatus(value: unknown): StoreApprovalStatus {
  const upper = String(value || '').trim().toUpperCase();
  if (
    upper === 'PENDING' ||
    upper === 'APPROVED' ||
    upper === 'REJECTED' ||
    upper === 'SUSPENDED' ||
    upper === 'INACTIVE'
  ) {
    return upper;
  }
  return 'PENDING';
}

export function normalizeApplicationStatus(value: unknown): StoreApplicationStatus {
  const upper = String(value || '').trim().toUpperCase();
  if (
    upper === 'PENDING' ||
    upper === 'APPROVED' ||
    upper === 'REJECTED' ||
    upper === 'DOCS_REQUESTED'
  ) {
    return upper;
  }
  return 'PENDING';
}

export function normalizeFirestoreStore(
  id: string,
  raw: Record<string, unknown>
): MarketplaceStore {
  return {
    storeId: String(raw.storeId || id),
    ownerUid: String(raw.ownerUid || ''),
    ownerName: String(raw.ownerName || ''),
    ownerEmail: String(raw.ownerEmail || ''),
    ownerPhone: String(raw.ownerPhone || ''),
    name: String(raw.name || ''),
    description: String(raw.description || ''),
    category: String(raw.category || 'Filipino Cuisine'),
    businessCategories: normalizeCatIdArray(raw.businessCategories),
    categoryApprovalStatus: normalizeCatApprovalStatus(
      raw.categoryApprovalStatus,
      normalizeStoreApprovalStatus(raw.approvalStatus) === 'APPROVED' ? 'APPROVED' : 'PENDING'
    ),
    pendingCategoryRequest: normalizeCatChangeReq(raw.pendingCategoryRequest),
    specialties: String(raw.specialties || ''),
    province: String(raw.province || BAILEN_PROVINCE),
    city: String(raw.city || BAILEN_MUNICIPALITY),
    barangay: String(raw.barangay || ''),
    streetAddress: String(raw.streetAddress || ''),
    completeAddress: String(raw.completeAddress || ''),
    latitude: typeof raw.latitude === 'number' && Number.isFinite(raw.latitude) ? raw.latitude : null,
    longitude: typeof raw.longitude === 'number' && Number.isFinite(raw.longitude) ? raw.longitude : null,
    mapAddress: String(raw.mapAddress || ''),
    logoUrl: String(raw.logoUrl || ''),
    coverPhotoUrl: String(raw.coverPhotoUrl || ''),
    businessPermitUrl: String(raw.businessPermitUrl || ''),
    operatingHours: String(raw.operatingHours || '8:00 AM - 8:00 PM'),
    pickupInstructions: String(raw.pickupInstructions || ''),
    approvalStatus: normalizeStoreApprovalStatus(raw.approvalStatus),
    isActive: Boolean(raw.isActive),
    isOpen: Boolean(raw.isOpen),
    temporaryClosure: Boolean(raw.temporaryClosure),
    temporaryClosureReason: String(raw.temporaryClosureReason || ''),
    isFeatured: Boolean(raw.isFeatured),
    featuredActive: Boolean(raw.featuredActive),
    featuredPriority: Number(raw.featuredPriority ?? 100),
    ratingAverage: Number(raw.ratingAverage ?? 0),
    ratingCount: Number(raw.ratingCount ?? 0),
    rejectionReason: String(raw.rejectionReason || ''),
    additionalDocsNote: String(raw.additionalDocsNote || ''),
    approvedAt: (raw.approvedAt as MarketplaceStore['approvedAt']) ?? null,
    approvedByAdminUid: String(raw.approvedByAdminUid || ''),
    tutorialCompleted: raw.tutorialCompleted === true,
    tutorialCompletedAt: (raw.tutorialCompletedAt as MarketplaceStore['tutorialCompletedAt']) ?? null,
    tutorialVersion: typeof raw.tutorialVersion === 'string' ? raw.tutorialVersion : '',
    tutorialLastStep:
      typeof raw.tutorialLastStep === 'number' && Number.isFinite(raw.tutorialLastStep)
        ? Math.max(0, Math.min(9, Math.trunc(raw.tutorialLastStep)))
        : 0,
    termsAccepted: raw.termsAccepted === true,
    acceptedTermsVersion: typeof raw.acceptedTermsVersion === 'string' ? raw.acceptedTermsVersion : '',
    acceptedTermsVersionId:
      typeof raw.acceptedTermsVersionId === 'string' ? raw.acceptedTermsVersionId : '',
    acceptedTermsAt: (raw.acceptedTermsAt as MarketplaceStore['acceptedTermsAt']) ?? null,
    strikeCount: Math.max(0, Math.floor(Number(raw.strikeCount ?? 0))),
    activeSuspensionUntilMs:
      typeof raw.activeSuspensionUntilMs === 'number' && Number.isFinite(raw.activeSuspensionUntilMs)
        ? raw.activeSuspensionUntilMs
        : null,
    suspensionReason: typeof raw.suspensionReason === 'string' ? raw.suspensionReason : '',
    featuredStoreAdExpiresAtMs:
      typeof raw.featuredStoreAdExpiresAtMs === 'number' &&
      Number.isFinite(raw.featuredStoreAdExpiresAtMs)
        ? raw.featuredStoreAdExpiresAtMs
        : null,
    featuredStoreAdPlanKey:
      raw.featuredStoreAdPlanKey === '1d' ||
      raw.featuredStoreAdPlanKey === '7d' ||
      raw.featuredStoreAdPlanKey === '30d'
        ? raw.featuredStoreAdPlanKey
        : '',
    createdAt: (raw.createdAt as MarketplaceStore['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as MarketplaceStore['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreStoreApplication(
  id: string,
  raw: Record<string, unknown>
): StoreApplication {
  return {
    applicationId: String(raw.applicationId || id),
    storeId: String(raw.storeId || ''),
    ownerUid: String(raw.ownerUid || ''),
    ownerName: String(raw.ownerName || ''),
    mobileNumber: String(raw.mobileNumber || ''),
    email: String(raw.email || ''),
    storeName: String(raw.storeName || ''),
    storeDescription: String(raw.storeDescription || ''),
    storeCategory: String(raw.storeCategory || 'Filipino Cuisine'),
    businessCategories: normalizeCatIdArray(raw.businessCategories),
    categoryApprovalStatus: normalizeCatApprovalStatus(
      raw.categoryApprovalStatus,
      normalizeApplicationStatus(raw.status) === 'APPROVED' ? 'APPROVED' : 'PENDING'
    ),
    barangay: String(raw.barangay || ''),
    streetAddress: String(raw.streetAddress || ''),
    completeAddress: String(raw.completeAddress || ''),
    latitude: typeof raw.latitude === 'number' && Number.isFinite(raw.latitude) ? raw.latitude : null,
    longitude: typeof raw.longitude === 'number' && Number.isFinite(raw.longitude) ? raw.longitude : null,
    mapAddress: String(raw.mapAddress || ''),
    logoUrl: String(raw.logoUrl || ''),
    coverPhotoUrl: String(raw.coverPhotoUrl || ''),
    businessPermitUrl: String(raw.businessPermitUrl || ''),
    operatingHours: String(raw.operatingHours || '8:00 AM - 8:00 PM'),
    specialties: String(raw.specialties || ''),
    status: normalizeApplicationStatus(raw.status),
    rejectionReason: String(raw.rejectionReason || ''),
    adminNotes: String(raw.adminNotes || ''),
    additionalDocsRequest: String(raw.additionalDocsRequest || ''),
    additionalDocsResponseNote: String(raw.additionalDocsResponseNote || ''),
    reviewedByAdminUid: String(raw.reviewedByAdminUid || ''),
    reviewedAt: (raw.reviewedAt as StoreApplication['reviewedAt']) ?? null,
    termsAccepted: raw.termsAccepted === true,
    acceptedTermsVersion: typeof raw.acceptedTermsVersion === 'string' ? raw.acceptedTermsVersion : '',
    acceptedTermsVersionId:
      typeof raw.acceptedTermsVersionId === 'string' ? raw.acceptedTermsVersionId : '',
    acceptedTermsAt: (raw.acceptedTermsAt as StoreApplication['acceptedTermsAt']) ?? null,
    createdAt: (raw.createdAt as StoreApplication['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as StoreApplication['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreVendorProduct(
  id: string,
  raw: Record<string, unknown>
): VendorProduct {
  return {
    id: String(raw.id || id),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    ownerUid: String(raw.ownerUid || ''),
    name: String(raw.name || ''),
    category: String(raw.category || 'Main Dishes'),
    ...(typeof raw.categoryId === 'string' && raw.categoryId.trim()
      ? { categoryId: raw.categoryId.trim() }
      : {}),
    ...(typeof raw.productCategoryId === 'string' && raw.productCategoryId.trim()
      ? { productCategoryId: raw.productCategoryId.trim() }
      : {}),
    ...(typeof raw.subcategoryId === 'string' && raw.subcategoryId.trim()
      ? { subcategoryId: raw.subcategoryId.trim() }
      : {}),
    description: String(raw.description || ''),
    price: Number(raw.price ?? 0),
    servingSize: String(raw.servingSize || 'Good for 1'),
    imageUrl: String(raw.imageUrl || ''),
    isAvailable: Boolean(raw.isAvailable ?? true),
    isPublished: raw.isPublished === undefined ? undefined : Boolean(raw.isPublished),
    isHidden: Boolean(raw.isHidden),
    isDeleted: Boolean(raw.isDeleted),
    isFeatured: Boolean(raw.isFeatured ?? false),
    sortOrder: Number(raw.sortOrder ?? 10),
    customizationEnabled: Boolean(raw.customizationEnabled),
    customizationGroups: normalizeCustomizationGroups(raw.customizationGroups),
    orderCount: Number(raw.orderCount ?? 0),
    createdAt: (raw.createdAt as VendorProduct['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as VendorProduct['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreVendorCategory(
  id: string,
  raw: Record<string, unknown>
): VendorCategory {
  return {
    id: String(raw.id || id),
    storeId: String(raw.storeId || ''),
    ownerUid: String(raw.ownerUid || ''),
    name: String(raw.name || ''),
    sortOrder: Number(raw.sortOrder ?? 10),
    isActive: Boolean(raw.isActive ?? true),
    createdAt: (raw.createdAt as VendorCategory['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as VendorCategory['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreStoreReview(
  id: string,
  raw: Record<string, unknown>
): StoreReview {
  return {
    reviewId: String(raw.reviewId || id),
    storeId: String(raw.storeId || ''),
    customerId: String(raw.customerId || ''),
    customerName: String(raw.customerName || 'Customer'),
    orderId: String(raw.orderId || ''),
    rating: Math.max(1, Math.min(5, Math.round(Number(raw.rating ?? 5)))),
    comment: String(raw.comment || ''),
    createdAt: (raw.createdAt as StoreReview['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as StoreReview['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreSellerNotification(
  id: string,
  raw: Record<string, unknown>
): SellerNotification {
  const rawType = String(raw.type || 'store_status');
  const validTypes: SellerNotificationType[] = [
    'new_order',
    'order_cancelled',
    'order_status',
    'customer_message',
    'seller_message',
    'store_status',
    'admin_announcement',
    'wallet_earnings',
    'withdrawal_submitted',
    'withdrawal_approved',
    'withdrawal_rejected',
    'withdrawal_paid',
    'wallet_suspended',
    'seller_violation',
    'seller_appeal_update',
    'store_featured_activated',
    'store_featured_expired',
    'refund_dispute_update',
  ];
  const rawActionTarget = String(raw.actionTarget || '');
  const validActionTargets = [
    '',
    'seller',
    'seller_messages',
    'customer_messages',
    'orders',
    'wallet',
    'governance',
  ] as const;
  return {
    notificationId: String(raw.notificationId || id),
    recipientUid: String(raw.recipientUid || ''),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    type: validTypes.includes(rawType as SellerNotificationType)
      ? (rawType as SellerNotificationType)
      : 'store_status',
    title: String(raw.title || 'Store Update'),
    message: String(raw.message || ''),
    relatedOrderId: String(raw.relatedOrderId || ''),
    orderNumber: String(raw.orderNumber || ''),
    conversationId: String(raw.conversationId || ''),
    actionTarget: (validActionTargets.includes(
      rawActionTarget as (typeof validActionTargets)[number]
    )
      ? rawActionTarget
      : '') as SellerNotification['actionTarget'],
    isRead: Boolean(raw.isRead),
    createdAt: (raw.createdAt as SellerNotification['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as SellerNotification['updatedAt']) ?? null,
  };
}

export function normalizeFirestoreStoreMessage(
  id: string,
  raw: Record<string, unknown>
): StoreCustomerMessage {
  return {
    messageId: String(raw.messageId || id),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    storeOwnerUid: String(raw.storeOwnerUid || ''),
    customerId: String(raw.customerId || ''),
    customerName: String(raw.customerName || 'Customer'),
    senderRole: raw.senderRole === 'seller' ? 'seller' : 'customer',
    messageText: String(raw.messageText || ''),
    relatedOrderId: String(raw.relatedOrderId || ''),
    isRead: Boolean(raw.isRead),
    createdAt: (raw.createdAt as StoreCustomerMessage['createdAt']) ?? null,
  };
}

// === Shared Image Upload for Store Owners & Sellers ===

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  const tryLoad = (src: string): Promise<HTMLImageElement> =>
    new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = src;
    });

  return (async () => {
    const objectUrl = URL.createObjectURL(file);
    try {
      return await tryLoad(objectUrl);
    } catch {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Could not read the selected image file.'));
        reader.onerror = () => reject(new Error('Could not read the selected image file.'));
        reader.readAsDataURL(file);
      });
      return await tryLoad(dataUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  })();
}

async function compressMarketplaceImage(file: File, maxDimStart = 960): Promise<string> {
  const mime = (file.type || '').toLowerCase();
  const extMatch = (file.name || '').toLowerCase().match(/\.([a-z0-9]+)$/);
  const ext = extMatch ? extMatch[1] : '';
  const isImageExt = ['jpg', 'jpeg', 'png', 'webp', 'bmp', 'heic', 'heif'].includes(ext);
  const isBlockedNonImage =
    mime === 'image/svg+xml' ||
    mime === 'application/pdf' ||
    mime.startsWith('video/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('text/');

  if (isBlockedNonImage) {
    throw new Error('Please upload a JPG, PNG, or WebP image file.');
  }
  if (
    mime &&
    !mime.startsWith('image/') &&
    mime !== 'application/octet-stream' &&
    !isImageExt
  ) {
    throw new Error('Please upload a JPG, PNG, or WebP image file.');
  }
  if (file.size <= 0) {
    throw new Error('The selected image file appears to be empty.');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Image file must be 10 MB or smaller.');
  }

  const img = await loadImageFromFile(file);

  const attempts = [
    { maxDim: maxDimStart, quality: 0.84 },
    { maxDim: Math.min(maxDimStart, 800), quality: 0.78 },
    { maxDim: 680, quality: 0.7 },
    { maxDim: 540, quality: 0.62 },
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
    ctx.fillStyle = '#141416';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    if (dataUrl.length <= 700_000) {
      return dataUrl;
    }
  }

  throw new Error('Image is too large to compress. Please choose a smaller photo.');
}

export async function uploadMarketplaceImage(
  file: File,
  kind: 'logo' | 'cover' | 'permit' | 'product' | 'kyc' | 'cashin' | 'gcash_qr' = 'product'
): Promise<string> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Please sign in first before uploading photos.');
  }
  const maxDim =
    kind === 'logo'
      ? 512
      : kind === 'permit' || kind === 'kyc' || kind === 'cashin' || kind === 'gcash_qr'
        ? 1100
        : 960;
  const dataUrl = await compressMarketplaceImage(file, maxDim);
  const assetId = `mkt_${kind}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const path = `mediaAssets/${assetId}`;

  try {
    await setDoc(doc(db, 'mediaAssets', assetId), {
      id: assetId,
      ownerUid: uid,
      mimeType: 'image/jpeg',
      dataUrl,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return `${FSMEDIA_PREFIX}${assetId}`;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

// === Store Visibility Helper ===

export function isStoreEligibleForMarketplace(store: MarketplaceStore): boolean {
  return store.approvalStatus === 'APPROVED' && store.isActive === true;
}

export function isStoreCurrentlyAcceptingOrders(store: MarketplaceStore): boolean {
  return isStoreEligibleForMarketplace(store) && store.isOpen && !store.temporaryClosure;
}

export function isStoreFeaturedOnHomepage(store: MarketplaceStore, nowMs = Date.now()): boolean {
  if (!isStoreEligibleForMarketplace(store) || !store.isFeatured || !store.featuredActive) {
    return false;
  }
  const adExp = Number(store.featuredStoreAdExpiresAtMs || 0);
  if (adExp > 0 && adExp <= nowMs) {
    return false;
  }
  return true;
}

// === Store Owner Registration & Application Tracking ===

export interface SubmitStoreApplicationInput {
  ownerUid: string;
  ownerName: string;
  mobileNumber: string;
  email: string;
  storeName: string;
  storeDescription: string;
  storeCategory: string;
  businessCategories: string[];
  barangay: string;
  streetAddress: string;
  latitude: number;
  longitude: number;
  mapAddress: string;
  logoUrl: string;
  coverPhotoUrl: string;
  businessPermitUrl?: string;
  operatingHours: string;
  specialties: string;
  termsAccepted: boolean;
  termsVersion?: string;
  termsVersionId?: string;
  platform?: 'web' | 'android';
}

export async function submitStoreApplication(
  input: SubmitStoreApplicationInput
): Promise<{ storeId: string; applicationId: string }> {
  const canonicalBarangay = normalizeBailenBarangay(input.barangay);
  if (!canonicalBarangay) {
    throw new Error(
      'Store must be located in one of the 14 barangays of General Emilio Aguinaldo (Bailen), Cavite.'
    );
  }

  const storeName = sanitizeStr(input.storeName, 100);
  const ownerName = sanitizeStr(input.ownerName, 100);
  const mobileNumber = sanitizeStr(input.mobileNumber, 20);
  const email = sanitizeStr(input.email, 160).toLowerCase();
  const storeDescription = sanitizeStr(input.storeDescription, 400);
  const businessCategories = normalizeCatIdArray(input.businessCategories);
  if (businessCategories.length === 0) {
    throw new Error('Please select at least one category that applies to your store.');
  }
  const storeCategory = sanitizeStr(input.storeCategory, 60) || 'Food & Restaurant';
  const streetAddress = sanitizeStr(input.streetAddress, 160);
  const operatingHours = sanitizeStr(input.operatingHours, 120);
  const specialties = sanitizeStr(input.specialties, 240);
  const completeAddress = sanitizeStr(
    `${streetAddress}, Brgy. ${canonicalBarangay}, ${BAILEN_MUNICIPALITY}, ${BAILEN_PROVINCE}`,
    260
  );

  if (storeName.length < 2) throw new Error('Please enter your store name.');
  if (ownerName.length < 2) throw new Error('Please enter the store owner full name.');
  if (mobileNumber.length < 7) throw new Error('Please enter a valid mobile number.');
  if (email.length < 5) throw new Error('Please enter a valid email address.');
  if (storeDescription.length < 10) {
    throw new Error('Please provide a short store description (at least 10 characters).');
  }
  if (streetAddress.length < 3) throw new Error('Please enter your complete street address.');
  if (!Number.isFinite(input.latitude) || !Number.isFinite(input.longitude)) {
    throw new Error('Please pin your store location on the map.');
  }
  assertPointInsideBailen(input.latitude, input.longitude, 'store');
  if (!input.logoUrl) throw new Error('Please upload your store logo.');
  if (!input.coverPhotoUrl) throw new Error('Please upload your store cover photo.');
  if (operatingHours.length < 3) throw new Error('Please specify your operating hours.');
  if (specialties.length < 3) throw new Error('Please list your food types and specialties.');
  if (input.termsAccepted !== true) {
    throw new Error(
      'You must read and agree to the Bailen Food Hub Seller Terms and Conditions before submitting your store application.'
    );
  }

  // Deterministic store & application IDs per owner allow clean re-application only if previously rejected
  const existingAppsSnap = await getDocs(
    query(collection(db, 'storeApplications'), where('ownerUid', '==', input.ownerUid), limit(5))
  );
  const blockingApp = existingAppsSnap.docs
    .map((d) => normalizeFirestoreStoreApplication(d.id, d.data() as Record<string, unknown>))
    .find((a) => a.status === 'PENDING' || a.status === 'DOCS_REQUESTED' || a.status === 'APPROVED');

  if (blockingApp) {
    throw new Error(
      blockingApp.status === 'APPROVED'
        ? 'Your store is already approved! Open your Seller Dashboard to manage your store.'
        : 'You already have a store application under review. Track its status in Application Tracking.'
    );
  }

  const storeId = generateSafeId('store');
  const applicationId = generateSafeId('app');
  const termsVersion = sanitizeStr(input.termsVersion || DEFAULT_SELLER_TERMS_VERSION, 40) || DEFAULT_SELLER_TERMS_VERSION;
  const termsVersionId =
    sanitizeStr(input.termsVersionId || DEFAULT_SELLER_TERMS_VERSION_ID, 80) ||
    DEFAULT_SELLER_TERMS_VERSION_ID;
  const acceptanceId = buildSellerTermsAcceptanceId(input.ownerUid, termsVersionId);

  const storeRef = doc(db, 'stores', storeId);
  const appRef = doc(db, 'storeApplications', applicationId);
  const acceptanceRef = doc(db, 'sellerTermsAcceptances', acceptanceId);

  const batch = writeBatch(db);
  batch.set(storeRef, {
    storeId,
    ownerUid: input.ownerUid,
    ownerName,
    ownerEmail: email,
    ownerPhone: mobileNumber,
    name: storeName,
    description: storeDescription,
    category: storeCategory,
    businessCategories,
    categoryApprovalStatus: 'PENDING',
    specialties,
    province: BAILEN_PROVINCE,
    city: BAILEN_MUNICIPALITY,
    barangay: canonicalBarangay,
    streetAddress,
    completeAddress,
    latitude: Number(input.latitude.toFixed(6)),
    longitude: Number(input.longitude.toFixed(6)),
    mapAddress: sanitizeStr(input.mapAddress || completeAddress, 240),
    logoUrl: sanitizeStr(input.logoUrl, 500),
    coverPhotoUrl: sanitizeStr(input.coverPhotoUrl, 500),
    businessPermitUrl: sanitizeStr(input.businessPermitUrl || '', 500),
    operatingHours,
    approvalStatus: 'PENDING',
    isActive: false,
    isOpen: false,
    temporaryClosure: false,
    temporaryClosureReason: '',
    isFeatured: false,
    featuredActive: false,
    featuredPriority: 100,
    ratingAverage: 0,
    ratingCount: 0,
    rejectionReason: '',
    additionalDocsNote: '',
    approvedByAdminUid: '',
    termsAccepted: true,
    acceptedTermsVersion: termsVersion,
    acceptedTermsVersionId: termsVersionId,
    acceptedTermsAt: serverTimestamp(),
    strikeCount: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(appRef, {
    applicationId,
    storeId,
    ownerUid: input.ownerUid,
    ownerName,
    mobileNumber,
    email,
    storeName,
    storeDescription,
    storeCategory,
    businessCategories,
    categoryApprovalStatus: 'PENDING',
    barangay: canonicalBarangay,
    streetAddress,
    completeAddress,
    latitude: Number(input.latitude.toFixed(6)),
    longitude: Number(input.longitude.toFixed(6)),
    mapAddress: sanitizeStr(input.mapAddress || completeAddress, 240),
    logoUrl: sanitizeStr(input.logoUrl, 500),
    coverPhotoUrl: sanitizeStr(input.coverPhotoUrl, 500),
    businessPermitUrl: sanitizeStr(input.businessPermitUrl || '', 500),
    operatingHours,
    specialties,
    status: 'PENDING',
    rejectionReason: '',
    adminNotes: '',
    additionalDocsRequest: '',
    additionalDocsResponseNote: '',
    reviewedByAdminUid: '',
    termsAccepted: true,
    acceptedTermsVersion: termsVersion,
    acceptedTermsVersionId: termsVersionId,
    acceptedTermsAt: serverTimestamp(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(
    acceptanceRef,
    buildSellerTermsAcceptanceRecordPayload({
      sellerUid: input.ownerUid,
      sellerName: ownerName,
      sellerEmail: email,
      storeId,
      storeName,
      applicationId,
      termsVersion,
      termsVersionId,
      acceptanceContext: 'registration',
      platform: input.platform === 'android' ? 'Android' : input.platform === 'web' ? 'Web' : undefined,
    })
  );

  try {
    await batch.commit();
    return { storeId, applicationId };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `storeApplications/${applicationId}`);
  }
}

export async function resubmitStoreApplicationDocs(params: {
  application: StoreApplication;
  businessPermitUrl: string;
  responseNote: string;
}): Promise<void> {
  const { application } = params;
  const permitUrl = sanitizeStr(params.businessPermitUrl, 500);
  const note = sanitizeStr(params.responseNote, 300);
  if (!permitUrl && !note) {
    throw new Error('Please upload the requested document or add a response note.');
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'storeApplications', application.applicationId), {
    businessPermitUrl: permitUrl || application.businessPermitUrl,
    additionalDocsResponseNote: note,
    status: 'PENDING',
    updatedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'stores', application.storeId), {
    businessPermitUrl: permitUrl || application.businessPermitUrl,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `storeApplications/${application.applicationId}`
    );
  }
}

// === Real-Time Subscriptions ===

export function subscribeToOwnerStore(
  ownerUid: string,
  onStore: (store: MarketplaceStore | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'stores'), where('ownerUid', '==', ownerUid), limit(5));
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onStore(null);
        return;
      }
      const stores = snap.docs
        .map((d) => normalizeFirestoreStore(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => {
          // Prefer APPROVED active store first, then newest
          const rank = (s: MarketplaceStore) =>
            s.approvalStatus === 'APPROVED' && s.isActive ? 3 : s.approvalStatus === 'PENDING' ? 2 : 1;
          return rank(b) - rank(a) || getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt);
        });
      onStore(stores[0] || null);
    },
    (err) => {
      console.warn('Owner store listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToOwnerStoreApplications(
  ownerUid: string,
  onApps: (apps: StoreApplication[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'storeApplications'), where('ownerUid', '==', ownerUid), limit(10));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStoreApplication(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onApps(list);
    },
    (err) => {
      console.warn('Owner store applications listener note:', err);
      onError?.(err);
    }
  );
}

/**
 * Live-subscribes to specific Firestore `/stores/{storeId}` documents (used by the Rider Portal
 * to retrieve real store logos, seller contact details, pickup instructions, operating hours,
 * and exact saved map pin coordinates for every assigned order).
 */
export function subscribeToStoresByIds(
  storeIds: string[],
  onStores: (storesById: Record<string, MarketplaceStore>) => void
): Unsubscribe {
  const uniqueIds = Array.from(
    new Set(storeIds.map((id) => String(id || '').trim()).filter(Boolean))
  ).slice(0, 30);

  if (uniqueIds.length === 0) {
    onStores({});
    return () => {};
  }

  let currentMap: Record<string, MarketplaceStore> = {};
  const unsubs: Unsubscribe[] = [];

  for (const sid of uniqueIds) {
    const unsub = onSnapshot(
      doc(db, 'stores', sid),
      (snap) => {
        if (snap.exists()) {
          currentMap = {
            ...currentMap,
            [sid]: normalizeFirestoreStore(snap.id, snap.data() as Record<string, unknown>),
          };
          onStores(currentMap);
        }
      },
      (err) => {
        console.warn(`Store lookup note (${sid}):`, err);
      }
    );
    unsubs.push(unsub);
  }

  return () => {
    for (const unsub of unsubs) {
      unsub();
    }
  };
}

export function subscribeToApprovedStores(
  onStores: (stores: MarketplaceStore[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'stores'),
    where('approvalStatus', '==', 'APPROVED'),
    where('isActive', '==', true),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStore(d.id, d.data() as Record<string, unknown>))
        .filter(isStoreEligibleForMarketplace)
        .sort(
          (a, b) =>
            a.featuredPriority - b.featuredPriority ||
            getTimestampMs(b.approvedAt || b.createdAt) - getTimestampMs(a.approvedAt || a.createdAt)
        );
      onStores(list);
    },
    (err) => {
      console.warn('Approved stores listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToFeaturedStores(
  onStores: (stores: MarketplaceStore[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'stores'),
    where('approvalStatus', '==', 'APPROVED'),
    where('isActive', '==', true),
    where('isFeatured', '==', true),
    where('featuredActive', '==', true),
    limit(50)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStore(d.id, d.data() as Record<string, unknown>))
        .filter(isStoreFeaturedOnHomepage)
        .sort(
          (a, b) =>
            a.featuredPriority - b.featuredPriority ||
            getTimestampMs(b.approvedAt || b.createdAt) - getTimestampMs(a.approvedAt || a.createdAt)
        );
      onStores(list);
    },
    (err) => {
      console.warn('Featured stores listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllStoresAdmin(
  onStores: (stores: MarketplaceStore[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'stores'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStore(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onStores(list);
    },
    (err) => {
      console.warn('Admin stores listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllStoreApplicationsAdmin(
  onApps: (apps: StoreApplication[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'storeApplications'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStoreApplication(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onApps(list);
    },
    (err) => {
      console.warn('Admin store applications listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllMarketplaceProducts(
  onProducts: (products: VendorProduct[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'products'), limit(300)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreVendorProduct(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onProducts(list);
    },
    (err) => {
      console.warn('Marketplace products listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToPopularVendorProducts(
  onProducts: (products: VendorProduct[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'products'),
    where('isAvailable', '==', true),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreVendorProduct(d.id, d.data() as Record<string, unknown>))
        .filter((p) => p.isAvailable && p.isPublished !== false && !p.isHidden && !p.isDeleted);
      onProducts(list);
    },
    (err) => {
      console.warn('Popular vendor products listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToStoreProducts(
  storeId: string,
  onProducts: (products: VendorProduct[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'products'), where('storeId', '==', storeId), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreVendorProduct(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onProducts(list);
    },
    (err) => {
      console.warn('Store products listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToStoreCategories(
  storeId: string,
  onCategories: (categories: VendorCategory[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'categories'), where('storeId', '==', storeId), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreVendorCategory(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
      onCategories(list);
    },
    (err) => {
      console.warn('Store categories listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToStoreReviews(
  storeId: string,
  onReviews: (reviews: StoreReview[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'storeReviews'), where('storeId', '==', storeId), limit(60));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStoreReview(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onReviews(list);
    },
    (err) => {
      console.warn('Store reviews listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerNotifications(
  recipientUid: string,
  onNotifications: (items: SellerNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'notifications'),
    where('recipientUid', '==', recipientUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreSellerNotification(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onNotifications(list);
    },
    (err) => {
      console.warn('Seller notifications listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToStoreMessagesForSeller(
  ownerUid: string,
  storeId: string,
  onMessages: (msgs: StoreCustomerMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'storeMessages'),
    where('storeOwnerUid', '==', ownerUid),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStoreMessage(d.id, d.data() as Record<string, unknown>))
        .filter((m) => m.storeId === storeId)
        .sort((a, b) => getTimestampMs(a.createdAt) - getTimestampMs(b.createdAt));
      onMessages(list);
    },
    (err) => {
      console.warn('Seller store messages listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToStoreMessagesForCustomer(
  customerId: string,
  storeId: string,
  onMessages: (msgs: StoreCustomerMessage[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'storeMessages'),
    where('customerId', '==', customerId),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeFirestoreStoreMessage(d.id, d.data() as Record<string, unknown>))
        .filter((m) => m.storeId === storeId)
        .sort((a, b) => getTimestampMs(a.createdAt) - getTimestampMs(b.createdAt));
      onMessages(list);
    },
    (err) => {
      console.warn('Customer store messages listener note:', err);
      onError?.(err);
    }
  );
}

// === Notifications Helpers ===

export async function createSellerNotification(params: {
  recipientUid: string;
  storeId: string;
  storeName: string;
  type: SellerNotificationType;
  title: string;
  message: string;
  relatedOrderId?: string;
  orderNumber?: string;
  notificationId?: string;
  senderUid?: string;
  senderName?: string;
  senderRole?: 'customer' | 'seller' | 'admin' | 'rider' | '';
  actionTarget?: SellerNotification['actionTarget'];
}): Promise<void> {
  if (!params.recipientUid) return;
  const notificationId = params.notificationId || generateSafeId('snotif');
  const path = `notifications/${notificationId}`;
  const payload: Record<string, unknown> = {
    notificationId,
    recipientUid: params.recipientUid,
    storeId: sanitizeStr(params.storeId, 128),
    storeName: sanitizeStr(params.storeName, 100),
    type: params.type,
    title: sanitizeStr(params.title, FIELD_LIMITS.notificationTitle),
    message: sanitizeStr(params.message, FIELD_LIMITS.notificationMessage),
    relatedOrderId: sanitizeStr(params.relatedOrderId || '', 128),
    orderNumber: sanitizeStr(params.orderNumber || '', 40),
    isRead: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (params.senderUid) payload.senderUid = sanitizeStr(params.senderUid, 128);
  if (params.senderName) payload.senderName = sanitizeStr(params.senderName, 100);
  if (params.senderRole) payload.senderRole = params.senderRole;
  if (params.actionTarget) payload.actionTarget = params.actionTarget;
  try {
    await setDoc(doc(db, 'notifications', notificationId), payload);
  } catch (err) {
    console.warn(`Could not write seller notification (${path}):`, err);
  }
}

export async function markSellerNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

async function createCustomerPushNotificationRecord(params: {
  customerId: string;
  title: string;
  message: string;
  actionTarget?: 'account' | 'menu' | 'orders';
}): Promise<void> {
  const notifId = generateSafeId('store_notif');
  try {
    await setDoc(doc(db, 'NOTIFICATIONS', notifId), {
      notificationId: notifId,
      customerId: params.customerId,
      orderId: '',
      title: sanitizeStr(params.title, FIELD_LIMITS.notificationTitle),
      message: sanitizeStr(params.message, FIELD_LIMITS.notificationMessage),
      type: 'account',
      notificationType: 'account',
      orderStatus: '',
      relatedOrderId: '',
      relatedPromotionId: '',
      actionTarget: params.actionTarget || 'account',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Could not write customer push notification record for store decision:', err);
  }
}

// === Admin Store Approval & Management Operations ===

export async function adminApproveStoreApplication(params: {
  store: MarketplaceStore;
  application?: StoreApplication | null;
  adminUid: string;
}): Promise<void> {
  const { store, application, adminUid } = params;
  if (
    typeof store.latitude !== 'number' ||
    typeof store.longitude !== 'number' ||
    !Number.isFinite(store.latitude) ||
    !Number.isFinite(store.longitude)
  ) {
    throw new Error(
      'Cannot approve store: a verified GPS pin inside General Emilio Aguinaldo (Bailen), Cavite is required.'
    );
  }
  assertPointInsideBailen(store.latitude, store.longitude, 'store');
  const storeRef = doc(db, 'stores', store.storeId);
  const userRef = doc(db, 'users', store.ownerUid);

  const batch = writeBatch(db);
  const resolvedCategories = normalizeCatIdArray(store.businessCategories);
  batch.update(storeRef, {
    approvalStatus: 'APPROVED',
    isActive: true,
    isOpen: true,
    temporaryClosure: false,
    temporaryClosureReason: '',
    rejectionReason: '',
    additionalDocsNote: '',
    categoryApprovalStatus: 'APPROVED',
    ...(resolvedCategories.length > 0 ? { businessCategories: resolvedCategories } : {}),
    approvedAt: serverTimestamp(),
    approvedByAdminUid: adminUid,
    updatedAt: serverTimestamp(),
  });

  if (application) {
    batch.update(doc(db, 'storeApplications', application.applicationId), {
      status: 'APPROVED',
      categoryApprovalStatus: 'APPROVED',
      ...(resolvedCategories.length > 0 ? { businessCategories: resolvedCategories } : {}),
      rejectionReason: '',
      additionalDocsRequest: '',
      reviewedByAdminUid: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Automatically assign SELLER role on the user profile if document exists
  const userSnap = await getDoc(userRef);
  if (userSnap.exists()) {
    const existingRole = String((userSnap.data() as Record<string, unknown>).role || 'customer');
    batch.update(userRef, {
      role: existingRole === 'admin' ? 'admin' : 'seller',
      storeId: store.storeId,
      sellerStatus: 'APPROVED',
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }

  // Automatically initialize a zero-balance Seller Wallet for the approved seller
  await ensureApprovedSellerWallet(store, adminUid);

  // Notify store owner in BOTH Seller Notifications and Customer Notification Center (triggers FCM push!)
  const title = `Store Approved: ${store.name}!`;
  const message = `Congratulations! Your store "${store.name}" has been approved by Bailen Food Hub Admin. Your Seller Dashboard and Seller Wallet are now active — start adding your food menu and accepting orders.`;

  await Promise.allSettled([
    createSellerNotification({
      recipientUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'store_status',
      title,
      message,
    }),
    createCustomerPushNotificationRecord({
      customerId: store.ownerUid,
      title,
      message,
      actionTarget: 'account',
    }),
  ]);
}

export async function adminRejectStoreApplication(params: {
  store: MarketplaceStore;
  application?: StoreApplication | null;
  adminUid: string;
  reason: string;
}): Promise<void> {
  const cleanReason = sanitizeStr(params.reason, 300);
  if (cleanReason.length < 4) {
    throw new Error('Please provide a clear rejection reason for the store applicant.');
  }

  const { store, application, adminUid } = params;
  const batch = writeBatch(db);
  batch.update(doc(db, 'stores', store.storeId), {
    approvalStatus: 'REJECTED',
    isActive: false,
    isOpen: false,
    isFeatured: false,
    featuredActive: false,
    rejectionReason: cleanReason,
    updatedAt: serverTimestamp(),
  });

  if (application) {
    batch.update(doc(db, 'storeApplications', application.applicationId), {
      status: 'REJECTED',
      rejectionReason: cleanReason,
      reviewedByAdminUid: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const userRef = doc(db, 'users', store.ownerUid);
  const userSnap = await getDoc(userRef);
  if (userSnap.exists()) {
    batch.update(userRef, {
      sellerStatus: 'REJECTED',
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }

  const title = `Store Application Update: ${store.name}`;
  const message = `Your application for "${store.name}" was not approved. Reason: ${cleanReason}`;
  await Promise.allSettled([
    createSellerNotification({
      recipientUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'store_status',
      title,
      message,
    }),
    createCustomerPushNotificationRecord({
      customerId: store.ownerUid,
      title,
      message,
      actionTarget: 'account',
    }),
  ]);
}

export async function adminRequestAdditionalStoreDocs(params: {
  store: MarketplaceStore;
  application?: StoreApplication | null;
  adminUid: string;
  note: string;
}): Promise<void> {
  const cleanNote = sanitizeStr(params.note, 300);
  if (cleanNote.length < 4) {
    throw new Error('Please describe which additional documents or details are needed.');
  }

  const { store, application, adminUid } = params;
  const batch = writeBatch(db);
  batch.update(doc(db, 'stores', store.storeId), {
    additionalDocsNote: cleanNote,
    updatedAt: serverTimestamp(),
  });
  if (application) {
    batch.update(doc(db, 'storeApplications', application.applicationId), {
      status: 'DOCS_REQUESTED',
      additionalDocsRequest: cleanNote,
      reviewedByAdminUid: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }

  const title = `Additional Documents Requested: ${store.name}`;
  const message = `Bailen Food Hub Admin requested more information for "${store.name}": ${cleanNote}`;
  await Promise.allSettled([
    createSellerNotification({
      recipientUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'store_status',
      title,
      message,
    }),
    createCustomerPushNotificationRecord({
      customerId: store.ownerUid,
      title,
      message,
      actionTarget: 'account',
    }),
  ]);
}

export async function adminUpdateStoreStatus(params: {
  store: MarketplaceStore;
  nextStatus: StoreApprovalStatus;
  reason?: string;
}): Promise<void> {
  const { store, nextStatus } = params;
  const isApproved = nextStatus === 'APPROVED';
  const cleanReason = sanitizeStr(params.reason || '', 300);

  const batch = writeBatch(db);
  batch.update(doc(db, 'stores', store.storeId), {
    approvalStatus: nextStatus,
    isActive: isApproved,
    isOpen: isApproved ? store.isOpen : false,
    // Automatically remove from Featured Stores when suspended, inactive, or rejected
    isFeatured: isApproved ? store.isFeatured : false,
    featuredActive: isApproved ? store.featuredActive : false,
    ...(nextStatus === 'SUSPENDED' && cleanReason ? { suspensionReason: cleanReason } : {}),
    ...(isApproved ? { suspensionReason: '', activeSuspensionUntilMs: null } : {}),
    ...(cleanReason ? { rejectionReason: cleanReason } : {}),
    updatedAt: serverTimestamp(),
  });

  const userRef = doc(db, 'users', store.ownerUid);
  const userSnap = await getDoc(userRef);
  if (userSnap.exists()) {
    const existingRole = String((userSnap.data() as Record<string, unknown>).role || 'customer');
    batch.update(userRef, {
      role: isApproved ? (existingRole === 'admin' ? 'admin' : 'seller') : existingRole,
      sellerStatus: nextStatus,
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }

  // Keep seller wallet status strictly synchronized with store approval/active status
  await syncWalletOnStoreStatusChange({
    store,
    nextStatus,
    adminUid: auth.currentUser?.uid || 'admin',
    reason: cleanReason,
  });

  const statusText: Record<StoreApprovalStatus, string> = {
    APPROVED: `Your store "${store.name}" has been reactivated and is live in the Bailen Marketplace.`,
    SUSPENDED: `Your store "${store.name}" has been suspended by Admin.${cleanReason ? ` Note: ${cleanReason}` : ''}`,
    INACTIVE: `Your store "${store.name}" has been marked inactive and hidden from the marketplace.`,
    REJECTED: `Your store "${store.name}" status was set to Rejected.${cleanReason ? ` Note: ${cleanReason}` : ''}`,
    PENDING: `Your store "${store.name}" was returned to Pending review.`,
  };

  await Promise.allSettled([
    createSellerNotification({
      recipientUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'store_status',
      title: `Store Status: ${nextStatus}`,
      message: statusText[nextStatus],
    }),
    createCustomerPushNotificationRecord({
      customerId: store.ownerUid,
      title: `Store Status: ${nextStatus}`,
      message: statusText[nextStatus],
      actionTarget: 'account',
    }),
  ]);
}

export async function adminUpdateStoreFeatured(params: {
  store: MarketplaceStore;
  isFeatured: boolean;
  featuredActive: boolean;
  featuredPriority: number;
}): Promise<void> {
  const { store, isFeatured, featuredActive, featuredPriority } = params;
  if ((isFeatured || featuredActive) && !isStoreEligibleForMarketplace(store)) {
    throw new Error('Only APPROVED and active stores can appear in Featured Stores.');
  }

  try {
    await updateDoc(doc(db, 'stores', store.storeId), {
      isFeatured,
      featuredActive: isFeatured ? featuredActive : false,
      featuredPriority: Math.max(1, Math.min(999, Math.floor(featuredPriority || 100))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }
}

export async function adminUpdateStoreInfo(
  storeId: string,
  patch: {
    name: string;
    description: string;
    category: string;
    businessCategories?: string[];
    specialties: string;
    operatingHours: string;
    ownerPhone: string;
    streetAddress: string;
    barangay: string;
  }
): Promise<void> {
  const canonicalBarangay = normalizeBailenBarangay(patch.barangay);
  if (!canonicalBarangay) {
    throw new Error('Please choose a valid Bailen, Cavite barangay.');
  }
  const completeAddress = sanitizeStr(
    `${patch.streetAddress}, Brgy. ${canonicalBarangay}, ${BAILEN_MUNICIPALITY}, ${BAILEN_PROVINCE}`,
    260
  );
  const cleanBizCats = patch.businessCategories ? normalizeCatIdArray(patch.businessCategories) : null;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      name: sanitizeStr(patch.name, 100),
      description: sanitizeStr(patch.description, 400),
      category: sanitizeStr(patch.category, 60),
      ...(cleanBizCats && cleanBizCats.length > 0 ? { businessCategories: cleanBizCats } : {}),
      specialties: sanitizeStr(patch.specialties, 240),
      operatingHours: sanitizeStr(patch.operatingHours, 120),
      ownerPhone: sanitizeStr(patch.ownerPhone, 20),
      barangay: canonicalBarangay,
      streetAddress: sanitizeStr(patch.streetAddress, 160),
      completeAddress,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${storeId}`);
  }
}

export async function adminBroadcastToSellers(params: {
  stores: MarketplaceStore[];
  title: string;
  message: string;
}): Promise<number> {
  const eligible = params.stores.filter(isStoreEligibleForMarketplace);
  const title = sanitizeStr(params.title, FIELD_LIMITS.notificationTitle);
  const message = sanitizeStr(params.message, FIELD_LIMITS.notificationMessage);
  if (title.length < 2 || message.length < 4) {
    throw new Error('Please enter both an announcement title and message.');
  }

  let sent = 0;
  for (const store of eligible) {
    await createSellerNotification({
      recipientUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'admin_announcement',
      title,
      message,
    });
    sent += 1;
  }
  return sent;
}

// === Seller Store, Menu, Categories & Messaging Mutations ===

export async function sellerUpdateStoreProfile(
  store: MarketplaceStore,
  patch: {
    name?: string;
    description?: string;
    category?: string;
    specialties?: string;
    ownerPhone?: string;
    barangay?: string;
    streetAddress?: string;
    latitude?: number | null;
    longitude?: number | null;
    mapAddress?: string;
    logoUrl?: string;
    coverPhotoUrl?: string;
    operatingHours?: string;
    pickupInstructions?: string;
    isOpen?: boolean;
    temporaryClosure?: boolean;
    temporaryClosureReason?: string;
  }
): Promise<void> {
  const nextBarangay = patch.barangay
    ? normalizeBailenBarangay(patch.barangay) || store.barangay
    : store.barangay;
  const nextStreet =
    patch.streetAddress !== undefined
      ? sanitizeStr(patch.streetAddress, 160)
      : store.streetAddress;
  const completeAddress = sanitizeStr(
    `${nextStreet}, Brgy. ${nextBarangay}, ${BAILEN_MUNICIPALITY}, ${BAILEN_PROVINCE}`,
    260
  );

  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };

  if (patch.name !== undefined) updatePayload.name = sanitizeStr(patch.name, 100);
  if (patch.description !== undefined) updatePayload.description = sanitizeStr(patch.description, 400);
  if (patch.category !== undefined) updatePayload.category = sanitizeStr(patch.category, 60);
  if (patch.specialties !== undefined) updatePayload.specialties = sanitizeStr(patch.specialties, 240);
  if (patch.ownerPhone !== undefined) {
    const cleanPhone = sanitizeStr(patch.ownerPhone, 20);
    if (cleanPhone.length >= 7) {
      updatePayload.ownerPhone = cleanPhone;
    }
  }
  if (patch.barangay !== undefined || patch.streetAddress !== undefined) {
    updatePayload.barangay = nextBarangay;
    updatePayload.streetAddress = nextStreet;
    updatePayload.completeAddress = completeAddress;
  }
  if (patch.latitude !== undefined && patch.longitude !== undefined) {
    if (
      typeof patch.latitude === 'number' &&
      Number.isFinite(patch.latitude) &&
      typeof patch.longitude === 'number' &&
      Number.isFinite(patch.longitude)
    ) {
      assertPointInsideBailen(patch.latitude, patch.longitude, 'store');
      updatePayload.latitude = Number(patch.latitude.toFixed(6));
      updatePayload.longitude = Number(patch.longitude.toFixed(6));
    } else {
      throw new Error(
        'Store GPS coordinates are required and must stay inside General Emilio Aguinaldo (Bailen), Cavite.'
      );
    }
  }
  if (patch.mapAddress !== undefined) updatePayload.mapAddress = sanitizeStr(patch.mapAddress, 240);
  if (patch.logoUrl !== undefined) updatePayload.logoUrl = sanitizeStr(patch.logoUrl, 500);
  if (patch.coverPhotoUrl !== undefined) {
    updatePayload.coverPhotoUrl = sanitizeStr(patch.coverPhotoUrl, 500);
  }
  if (patch.operatingHours !== undefined) {
    updatePayload.operatingHours = sanitizeStr(patch.operatingHours, 120);
  }
  if (patch.pickupInstructions !== undefined) {
    updatePayload.pickupInstructions = sanitizeStr(patch.pickupInstructions, 240);
  }
  if (patch.isOpen !== undefined) updatePayload.isOpen = Boolean(patch.isOpen);
  if (patch.temporaryClosure !== undefined) {
    updatePayload.temporaryClosure = Boolean(patch.temporaryClosure);
  }
  if (patch.temporaryClosureReason !== undefined) {
    updatePayload.temporaryClosureReason = sanitizeStr(patch.temporaryClosureReason, 200);
  }

  try {
    await updateDoc(doc(db, 'stores', store.storeId), updatePayload);
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `stores/${store.storeId}`);
  }
}

export async function sellerSaveProduct(params: {
  store: MarketplaceStore;
  existingId?: string;
  name: string;
  category: string;
  categoryId?: string;
  productCategoryId?: string;
  subcategoryId?: string;
  description: string;
  price: number;
  servingSize: string;
  imageUrl: string;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
  customizationEnabled: boolean;
  customizationGroups: ProductCustomizationGroup[];
}): Promise<string> {
  const { store } = params;
  const id = params.existingId || generateSafeId('prod');
  const cleanName = sanitizeStr(params.name, 100);
  const cleanCategory = sanitizeStr(params.category, 40) || 'Main Dishes';
  const cleanCategoryId = sanitizeStr(params.categoryId || '', 128);
  const cleanProductCategoryId = sanitizeStr(params.productCategoryId || '', 128);
  const cleanSubcategoryId =
    params.subcategoryId !== undefined ? sanitizeStr(params.subcategoryId || '', 128) : undefined;
  const cleanDesc = sanitizeStr(params.description, 300);
  const cleanPrice = Number(Number(params.price).toFixed(2));
  const cleanServing = sanitizeStr(params.servingSize || 'Good for 1', 60) || 'Good for 1';

  if (cleanName.length < 2) throw new Error('Product name must be at least 2 characters.');
  if (cleanDesc.length < 4) throw new Error('Product description must be at least 4 characters.');
  if (!Number.isFinite(cleanPrice) || cleanPrice <= 0) {
    throw new Error('Please enter a valid price greater than ₱0.');
  }

  const ref = doc(db, 'products', id);
  const mutableFields: Record<string, unknown> = {
    storeName: sanitizeStr(store.name, 100),
    name: cleanName,
    category: cleanCategory,
    ...(cleanCategoryId ? { categoryId: cleanCategoryId } : {}),
    ...(cleanProductCategoryId ? { productCategoryId: cleanProductCategoryId } : {}),
    ...(cleanSubcategoryId !== undefined ? { subcategoryId: cleanSubcategoryId } : {}),
    description: cleanDesc,
    price: cleanPrice,
    servingSize: cleanServing,
    imageUrl: sanitizeStr(params.imageUrl || '', 500),
    isAvailable: Boolean(params.isAvailable),
    isFeatured: Boolean(params.isFeatured),
    sortOrder: Math.max(0, Math.min(10000, Math.floor(Number(params.sortOrder ?? 10)))),
    customizationEnabled: Boolean(params.customizationEnabled),
    customizationGroups: normalizeCustomizationGroups(params.customizationGroups),
    updatedAt: serverTimestamp(),
  };

  try {
    if (params.existingId) {
      await updateDoc(ref, mutableFields);
    } else {
      await setDoc(ref, {
        id,
        storeId: store.storeId,
        ownerUid: store.ownerUid,
        orderCount: 0,
        ...mutableFields,
        createdAt: serverTimestamp(),
      });
    }
    return id;
  } catch (error) {
    handleFirestoreError(
      error,
      params.existingId ? OperationType.UPDATE : OperationType.CREATE,
      `products/${id}`
    );
  }
}

export async function sellerDeleteProduct(productId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

export async function sellerSaveCategory(params: {
  store: MarketplaceStore;
  name: string;
  sortOrder?: number;
}): Promise<VendorCategory> {
  const cleanName = sanitizeStr(params.name, 40);
  if (cleanName.length < 2) {
    throw new Error('Category name must be at least 2 characters.');
  }
  const slug = cleanName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const id = `vcat_${params.store.storeId.slice(0, 24)}_${slug || Date.now().toString(36)}`.slice(
    0,
    120
  );
  const sortOrder = Math.max(0, Math.min(1000, Math.floor(params.sortOrder ?? 20)));
  const ref = doc(db, 'categories', id);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        name: cleanName,
        sortOrder,
        isActive: true,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id,
        storeId: params.store.storeId,
        ownerUid: params.store.ownerUid,
        name: cleanName,
        sortOrder,
        isActive: true,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return {
      id,
      storeId: params.store.storeId,
      ownerUid: params.store.ownerUid,
      name: cleanName,
      sortOrder,
      isActive: true,
      createdAt: null,
      updatedAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `categories/${id}`);
  }
}

export async function sellerDeleteCategory(categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `categories/${categoryId}`);
  }
}

// === Customer Store Reviews & Store Messaging ===

export async function submitStoreReview(params: {
  store: MarketplaceStore;
  customerId: string;
  customerName: string;
  orderId?: string;
  rating: number;
  comment: string;
}): Promise<void> {
  const cleanRating = Math.max(1, Math.min(5, Math.round(params.rating)));
  const cleanComment = sanitizeStr(params.comment, 400);
  const reviewId = `rev_${params.store.storeId}_${params.customerId}`;

  const reviewRef = doc(db, 'storeReviews', reviewId);
  const storeRef = doc(db, 'stores', params.store.storeId);

  try {
    await runTransaction(db, async (tx) => {
      const existingRev = await tx.get(reviewRef);
      const storeSnap = await tx.get(storeRef);
      if (!storeSnap.exists()) {
        throw new Error('Store could not be found.');
      }
      const sData = storeSnap.data() as Record<string, unknown>;
      const prevCount = Math.max(0, Number(sData.ratingCount || 0));
      const prevAvg = Math.max(0, Number(sData.ratingAverage || 0));

      let nextCount = prevCount;
      let nextAvg = cleanRating;
      if (existingRev.exists()) {
        const prevRating = Number((existingRev.data() as Record<string, unknown>).rating || cleanRating);
        const total = prevAvg * prevCount - prevRating + cleanRating;
        nextCount = Math.max(1, prevCount);
        nextAvg = Number((total / nextCount).toFixed(2));
        tx.update(reviewRef, {
          customerName: sanitizeStr(params.customerName || 'Customer', 100),
          rating: cleanRating,
          comment: cleanComment,
          updatedAt: serverTimestamp(),
        });
      } else {
        nextCount = prevCount + 1;
        nextAvg = Number(((prevAvg * prevCount + cleanRating) / nextCount).toFixed(2));
        tx.set(reviewRef, {
          reviewId,
          storeId: params.store.storeId,
          customerId: params.customerId,
          customerName: sanitizeStr(params.customerName || 'Customer', 100),
          orderId: sanitizeStr(params.orderId || '', 128),
          rating: cleanRating,
          comment: cleanComment,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(storeRef, {
        ratingAverage: nextAvg,
        ratingCount: nextCount,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `storeReviews/${reviewId}`);
  }
}

export async function sendStoreMessage(params: {
  store: MarketplaceStore;
  customerId: string;
  customerName: string;
  senderRole: 'customer' | 'seller';
  messageText: string;
  relatedOrderId?: string;
}): Promise<void> {
  const text = sanitizeStr(params.messageText, FIELD_LIMITS.messageText);
  if (!text) throw new Error('Please type a message before sending.');
  const messageId = generateSafeId('smsg');

  try {
    await setDoc(doc(db, 'storeMessages', messageId), {
      messageId,
      storeId: params.store.storeId,
      storeName: sanitizeStr(params.store.name, 100),
      storeOwnerUid: params.store.ownerUid,
      customerId: params.customerId,
      customerName: sanitizeStr(params.customerName || 'Customer', 100),
      senderRole: params.senderRole,
      messageText: text,
      relatedOrderId: sanitizeStr(params.relatedOrderId || '', 128),
      isRead: false,
      createdAt: serverTimestamp(),
    });

    if (params.senderRole === 'customer') {
      await createSellerNotification({
        recipientUid: params.store.ownerUid,
        storeId: params.store.storeId,
        storeName: params.store.name,
        type: 'customer_message',
        title: `New Message from ${sanitizeStr(params.customerName || 'Customer', 60)}`,
        message: text.slice(0, 200),
        relatedOrderId: params.relatedOrderId || '',
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `storeMessages/${messageId}`);
  }
}
