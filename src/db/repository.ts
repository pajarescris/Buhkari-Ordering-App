import { and, asc, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { sqlDb } from './index.ts';
import {
  adSlides,
  deliveryAddresses,
  deliveryAreas,
  fcmTokens,
  menuItems,
  notificationPreferences,
  orderItems,
  orders,
  orderStatusHistory,
  pushDispatchLogs,
  riders,
  users,
  type StoredDeliveryAddress,
} from './schema.ts';
import { BOOTSTRAPPED_ADMIN_EMAIL, emailToId } from '../middleware/auth.ts';
import { adminMessaging } from '../lib/firebase-admin.ts';
import {
  BAILEN_BARANGAYS,
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  OUTSIDE_SERVICE_AREA_MESSAGE,
  getBailenAreaId,
  getBailenBarangaySortIndex,
  isApprovedBailenLocation,
  normalizeBailenBarangay,
} from '../lib/bailen.ts';
import {
  fetchAllSharedDeliveryAreas,
  fetchSharedDeliveryAreaById,
  fetchSharedMenuItemsByIds,
  invalidateSharedDeliveryAreasCache,
  invalidateSharedMenuItemsCache,
} from './firestoreShared.ts';
import { isPointInBailenPolygon } from '../lib/deliveryCoverageMath.ts';
import {
  calculateAuthoritativeDeliveryQuote,
  DeliveryPricingError,
} from './deliveryPricing.ts';
import {
  buildCartItemSignature,
  normalizeCustomizationGroups,
  normalizeOrderLineItem,
  validateAndPriceCustomizedItem,
} from '../lib/customization.ts';
import {
  FIELD_LIMITS,
  type OrderLineItem,
  type ProductCustomizationGroup,
  type SelectedCustomizationInput,
} from '../types.ts';

export class ApiBusinessError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

function wrapDbError(context: string, error: unknown): never {
  if (error instanceof ApiBusinessError) {
    throw error;
  }
  console.error(`Database error [${context}]:`, error);
  throw new Error('Database operation failed. Please try again later.', {
    cause: error,
  });
}

function clampStr(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen);
}

function generateOrderNumber(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[Math.floor(Math.random() * chars.length)];
  }
  return `BH-${y}${m}${d}-${suffix}`;
}

function generateId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

// === Users & Roles ===

export async function getOrCreateUser(
  uid: string,
  email: string,
  displayName?: string,
  photoUrl?: string,
  phoneNumber?: string
) {
  try {
    const emailLower = clampStr(email || '', 160).toLowerCase();
    const cleanPhone = clampStr(phoneNumber || '', 20);
    const bootstrappedAdmin =
      emailLower.length > 0 && emailLower === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();
    const phoneFallbackName =
      cleanPhone.length >= 4 ? `Customer ${cleanPhone.slice(-4)}` : 'Customer';
    const safeName = clampStr(
      displayName || (emailLower ? emailLower.split('@')[0] : phoneFallbackName) || 'Customer',
      100
    );
    const safePhoto = clampStr(photoUrl || '', 500);

    const [row] = await sqlDb
      .insert(users)
      .values({
        uid,
        email: emailLower,
        displayName: safeName,
        photoUrl: safePhoto,
        mobileNumber: cleanPhone,
        defaultAddressId: '',
        isAdmin: bootstrappedAdmin,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          ...(emailLower ? { email: emailLower } : {}),
          ...(cleanPhone
            ? {
                mobileNumber: sql`CASE WHEN ${users.mobileNumber} = '' THEN ${cleanPhone} ELSE ${users.mobileNumber} END`,
              }
            : {}),
          updatedAt: new Date(),
          ...(bootstrappedAdmin ? { isAdmin: true } : {}),
        },
      })
      .returning();

    return row;
  } catch (error) {
    wrapDbError('getOrCreateUser', error);
  }
}

export function normalizeMobileCanonical(raw: string): string | null {
  const cleaned = (raw || '').replace(/[\s\-().]/g, '').trim();
  if (!cleaned) return null;
  if (/^\+639\d{9}$/.test(cleaned)) return cleaned;
  if (/^\+6309\d{9}$/.test(cleaned)) return `+63${cleaned.slice(4)}`;
  if (/^639\d{9}$/.test(cleaned)) return `+${cleaned}`;
  if (/^6309\d{9}$/.test(cleaned)) return `+63${cleaned.slice(3)}`;
  if (/^09\d{9}$/.test(cleaned)) return `+63${cleaned.slice(1)}`;
  if (/^9\d{9}$/.test(cleaned)) return `+63${cleaned}`;
  if (/^\+[1-9]\d{9,14}$/.test(cleaned)) return cleaned;
  return null;
}

function getMobileMatchVariants(raw: string): string[] {
  const trimmed = clampStr(raw, 20);
  const canonical = normalizeMobileCanonical(trimmed);
  const set = new Set<string>();
  if (trimmed) set.add(trimmed);
  const stripped = trimmed.replace(/[\s\-().]/g, '');
  if (stripped) set.add(stripped);
  if (canonical) {
    set.add(canonical);
    if (canonical.startsWith('+639') && canonical.length === 13) {
      set.add(`0${canonical.slice(3)}`);
      set.add(canonical.slice(1));
    }
  }
  return Array.from(set).filter((v) => v.length >= 7);
}

export async function checkRegistrationAvailability(
  email: string,
  mobileNumber: string,
  excludeUid?: string
): Promise<{ emailTaken: boolean; mobileTaken: boolean }> {
  try {
    const emailLower = clampStr(email || '', 160).toLowerCase();
    const mobileVariants = getMobileMatchVariants(mobileNumber || '');

    let emailTaken = false;
    if (emailLower.length >= 3) {
      const emailCondition = excludeUid
        ? and(eq(users.email, emailLower), ne(users.uid, excludeUid))
        : eq(users.email, emailLower);
      const [existingEmail] = await sqlDb
        .select({ uid: users.uid })
        .from(users)
        .where(emailCondition)
        .limit(1);
      emailTaken = Boolean(existingEmail);
    }

    let mobileTaken = false;
    if (mobileVariants.length > 0) {
      const mobileCondition = excludeUid
        ? and(inArray(users.mobileNumber, mobileVariants), ne(users.uid, excludeUid))
        : inArray(users.mobileNumber, mobileVariants);
      const [existingMobile] = await sqlDb
        .select({ uid: users.uid })
        .from(users)
        .where(mobileCondition)
        .limit(1);
      mobileTaken = Boolean(existingMobile);
    }

    return { emailTaken, mobileTaken };
  } catch (error) {
    wrapDbError('checkRegistrationAvailability', error);
  }
}

export async function registerOrUpdateCustomerProfile(
  uid: string,
  email: string,
  displayName: string,
  mobileNumber: string
) {
  try {
    const emailLower = clampStr(email || '', 160).toLowerCase();
    const cleanName = clampStr(displayName || '', 100);
    const canonicalMobile = normalizeMobileCanonical(mobileNumber || '');

    if (cleanName.length < 2) {
      throw new ApiBusinessError(400, 'Please enter your full name (at least 2 characters).');
    }
    if (!emailLower || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailLower)) {
      throw new ApiBusinessError(400, 'Please enter a valid email address.');
    }
    if (!canonicalMobile) {
      throw new ApiBusinessError(
        400,
        'Please enter a valid Philippine mobile number (e.g., 0917 123 4567).'
      );
    }

    const availability = await checkRegistrationAvailability(emailLower, canonicalMobile, uid);
    if (availability.emailTaken) {
      throw new ApiBusinessError(
        409,
        'This email address is already registered. Please sign in instead.'
      );
    }
    if (availability.mobileTaken) {
      throw new ApiBusinessError(
        409,
        'This mobile number is already registered to another customer account.'
      );
    }

    const [row] = await sqlDb
      .insert(users)
      .values({
        uid,
        email: emailLower,
        displayName: cleanName,
        photoUrl: '',
        mobileNumber: canonicalMobile,
        defaultAddressId: '',
        isAdmin: false,
      })
      .onConflictDoUpdate({
        target: users.uid,
        set: {
          email: emailLower,
          displayName: cleanName,
          mobileNumber: canonicalMobile,
          updatedAt: new Date(),
        },
      })
      .returning();

    return row;
  } catch (error) {
    wrapDbError('registerOrUpdateCustomerProfile', error);
  }
}

export async function updateUserContact(
  uid: string,
  displayName: string,
  mobileNumber: string
) {
  try {
    const cleanName = clampStr(displayName, 100);
    const rawMobile = clampStr(mobileNumber, 20);
    if (cleanName.length < 2) {
      throw new ApiBusinessError(400, 'Full name must be at least 2 characters.');
    }

    let finalMobile = '';
    if (rawMobile.length > 0) {
      const canonical = normalizeMobileCanonical(rawMobile);
      if (!canonical) {
        throw new ApiBusinessError(
          400,
          'Please enter a valid Philippine mobile number (e.g., 0917 123 4567).'
        );
      }
      const availability = await checkRegistrationAvailability('', canonical, uid);
      if (availability.mobileTaken) {
        throw new ApiBusinessError(
          409,
          'This mobile number is already registered to another account.'
        );
      }
      finalMobile = canonical;
    }

    const [updated] = await sqlDb
      .update(users)
      .set({
        displayName: cleanName,
        mobileNumber: finalMobile,
        updatedAt: new Date(),
      })
      .where(eq(users.uid, uid))
      .returning();
    return updated;
  } catch (error) {
    wrapDbError('updateUserContact', error);
  }
}

