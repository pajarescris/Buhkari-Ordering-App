import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  BAILEN_MUNICIPALITY,
  BAILEN_PROVINCE,
  getBailenAreaId,
  getBailenBarangaySortIndex,
  normalizeBailenBarangay,
  resolveBailenBarangayId,
} from './bailen';
import type { DeliveryArea } from '../types';

const DELIVERY_AREAS_COLLECTION = 'deliveryAreas';

function buildCanonicalDeliveryAreaPayload(area: DeliveryArea) {
  const canonicalBarangay = normalizeBailenBarangay(
    area.barangayName || area.barangay || area.barangayId || area.id
  );
  if (!canonicalBarangay) return null;

  const barangayId = getBailenAreaId(canonicalBarangay);
  // Flat deliveryFee / minOrderAmount fields are retained as 0 only for backward compatibility
  // with existing Firestore document shape; all active fees use road distance in kilometers.
  const deliveryFee = 0;

  return {
    barangayId,
    payload: {
      barangayId,
      barangayName: canonicalBarangay,
      municipality: BAILEN_MUNICIPALITY,
      province: BAILEN_PROVINCE,
      city: BAILEN_MUNICIPALITY,
      barangay: canonicalBarangay,
      deliveryFee,
      feeConfigured: true,
      minOrderAmount: 0,
      estimatedTime:
        String(area.estimatedTime || '30–45 mins').trim().slice(0, 60) || '30–45 mins',
      isActive: Boolean(area.isActive),
    },
  };
}

/**
 * Writes an admin-updated Bailen delivery area document into Firebase Firestore
 * under its canonical barangayId so all connected customer devices & installed PWAs
 * receive real-time barangay coverage availability updates immediately.
 * Throws on Firestore write failure so Admin UI never shows a false success state.
 */
