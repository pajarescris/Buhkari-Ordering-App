import { deleteApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  inMemoryPersistence,
  sendPasswordResetEmail,
  setPersistence,
  signOut,
  updateProfile,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  emailToId,
  firebaseConfig,
  handleFirestoreError,
  OperationType,
} from './firebase';
import { apiRequest } from './api';
import { assertOfficialLaunchModeClient } from './launchMode';
import {
  creditCodOrderToSellerWallets,
  settleVerifiedCodCollectionToSellerWallets,
} from './sellerWallet';
import { recordRiderDeliveryFeeTransaction } from './riderCommissionService';
import { normalizeBailenBarangay } from './bailen';
import {
  FIELD_LIMITS,
  type CodReconciliationStatus,
  type Order,
  type Rider,
  type RiderApplication,
  type RiderCodCollection,
  type RiderDeliveryFeeTransaction,
  type RiderNotification,
  type RiderNotificationType,
} from '../types';

const PROVISIONER_APP_NAME = 'buhkari_rider_provisioner';

function getTimestampMs(ts: unknown): number {
  if (!ts) return 0;
  if (typeof ts === 'number') return ts;
  if (typeof ts === 'string') {
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (typeof ts === 'object' && ts !== null && 'toMillis' in ts && typeof (ts as { toMillis?: unknown }).toMillis === 'function') {
    return (ts as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export function generateUniqueRiderId(existingRiders: Rider[]): string {
  const used = new Set(
    existingRiders
      .map((r) => (r.riderId || '').trim().toUpperCase())
      .filter(Boolean)
  );
  let num = 1001;
  while (used.has(`RDR-${num}`) && num < 99999) {
    num += 1;
  }
  return `RDR-${num}`;
}

export function normalizeRiderDoc(raw: Record<string, unknown>, docId: string): Rider {
  const email = String(raw.email || '').trim().toLowerCase();
  const phone = String(raw.phone || raw.mobileNumber || '').trim();
  const isActive =
    typeof raw.isActive === 'boolean'
      ? raw.isActive
      : raw.accountStatus === 'inactive'
      ? false
      : true;
  const isAvailable =
    typeof raw.isAvailable === 'boolean'
      ? raw.isAvailable
      : raw.availability === 'offline'
      ? false
      : true;
  const uid = String(raw.uid || raw.authUid || '').trim();
  const shortSuffix = docId.slice(-4).toUpperCase().replace(/[^A-Z0-9]/g, 'X');
  const riderId = String(raw.riderId || `RDR-${shortSuffix}`).trim().toUpperCase();

  return {
    id: String(raw.id || docId),
    riderId,
    fullName: String(raw.fullName || 'Bailen Food Hub Rider').trim(),
    email,
    phone,
    mobileNumber: phone,
    profileImage: String(raw.profileImage || '').trim(),
    vehicleType: String(raw.vehicleType || 'Motorcycle').trim(),
    plateNumber: String(raw.plateNumber || '').trim(),
    role: 'rider',
    isActive,
    accountStatus: isActive ? 'active' : 'inactive',
    isAvailable,
    availability: isAvailable ? 'online' : 'offline',
    activeDispatchId: String(raw.activeDispatchId || '').trim(),
    uid,
    authUid: uid,
    createdAt: (raw.createdAt as Rider['createdAt']) || null,
    updatedAt: (raw.updatedAt as Rider['updatedAt']) || null,
  };
}

/**
 * Creates a real individual Firebase Auth account for a rider using a secondary
 * in-memory Firebase App instance so the currently signed-in Admin session is
 * never affected and no plaintext password is ever stored in Firestore or SQL.
 */
async function createSecondaryRiderAuthUser(
  email: string,
  temporaryPassword: string,
  fullName: string
): Promise<{ authUid: string; authCreated: boolean; authAlreadyExisted: boolean }> {
  const existing = getApps().find((a) => a.name === PROVISIONER_APP_NAME);
  const secondaryApp = existing || initializeApp(firebaseConfig, PROVISIONER_APP_NAME);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    await setPersistence(secondaryAuth, inMemoryPersistence);
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      email.trim().toLowerCase(),
      temporaryPassword
    );
    try {
      await updateProfile(cred.user, { displayName: fullName.trim() });
    } catch {
      // Non-fatal profile display name update
    }
    const authUid = cred.user.uid;
    await signOut(secondaryAuth).catch(() => {});
    return { authUid, authCreated: true, authAlreadyExisted: false };
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code || '')
        : '';
    if (code === 'auth/email-already-in-use') {
      return { authUid: '', authCreated: false, authAlreadyExisted: true };
    }
    throw err;
  } finally {
    try {
      await signOut(secondaryAuth).catch(() => {});
      await deleteApp(secondaryApp);
    } catch {
      // Best-effort cleanup of secondary app
    }
  }
}

export interface ProvisionRiderInput {
  riderId: string;
  fullName: string;
  email: string;
  phone: string;
  vehicleType: string;
  plateNumber: string;
  profileImage?: string;
  temporaryPassword?: string;
  isActive?: boolean;
  isAvailable?: boolean;
  isEditing?: boolean;
  existingDocId?: string;
  existingUid?: string;
}

export async function provisionOrUpdateRiderAccount(input: ProvisionRiderInput): Promise<{
  rider: Rider;
  authCreated: boolean;
  authAlreadyExisted: boolean;
}> {
  const emailClean = input.email.trim().toLowerCase();
  const fullNameClean = input.fullName.trim();
  const phoneClean = input.phone.trim();
  const vehicleClean = (input.vehicleType || 'Motorcycle').trim();
  const plateClean = input.plateNumber.trim().toUpperCase();
  const riderCodeClean = input.riderId.trim().toUpperCase();
  const profileImageClean = (input.profileImage || '').trim().slice(0, 500);
  const isActive = input.isActive !== false;
  const isAvailable = input.isAvailable !== false;

  if (fullNameClean.length < 2) {
    throw new Error('Rider full name must be at least 2 characters.');
  }
  if (!emailClean.includes('@') || emailClean.length < 5) {
    throw new Error('Please enter a valid rider email address.');
  }
  if (phoneClean.length < 7) {
    throw new Error('Please enter a valid rider mobile number.');
  }
  if (plateClean.length < 2) {
    throw new Error('Please enter the rider vehicle plate number.');
  }
  if (riderCodeClean.length < 2) {
    throw new Error('Please assign a unique Rider ID (e.g., RDR-1001).');
  }

  const docId = input.existingDocId || emailToId(emailClean);
  const ref = doc(db, 'riders', docId);
  const existingSnap = await getDoc(ref);

  let authUid = input.existingUid || (existingSnap.exists() ? String(existingSnap.data().uid || existingSnap.data().authUid || '') : '');
  let authCreated = false;
  let authAlreadyExisted = false;

  if (!input.isEditing && input.temporaryPassword) {
    if (input.temporaryPassword.length < 8) {
      throw new Error('Temporary password must be at least 8 characters long.');
    }
    const provisioned = await createSecondaryRiderAuthUser(
      emailClean,
      input.temporaryPassword,
      fullNameClean
    );
    if (provisioned.authUid) {
      authUid = provisioned.authUid;
    }
    authCreated = provisioned.authCreated;
    authAlreadyExisted = provisioned.authAlreadyExisted;
  }

  const payload = {
    id: docId,
    riderId: riderCodeClean,
    fullName: fullNameClean,
    email: emailClean,
    phone: phoneClean,
    mobileNumber: phoneClean,
    profileImage: profileImageClean,
    vehicleType: vehicleClean,
    plateNumber: plateClean,
    role: 'rider' as const,
    isActive,
    accountStatus: (isActive ? 'active' : 'inactive') as 'active' | 'inactive',
    isAvailable,
    availability: (isAvailable ? 'online' : 'offline') as 'online' | 'offline',
    activeDispatchId: existingSnap.exists() ? String(existingSnap.data().activeDispatchId || '') : '',
    uid: authUid,
    authUid,
    updatedAt: serverTimestamp(),
  };

  try {
    if (existingSnap.exists()) {
      await updateDoc(ref, {
        riderId: payload.riderId,
        fullName: payload.fullName,
        phone: payload.phone,
        mobileNumber: payload.mobileNumber,
        profileImage: payload.profileImage,
        vehicleType: payload.vehicleType,
        plateNumber: payload.plateNumber,
        role: 'rider',
        isActive: payload.isActive,
        accountStatus: payload.accountStatus,
        isAvailable: payload.isAvailable,
        availability: payload.availability,
        uid: payload.uid,
        authUid: payload.authUid,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(
      err,
      existingSnap.exists() ? OperationType.UPDATE : OperationType.CREATE,
      `riders/${docId}`
    );
  }

  // Best-effort secondary mirror to Cloud SQL API
  try {
    await apiRequest('/api/admin/riders', {
      method: 'POST',
      requireAuth: true,
      body: {
        id: docId,
        fullName: fullNameClean,
        email: emailClean,
        phone: phoneClean,
        vehicleType: vehicleClean,
        plateNumber: plateClean,
        isActive,
        isAvailable,
        uid: authUid,
      },
    });
  } catch (sqlErr) {
    console.warn('Secondary SQL rider sync note (Firestore succeeded):', sqlErr);
  }

  const rider = normalizeRiderDoc(
    {
      ...payload,
      createdAt: existingSnap.exists() ? existingSnap.data().createdAt : Date.now(),
      updatedAt: Date.now(),
    },
    docId
  );

  return { rider, authCreated, authAlreadyExisted };
}

export async function adminUpdateRiderStatusInFirestore(
  rider: Rider,
  patch: { isActive?: boolean; isAvailable?: boolean }
): Promise<void> {
  const nextActive = typeof patch.isActive === 'boolean' ? patch.isActive : rider.isActive;
  const nextAvailable =
    typeof patch.isAvailable === 'boolean'
      ? patch.isAvailable
      : nextActive
      ? rider.isAvailable
      : false;

  const ref = doc(db, 'riders', rider.id);
  try {
    await updateDoc(ref, {
      isActive: nextActive,
      accountStatus: nextActive ? 'active' : 'inactive',
      isAvailable: nextAvailable,
      availability: nextAvailable ? 'online' : 'offline',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `riders/${rider.id}`);
  }

  try {
    await apiRequest('/api/admin/riders', {
      method: 'POST',
      requireAuth: true,
      body: {
        id: rider.id,
        fullName: rider.fullName,
        email: rider.email,
        phone: rider.phone,
        vehicleType: rider.vehicleType,
        plateNumber: rider.plateNumber,
        isActive: nextActive,
        isAvailable: nextAvailable,
      },
    });
  } catch {
    // Non-fatal SQL mirror
  }
}

export async function sendRiderPasswordReset(email: string): Promise<void> {
  const cleaned = email.trim().toLowerCase();
  if (!cleaned || !cleaned.includes('@')) {
    throw new Error('A valid rider email address is required to send a password reset link.');
  }
  await sendPasswordResetEmail(auth, cleaned);
}

export function subscribeToAllRiders(
  onRiders: (riders: Rider[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'riders'), limit(150));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeRiderDoc(d.data() as Record<string, unknown>, d.id))
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
      onRiders(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToOwnRiderProfile(
  email: string,
  onRider: (rider: Rider | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const docId = emailToId(email);
  const ref = doc(db, 'riders', docId);
  return onSnapshot(
    ref,
    (snap) => {
      if (!snap.exists()) {
        onRider(null);
        return;
      }
      onRider(normalizeRiderDoc(snap.data() as Record<string, unknown>, snap.id));
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function linkRiderAuthUidInFirestore(rider: Rider, authUid: string): Promise<void> {
  if (!rider.isActive || !authUid) return;
  if (rider.uid === authUid && rider.authUid === authUid) return;
  const ref = doc(db, 'riders', rider.id);
  try {
    await updateDoc(ref, {
      uid: authUid,
      authUid,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Rider UID auto-link note:', err);
  }
}

export async function updateRiderAvailabilityInFirestore(
  rider: Rider,
  isAvailable: boolean
): Promise<void> {
  const ref = doc(db, 'riders', rider.id);
  try {
    await updateDoc(ref, {
      isAvailable,
      availability: isAvailable ? 'online' : 'offline',
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `riders/${rider.id}`);
  }

  // Best-effort SQL mirror
  try {
    await apiRequest('/api/rider/availability', {
      method: 'PATCH',
      requireAuth: true,
      body: { isAvailable },
    });
  } catch {
    // Firestore is authoritative
  }
}

export async function updateRiderOwnProfileInFirestore(
  rider: Rider,
  patch: { phone?: string; profileImage?: string }
): Promise<void> {
  const ref = doc(db, 'riders', rider.id);
  const updatePayload: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  if (typeof patch.phone === 'string' && patch.phone.trim().length >= 7) {
    updatePayload.phone = patch.phone.trim().slice(0, 20);
    updatePayload.mobileNumber = patch.phone.trim().slice(0, 20);
  }
  if (typeof patch.profileImage === 'string') {
    updatePayload.profileImage = patch.profileImage.trim().slice(0, 500);
  }
  try {
    await updateDoc(ref, updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `riders/${rider.id}`);
  }
}

// === Rider Notifications ===

export async function createRiderNotificationInFirestore(input: {
  notificationId: string;
  rider: Pick<Rider, 'id' | 'riderId' | 'uid' | 'authUid'>;
  type: RiderNotificationType;
  title: string;
  message: string;
  relatedOrderId?: string;
  orderNumber?: string;
}): Promise<void> {
  const cleanId = input.notificationId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const ref = doc(db, 'rider_notifications', cleanId);
  try {
    await setDoc(ref, {
      notificationId: cleanId,
      riderDocId: input.rider.id,
      riderId: input.rider.riderId || '',
      riderAuthUid: input.rider.authUid || input.rider.uid || '',
      type: input.type,
      title: input.title.trim().slice(0, 140),
      message: input.message.trim().slice(0, 600),
      relatedOrderId: (input.relatedOrderId || '').slice(0, 128),
      orderNumber: (input.orderNumber || '').slice(0, 40),
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Rider notification write note:', err);
  }
}

export async function sendRiderInstructionBroadcast(input: {
  riders: Rider[];
  title: string;
  message: string;
}): Promise<number> {
  const runTag = Date.now().toString(36);
  let sent = 0;
  for (const r of input.riders) {
    const cleanId = `rider_ann_${runTag}_${r.id}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
    await createRiderNotificationInFirestore({
      notificationId: cleanId,
      rider: r,
      type: 'announcement',
      title: input.title,
      message: input.message,
    });
    sent += 1;
  }
  return sent;
}

export function subscribeToRiderNotifications(
  riderDocId: string,
  onNotifications: (list: RiderNotification[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'rider_notifications'),
    where('riderDocId', '==', riderDocId),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as RiderNotification)
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onNotifications(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function markRiderNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'rider_notifications', notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Mark rider notification read note:', err);
  }
}

export async function markAllRiderNotificationsRead(notifications: RiderNotification[]): Promise<void> {
  const unread = notifications.filter((n) => !n.isRead);
  if (unread.length === 0) return;
  const batch = writeBatch(db);
  for (const n of unread.slice(0, 200)) {
    batch.update(doc(db, 'rider_notifications', n.notificationId), {
      isRead: true,
      updatedAt: serverTimestamp(),
    });
  }
  await batch.commit();
}

// === Separate COD Collection Ledger & Admin Reconciliation ===

export async function recordRiderCodCollection(input: {
  order: Order;
  rider: Rider;
  collectedAmount: number;
  riderAuthUid: string;
}): Promise<{
  settledSellers: number;
  totalNetCredited: number;
  totalCommission: number;
  alreadySettled: boolean;
  walletSettled: boolean;
  deliveryFeeTransaction: RiderDeliveryFeeTransaction | null;
}> {
  await assertOfficialLaunchModeClient('COD payment collection');
  const collectionId = input.order.id;
  const ref = doc(db, 'rider_cod_collections', collectionId);
  const nowMs = Date.now();

  // Immediately and idempotently credit partner seller wallet(s) now that the rider confirmed COD collected
  let creditResult: Awaited<ReturnType<typeof creditCodOrderToSellerWallets>> | null = null;
  let walletSettled = false;
  try {
    creditResult = await creditCodOrderToSellerWallets({
      order: input.order,
      collectedAmount: input.collectedAmount,
      actorUid: input.riderAuthUid,
      source: 'rider_cod_collection',
    });
    walletSettled =
      creditResult.allocations.length === 0 ||
      creditResult.settledSellers > 0 ||
      creditResult.alreadySettled;
  } catch (walletErr) {
    console.warn(`Rider COD wallet auto-credit note (${collectionId}):`, walletErr);
    walletSettled = false;
  }

  const primaryAlloc = creditResult?.allocations[0];
  try {
    await setDoc(ref, {
      collectionId,
      orderId: input.order.id,
      orderNumber: input.order.orderNumber,
      riderDocId: input.rider.id,
      riderId: input.rider.riderId || '',
      riderAuthUid: input.riderAuthUid,
      riderName: input.rider.fullName,
      customerName: input.order.customerName || input.order.deliveryAddress?.fullName || '',
      barangay: input.order.barangay || input.order.deliveryAddress?.barangay || '',
      storeId: String(primaryAlloc?.storeId || input.order.storeId || '').slice(0, 128),
      storeName: String(primaryAlloc?.storeName || input.order.storeName || '').slice(0, 100),
      sellerUid: String(primaryAlloc?.sellerUid || input.order.storeOwnerUid || '').slice(0, 128),
      paymentMethod: String(input.order.paymentMethod || 'COD').slice(0, 30),
      foodSubtotal: Number(input.order.subtotal || 0),
      expectedAmount: Number(input.order.totalAmount || 0),
      collectedAmount: Number(input.collectedAmount),
      deliveryFee: Number(input.order.deliveryFee || 0),
      collectionStatus: 'collected',
      reconciliationStatus: 'pending_verification',
      reconciliationNote: '',
      walletSettled,
      walletSettledAtMs: walletSettled ? nowMs : 0,
      commissionRatePercent: creditResult?.commissionRatePercent ?? 0,
      commissionAmount: creditResult?.totalCommission ?? 0,
      netSellerAmount: creditResult?.totalNetCredited ?? 0,
      sellerAllocations: (creditResult?.allocations || []).slice(0, 10),
      collectedAt: serverTimestamp(),
      collectedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `rider_cod_collections/${collectionId}`);
  }

  // Automatically record immutable 1-to-1 rider delivery fee commission transaction
  let deliveryFeeTransaction: RiderDeliveryFeeTransaction | null = null;
  try {
    const feeRes = await recordRiderDeliveryFeeTransaction({
      order: {
        ...input.order,
        status: input.order.status === 'delivered' ? 'delivered' : input.order.status,
        paymentStatus: 'collected',
      },
      riderDocId: input.rider.id,
      riderId: input.rider.riderId || input.rider.id,
      riderAuthUid: input.riderAuthUid,
      riderName: input.rider.fullName || 'Rider',
      collectedAmount: Number(input.collectedAmount),
      collectedAtMs: nowMs,
      confirmedCollected: true,
    });
    deliveryFeeTransaction = feeRes.transaction;
  } catch (feeErr) {
    console.warn(`Rider delivery fee commission auto-record note (${collectionId}):`, feeErr);
  }

  return {
    settledSellers: creditResult?.settledSellers ?? 0,
    totalNetCredited: creditResult?.totalNetCredited ?? 0,
    totalCommission: creditResult?.totalCommission ?? 0,
    alreadySettled: creditResult?.alreadySettled ?? false,
    walletSettled,
    deliveryFeeTransaction,
  };
}

export function subscribeToAllCodCollections(
  onCollections: (list: RiderCodCollection[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'rider_cod_collections'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as RiderCodCollection)
        .sort((a, b) => (b.collectedAtMs || getTimestampMs(b.collectedAt)) - (a.collectedAtMs || getTimestampMs(a.collectedAt)));
      onCollections(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeToRiderCodCollections(
  riderDocId: string,
  onCollections: (list: RiderCodCollection[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'rider_cod_collections'),
    where('riderDocId', '==', riderDocId),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as RiderCodCollection)
        .sort((a, b) => (b.collectedAtMs || getTimestampMs(b.collectedAt)) - (a.collectedAtMs || getTimestampMs(a.collectedAt)));
      onCollections(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function adminReconcileCodCollection(input: {
  collection: RiderCodCollection;
  reconciliationStatus: CodReconciliationStatus;
  reconciliationNote: string;
  adminUid: string;
}): Promise<{ settledSellers: number; totalNetCredited: number; alreadySettled: boolean }> {
  await assertOfficialLaunchModeClient('COD remittance reconciliation');
  const noteClean = input.reconciliationNote.trim().slice(0, 240);
  const colRef = doc(db, 'rider_cod_collections', input.collection.collectionId);

  let settlementSummary = { settledSellers: 0, totalNetCredited: 0, alreadySettled: false };

  if (input.reconciliationStatus === 'verified') {
    const result = await settleVerifiedCodCollectionToSellerWallets({
      collection: input.collection,
      adminUid: input.adminUid,
      note: noteClean,
    });
    settlementSummary = {
      settledSellers: result.settledSellers,
      totalNetCredited: result.totalNetCredited,
      alreadySettled: result.alreadySettled,
    };
  } else {
    try {
      await updateDoc(colRef, {
        reconciliationStatus: input.reconciliationStatus,
        reconciliationNote: noteClean,
        verifiedAt: serverTimestamp(),
        verifiedByAdminUid: input.adminUid,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `rider_cod_collections/${input.collection.collectionId}`
      );
    }
  }

  // Mirror reconciliation status onto the shared order document
  try {
    await updateDoc(doc(db, 'orders', input.collection.orderId), {
      codReconciliationStatus: input.reconciliationStatus,
      codReconciliationNote: noteClean,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Order COD reconciliation mirror note:', err);
  }

  return settlementSummary;
}

// === Rider Self-Registration Applications & Admin Review ===

export interface SubmitRiderApplicationInput {
  applicantUid: string;
  email: string;
  fullName: string;
  phone: string;
  barangay: string;
  completeAddress: string;
  vehicleType: string;
  plateNumber: string;
  driversLicenseUrl?: string;
  notes?: string;
}

export async function submitRiderApplication(
  input: SubmitRiderApplicationInput
): Promise<RiderApplication> {
  const applicantUid = input.applicantUid.trim();
  const email = input.email.trim().toLowerCase().slice(0, FIELD_LIMITS.email);
  const fullName = input.fullName.trim().slice(0, FIELD_LIMITS.displayName);
  const phone = input.phone.trim().slice(0, FIELD_LIMITS.mobileNumber);
  const canonicalBarangay = normalizeBailenBarangay(input.barangay);
  const completeAddress = input.completeAddress.trim().slice(0, 220);
  const vehicleType = input.vehicleType.trim().slice(0, FIELD_LIMITS.vehicleType);
  const plateNumber = input.plateNumber.trim().toUpperCase().slice(0, FIELD_LIMITS.plateNumber);
  const driversLicenseUrl = (input.driversLicenseUrl || '').trim().slice(0, FIELD_LIMITS.imageUrl);
  const notes = (input.notes || '').trim().slice(0, 300);

  if (!applicantUid) {
    throw new Error('Please sign in first before submitting a rider application.');
  }
  if (!email.includes('@') || email.length < 5) {
    throw new Error('A valid email-based account is required for rider portal access.');
  }
  if (fullName.length < 2) {
    throw new Error('Please enter your full name (at least 2 characters).');
  }
  if (phone.length < 7) {
    throw new Error('Please enter a valid Philippine mobile number.');
  }
  if (!canonicalBarangay) {
    throw new Error('Please select your Bailen, Cavite barangay.');
  }
  if (completeAddress.length < 5) {
    throw new Error('Please enter your complete home address in Bailen.');
  }
  if (vehicleType.length < 2) {
    throw new Error('Please enter your delivery vehicle type.');
  }
  if (plateNumber.length < 2) {
    throw new Error('Please enter your vehicle plate number (or N/A for bicycle).');
  }

  const applicationId = `riderapp_${Date.now().toString(36)}_${Math.random()
    .toString(36)
    .slice(2, 7)}`;

  const payload: Omit<RiderApplication, 'createdAt' | 'updatedAt'> & {
    createdAt: ReturnType<typeof serverTimestamp>;
    updatedAt: ReturnType<typeof serverTimestamp>;
  } = {
    applicationId,
    applicantUid,
    email,
    fullName,
    phone,
    barangay: canonicalBarangay,
    completeAddress,
    vehicleType,
    plateNumber,
    driversLicenseUrl,
    notes,
    status: 'PENDING',
    assignedRiderId: '',
    rejectionReason: '',
    adminNotes: '',
    reviewedByAdminUid: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'riderApplications', applicationId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `riderApplications/${applicationId}`);
  }

  return {
    ...payload,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
}

export function subscribeToOwnRiderApplications(
  applicantUid: string,
  onApps: (apps: RiderApplication[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'riderApplications'),
    where('applicantUid', '==', applicantUid),
    limit(20)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as RiderApplication)
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onApps(list);
    },
    (err) => onError?.(err)
  );
}

export function subscribeToAllRiderApplicationsAdmin(
  onApps: (apps: RiderApplication[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'riderApplications'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as RiderApplication)
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
      onApps(list);
    },
    (err) => onError?.(err)
  );
}

export async function adminReviewRiderApplication(input: {
  application: RiderApplication;
  decision: 'APPROVED' | 'REJECTED';
  adminUid: string;
  assignedRiderId?: string;
  existingRiders?: Rider[];
  rejectionReason?: string;
  adminNotes?: string;
}): Promise<{ rider?: Rider }> {
  const { application, decision, adminUid } = input;
  const appRef = doc(db, 'riderApplications', application.applicationId);

  if (decision === 'REJECTED') {
    const reason = (input.rejectionReason || '').trim().slice(0, 240);
    if (reason.length < 4) {
      throw new Error('Please provide a clear rejection reason (at least 4 characters).');
    }
    try {
      await updateDoc(appRef, {
        status: 'REJECTED',
        rejectionReason: reason,
        adminNotes: (input.adminNotes || '').trim().slice(0, 240),
        reviewedByAdminUid: adminUid,
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.UPDATE,
        `riderApplications/${application.applicationId}`
      );
    }
    return {};
  }

  const riderCode = (
    input.assignedRiderId ||
    generateUniqueRiderId(input.existingRiders || [])
  )
    .trim()
    .toUpperCase()
    .slice(0, 40);

  const duplicateCode = (input.existingRiders || []).find(
    (r) =>
      (r.riderId || '').toUpperCase() === riderCode &&
      r.id !== emailToId(application.email)
  );
  if (duplicateCode) {
    throw new Error(`Rider ID ${riderCode} is already assigned to ${duplicateCode.fullName}.`);
  }

  const { rider } = await provisionOrUpdateRiderAccount({
    riderId: riderCode,
    fullName: application.fullName,
    email: application.email,
    phone: application.phone,
    vehicleType: application.vehicleType,
    plateNumber: application.plateNumber,
    isActive: true,
    isAvailable: true,
    isEditing: false,
    existingUid: application.applicantUid,
  });

  try {
    await updateDoc(appRef, {
      status: 'APPROVED',
      assignedRiderId: rider.riderId || riderCode,
      rejectionReason: '',
      adminNotes: (input.adminNotes || '').trim().slice(0, 240),
      reviewedByAdminUid: adminUid,
      reviewedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `riderApplications/${application.applicationId}`
    );
  }

  void createRiderNotificationInFirestore({
    notificationId: `rider_approved_${application.applicationId}`,
    rider,
    type: 'announcement',
    title: 'Welcome to Bailen Food Hub Rider Fleet!',
    message: `Your rider application has been approved. Your Rider ID is ${rider.riderId || riderCode}. Complete your profile and watch for Official Launch updates.`,
  });

  return { rider };
}