export async function isAdminAccount(uid: string, email: string): Promise<boolean> {
  const emailLower = (email || '').trim().toLowerCase();
  if (!emailLower) {
    return false;
  }
  if (emailLower === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase()) {
    return true;
  }
  try {
    const [u] = await sqlDb
      .select({ isAdmin: users.isAdmin })
      .from(users)
      .where(eq(users.uid, uid))
      .limit(1);
    return Boolean(u?.isAdmin);
  } catch (error) {
    wrapDbError('isAdminAccount', error);
  }
}

export async function getRiderByEmailAndLinkUid(email: string, uid: string) {
  const emailLower = (email || '').trim().toLowerCase();
  if (!emailLower) {
    return null;
  }
  try {
    const riderId = emailToId(emailLower);
    const [rider] = await sqlDb
      .select()
      .from(riders)
      .where(eq(riders.id, riderId))
      .limit(1);

    if (!rider) return null;

    if (rider.isActive && rider.uid !== uid) {
      const [linked] = await sqlDb
        .update(riders)
        .set({ uid, updatedAt: new Date() })
        .where(eq(riders.id, riderId))
        .returning();
      return linked || rider;
    }
    return rider;
  } catch (error) {
    wrapDbError('getRiderByEmailAndLinkUid', error);
  }
}

// === Menu Items ===

export async function listMenuItems() {
  try {
    return await sqlDb
      .select()
      .from(menuItems)
      .orderBy(asc(menuItems.sortOrder), asc(menuItems.name));
  } catch (error) {
    wrapDbError('listMenuItems', error);
  }
}

export async function upsertMenuItem(input: {
  id?: string;
  name: string;
  category: string;
  description: string;
  price: number;
  servingSize: string;
  imageUrl: string;
  isAvailable: boolean;
  isFeatured: boolean;
  sortOrder: number;
  customizationEnabled?: boolean;
  customizationGroups?: ProductCustomizationGroup[];
}) {
  try {
    const name = clampStr(input.name, 100);
    const category = clampStr(input.category, 40);
    const description = clampStr(input.description, 300);
    const servingSize = clampStr(input.servingSize || 'Good for 1', 60);
    const imageUrl = clampStr(input.imageUrl || '', 500);
    const price = Number(input.price);
    const sortOrder = Math.max(0, Math.min(10000, Math.floor(Number(input.sortOrder || 10))));
    const customizationEnabled = Boolean(input.customizationEnabled);
    const customizationGroups = normalizeCustomizationGroups(input.customizationGroups);

    if (name.length < 2 || description.length < 4 || category.length < 2) {
      throw new ApiBusinessError(400, 'Please provide valid dish name, category, and description.');
    }
    if (!Number.isFinite(price) || price <= 0 || price > 100000) {
      throw new ApiBusinessError(400, 'Price must be a valid positive amount.');
    }

    const id = input.id ? clampStr(input.id, 128) : generateId('dish');
    const [row] = await sqlDb
      .insert(menuItems)
      .values({
        id,
        name,
        category,
        description,
        price: Number(price.toFixed(2)),
        servingSize,
        imageUrl,
        isAvailable: Boolean(input.isAvailable),
        isFeatured: Boolean(input.isFeatured),
        sortOrder,
        customizationEnabled,
        customizationGroups,
      })
      .onConflictDoUpdate({
        target: menuItems.id,
        set: {
          name,
          category,
          description,
          price: Number(price.toFixed(2)),
          servingSize,
          imageUrl,
          isAvailable: Boolean(input.isAvailable),
          isFeatured: Boolean(input.isFeatured),
          sortOrder,
          customizationEnabled,
          customizationGroups,
          updatedAt: new Date(),
        },
      })
      .returning();

    invalidateSharedMenuItemsCache();
    return row;
  } catch (error) {
    wrapDbError('upsertMenuItem', error);
  }
}

export async function seedMenuItems(
  items: Array<{
    id: string;
    name: string;
    category: string;
    description: string;
    price: number;
    servingSize: string;
    imageUrl: string;
    isAvailable: boolean;
    isFeatured: boolean;
    sortOrder: number;
    customizationEnabled?: boolean;
    customizationGroups?: ProductCustomizationGroup[];
  }>
) {
  try {
    return await sqlDb.transaction(async (tx) => {
      const inserted = [];
      for (const item of items) {
        const [row] = await tx
          .insert(menuItems)
          .values({
            ...item,
            price: Number(item.price.toFixed(2)),
            customizationEnabled: Boolean(item.customizationEnabled),
            customizationGroups: normalizeCustomizationGroups(item.customizationGroups),
          })
          .onConflictDoNothing({ target: menuItems.id })
          .returning();
        if (row) inserted.push(row);
      }
      return inserted;
    });
  } catch (error) {
    wrapDbError('seedMenuItems', error);
  }
}

export async function deleteMenuItemById(id: string) {
  try {
    await sqlDb.delete(menuItems).where(eq(menuItems.id, id));
    invalidateSharedMenuItemsCache();
  } catch (error) {
    wrapDbError('deleteMenuItemById', error);
  }
}

// === Delivery Areas (Exclusive: General Emilio Aguinaldo / Bailen, Cavite — 14 Barangays) ===

async function ensureBailenDeliveryAreas() {
  const existingRows = await sqlDb.select().from(deliveryAreas);
  const byCanonicalBarangay = new Map<string, typeof deliveryAreas.$inferSelect>();

  for (const row of existingRows) {
    const canonical = normalizeBailenBarangay(row.barangay);
    if (!canonical) continue;
    // Prefer an existing row with feeConfigured or active status if duplicates ever exist
    const current = byCanonicalBarangay.get(canonical);
    if (!current || (!current.feeConfigured && row.feeConfigured) || (!current.isActive && row.isActive)) {
      byCanonicalBarangay.set(canonical, row);
    }
  }

  for (const barangay of BAILEN_BARANGAYS) {
    const existing = byCanonicalBarangay.get(barangay);
    if (!existing) {
      const id = getBailenAreaId(barangay);
      const [inserted] = await sqlDb
        .insert(deliveryAreas)
        .values({
          id,
          province: BAILEN_PROVINCE,
          city: BAILEN_MUNICIPALITY,
          barangay,
          deliveryFee: 0,
          feeConfigured: false,
          minOrderAmount: 0,
          estimatedTime: '30–45 mins',
          isActive: false,
        })
        .onConflictDoNothing()
        .returning();
      if (inserted) {
        byCanonicalBarangay.set(barangay, inserted);
      }
    } else if (
      existing.province !== BAILEN_PROVINCE ||
      existing.city !== BAILEN_MUNICIPALITY ||
      existing.barangay !== barangay
    ) {
      // Canonicalize spelling (e.g., Castanos Cerca -> Castaños Cerca) while preserving ID & fee
      const [updated] = await sqlDb
        .update(deliveryAreas)
        .set({
          province: BAILEN_PROVINCE,
          city: BAILEN_MUNICIPALITY,
          barangay,
          updatedAt: new Date(),
        })
        .where(eq(deliveryAreas.id, existing.id))
        .returning();
      if (updated) {
        byCanonicalBarangay.set(barangay, updated);
      }
    }
  }

  // Re-fetch to guarantee consistent list if concurrent requests inserted simultaneously
  const freshRows = await sqlDb.select().from(deliveryAreas);
  const finalByBarangay = new Map<string, typeof deliveryAreas.$inferSelect>();
  for (const row of freshRows) {
    const canonical = normalizeBailenBarangay(row.barangay);
    if (!canonical) continue;
    const prev = finalByBarangay.get(canonical);
    if (!prev || (!prev.feeConfigured && row.feeConfigured) || (!prev.isActive && row.isActive)) {
      finalByBarangay.set(canonical, row);
    }
  }

  return Array.from(finalByBarangay.values())
    .sort((a, b) => getBailenBarangaySortIndex(a.barangay) - getBailenBarangaySortIndex(b.barangay))
    .map((row) => {
      const canonical = normalizeBailenBarangay(row.barangay) || row.barangay;
      const barangayId = getBailenAreaId(canonical as (typeof BAILEN_BARANGAYS)[number]);
      return {
        ...row,
        barangay: canonical,
        barangayId,
        barangayName: canonical,
        municipality: BAILEN_MUNICIPALITY,
      };
    });
}

export async function listDeliveryAreas() {
  try {
    const [sqlAreas, sharedMap] = await Promise.all([
      ensureBailenDeliveryAreas(),
      fetchAllSharedDeliveryAreas(),
    ]);

    if (sharedMap.size === 0) {
      return sqlAreas;
    }

    const syncedAreas = await Promise.all(
      sqlAreas.map(async (row) => {
        const shared = sharedMap.get(row.barangayId);
        if (!shared) return row;

        const differs =
          row.isActive !== shared.isActive ||
          row.feeConfigured !== shared.feeConfigured ||
          Number(row.deliveryFee) !== Number(shared.deliveryFee) ||
          Number(row.minOrderAmount) !== Number(shared.minOrderAmount) ||
          row.estimatedTime !== shared.estimatedTime ||
          row.barangay !== shared.barangayName;

        if (differs) {
          try {
            await sqlDb
              .update(deliveryAreas)
              .set({
                province: BAILEN_PROVINCE,
                city: BAILEN_MUNICIPALITY,
                barangay: shared.barangayName,
                deliveryFee: shared.deliveryFee,
                feeConfigured: shared.feeConfigured,
                minOrderAmount: shared.minOrderAmount,
                estimatedTime: shared.estimatedTime,
                isActive: shared.isActive,
                updatedAt: new Date(),
              })
              .where(eq(deliveryAreas.id, row.id));
          } catch (syncErr) {
            console.warn(`Mirror Firestore -> SQL delivery area (${row.barangayId}) skipped:`, syncErr);
          }
        }

        return {
          ...row,
          province: BAILEN_PROVINCE,
          city: BAILEN_MUNICIPALITY,
          municipality: BAILEN_MUNICIPALITY,
          barangay: shared.barangayName,
          barangayName: shared.barangayName,
          barangayId: shared.barangayId,
          deliveryFee: shared.deliveryFee,
          feeConfigured: shared.feeConfigured,
          minOrderAmount: shared.minOrderAmount,
          estimatedTime: shared.estimatedTime,
          isActive: shared.isActive,
        };
      })
    );

    return syncedAreas;
  } catch (error) {
    wrapDbError('listDeliveryAreas', error);
  }
}