export async function syncDeliveryAreaToFirestore(area: DeliveryArea): Promise<void> {
  const built = buildCanonicalDeliveryAreaPayload(area);
  if (!built) {
    throw new Error('Selected barangay is not one of the 14 approved Bailen barangays.');
  }

  const { barangayId, payload } = built;
  const path = `${DELIVERY_AREAS_COLLECTION}/${barangayId}`;
  const ref = doc(db, DELIVERY_AREAS_COLLECTION, barangayId);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const curr = existing.data();
      if (
        curr.barangayId === payload.barangayId &&
        curr.barangayName === payload.barangayName &&
        curr.municipality === payload.municipality &&
        curr.province === payload.province &&
        curr.city === payload.city &&
        curr.barangay === payload.barangay &&
        curr.estimatedTime === payload.estimatedTime &&
        curr.isActive === payload.isActive &&
        curr.feeConfigured === true &&
        curr.deliveryFee === 0
      ) {
        return;
      }
      await updateDoc(ref, {
        ...payload,
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: barangayId,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

/**
 * Reconciles all 14 official Bailen barangays from the trusted backend into canonical
 * Firestore `/deliveryAreas/{barangayId}` documents and cleans up any legacy duplicate
 * documents so Firestore holds exactly one authoritative document per barangay.
 */
export async function syncAllBailenAreasToFirestore(areas: DeliveryArea[]): Promise<void> {
  if (!Array.isArray(areas) || areas.length === 0) return;

  const snap = await getDocs(query(collection(db, DELIVERY_AREAS_COLLECTION), limit(100)));
  const existingByDocId = new Map<string, Record<string, unknown>>();
  for (const d of snap.docs) {
    existingByDocId.set(d.id, d.data());
  }

  const canonicalIdsWritten = new Set<string>();

  for (const area of areas) {
    const built = buildCanonicalDeliveryAreaPayload(area);
    if (!built) continue;

    const { barangayId, payload } = built;
    canonicalIdsWritten.add(barangayId);
    const curr = existingByDocId.get(barangayId);

    // Never clobber an already-canonical Firestore document during automatic mount backfill;
    // explicit Admin Activate / Deactivate writes go through syncDeliveryAreaToFirestore().
    if (
      curr &&
      curr.barangayId === payload.barangayId &&
      curr.barangayName === payload.barangayName &&
      curr.municipality === payload.municipality &&
      curr.province === payload.province &&
      typeof curr.isActive === 'boolean'
    ) {
      continue;
    }

    const ref = doc(db, DELIVERY_AREAS_COLLECTION, barangayId);
    if (curr) {
      await updateDoc(ref, { ...payload, updatedAt: serverTimestamp() });
    } else {
      await setDoc(ref, {
        id: barangayId,
        ...payload,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
  }

  // Clean up duplicate / non-canonical legacy Firestore docs
  for (const [docId] of existingByDocId.entries()) {
    if (!canonicalIdsWritten.has(docId)) {
      try {
        await deleteDoc(doc(db, DELIVERY_AREAS_COLLECTION, docId));
      } catch (err) {
        console.warn(`Cleanup skipped for legacy deliveryAreas doc ${docId}:`, err);
      }
    }
  }
}

export interface LiveDeliveryAreasSnapshot {
  areas: DeliveryArea[];
  canonicalIds: Set<string>;
}

/**
 * Real-time listener on Firestore `/deliveryAreas` keyed by canonical `barangayId`.
 * Tracks strictly the 14 official Bailen barangays' active/inactive coverage state.
 */
export function subscribeToBailenDeliveryAreas(
  onUpdate: (snapshot: LiveDeliveryAreasSnapshot) => void
): () => void {
  const q = query(collection(db, DELIVERY_AREAS_COLLECTION), limit(50));
  return onSnapshot(
    q,
    (snap) => {
      if (snap.empty) {
        onUpdate({ areas: [], canonicalIds: new Set() });
        return;
      }

      const byBarangayId = new Map<
        string,
        { area: DeliveryArea; isCanonicalDoc: boolean; hasCanonicalSchema: boolean }
      >();

      for (const docSnap of snap.docs) {
        const raw = docSnap.data() as Partial<DeliveryArea>;
        const canonicalName = normalizeBailenBarangay(
          raw.barangayName || raw.barangay || raw.barangayId || docSnap.id
        );
        const barangayId = resolveBailenBarangayId(
          raw.barangayId || canonicalName || docSnap.id
        );
        if (!canonicalName || !barangayId) continue;

        const isCanonicalDoc = docSnap.id === barangayId;
        const hasCanonicalSchema = Boolean(raw.barangayId && raw.barangayName);

        const normalized: DeliveryArea = {
          id: barangayId,
          barangayId,
          barangayName: canonicalName,
          municipality: BAILEN_MUNICIPALITY,
          province: BAILEN_PROVINCE,
          city: BAILEN_MUNICIPALITY,
          barangay: canonicalName,
          deliveryFee: 0,
          feeConfigured: true,
          minOrderAmount: 0,
          estimatedTime: String(raw.estimatedTime || '30–45 mins'),
          isActive: Boolean(raw.isActive),
          createdAt: raw.createdAt ?? null,
          updatedAt: raw.updatedAt ?? null,
        };

        const existing = byBarangayId.get(barangayId);
        if (!existing) {
          byBarangayId.set(barangayId, {
            area: normalized,
            isCanonicalDoc,
            hasCanonicalSchema,
          });
        } else {
          // Prefer canonical doc ID / canonical schema / active configured record over stale duplicates
          const incomingScore =
            (isCanonicalDoc ? 4 : 0) +
            (hasCanonicalSchema ? 2 : 0) +
            (normalized.isActive ? 1 : 0);
          const existingScore =
            (existing.isCanonicalDoc ? 4 : 0) +
            (existing.hasCanonicalSchema ? 2 : 0) +
            (existing.area.isActive ? 1 : 0);

          if (incomingScore >= existingScore) {
            byBarangayId.set(barangayId, {
              area: normalized,
              isCanonicalDoc,
              hasCanonicalSchema,
            });
          }
        }
      }

      const canonicalIds = new Set<string>();
      const areas = Array.from(byBarangayId.values())
        .map((entry) => {
          if (entry.isCanonicalDoc && entry.hasCanonicalSchema) {
            canonicalIds.add(entry.area.barangayId!);
          }
          return entry.area;
        })
        .sort(
          (a, b) =>
            getBailenBarangaySortIndex(a.barangay) - getBailenBarangaySortIndex(b.barangay)
        );

      onUpdate({ areas, canonicalIds });
    },
    (error) => {
      try {
        handleFirestoreError(error, OperationType.LIST, DELIVERY_AREAS_COLLECTION);
      } catch {
        // Non-fatal fallback: /api/delivery-areas keeps catalog populated
      }
    }
  );
}