export async function upsertDeliveryArea(input: {
  id?: string;
  province?: string;
  city?: string;
  barangay: string;
  deliveryFee: number;
  feeConfigured?: boolean;
  minOrderAmount?: number;
  estimatedTime?: string;
  isActive: boolean;
}) {
  try {
    const canonicalBarangay = normalizeBailenBarangay(input.barangay);
    if (!canonicalBarangay) {
      throw new ApiBusinessError(400, OUTSIDE_SERVICE_AREA_MESSAGE);
    }
    if (
      (input.province && input.province.trim() && !isApprovedBailenLocation(input.province, BAILEN_MUNICIPALITY, canonicalBarangay)) ||
      (input.city && input.city.trim() && !isApprovedBailenLocation(BAILEN_PROVINCE, input.city, canonicalBarangay))
    ) {
      throw new ApiBusinessError(400, OUTSIDE_SERVICE_AREA_MESSAGE);
    }

    const estimatedTime = clampStr(input.estimatedTime || '30–45 mins', 60) || '30–45 mins';
    // Legacy flat fee columns are kept solely for historical SQL schema FK compatibility.
    // All active delivery fees are calculated strictly by actual road distance in km.
    const rawFee = Number(input.deliveryFee ?? 0);
    const deliveryFee = Number.isFinite(rawFee) && rawFee >= 0 && rawFee <= 10000 ? rawFee : 0;
    const rawMin = Number(input.minOrderAmount ?? 0);
    const minOrderAmount = Number.isFinite(rawMin) && rawMin >= 0 && rawMin <= 50000 ? rawMin : 0;
    const feeConfigured = true;
    const isActive = Boolean(input.isActive);

    const allBailen = await ensureBailenDeliveryAreas();
    const matchedExisting =
      allBailen.find((a) => normalizeBailenBarangay(a.barangay) === canonicalBarangay) || null;
    const targetId = matchedExisting?.id || (input.id ? clampStr(input.id, 128) : getBailenAreaId(canonicalBarangay));

    const [row] = await sqlDb
      .insert(deliveryAreas)
      .values({
        id: targetId,
        province: BAILEN_PROVINCE,
        city: BAILEN_MUNICIPALITY,
        barangay: canonicalBarangay,
        deliveryFee: Number(deliveryFee.toFixed(2)),
        feeConfigured,
        minOrderAmount: Number(minOrderAmount.toFixed(2)),
        estimatedTime,
        isActive,
      })
      .onConflictDoUpdate({
        target: deliveryAreas.id,
        set: {
          province: BAILEN_PROVINCE,
          city: BAILEN_MUNICIPALITY,
          barangay: canonicalBarangay,
          deliveryFee: Number(deliveryFee.toFixed(2)),
          feeConfigured,
          minOrderAmount: Number(minOrderAmount.toFixed(2)),
          estimatedTime,
          isActive,
          updatedAt: new Date(),
        },
      })
      .returning();

    invalidateSharedDeliveryAreasCache();
    return {
      ...row,
      barangayId: getBailenAreaId(canonicalBarangay),
      barangayName: canonicalBarangay,
      municipality: BAILEN_MUNICIPALITY,
    };
  } catch (error) {
    wrapDbError('upsertDeliveryArea', error);
  }
}

export async function deleteDeliveryAreaById(id: string) {
  try {
    // Official Bailen barangays are never deleted; they are set temporarily unavailable
    const [disabled] = await sqlDb
      .update(deliveryAreas)
      .set({ isActive: false, updatedAt: new Date() })
      .where(eq(deliveryAreas.id, id))
      .returning();
    invalidateSharedDeliveryAreasCache();
    return { softDisabled: true, area: disabled };
  } catch (error) {
    wrapDbError('deleteDeliveryAreaById', error);
  }
}

// === Customer Saved Addresses ===

function parseCoordinate(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null;
  const num = Number(value);
  if (!Number.isFinite(num) || num < min || num > max) {
    return null;
  }
  return Number(num.toFixed(6));
}

export async function listUserAddresses(userId: string) {
  try {
    return await sqlDb
      .select()
      .from(deliveryAddresses)
      .where(eq(deliveryAddresses.userId, userId))
      .orderBy(desc(deliveryAddresses.updatedAt));
  } catch (error) {
    wrapDbError('listUserAddresses', error);
  }
}

export async function upsertUserAddress(
  userId: string,
  input: {
    id?: string;
    label: string;
    fullName: string;
    mobileNumber: string;
    province: string;
    city: string;
    barangay: string;
    streetAddress: string;
    houseNumber?: string;
    landmark: string;
    instructions: string;
    latitude?: number | null;
    longitude?: number | null;
    mapAddress?: string;
    locationConfirmed?: boolean;
    isDefault?: boolean;
  }
) {
  try {
    // Strict server-side Bailen, Cavite 14-barangay enforcement
    const approvedLocation = isApprovedBailenLocation(
      input.province,
      input.city,
      input.barangay
    );
    if (!approvedLocation) {
      throw new ApiBusinessError(400, OUTSIDE_SERVICE_AREA_MESSAGE);
    }

    const lat = parseCoordinate(input.latitude, -90, 90);
    const lng = parseCoordinate(input.longitude, -180, 180);
    const hasCoords = lat !== null && lng !== null;
    if ((input.latitude != null || input.longitude != null) && !hasCoords) {
      throw new ApiBusinessError(400, 'Selected map coordinates are invalid. Please re-pin your location.');
    }
    if (hasCoords && !isPointInBailenPolygon(lat, lng)) {
      throw new ApiBusinessError(400, OUTSIDE_SERVICE_AREA_MESSAGE);
    }

    const locationConfirmed = Boolean(input.locationConfirmed && hasCoords);
    const mapAddress = clampStr(input.mapAddress || '', 240);

    const cleaned = {
      label: clampStr(input.label || 'Home', 40),
      fullName: clampStr(input.fullName, 100),
      mobileNumber: clampStr(input.mobileNumber, 20),
      province: approvedLocation.province,
      city: approvedLocation.city,
      barangay: approvedLocation.barangay,
      streetAddress: clampStr(input.streetAddress, 160),
      houseNumber: clampStr(input.houseNumber || '', 60),
      landmark: clampStr(input.landmark, 140),
      instructions: clampStr(input.instructions || '', 240),
      latitude: hasCoords ? lat : null,
      longitude: hasCoords ? lng : null,
      mapAddress: hasCoords ? mapAddress : '',
      locationConfirmed,
      locationUpdatedAt: hasCoords ? new Date() : null,
    };

    if (
      cleaned.fullName.length < 2 ||
      cleaned.mobileNumber.length < 7 ||
      cleaned.streetAddress.length < 2 ||
      cleaned.houseNumber.length < 1 ||
      cleaned.landmark.length < 2
    ) {
      throw new ApiBusinessError(
        400,
        'Please complete Full Name, Mobile Number, Barangay, Street / Sitio / Purok, House Number, and Landmark.'
      );
    }

    if (input.id) {
      const [existing] = await sqlDb
        .select()
        .from(deliveryAddresses)
        .where(
          and(eq(deliveryAddresses.id, input.id), eq(deliveryAddresses.userId, userId))
        )
        .limit(1);

      if (!existing) {
        throw new ApiBusinessError(404, 'Saved address not found.');
      }

      const [updated] = await sqlDb
        .update(deliveryAddresses)
        .set({
          ...cleaned,
          locationUpdatedAt: hasCoords
            ? new Date()
            : existing.locationUpdatedAt ?? null,
          isDefault: input.isDefault ?? existing.isDefault,
          updatedAt: new Date(),
        })
        .where(
          and(eq(deliveryAddresses.id, input.id), eq(deliveryAddresses.userId, userId))
        )
        .returning();
      return updated;
    }

    const existingCount = await sqlDb
      .select({ id: deliveryAddresses.id })
      .from(deliveryAddresses)
      .where(eq(deliveryAddresses.userId, userId));

    const id = generateId('addr');
    const [created] = await sqlDb
      .insert(deliveryAddresses)
      .values({
        id,
        userId,
        ...cleaned,
        isDefault: input.isDefault ?? existingCount.length === 0,
      })
      .returning();
    return created;
  } catch (error) {
    wrapDbError('upsertUserAddress', error);
  }
}

export async function deleteUserAddress(userId: string, addressId: string) {
  try {
    await sqlDb
      .delete(deliveryAddresses)
      .where(
        and(eq(deliveryAddresses.id, addressId), eq(deliveryAddresses.userId, userId))
      );
  } catch (error) {
    wrapDbError('deleteUserAddress', error);
  }
}

// === Riders ===

export async function listRiders() {
  try {
    return await sqlDb.select().from(riders).orderBy(asc(riders.fullName));
  } catch (error) {
    wrapDbError('listRiders', error);
  }
}

export async function upsertRider(input: {
  id?: string;
  fullName: string;
  email: string;
  phone: string;
  vehicleType: string;
  plateNumber: string;
  isActive: boolean;
  isAvailable: boolean;
}) {
  try {
    const emailClean = clampStr(input.email, 160).toLowerCase();
    const fullName = clampStr(input.fullName, 100);
    const phone = clampStr(input.phone, 20);
    const vehicleType = clampStr(input.vehicleType || 'Motorcycle', 40);
    const plateNumber = clampStr(input.plateNumber || 'N/A', 30);

    if (fullName.length < 2 || !emailClean.includes('@') || phone.length < 7) {
      throw new ApiBusinessError(400, 'Rider full name, valid email, and phone are required.');
    }

    const riderId = input.id ? clampStr(input.id, 128) : emailToId(emailClean);

    const [row] = await sqlDb
      .insert(riders)
      .values({
        id: riderId,
        fullName,
        email: emailClean,
        phone,
        vehicleType,
        plateNumber,
        isActive: Boolean(input.isActive),
        isAvailable: Boolean(input.isAvailable),
        uid: '',
      })
      .onConflictDoUpdate({
        target: riders.id,
        set: {
          fullName,
          phone,
          vehicleType,
          plateNumber,
          isActive: Boolean(input.isActive),
          isAvailable: Boolean(input.isAvailable),
          updatedAt: new Date(),
        },
      })
      .returning();

    return row;
  } catch (error) {
    wrapDbError('upsertRider', error);
  }
}

export async function updateRiderAvailability(riderId: string, isAvailable: boolean) {
  try {
    const [row] = await sqlDb
      .update(riders)
      .set({ isAvailable: Boolean(isAvailable), updatedAt: new Date() })
      .where(and(eq(riders.id, riderId), eq(riders.isActive, true)))
      .returning();
    if (!row) {
      throw new ApiBusinessError(403, 'Active rider account required.');
    }
    return row;
  } catch (error) {
    wrapDbError('updateRiderAvailability', error);
  }
}

// === Orders Hydration Helper ===

async function hydrateOrders(orderRows: Array<typeof orders.$inferSelect>) {
  if (orderRows.length === 0) return [];
  const ids = orderRows.map((o) => o.id);

  const [itemRows, historyRows] = await Promise.all([
    sqlDb.select().from(orderItems).where(inArray(orderItems.orderId, ids)),
    sqlDb
      .select()
      .from(orderStatusHistory)
      .where(inArray(orderStatusHistory.orderId, ids))
      .orderBy(asc(orderStatusHistory.timestampMs), asc(orderStatusHistory.id)),
  ]);

  const itemsMap = new Map<string, typeof itemRows>();
  for (const it of itemRows) {
    const list = itemsMap.get(it.orderId) || [];
    list.push(it);
    itemsMap.set(it.orderId, list);
  }

  const historyMap = new Map<string, typeof historyRows>();
  for (const h of historyRows) {
    const list = historyMap.get(h.orderId) || [];
    list.push(h);
    historyMap.set(h.orderId, list);
  }

  return orderRows.map((o) => {
    const history = (historyMap.get(o.id) || []).map((h) => ({
      status: h.status,
      note: h.note,
      timestampMs: h.timestampMs,
      actorRole: h.actorRole,
    }));
    const findStageMs = (statuses: string[]) =>
      history.find((h) => statuses.includes(h.status))?.timestampMs ?? null;
    const canonicalBarangay =
      normalizeBailenBarangay(o.deliveryAddress?.barangay || '') ||
      o.deliveryAddress?.barangay ||
      '';

    const addrLat =
      typeof o.deliveryAddress?.latitude === 'number' && Number.isFinite(o.deliveryAddress.latitude)
        ? o.deliveryAddress.latitude
        : null;
    const addrLng =
      typeof o.deliveryAddress?.longitude === 'number' && Number.isFinite(o.deliveryAddress.longitude)
        ? o.deliveryAddress.longitude
        : null;

    return {
      ...o,
      orderId: o.id,
      customerName: o.deliveryAddress?.fullName || 'Customer',
      customerPhone: o.deliveryAddress?.mobileNumber || '',
      barangay: canonicalBarangay,
      latitude: addrLat,
      longitude: addrLng,
      mapAddress: o.deliveryAddress?.mapAddress || '',
      locationConfirmed: Boolean(o.deliveryAddress?.locationConfirmed && addrLat !== null && addrLng !== null),
      locationUpdatedAt: o.deliveryAddress?.locationUpdatedAt || null,
      orderStatus: o.status,
      assignedRiderId: o.riderId || '',
      confirmedAt: findStageMs(['confirmed']),
      preparingAt: findStageMs(['preparing']),
      readyForDeliveryAt: findStageMs(['ready_for_delivery', 'rider_assigned']),
      pickedUpAt: findStageMs(['out_for_delivery']),
      deliveredAt: findStageMs(['delivered']),
      cancelledAt: findStageMs(['cancelled']),
      items: (itemsMap.get(o.id) || []).map((i) => {
        const snap = i.customizationSnapshot;
        const normalized = normalizeOrderLineItem({
          menuItemId: i.menuItemId,
          productId: i.menuItemId,
          name: i.name,
          productName: i.name,
          basePrice: i.basePrice ?? i.unitPrice,
          unitPrice: i.unitPrice,
          customizedUnitPrice: snap?.customizedUnitPrice ?? i.unitPrice,
          addOnTotal: snap?.addOnTotal ?? 0,
          selectedOptions: snap?.selectedOptions ?? [],
          addOns: snap?.addOns ?? [],
          addOnPrices: snap?.addOnPrices ?? {},
          specialInstructions: snap?.specialInstructions,
          quantity: i.quantity,
          lineTotal: i.lineTotal,
        });
        return (
          normalized ?? {
            menuItemId: i.menuItemId,
            productId: i.menuItemId,
            name: i.name,
            productName: i.name,
            basePrice: i.basePrice ?? i.unitPrice,
            unitPrice: i.unitPrice,
            customizedUnitPrice: i.unitPrice,
            addOnTotal: 0,
            selectedOptions: [],
            addOns: [],
            addOnPrices: {},
            quantity: i.quantity,
            lineTotal: i.lineTotal,
          }
        );
      }),
      statusHistory: history,
    };
  });
}

export async function listOrdersForCustomer(customerId: string) {
  try {
    const rows = await sqlDb
      .select()
      .from(orders)
      .where(eq(orders.customerId, customerId))
      .orderBy(desc(orders.createdAt));
    return await hydrateOrders(rows);
  } catch (error) {
    wrapDbError('listOrdersForCustomer', error);
  }
}

export async function listOrdersForRider(riderId: string) {
  try {
    const rows = await sqlDb
      .select()
      .from(orders)
      .where(eq(orders.riderId, riderId))
      .orderBy(desc(orders.createdAt));
    return await hydrateOrders(rows);
  } catch (error) {
    wrapDbError('listOrdersForRider', error);
  }
}

export async function listAllOrders() {
  try {
    const rows = await sqlDb.select().from(orders).orderBy(desc(orders.createdAt));
    return await hydrateOrders(rows);
  } catch (error) {
    wrapDbError('listAllOrders', error);
  }
}

// === Server-Validated Delivery-Only COD-Only Order Creation ===

export async function createServerValidatedOrder(params: {
  customerId: string;
  customerEmail: string;
  idempotencyKey: string;
  addressId: string;
  items: Array<{
    menuItemId: string;
    quantity: number;
    selectedOptions?: SelectedCustomizationInput[];
    specialInstructions?: string;
  }>;
}) {
  try {
    const idempotencyKey = clampStr(params.idempotencyKey, 128);
    if (!idempotencyKey || !/^[a-zA-Z0-9_-]+$/.test(idempotencyKey)) {
      throw new ApiBusinessError(400, 'Invalid checkout session token.');
    }

    // Duplicate order prevention via idempotency key
    const [duplicate] = await sqlDb
      .select()
      .from(orders)
      .where(eq(orders.idempotencyKey, idempotencyKey))
      .limit(1);
    if (duplicate) {
      if (duplicate.customerId !== params.customerId) {
        throw new ApiBusinessError(409, 'Order submission conflict.');
      }
      const [hydrated] = await hydrateOrders([duplicate]);
      return hydrated;
    }

    if (
      !Array.isArray(params.items) ||
      params.items.length < 1 ||
      params.items.length > FIELD_LIMITS.maxDistinctCartItems
    ) {
      throw new ApiBusinessError(
        400,
        `Orders must contain between 1 and ${FIELD_LIMITS.maxDistinctCartItems} items.`
      );
    }

    // Fetch customer's owned delivery address
    const [addr] = await sqlDb
      .select()
      .from(deliveryAddresses)
      .where(
        and(
          eq(deliveryAddresses.id, params.addressId),
          eq(deliveryAddresses.userId, params.customerId)
        )
      )
      .limit(1);
    if (!addr) {
      throw new ApiBusinessError(400, 'Please select a valid saved delivery address.');
    }

    const pinLat = parseCoordinate(addr.latitude, -90, 90);
    const pinLng = parseCoordinate(addr.longitude, -180, 180);
    if (pinLat === null || pinLng === null || !addr.locationConfirmed) {
      throw new ApiBusinessError(
        400,
        'Please pin and confirm your delivery location on the map before placing your order.'
      );
    }

    // Strict server-side Bailen, Cavite 14-barangay allowlist validation
    const approvedLocation = isApprovedBailenLocation(
      addr.province,
      addr.city,
      addr.barangay
    );
    if (!approvedLocation) {
      throw new ApiBusinessError(400, OUTSIDE_SERVICE_AREA_MESSAGE);
    }

    // Validate actual customer GPS pin strictly against the 90-point Bailen boundary polygon
    if (!isPointInBailenPolygon(pinLat, pinLng)) {
      throw new ApiBusinessError(400, OUTSIDE_SERVICE_AREA_MESSAGE);
    }

    // Coverage check: 14 official barangays (active/inactive toggle ONLY — NO flat barangay fees)
    const [bailenAreas, sharedArea] = await Promise.all([
      ensureBailenDeliveryAreas(),
      fetchSharedDeliveryAreaById(approvedLocation.barangayId),
    ]);

    const sqlMatchedArea =
      bailenAreas.find(
        (area) =>
          area.barangayId === approvedLocation.barangayId ||
          normalizeBailenBarangay(area.barangay) === approvedLocation.barangay
      ) || null;

    let matchedArea = sqlMatchedArea;
    if (sharedArea && sqlMatchedArea) {
      if (
        sqlMatchedArea.isActive !== sharedArea.isActive ||
        sqlMatchedArea.estimatedTime !== sharedArea.estimatedTime
      ) {
        try {
          await sqlDb
            .update(deliveryAreas)
            .set({
              province: BAILEN_PROVINCE,
              city: BAILEN_MUNICIPALITY,
              barangay: sharedArea.barangayName,
              estimatedTime: sharedArea.estimatedTime,
              isActive: sharedArea.isActive,
              updatedAt: new Date(),
            })
            .where(eq(deliveryAreas.id, sqlMatchedArea.id));
        } catch (syncErr) {
          console.warn('Order validation Firestore -> SQL area mirror skipped:', syncErr);
        }
      }

      matchedArea = {
        ...sqlMatchedArea,
        barangay: sharedArea.barangayName,
        barangayName: sharedArea.barangayName,
        barangayId: sharedArea.barangayId,
        estimatedTime: sharedArea.estimatedTime,
        isActive: sharedArea.isActive,
      };
    }

    if (!matchedArea || !matchedArea.isActive) {
      throw new ApiBusinessError(
        400,
        `Brgy. ${approvedLocation.barangay}, ${BAILEN_MUNICIPALITY} is Currently Not Available for delivery. Please choose another available barangay.`
      );
    }

    // Authoritative road-distance delivery fee calculation (ONLY active pricing system)
    let deliveryQuote;
    try {
      deliveryQuote = await calculateAuthoritativeDeliveryQuote({
        storeId: 'buhkari_house',
        customerLat: pinLat,
        customerLng: pinLng,
        barangay: approvedLocation.barangay,
      });
    } catch (pricingErr) {
      if (pricingErr instanceof DeliveryPricingError) {
        throw new ApiBusinessError(pricingErr.status, pricingErr.message);
      }
      throw pricingErr;
    }
    if (!deliveryQuote.allowed) {
      throw new ApiBusinessError(
        400,
        deliveryQuote.reason || OUTSIDE_SERVICE_AREA_MESSAGE
      );
    }

    // Validate requested item identifiers and quantities (preserving distinct customized lines)
    const normalizedRequestedLines: Array<{
      menuItemId: string;
      quantity: number;
      selectedOptions: SelectedCustomizationInput[];
      specialInstructions: string;
    }> = [];
    const uniqueMenuIdSet = new Set<string>();

    for (const entry of params.items) {
      const id = clampStr(entry?.menuItemId, 128);
      const qty = Math.floor(Number(entry?.quantity));
      if (!id || !Number.isInteger(qty) || qty < 1 || qty > FIELD_LIMITS.maxItemQty) {
        throw new ApiBusinessError(
          400,
          `Each menu item must have a valid quantity (1–${FIELD_LIMITS.maxItemQty}).`
        );
      }
      const selectedOptions = Array.isArray(entry?.selectedOptions)
        ? entry.selectedOptions
            .filter((opt) => opt && typeof opt === 'object')
            .map((opt) => ({
              groupId: clampStr(opt.groupId, 80),
              optionId: clampStr(opt.optionId, 80),
              ...(opt.quantity !== undefined
                ? { quantity: Math.floor(Number(opt.quantity)) }
                : {}),
            }))
        : [];
      const specialInstructions = clampStr(
        entry?.specialInstructions || '',
        FIELD_LIMITS.itemSpecialInstructions
      );

      uniqueMenuIdSet.add(id);
      normalizedRequestedLines.push({
        menuItemId: id,
        quantity: qty,
        selectedOptions,
        specialInstructions,
      });
    }

    const menuIds = Array.from(uniqueMenuIdSet);
    const [dbMenuRows, sharedMenuMap] = await Promise.all([
      sqlDb.select().from(menuItems).where(inArray(menuItems.id, menuIds)),
      fetchSharedMenuItemsByIds(menuIds),
    ]);

    const sqlMenuById = new Map(dbMenuRows.map((m) => [m.id, m]));
    const resolvedMenuById = new Map<
      string,
      {
        id: string;
        name: string;
        price: number;
        isAvailable: boolean;
        customizationEnabled: boolean;
        customizationGroups: ProductCustomizationGroup[];
      }
    >();

    for (const id of menuIds) {
      const sharedItem = sharedMenuMap.get(id);
      const sqlItem = sqlMenuById.get(id);

      if (sharedItem) {
        const sharedGroupsJson = JSON.stringify(sharedItem.customizationGroups || []);
        const sqlGroupsJson = JSON.stringify(sqlItem?.customizationGroups || []);
        // Mirror authoritative Firestore menu + customization settings into local Cloud SQL
        if (
          !sqlItem ||
          Number(sqlItem.price) !== sharedItem.price ||
          sqlItem.isAvailable !== sharedItem.isAvailable ||
          sqlItem.name !== sharedItem.name ||
          Boolean(sqlItem.customizationEnabled) !== Boolean(sharedItem.customizationEnabled) ||
          sqlGroupsJson !== sharedGroupsJson
        ) {
          try {
            await sqlDb
              .insert(menuItems)
              .values({
                id: sharedItem.id,
                name: sharedItem.name,
                category: sharedItem.category,
                description: sharedItem.description,
                price: sharedItem.price,
                servingSize: sharedItem.servingSize,
                imageUrl: sharedItem.imageUrl,
                isAvailable: sharedItem.isAvailable,
                isFeatured: sharedItem.isFeatured,
                sortOrder: sharedItem.sortOrder,
                customizationEnabled: sharedItem.customizationEnabled,
                customizationGroups: sharedItem.customizationGroups,
              })
              .onConflictDoUpdate({
                target: menuItems.id,
                set: {
                  name: sharedItem.name,
                  category: sharedItem.category,
                  description: sharedItem.description,
                  price: sharedItem.price,
                  servingSize: sharedItem.servingSize,
                  imageUrl: sharedItem.imageUrl,
                  isAvailable: sharedItem.isAvailable,
                  isFeatured: sharedItem.isFeatured,
                  sortOrder: sharedItem.sortOrder,
                  customizationEnabled: sharedItem.customizationEnabled,
                  customizationGroups: sharedItem.customizationGroups,
                  updatedAt: new Date(),
                },
              });
          } catch (syncErr) {
            console.warn(`Order validation Firestore -> SQL menu mirror (${id}) skipped:`, syncErr);
          }
        }
        resolvedMenuById.set(sharedItem.id, {
          id: sharedItem.id,
          name: sharedItem.name,
          price: sharedItem.price,
          isAvailable: sharedItem.isAvailable,
          customizationEnabled: sharedItem.customizationEnabled,
          customizationGroups: sharedItem.customizationGroups,
        });
      } else if (sqlItem) {
        resolvedMenuById.set(sqlItem.id, {
          id: sqlItem.id,
          name: sqlItem.name,
          price: Number(sqlItem.price),
          isAvailable: sqlItem.isAvailable,
          customizationEnabled: Boolean(sqlItem.customizationEnabled),
          customizationGroups: normalizeCustomizationGroups(sqlItem.customizationGroups),
        });
      }
    }

    if (resolvedMenuById.size !== menuIds.length) {
      throw new ApiBusinessError(400, 'One or more menu items are no longer available.');
    }

    // Server-side authoritative validation & add-on pricing (NEVER trusts client-submitted prices)
    // Merge only lines with identical dish + identical customization choices + identical special instructions.
    const mergedBySignature = new Map<string, OrderLineItem>();
    for (const reqLine of normalizedRequestedLines) {
      const authoritativeItem = resolvedMenuById.get(reqLine.menuItemId)!;
      const priced = validateAndPriceCustomizedItem({
        menuItem: authoritativeItem,
        quantity: reqLine.quantity,
        selections: reqLine.selectedOptions,
        specialInstructions: reqLine.specialInstructions,
      });

      if (!priced.valid || !priced.lineItem) {
        throw new ApiBusinessError(
          400,
          priced.firstError || `Invalid customization selection for "${authoritativeItem.name}".`
        );
      }

      const sig = buildCartItemSignature(
        priced.lineItem.menuItemId,
        priced.lineItem.selectedOptions || [],
        priced.lineItem.specialInstructions || ''
      );
      const existingLine = mergedBySignature.get(sig);
      if (existingLine) {
        const combinedQty = Math.min(
          FIELD_LIMITS.maxItemQty,
          existingLine.quantity + priced.lineItem.quantity
        );
        existingLine.quantity = combinedQty;
        existingLine.lineTotal = Number((existingLine.unitPrice * combinedQty).toFixed(2));
      } else {
        mergedBySignature.set(sig, priced.lineItem);
      }
    }

    const validatedLines = Array.from(mergedBySignature.values());

    const subtotal = Number(
      validatedLines.reduce((sum, l) => sum + l.lineTotal, 0).toFixed(2)
    );

    const deliveryFee = Number(deliveryQuote.fee.toFixed(2));
    const totalAmount = Number((subtotal + deliveryFee).toFixed(2));
    const orderNumber = generateOrderNumber();

    const deliveryAddressPayload: StoredDeliveryAddress = {
      fullName: addr.fullName,
      mobileNumber: addr.mobileNumber,
      province: approvedLocation.province,
      city: approvedLocation.city,
      barangay: approvedLocation.barangay,
      streetAddress: addr.streetAddress,
      houseNumber: addr.houseNumber || '',
      landmark: addr.landmark,
      instructions: addr.instructions,
      latitude: pinLat,
      longitude: pinLng,
      mapAddress: clampStr(addr.mapAddress || '', 240),
      locationConfirmed: true,
      locationUpdatedAt: (addr.locationUpdatedAt instanceof Date
        ? addr.locationUpdatedAt
        : new Date()
      ).toISOString(),
    };

    const createdOrder = await sqlDb.transaction(async (tx) => {
      const [inserted] = await tx
        .insert(orders)
        .values({
          id: idempotencyKey,
          orderNumber,
          idempotencyKey,
          customerId: params.customerId,
          customerEmail: params.customerEmail.toLowerCase(),
          deliveryAddress: deliveryAddressPayload,
          deliveryAreaId: matchedArea.id,
          estimatedDeliveryTime: matchedArea.estimatedTime,
          subtotal,
          deliveryFee,
          totalAmount,
          fulfillmentType: 'delivery',
          paymentMethod: 'COD',
          paymentStatus: 'pending_collection',
          status: 'placed',
          riderId: '',
          riderName: '',
          riderPhone: '',
          riderAcknowledged: false,
          cancelReason: '',
          codCollectedAtMs: 0,
          codCollectedBy: '',
        })
        .returning();

      await tx.insert(orderItems).values(
        validatedLines.map((line) => ({
          orderId: inserted.id,
          menuItemId: line.menuItemId,
          name: line.name,
          basePrice: line.basePrice ?? line.unitPrice,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
          lineTotal: line.lineTotal,
          customizationSnapshot: {
            selectedOptions: line.selectedOptions ?? [],
            addOns: line.addOns ?? [],
            addOnPrices: line.addOnPrices ?? {},
            addOnTotal: line.addOnTotal ?? 0,
            customizedUnitPrice: line.customizedUnitPrice ?? line.unitPrice,
            ...(line.specialInstructions
              ? { specialInstructions: line.specialInstructions }
              : {}),
          },
        }))
      );

      await tx.insert(orderStatusHistory).values({
        orderId: inserted.id,
        status: 'placed',
        note: 'Order placed by customer (Cash on Delivery)',
        timestampMs: Date.now(),
        actorRole: 'customer',
      });

      return inserted;
    });

    const [hydrated] = await hydrateOrders([createdOrder]);
    return {
      ...hydrated,
      deliveryDistanceKm: deliveryQuote.distanceKm,
      deliveryDistanceMeters: deliveryQuote.distanceMeters,
      deliveryDurationMinutes: deliveryQuote.durationMinutes,
      deliveryRouteSource: deliveryQuote.routeSource,
      deliveryFeeSource: deliveryQuote.feeSource,
      storeLatitude: deliveryQuote.storeLatitude,
      storeLongitude: deliveryQuote.storeLongitude,
      deliveryFeeBreakdown: deliveryQuote.breakdown,
    };
  } catch (error) {
    wrapDbError('createServerValidatedOrder', error);
  }
}

// === Admin Order Transitions ===

export async function adminUpdateOrder(params: {
  orderId: string;
  adminUid: string;
  action: 'status' | 'assign_rider' | 'cancel' | 'collect_cod';
  status?: string;
  note?: string;
  riderId?: string;
  cancelReason?: string;
}) {
  try {
    const [existing] = await sqlDb
      .select()
      .from(orders)
      .where(eq(orders.id, params.orderId))
      .limit(1);

    if (!existing) {
      throw new ApiBusinessError(404, 'Order not found.');
    }

    const updated = await sqlDb.transaction(async (tx) => {
      if (params.action === 'status') {
        const allowedStatuses = [
          'confirmed',
          'preparing',
          'ready_for_delivery',
          'rider_assigned',
          'out_for_delivery',
          'delivered',
        ];
        if (!params.status || !allowedStatuses.includes(params.status)) {
          throw new ApiBusinessError(400, 'Invalid order status transition.');
        }
        const [row] = await tx
          .update(orders)
          .set({ status: params.status, updatedAt: new Date() })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: params.status,
          note: clampStr(params.note || `Order marked ${params.status}`, 200),
          timestampMs: Date.now(),
          actorRole: 'admin',
        });
        return row;
      }

      if (params.action === 'assign_rider') {
        if (existing.status === 'delivered' || existing.status === 'cancelled') {
          throw new ApiBusinessError(400, 'Cannot assign rider to a completed or cancelled order.');
        }
        if (!params.riderId) {
          throw new ApiBusinessError(400, 'Please select a rider.');
        }
        const [rider] = await tx
          .select()
          .from(riders)
          .where(and(eq(riders.id, params.riderId), eq(riders.isActive, true)))
          .limit(1);
        if (!rider) {
          throw new ApiBusinessError(400, 'Selected rider is inactive or not found.');
        }

        const isReassign = Boolean(existing.riderId && existing.riderId !== rider.id);
        const nextStatus =
          existing.status === 'out_for_delivery' ? 'out_for_delivery' : 'ready_for_delivery';

        const [row] = await tx
          .update(orders)
          .set({
            status: nextStatus,
            riderId: rider.id,
            riderName: rider.fullName,
            riderPhone: rider.phone,
            riderAcknowledged: false,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: nextStatus,
          note: clampStr(
            isReassign
              ? `Order reassigned to rider ${rider.fullName}`
              : `Rider ${rider.fullName} assigned for delivery`,
            200
          ),
          timestampMs: Date.now(),
          actorRole: 'admin',
        });
        return row;
      }

      if (params.action === 'cancel') {
        if (existing.status === 'delivered') {
          throw new ApiBusinessError(400, 'Delivered orders cannot be cancelled.');
        }
        const reason = clampStr(
          params.cancelReason || 'Cancelled by restaurant admin',
          200
        );
        const [row] = await tx
          .update(orders)
          .set({
            status: 'cancelled',
            cancelReason: reason,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: 'cancelled',
          note: clampStr(`Order cancelled: ${reason}`, 200),
          timestampMs: Date.now(),
          actorRole: 'admin',
        });
        return row;
      }

      if (params.action === 'collect_cod') {
        if (existing.status !== 'delivered') {
          throw new ApiBusinessError(400, 'Order must be delivered before marking COD collected.');
        }
        const nowMs = Date.now();
        const [row] = await tx
          .update(orders)
          .set({
            paymentStatus: 'collected',
            codCollectedAtMs: nowMs,
            codCollectedBy: params.adminUid,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: existing.status,
          note: `COD payment (₱${existing.totalAmount.toFixed(2)}) verified and recorded by Admin`,
          timestampMs: nowMs,
          actorRole: 'admin',
        });
        return row;
      }

      throw new ApiBusinessError(400, 'Unsupported admin action.');
    });

    const [hydrated] = await hydrateOrders([updated]);
    return hydrated;
  } catch (error) {
    wrapDbError('adminUpdateOrder', error);
  }
}

export async function customerCancelPendingOrder(params: {
  orderId: string;
  customerId: string;
  cancelReason?: string;
}) {
  try {
    const cleanId = clampStr(params.orderId, 128);
    const reason = clampStr(
      params.cancelReason?.trim() || 'Cancelled by customer before confirmation',
      200
    );

    const updated = await sqlDb.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(orders)
        .where(and(eq(orders.id, cleanId), eq(orders.customerId, params.customerId)))
        .limit(1);

      if (!existing) {
        throw new ApiBusinessError(404, 'Order not found.');
      }

      if (existing.status !== 'placed') {
        throw new ApiBusinessError(
          409,
          existing.status === 'cancelled'
            ? 'This order has already been cancelled.'
            : 'This order has already been confirmed by Bailen Food Hub and can no longer be cancelled.'
        );
      }

      const [row] = await tx
        .update(orders)
        .set({
          status: 'cancelled',
          cancelReason: reason,
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(orders.id, existing.id),
            eq(orders.customerId, params.customerId),
            eq(orders.status, 'placed')
          )
        )
        .returning();

      if (!row) {
        throw new ApiBusinessError(
          409,
          'This order has already been confirmed by Bailen Food Hub and can no longer be cancelled.'
        );
      }

      await tx.insert(orderStatusHistory).values({
        orderId: existing.id,
        status: 'cancelled',
        note: clampStr(`Cancelled by customer: ${reason}`, 200),
        timestampMs: Date.now(),
        actorRole: 'customer',
      });
      return row;
    });

    const [hydrated] = await hydrateOrders([updated]);
    return hydrated;
  } catch (error) {
    wrapDbError('customerCancelPendingOrder', error);
  }
}

// === Rider Sequential Order Transitions ===

export async function riderUpdateOrder(params: {
  orderId: string;
  rider: typeof riders.$inferSelect;
  riderUid: string;
  action:
    | 'acknowledge'
    | 'arrive_store'
    | 'pickup'
    | 'start_delivery'
    | 'arrive_customer'
    | 'deliver'
    | 'collect_cod';
}) {
  try {
    const [existing] = await sqlDb
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.riderId, params.rider.id)))
      .limit(1);

    if (!existing) {
      throw new ApiBusinessError(403, 'Order is not assigned to your rider account.');
    }

    if (
      existing.status === 'cancelled' ||
      (existing.status === 'delivered' && existing.paymentStatus === 'collected')
    ) {
      throw new ApiBusinessError(400, 'This delivery is already finalized.');
    }

    const updated = await sqlDb.transaction(async (tx) => {
      const nowMs = Date.now();
      const isPrePickup =
        existing.status === 'confirmed' ||
        existing.status === 'preparing' ||
        existing.status === 'ready_for_delivery' ||
        existing.status === 'rider_assigned';

      if (params.action === 'acknowledge') {
        if (!isPrePickup) {
          throw new ApiBusinessError(400, 'Order is not awaiting assignment acknowledgment.');
        }
        const [row] = await tx
          .update(orders)
          .set({ riderAcknowledged: true, updatedAt: new Date() })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: existing.status,
          note: clampStr(
            `Rider ${params.rider.fullName} acknowledged delivery assignment`,
            200
          ),
          timestampMs: nowMs,
          actorRole: 'rider',
        });
        return row;
      }

      if (params.action === 'arrive_store') {
        if (!isPrePickup) {
          throw new ApiBusinessError(400, 'Order must be Ready for Pickup before confirming arrival at store.');
        }
        const [row] = await tx
          .update(orders)
          .set({ riderAcknowledged: true, updatedAt: new Date() })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: existing.status,
          note: clampStr(
            `Rider ${params.rider.fullName} arrived at store for pickup`,
            200
          ),
          timestampMs: nowMs,
          actorRole: 'rider',
        });
        return row;
      }

      if (params.action === 'pickup') {
        if (!isPrePickup) {
          throw new ApiBusinessError(400, 'Order must be Ready for Delivery before marking picked up.');
        }
        const [row] = await tx
          .update(orders)
          .set({
            status: 'out_for_delivery',
            riderAcknowledged: true,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: 'out_for_delivery',
          note: clampStr(
            `Rider ${params.rider.fullName} picked up order from store`,
            200
          ),
          timestampMs: nowMs,
          actorRole: 'rider',
        });
        return row;
      }

      if (params.action === 'start_delivery' || params.action === 'arrive_customer') {
        if (existing.status !== 'out_for_delivery') {
          throw new ApiBusinessError(400, 'Order must be picked up before updating delivery progress.');
        }
        const [row] = await tx
          .update(orders)
          .set({ updatedAt: new Date() })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: 'out_for_delivery',
          note: clampStr(
            params.action === 'start_delivery'
              ? `Rider ${params.rider.fullName} is now on the way to customer`
              : `Rider ${params.rider.fullName} arrived at customer delivery location`,
            200
          ),
          timestampMs: nowMs,
          actorRole: 'rider',
        });
        return row;
      }

      if (params.action === 'deliver') {
        if (existing.status !== 'out_for_delivery') {
          throw new ApiBusinessError(400, 'Order must be out for delivery before marking delivered.');
        }
        const [row] = await tx
          .update(orders)
          .set({ status: 'delivered', updatedAt: new Date() })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: 'delivered',
          note: clampStr(`Order delivered to customer by ${params.rider.fullName}`, 200),
          timestampMs: nowMs,
          actorRole: 'rider',
        });
        return row;
      }

      if (params.action === 'collect_cod') {
        if (existing.status !== 'delivered' || existing.paymentStatus !== 'pending_collection') {
          throw new ApiBusinessError(
            400,
            'Order must be delivered with pending COD before confirming cash collection.'
          );
        }
        const [row] = await tx
          .update(orders)
          .set({
            paymentStatus: 'collected',
            codCollectedAtMs: nowMs,
            codCollectedBy: params.riderUid,
            updatedAt: new Date(),
          })
          .where(eq(orders.id, existing.id))
          .returning();

        await tx.insert(orderStatusHistory).values({
          orderId: existing.id,
          status: 'delivered',
          note: clampStr(
            `COD payment (₱${existing.totalAmount.toFixed(2)}) collected by rider ${params.rider.fullName}`,
            200
          ),
          timestampMs: nowMs,
          actorRole: 'rider',
        });
        return row;
      }

      throw new ApiBusinessError(400, 'Unsupported rider action.');
    });

    const [hydrated] = await hydrateOrders([updated]);
    return hydrated;
  } catch (error) {
    wrapDbError('riderUpdateOrder', error);
  }
}

// === FCM Push Tokens, Notification Preferences & Deduplicated Push Dispatch ===

export async function registerFcmToken(
  userId: string,
  token: string,
  role: 'customer' | 'admin' | 'rider',
  platform: 'web' | 'android'
) {
  try {
    const cleanToken = clampStr(token, 512);
    if (cleanToken.length < 20) {
      throw new ApiBusinessError(400, 'Invalid notification device token.');
    }
    const safePlatform = platform === 'android' ? 'android' : 'web';
    const safeRole = role === 'admin' || role === 'rider' ? role : 'customer';

    await sqlDb
      .insert(fcmTokens)
      .values({
        token: cleanToken,
        userId,
        role: safeRole,
        platform: safePlatform,
      })
      .onConflictDoUpdate({
        target: fcmTokens.token,
        set: {
          userId,
          role: safeRole,
          platform: safePlatform,
          updatedAt: new Date(),
        },
      });
    return { ok: true };
  } catch (error) {
    wrapDbError('registerFcmToken', error);
  }
}

export async function unregisterFcmToken(userId: string, token: string) {
  try {
    const cleanToken = clampStr(token, 512);
    if (!cleanToken) return { ok: true };
    await sqlDb
      .delete(fcmTokens)
      .where(and(eq(fcmTokens.token, cleanToken), eq(fcmTokens.userId, userId)));
    return { ok: true };
  } catch (error) {
    wrapDbError('unregisterFcmToken', error);
  }
}

export async function upsertNotificationPreferences(
  userId: string,
  prefs: {
    orderNotifications?: boolean;
    messageNotifications?: boolean;
    promotionalNotifications?: boolean;
    generalAnnouncements?: boolean;
  }
) {
  try {
    const values = {
      userId,
      orderNotifications: prefs.orderNotifications !== false,
      messageNotifications: prefs.messageNotifications !== false,
      promotionalNotifications: prefs.promotionalNotifications !== false,
      generalAnnouncements: prefs.generalAnnouncements !== false,
      updatedAt: new Date(),
    };
    const [row] = await sqlDb
      .insert(notificationPreferences)
      .values(values)
      .onConflictDoUpdate({
        target: notificationPreferences.userId,
        set: {
          orderNotifications: values.orderNotifications,
          messageNotifications: values.messageNotifications,
          promotionalNotifications: values.promotionalNotifications,
          generalAnnouncements: values.generalAnnouncements,
          updatedAt: values.updatedAt,
        },
      })
      .returning();
    return row;
  } catch (error) {
    wrapDbError('upsertNotificationPreferences', error);
  }
}

export async function listCustomersForAdmin() {
  try {
    const [userRows, prefRows, tokenRows] = await Promise.all([
      sqlDb.select().from(users).orderBy(desc(users.createdAt)),
      sqlDb.select().from(notificationPreferences),
      sqlDb.select().from(fcmTokens),
    ]);

    const prefMap = new Map(prefRows.map((p) => [p.userId, p]));
    const tokenCountMap = new Map<string, number>();
    for (const t of tokenRows) {
      tokenCountMap.set(t.userId, (tokenCountMap.get(t.userId) || 0) + 1);
    }

    return userRows.map((u) => {
      const pref = prefMap.get(u.uid);
      return {
        uid: u.uid,
        displayName: u.displayName,
        email: u.email,
        mobileNumber: u.mobileNumber,
        isAdmin: u.isAdmin,
        createdAt: u.createdAt.toISOString(),
        preferences: {
          orderNotifications: pref ? pref.orderNotifications : true,
          messageNotifications: pref ? pref.messageNotifications : true,
          promotionalNotifications: pref ? pref.promotionalNotifications : true,
          generalAnnouncements: pref ? pref.generalAnnouncements : true,
        },
        pushTokenCount: tokenCountMap.get(u.uid) || 0,
      };
    });
  } catch (error) {
    wrapDbError('listCustomersForAdmin', error);
  }
}

export async function listPushDispatchLogs(maxRows = 60) {
  try {
    const rows = await sqlDb
      .select()
      .from(pushDispatchLogs)
      .orderBy(desc(pushDispatchLogs.createdAt))
      .limit(Math.min(Math.max(1, maxRows), 200));

    return rows
      .filter((r) => {
        const text = `${r.dedupeKey} ${r.title} ${r.body}`.toLowerCase();
        return (
          !text.includes('new customer registered') &&
          !text.includes('new customer signed up') &&
          !/\b(new_customer|customer_registered|customer_registration|customer_signup)\b/.test(
            r.dedupeKey.toLowerCase()
          )
        );
      })
      .map((r) => ({
        dedupeKey: r.dedupeKey,
        notificationType: r.notificationType,
        recipientUserId: r.recipientUserId,
        title: r.title,
        body: r.body,
        targetCount: r.targetCount,
        sentCount: r.sentCount,
        failedCount: r.failedCount,
        deliveryStatus: r.deliveryStatus,
        createdAt: r.createdAt.toISOString(),
      }));
  } catch (error) {
    wrapDbError('listPushDispatchLogs', error);
  }
}

export interface PushDispatchResult {
  deduplicated: boolean;
  targetCount: number;
  sentCount: number;
  failedCount: number;
  deliveryStatus: string;
}

export async function dispatchPushNotification(params: {
  dedupeKey: string;
  notificationType: 'order' | 'message' | 'promotion' | 'account';
  targetUserIds?: string[];
  broadcastToAllCustomers?: boolean;
  targetAdmins?: boolean;
  title: string;
  body: string;
  data?: Record<string, string>;
}): Promise<PushDispatchResult> {
  const cleanKey = clampStr(params.dedupeKey, 160).replace(/[^a-zA-Z0-9_:\-]/g, '');
  if (!cleanKey) {
    return {
      deduplicated: false,
      targetCount: 0,
      sentCount: 0,
      failedCount: 0,
      deliveryStatus: 'no_tokens',
    };
  }

  const title = clampStr(params.title, 140);
  const body = clampStr(params.body, 400);

  // Never dispatch or log push notifications for new customer registrations
  const combinedLower = `${cleanKey} ${title} ${body}`.toLowerCase();
  if (
    combinedLower.includes('new customer registered') ||
    combinedLower.includes('new customer signed up') ||
    /\b(new_customer|customer_registered|customer_registration|customer_signup)\b/.test(
      cleanKey.toLowerCase()
    )
  ) {
    return {
      deduplicated: false,
      targetCount: 0,
      sentCount: 0,
      failedCount: 0,
      deliveryStatus: 'disabled',
    };
  }

  // Strict duplicate prevention via unique dedupe_key in PostgreSQL
  const [existingLog] = await sqlDb
    .select()
    .from(pushDispatchLogs)
    .where(eq(pushDispatchLogs.dedupeKey, cleanKey))
    .limit(1);

  if (existingLog) {
    return {
      deduplicated: true,
      targetCount: existingLog.targetCount,
      sentCount: existingLog.sentCount,
      failedCount: existingLog.failedCount,
      deliveryStatus: existingLog.deliveryStatus,
    };
  }

  let candidateUserIds: string[] = [];
  let recipientLabel = 'broadcast';

  if (params.targetAdmins) {
    const adminTokens = await sqlDb
      .select()
      .from(fcmTokens)
      .where(eq(fcmTokens.role, 'admin'));
    candidateUserIds = Array.from(new Set(adminTokens.map((t) => t.userId)));
    recipientLabel = 'admins';
  } else if (params.broadcastToAllCustomers) {
    const allUsers = await sqlDb.select({ uid: users.uid }).from(users);
    candidateUserIds = allUsers.map((u) => u.uid);
    recipientLabel = 'all_customers';
  } else if (Array.isArray(params.targetUserIds) && params.targetUserIds.length > 0) {
    candidateUserIds = Array.from(
      new Set(params.targetUserIds.map((id) => clampStr(id, 128)).filter(Boolean))
    );
    recipientLabel = candidateUserIds.length === 1 ? candidateUserIds[0] : 'selected_customers';
  }

  // Enforce per-customer notification preferences before pushing
  let eligibleUserIds = candidateUserIds;
  if (!params.targetAdmins && candidateUserIds.length > 0) {
    const prefs = await sqlDb
      .select()
      .from(notificationPreferences)
      .where(inArray(notificationPreferences.userId, candidateUserIds));
    const prefMap = new Map(prefs.map((p) => [p.userId, p]));

    eligibleUserIds = candidateUserIds.filter((uid) => {
      const pref = prefMap.get(uid);
      if (!pref) return true;
      if (params.notificationType === 'promotion') return pref.promotionalNotifications;
      if (params.notificationType === 'message') return pref.messageNotifications;
      if (params.notificationType === 'account') return pref.generalAnnouncements;
      // Order updates remain independent of promotionalNotifications
      return pref.orderNotifications;
    });
  }

  let tokenRows: Array<{ token: string; userId: string }> = [];
  if (eligibleUserIds.length > 0) {
    tokenRows = await sqlDb
      .select({ token: fcmTokens.token, userId: fcmTokens.userId })
      .from(fcmTokens)
      .where(inArray(fcmTokens.userId, eligibleUserIds));
  }

  const tokens = Array.from(new Set(tokenRows.map((r) => r.token)));
  let sentCount = 0;
  let failedCount = 0;
  let deliveryStatus = 'no_tokens';

  if (candidateUserIds.length > 0 && eligibleUserIds.length === 0) {
    deliveryStatus = 'opted_out';
  } else if (tokens.length > 0) {
    try {
      const safeData: Record<string, string> = {
        dedupeKey: cleanKey,
        notificationType: params.notificationType,
        ...(params.data || {}),
      };
      // Send in chunks of 500 (FCM multicast limit)
      const invalidTokens: string[] = [];
      for (let i = 0; i < tokens.length; i += 500) {
        const chunk = tokens.slice(i, i + 500);
        const batchResponse = await adminMessaging.sendEachForMulticast({
          tokens: chunk,
          notification: { title, body },
          data: safeData,
          android: {
            priority: 'high',
            notification: {
              channelId: 'buhkari_house_alerts',
              tag: cleanKey,
            },
          },
          webpush: {
            notification: {
              icon: '/favicon.ico',
              badge: '/favicon.ico',
              tag: cleanKey,
            },
          },
        });
        sentCount += batchResponse.successCount;
        failedCount += batchResponse.failureCount;
        batchResponse.responses.forEach((resp, idx) => {
          if (
            !resp.success &&
            (resp.error?.code === 'messaging/registration-token-not-registered' ||
              resp.error?.code === 'messaging/invalid-registration-token')
          ) {
            invalidTokens.push(chunk[idx]);
          }
        });
      }
      if (invalidTokens.length > 0) {
        await sqlDb.delete(fcmTokens).where(inArray(fcmTokens.token, invalidTokens));
      }
      deliveryStatus =
        sentCount > 0 && failedCount === 0
          ? 'sent'
          : sentCount > 0
          ? 'partial'
          : 'fcm_unavailable';
    } catch (err) {
      console.warn('FCM multicast dispatch note:', err instanceof Error ? err.message : err);
      failedCount = tokens.length;
      deliveryStatus = 'fcm_unavailable';
    }
  }

  // Persist deduplication log (conflict-safe)
  try {
    await sqlDb
      .insert(pushDispatchLogs)
      .values({
        dedupeKey: cleanKey,
        notificationType: params.notificationType,
        recipientUserId: recipientLabel,
        title,
        body,
        targetCount: eligibleUserIds.length,
        sentCount,
        failedCount,
        deliveryStatus,
      })
      .onConflictDoNothing();
  } catch (logErr) {
    console.warn('Could not persist push dispatch log:', logErr);
  }

  return {
    deduplicated: false,
    targetCount: eligibleUserIds.length,
    sentCount,
    failedCount,
    deliveryStatus,
  };
}

// === Homepage Ads Image & Video Slideshow ===

function isSafeSlideMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed || trimmed.length > 1000) return false;
  if (/^fsmedia:\/\/[a-zA-Z0-9_-]{1,128}$/.test(trimmed)) {
    return true;
  }
  if (trimmed.startsWith('/')) {
    return !trimmed.startsWith('//');
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export async function listAdSlides(activeOnly = false) {
  try {
    const baseQuery = sqlDb.select().from(adSlides);
    const rows = activeOnly
      ? await baseQuery
          .where(eq(adSlides.isActive, true))
          .orderBy(asc(adSlides.sortOrder), desc(adSlides.createdAt))
      : await baseQuery.orderBy(asc(adSlides.sortOrder), desc(adSlides.createdAt));

    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      subtitle: r.subtitle,
      mediaType: (r.mediaType === 'video' ? 'video' : 'image') as 'image' | 'video',
      mediaUrl: r.mediaUrl,
      ctaLabel: r.ctaLabel,
      ctaTarget: (
        ['menu', 'messages', 'orders', 'none'].includes(r.ctaTarget) ? r.ctaTarget : 'menu'
      ) as 'menu' | 'messages' | 'orders' | 'none',
      durationSeconds: r.durationSeconds,
      sortOrder: r.sortOrder,
      isActive: r.isActive,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  } catch (error) {
    wrapDbError('listAdSlides', error);
  }
}

export async function upsertAdSlide(input: {
  id?: string;
  title?: string;
  subtitle?: string;
  mediaType?: string;
  mediaUrl?: string;
  ctaLabel?: string;
  ctaTarget?: string;
  durationSeconds?: number;
  sortOrder?: number;
  isActive?: boolean;
}) {
  try {
    const mediaType = input.mediaType === 'video' ? 'video' : 'image';
    const mediaUrl = clampStr(input.mediaUrl, 1000);
    if (!isSafeSlideMediaUrl(mediaUrl)) {
      throw new ApiBusinessError(
        400,
        'Please upload an image/video or provide a valid https:// media URL.'
      );
    }

    const title = clampStr(input.title, 120);
    const subtitle = clampStr(input.subtitle, 220);
    const ctaLabel = clampStr(input.ctaLabel, 40);
    const ctaTarget = ['menu', 'messages', 'orders', 'none'].includes(String(input.ctaTarget))
      ? String(input.ctaTarget)
      : 'menu';
    const rawDuration = Number(input.durationSeconds ?? 5);
    const durationSeconds = Number.isFinite(rawDuration)
      ? Math.min(20, Math.max(3, Math.floor(rawDuration)))
      : 5;
    const rawSort = Number(input.sortOrder ?? 10);
    const sortOrder = Number.isFinite(rawSort)
      ? Math.min(10000, Math.max(0, Math.floor(rawSort)))
      : 10;
    const isActive = input.isActive !== false;

    const id =
      clampStr(input.id, 128).replace(/[^a-zA-Z0-9_-]/g, '') ||
      `ad_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

    const [row] = await sqlDb
      .insert(adSlides)
      .values({
        id,
        title,
        subtitle,
        mediaType,
        mediaUrl,
        ctaLabel,
        ctaTarget,
        durationSeconds,
        sortOrder,
        isActive,
      })
      .onConflictDoUpdate({
        target: adSlides.id,
        set: {
          title,
          subtitle,
          mediaType,
          mediaUrl,
          ctaLabel,
          ctaTarget,
          durationSeconds,
          sortOrder,
          isActive,
          updatedAt: new Date(),
        },
      })
      .returning();

    return {
      id: row.id,
      title: row.title,
      subtitle: row.subtitle,
      mediaType: (row.mediaType === 'video' ? 'video' : 'image') as 'image' | 'video',
      mediaUrl: row.mediaUrl,
      ctaLabel: row.ctaLabel,
      ctaTarget: row.ctaTarget as 'menu' | 'messages' | 'orders' | 'none',
      durationSeconds: row.durationSeconds,
      sortOrder: row.sortOrder,
      isActive: row.isActive,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  } catch (error) {
    wrapDbError('upsertAdSlide', error);
  }
}

export async function deleteAdSlideById(id: string) {
  try {
    const cleanId = clampStr(id, 128);
    if (!cleanId) throw new ApiBusinessError(400, 'Invalid slide ID.');
    await sqlDb.delete(adSlides).where(eq(adSlides.id, cleanId));
    return { ok: true };
  } catch (error) {
    wrapDbError('deleteAdSlideById', error);
  }
}


