import {
  Timestamp,
  collection,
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
import { db, handleFirestoreError, OperationType } from './firebase';
import { generateSafeId, getTimestampMs, sanitizeStr } from './catalog';
import { recordAdminNotificationIfMissing } from './adminNotifications';
import { createSellerNotification } from './marketplace';
import {
  adminReverseOrderCommission,
  formatPesoAmount,
  generateWalletRecordId,
  roundPeso,
} from './sellerWallet';
import type {
  MarketplaceStore,
  Order,
  PackagingReport,
  PackagingReportReason,
  PackagingReportStatus,
  RefundDispute,
  RefundDisputeStatus,
  SellerAppeal,
  SellerAppealStatus,
  SellerPackagingConfirmation,
  SellerViolation,
  SellerViolationAction,
  SellerViolationStatus,
  SellerViolationType,
  TimestampLike,
} from '../types';

export const PACKAGING_REPORT_REASON_LABELS: Record<PackagingReportReason, string> = {
  unsealed_food: 'Unsealed Food / Missing Tamper Seal',
  leaking_liquid: 'Leaking Soup / Gravy / Drinks',
  unsafe_container: 'Fragile or Unsafe Container',
  missing_items_at_pickup: 'Missing Food Items or Utensils at Pickup',
  incorrect_order_handover: 'Wrong Order Handed Over',
  other: 'Other Packaging / Preparation Issue',
};

export const VIOLATION_EXCLUSION_RULES: string[] = [
  'Customer cancellations (including wrong address or customer no-show) never count as a seller strike.',
  'Rider delays, rider no-shows, or delivery-phase damage never count as a seller strike.',
  'Platform technical outages or system errors never count as a seller strike.',
  'Verified emergencies (calamity, power outage, sudden illness) with timely notice are exempted.',
  'Any valid operational reason approved by Admin adds 0 strikes.',
];

export const VIOLATION_TYPE_LABELS: Record<SellerViolationType, string> = {
  confirmed_order_cancellation: 'Seller Cancelled Confirmed Order Without Valid Reason',
  missed_order_fulfillment: 'Failure to Fulfill Confirmed Order',
  packaging_non_compliance: 'Verified Packaging Non-Compliance',
  unauthorized_price_markup: 'Unauthorized Price Markup / Overcharging',
  repeat_operational_breach: 'Repeated Operational Breach',
  other_policy_breach: 'Seller Policy Violation',
};

export function sanitizeGovernanceId(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
}

/**
 * Pure Three-Strike decision helper:
 * - If exemptedByValidReason is true => 0 strikes added (`exempted`), no suspension.
 * - Strike 1 => `warning`
 * - Strike 2 => `final_warning`
 * - Strike 3+ => `temporary_suspension` (restricts store from new orders while preserving history & withdrawals)
 */
export function calculateNextStrikeAction(params: {
  currentStrikeCount: number;
  exemptedByValidReason?: boolean;
}): {
  nextStrikeCount: number;
  strikeNumber: number;
  actionTaken: SellerViolationAction;
  shouldSuspend: boolean;
} {
  const current = Math.max(0, Math.floor(Number(params.currentStrikeCount || 0)));
  if (params.exemptedByValidReason) {
    return {
      nextStrikeCount: current,
      strikeNumber: 0,
      actionTaken: 'exempted',
      shouldSuspend: false,
    };
  }
  const nextStrikeCount = current + 1;
  if (nextStrikeCount === 1) {
    return {
      nextStrikeCount,
      strikeNumber: 1,
      actionTaken: 'warning',
      shouldSuspend: false,
    };
  }
  if (nextStrikeCount === 2) {
    return {
      nextStrikeCount,
      strikeNumber: 2,
      actionTaken: 'final_warning',
      shouldSuspend: false,
    };
  }
  return {
    nextStrikeCount,
    strikeNumber: nextStrikeCount,
    actionTaken: 'temporary_suspension',
    shouldSuspend: true,
  };
}

export function isStoreSuspensionExpired(
  store: Pick<MarketplaceStore, 'approvalStatus' | 'activeSuspensionUntilMs'>,
  nowMs = Date.now()
): boolean {
  if (store.approvalStatus !== 'SUSPENDED') return false;
  const until = Number(store.activeSuspensionUntilMs || 0);
  return until > 0 && nowMs >= until;
}

export function normalizePackagingReport(
  id: string,
  raw: Record<string, unknown>
): PackagingReport {
  return {
    reportId: String(raw.reportId || id),
    orderId: String(raw.orderId || ''),
    orderNumber: String(raw.orderNumber || ''),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    sellerUid: String(raw.sellerUid || ''),
    riderId: String(raw.riderId || ''),
    riderName: String(raw.riderName || 'Rider'),
    reason: (raw.reason as PackagingReportReason) || 'unsealed_food',
    notes: String(raw.notes || ''),
    evidenceUrl: String(raw.evidenceUrl || ''),
    status: (raw.status as PackagingReportStatus) || 'pending_review',
    linkedViolationId: String(raw.linkedViolationId || ''),
    reviewedByAdminUid: String(raw.reviewedByAdminUid || ''),
    adminNotes: String(raw.adminNotes || ''),
    createdAt: (raw.createdAt as PackagingReport['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs ?? getTimestampMs(raw.createdAt as TimestampLike)),
    updatedAt: (raw.updatedAt as PackagingReport['updatedAt']) ?? null,
  };
}

export function normalizeSellerViolation(
  id: string,
  raw: Record<string, unknown>
): SellerViolation {
  return {
    violationId: String(raw.violationId || id),
    sellerUid: String(raw.sellerUid || ''),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    orderId: String(raw.orderId || ''),
    orderNumber: String(raw.orderNumber || ''),
    reportId: String(raw.reportId || ''),
    violationType: (raw.violationType as SellerViolationType) || 'other_policy_breach',
    strikeNumber: Math.max(0, Math.floor(Number(raw.strikeNumber ?? 0))),
    actionTaken: (raw.actionTaken as SellerViolationAction) || 'warning',
    reason: String(raw.reason || ''),
    validReasonExemption: Boolean(raw.validReasonExemption),
    exemptionNotes: String(raw.exemptionNotes || ''),
    suspensionDays: Number(raw.suspensionDays ?? 0),
    suspensionUntilMs: Number(raw.suspensionUntilMs ?? 0) || null,
    status: (raw.status as SellerViolationStatus) || 'active',
    issuedByAdminUid: String(raw.issuedByAdminUid || ''),
    resolvedByAdminUid: String(raw.resolvedByAdminUid || ''),
    resolutionNote: String(raw.resolutionNote || ''),
    createdAt: (raw.createdAt as SellerViolation['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs ?? getTimestampMs(raw.createdAt as TimestampLike)),
    updatedAt: (raw.updatedAt as SellerViolation['updatedAt']) ?? null,
  };
}

export function normalizeSellerAppeal(
  id: string,
  raw: Record<string, unknown>
): SellerAppeal {
  return {
    appealId: String(raw.appealId || id),
    violationId: String(raw.violationId || ''),
    sellerUid: String(raw.sellerUid || ''),
    sellerName: String(raw.sellerName || ''),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    subject: String(raw.subject || ''),
    explanation: String(raw.explanation || ''),
    evidenceUrl: String(raw.evidenceUrl || ''),
    status: (raw.status as SellerAppealStatus) || 'pending',
    reviewedByAdminUid: String(raw.reviewedByAdminUid || ''),
    adminDecisionNote: String(raw.adminDecisionNote || ''),
    reviewedAt: (raw.reviewedAt as SellerAppeal['reviewedAt']) ?? null,
    createdAt: (raw.createdAt as SellerAppeal['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs ?? getTimestampMs(raw.createdAt as TimestampLike)),
    updatedAt: (raw.updatedAt as SellerAppeal['updatedAt']) ?? null,
  };
}

export function normalizeRefundDispute(
  id: string,
  raw: Record<string, unknown>
): RefundDispute {
  return {
    disputeId: String(raw.disputeId || id),
    orderId: String(raw.orderId || ''),
    orderNumber: String(raw.orderNumber || ''),
    customerId: String(raw.customerId || ''),
    customerName: String(raw.customerName || 'Customer'),
    sellerUid: String(raw.sellerUid || ''),
    storeId: String(raw.storeId || ''),
    storeName: String(raw.storeName || ''),
    refundAmount: roundPeso(Number(raw.refundAmount ?? 0)),
    commissionAmount: roundPeso(Number(raw.commissionAmount ?? 0)),
    reason: String(raw.reason || ''),
    sellerEvidenceNote: String(raw.sellerEvidenceNote || ''),
    status: (raw.status as RefundDisputeStatus) || 'pending',
    deductedFromSellerWallet: Boolean(raw.deductedFromSellerWallet),
    walletTransactionId: String(raw.walletTransactionId || ''),
    commissionReversed: Boolean(raw.commissionReversed),
    adminResolutionNote: String(raw.adminResolutionNote || ''),
    createdByUid: String(raw.createdByUid || ''),
    resolvedByAdminUid: String(raw.resolvedByAdminUid || ''),
    createdAt: (raw.createdAt as RefundDispute['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs ?? getTimestampMs(raw.createdAt as TimestampLike)),
    updatedAt: (raw.updatedAt as RefundDispute['updatedAt']) ?? null,
  };
}

// ============================================================================
// REAL-TIME SUBSCRIPTIONS
// ============================================================================

export function subscribeToOrderPackagingConfirmation(
  orderId: string,
  onData: (conf: SellerPackagingConfirmation | null) => void
): Unsubscribe {
  if (!orderId) {
    onData(null);
    return () => {};
  }
  return onSnapshot(
    doc(db, 'sellerPackagingConfirmations', orderId),
    (snap) => {
      onData(snap.exists() ? (snap.data() as SellerPackagingConfirmation) : null);
    },
    (err) => {
      console.warn(`Packaging confirmation listener note (${orderId}):`, err);
    }
  );
}

export function subscribeToSellerViolations(
  sellerUid: string,
  onData: (items: SellerViolation[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'sellerViolations'),
    where('sellerUid', '==', sellerUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerViolation(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Seller violations listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllSellerViolationsAdmin(
  onData: (items: SellerViolation[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'sellerViolations'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerViolation(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Admin seller violations listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerAppeals(
  sellerUid: string,
  onData: (items: SellerAppeal[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'sellerAppeals'),
    where('sellerUid', '==', sellerUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerAppeal(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Seller appeals listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllSellerAppealsAdmin(
  onData: (items: SellerAppeal[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'sellerAppeals'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerAppeal(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Admin seller appeals listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllPackagingReportsAdmin(
  onData: (items: PackagingReport[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'packagingReports'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePackagingReport(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Admin packaging reports listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerPackagingReports(
  sellerUid: string,
  onData: (items: PackagingReport[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'packagingReports'),
    where('sellerUid', '==', sellerUid),
    limit(60)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizePackagingReport(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Seller packaging reports listener note:', err);
    }
  );
}

export function subscribeToSellerRefundDisputes(
  sellerUid: string,
  onData: (items: RefundDispute[]) => void
): Unsubscribe {
  const q = query(
    collection(db, 'refundDisputes'),
    where('sellerUid', '==', sellerUid),
    limit(100)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeRefundDispute(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Seller refund disputes listener note:', err);
    }
  );
}

export function subscribeToAllRefundDisputesAdmin(
  onData: (items: RefundDispute[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'refundDisputes'), limit(200)),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeRefundDispute(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => (b.createdAtMs || 0) - (a.createdAtMs || 0));
      onData(list);
    },
    (err) => {
      console.warn('Admin refund disputes listener note:', err);
      onError?.(err);
    }
  );
}

// ============================================================================
// RIDER PACKAGING ISSUE REPORTING (NO AUTOMATIC PENALTY)
// ============================================================================

export async function submitPackagingReport(params: {
  order: Order;
  riderId: string;
  riderName: string;
  storeId?: string;
  storeName?: string;
  sellerUid?: string;
  reason: PackagingReportReason;
  notes: string;
  evidenceUrl?: string;
}): Promise<PackagingReport> {
  const cleanNotes = sanitizeStr(params.notes, 400);
  if (cleanNotes.length < 5) {
    throw new Error('Please describe the packaging or pickup issue (at least 5 characters).');
  }

  const orderStoreId = sanitizeStr(
    params.storeId || params.order.storeId || params.order.items[0]?.storeId || '',
    128
  );
  const orderStoreName = sanitizeStr(
    params.storeName || params.order.storeName || params.order.items[0]?.storeName || 'Partner Store',
    100
  );
  let resolvedSellerUid = sanitizeStr(
    params.sellerUid || params.order.sellerUid || params.order.storeOwnerUid || '',
    128
  );

  if (!resolvedSellerUid && orderStoreId) {
    try {
      const storeSnap = await getDoc(doc(db, 'stores', orderStoreId));
      if (storeSnap.exists()) {
        resolvedSellerUid = sanitizeStr(storeSnap.data().ownerUid, 128);
      }
    } catch {
      // Non-fatal fallback
    }
  }

  const reportId = sanitizeGovernanceId(generateSafeId('pkgrpt'));
  const nowMs = Date.now();
  const payload = {
    reportId,
    orderId: params.order.id,
    orderNumber: sanitizeStr(params.order.orderNumber || params.order.id, 60),
    storeId: orderStoreId,
    storeName: orderStoreName,
    sellerUid: resolvedSellerUid,
    riderId: params.riderId,
    riderName: sanitizeStr(params.riderName, 100) || 'Partner Rider',
    reason: params.reason,
    notes: cleanNotes,
    evidenceUrl: sanitizeStr(params.evidenceUrl || '', 500),
    status: 'pending_review' as PackagingReportStatus,
    linkedViolationId: '',
    reviewedByAdminUid: '',
    adminNotes: '',
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'packagingReports', reportId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `packagingReports/${reportId}`);
  }

  // Notify Admin for manual investigation — NEVER issues automatic seller penalties
  await recordAdminNotificationIfMissing({
    notificationId: `pkgrpt_${reportId}`,
    dedupeKey: `pkgrpt_${reportId}`,
    category: 'packaging_report',
    title: `Rider Packaging Report: #${payload.orderNumber}`,
    message: `${payload.riderName} reported "${PACKAGING_REPORT_REASON_LABELS[params.reason]}" at "${orderStoreName}": ${cleanNotes}`,
    customerName: sanitizeStr(params.order.customerName || 'Customer', 100),
    customerId: sanitizeStr(params.order.customerId || '', 128),
    orderId: params.order.id,
    orderNumber: payload.orderNumber,
    riderName: payload.riderName,
    previousStatus: String(params.order.status || ''),
    newStatus: 'pending_review',
    totalAmount: Number(params.order.totalAmount || 0),
    storeId: orderStoreId,
    storeName: orderStoreName,
    sellerUid: resolvedSellerUid,
    requestId: reportId,
    actionTarget: 'seller_governance',
    eventTimestampMs: nowMs,
  });

  return {
    ...payload,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}

export async function adminReviewPackagingReport(params: {
  report: PackagingReport;
  adminUid: string;
  decision: 'reviewed_valid' | 'dismissed';
  adminNotes: string;
}): Promise<void> {
  const cleanNote = sanitizeStr(params.adminNotes, 300);
  if (cleanNote.length < 4) {
    throw new Error('Please enter Admin review notes (at least 4 characters).');
  }
  try {
    await updateDoc(doc(db, 'packagingReports', params.report.reportId), {
      status: params.decision,
      adminNotes: cleanNote,
      reviewedByAdminUid: sanitizeStr(params.adminUid, 128),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `packagingReports/${params.report.reportId}`);
  }
}

// ============================================================================
// ADMIN THREE-STRIKE VIOLATIONS, EXEMPTIONS & SUSPENSION MANAGEMENT
// ============================================================================

export async function adminLogSellerViolation(params: {
  store: Pick<
    MarketplaceStore,
    'storeId' | 'ownerUid' | 'name' | 'ownerName' | 'strikeCount' | 'approvalStatus' | 'isActive' | 'isOpen'
  >;
  adminUid: string;
  violationType: SellerViolationType;
  reason: string;
  exemptedByValidReason?: boolean;
  exemptionNotes?: string;
  suspensionDays?: number;
  orderId?: string;
  orderNumber?: string;
  reportId?: string;
}): Promise<{
  violation: SellerViolation;
  actionTaken: SellerViolationAction;
  nextStrikeCount: number;
  suspended: boolean;
}> {
  const { store, adminUid } = params;
  const cleanReason = sanitizeStr(params.reason, 400);
  if (cleanReason.length < 5) {
    throw new Error('Please provide a clear violation or incident description (at least 5 characters).');
  }

  const exempted = Boolean(params.exemptedByValidReason);
  const cleanExemptionNotes = sanitizeStr(params.exemptionNotes || '', 300);
  if (exempted && cleanExemptionNotes.length < 4) {
    throw new Error('Please explain the verified valid reason for granting an exemption (0 strikes).');
  }

  const violationId = sanitizeGovernanceId(generateSafeId('sviol'));
  const nowMs = Date.now();
  const suspensionDays = Math.max(1, Math.min(90, Math.floor(Number(params.suspensionDays || 7))));
  const storeRef = doc(db, 'stores', store.storeId);
  const userRef = doc(db, 'users', store.ownerUid);
  const violationRef = doc(db, 'sellerViolations', violationId);

  let resolvedResult: {
    actionTaken: SellerViolationAction;
    nextStrikeCount: number;
    strikeNumber: number;
    shouldSuspend: boolean;
    suspensionUntilMs: number | null;
  } = {
    actionTaken: 'warning',
    nextStrikeCount: 1,
    strikeNumber: 1,
    shouldSuspend: false,
    suspensionUntilMs: null,
  };

  try {
    await runTransaction(db, async (tx) => {
      const [storeSnap, userSnap] = await Promise.all([tx.get(storeRef), tx.get(userRef)]);
      if (!storeSnap.exists()) {
        throw new Error('Target partner store record could not be found.');
      }
      const liveStore = storeSnap.data() as Record<string, unknown>;
      const currentStrikes = Math.max(0, Math.floor(Number(liveStore.strikeCount ?? store.strikeCount ?? 0)));
      const decision = calculateNextStrikeAction({
        currentStrikeCount: currentStrikes,
        exemptedByValidReason: exempted,
      });

      const suspensionUntilMs = decision.shouldSuspend
        ? nowMs + suspensionDays * 24 * 60 * 60 * 1000
        : null;

      resolvedResult = {
        ...decision,
        suspensionUntilMs,
      };

      tx.set(violationRef, {
        violationId,
        sellerUid: store.ownerUid,
        storeId: store.storeId,
        storeName: sanitizeStr(String(liveStore.name || store.name || ''), 100),
        orderId: sanitizeStr(params.orderId || '', 128),
        orderNumber: sanitizeStr(params.orderNumber || '', 60),
        reportId: sanitizeStr(params.reportId || '', 128),
        violationType: params.violationType,
        strikeNumber: decision.strikeNumber,
        actionTaken: decision.actionTaken,
        reason: cleanReason,
        validReasonExemption: exempted,
        exemptionNotes: cleanExemptionNotes,
        suspensionDays: decision.shouldSuspend ? suspensionDays : 0,
        suspensionUntilMs,
        status: exempted ? ('exempted' as SellerViolationStatus) : ('active' as SellerViolationStatus),
        issuedByAdminUid: sanitizeStr(adminUid, 128),
        resolvedByAdminUid: '',
        resolutionNote: '',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });

      const storePatch: Record<string, unknown> = {
        strikeCount: decision.nextStrikeCount,
        updatedAt: serverTimestamp(),
      };

      if (decision.shouldSuspend) {
        // Suspended sellers remain restricted from Customer Marketplace & new orders,
        // while keeping dashboard access, historical data, and Earning Balance withdrawals intact!
        storePatch.approvalStatus = 'SUSPENDED';
        storePatch.isActive = false;
        storePatch.isOpen = false;
        storePatch.isFeatured = false;
        storePatch.featuredActive = false;
        storePatch.activeSuspensionUntilMs = suspensionUntilMs;
        storePatch.suspensionReason = sanitizeStr(
          `3-Strike Policy Suspension (${suspensionDays} days): ${cleanReason}`,
          260
        );
        if (userSnap.exists()) {
          tx.update(userRef, {
            sellerStatus: 'SUSPENDED',
            updatedAt: serverTimestamp(),
          });
        }
      }

      tx.update(storeRef, storePatch);

      if (params.reportId) {
        tx.update(doc(db, 'packagingReports', params.reportId), {
          status: exempted ? 'dismissed' : 'strike_issued',
          linkedViolationId: violationId,
          reviewedByAdminUid: sanitizeStr(adminUid, 128),
          adminNotes: exempted ? cleanExemptionNotes : cleanReason.slice(0, 240),
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `sellerViolations/${violationId}`);
  }

  // IMPORTANT: Per Suspended Seller Account Protection policy, DO NOT freeze sellerWallets on strike suspension!
  // Legitimate verified Earning Balance remains withdrawable unless Admin explicitly suspends the wallet for fraud.

  const actionTitle =
    resolvedResult.actionTaken === 'exempted'
      ? `Incident Logged (Exempted — 0 Strikes): ${store.name}`
      : resolvedResult.actionTaken === 'temporary_suspension'
      ? `3rd Strike — Temporary Store Suspension (${store.name})`
      : resolvedResult.actionTaken === 'final_warning'
      ? `2nd Strike — Final Warning Notice (${store.name})`
      : `1st Strike — Formal Warning Notice (${store.name})`;

  const actionBody =
    resolvedResult.actionTaken === 'exempted'
      ? `Admin reviewed incident (${VIOLATION_TYPE_LABELS[params.violationType]}) and granted a Valid Reason Exemption (0 strikes added). Note: ${cleanExemptionNotes}`
      : resolvedResult.actionTaken === 'temporary_suspension'
      ? `Your store reached Strike ${resolvedResult.strikeNumber}/3 and has been temporarily suspended for ${suspensionDays} days from accepting new orders or running promotions. Your existing earnings, wallet balance, and order records remain protected — you can submit an explanation or appeal anytime from Policy & Appeals.`
      : `Strike ${resolvedResult.strikeNumber}/3 issued: ${cleanReason}. Please adhere to Bailen Food Hub fulfillment & packaging policies. You may submit an appeal in Compliance & Appeals if you have a valid reason.`;

  await createSellerNotification({
    notificationId: `viol_${violationId}`,
    recipientUid: store.ownerUid,
    storeId: store.storeId,
    storeName: store.name,
    type: 'seller_violation',
    title: actionTitle,
    message: actionBody,
    relatedOrderId: params.orderId || '',
    orderNumber: params.orderNumber || '',
    actionTarget: 'governance',
  });

  const violation: SellerViolation = {
    violationId,
    sellerUid: store.ownerUid,
    storeId: store.storeId,
    storeName: store.name,
    orderId: params.orderId || '',
    orderNumber: params.orderNumber || '',
    reportId: params.reportId || '',
    violationType: params.violationType,
    strikeNumber: resolvedResult.strikeNumber,
    actionTaken: resolvedResult.actionTaken,
    reason: cleanReason,
    validReasonExemption: exempted,
    exemptionNotes: cleanExemptionNotes,
    suspensionDays: resolvedResult.shouldSuspend ? suspensionDays : 0,
    suspensionUntilMs: resolvedResult.suspensionUntilMs,
    status: exempted ? 'exempted' : 'active',
    issuedByAdminUid: adminUid,
    createdAt: nowMs,
    createdAtMs: nowMs,
    updatedAt: nowMs,
  };

  return {
    violation,
    actionTaken: resolvedResult.actionTaken,
    nextStrikeCount: resolvedResult.nextStrikeCount,
    suspended: resolvedResult.shouldSuspend,
  };
}

// ============================================================================
// SELLER APPEALS & REINSTATEMENT
// ============================================================================

export async function submitSellerAppeal(params: {
  store: Pick<MarketplaceStore, 'storeId' | 'ownerUid' | 'ownerName' | 'name'>;
  violationId?: string;
  subject: string;
  explanation: string;
  evidenceUrl?: string;
}): Promise<SellerAppeal> {
  const cleanSubject = sanitizeStr(params.subject, 140);
  const cleanExplanation = sanitizeStr(params.explanation, 800);
  if (cleanSubject.length < 4) {
    throw new Error('Please enter an appeal subject (at least 4 characters).');
  }
  if (cleanExplanation.length < 10) {
    throw new Error('Please explain your appeal clearly (at least 10 characters).');
  }

  const appealId = sanitizeGovernanceId(generateSafeId('sappl'));
  const nowMs = Date.now();
  const payload = {
    appealId,
    violationId: sanitizeStr(params.violationId || '', 128),
    sellerUid: params.store.ownerUid,
    sellerName: sanitizeStr(params.store.ownerName || 'Partner Seller', 100),
    storeId: params.store.storeId,
    storeName: sanitizeStr(params.store.name, 100),
    subject: cleanSubject,
    explanation: cleanExplanation,
    evidenceUrl: sanitizeStr(params.evidenceUrl || '', 500),
    status: 'pending' as SellerAppealStatus,
    reviewedByAdminUid: '',
    adminDecisionNote: '',
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'sellerAppeals', appealId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `sellerAppeals/${appealId}`);
  }

  await recordAdminNotificationIfMissing({
    notificationId: `appeal_${appealId}`,
    dedupeKey: `appeal_${appealId}`,
    category: 'seller_appeal',
    title: `Seller Appeal Submitted: ${payload.storeName}`,
    message: `${payload.sellerName} submitted an appeal ("${cleanSubject}"): ${cleanExplanation.slice(0, 180)}`,
    customerName: '',
    customerId: '',
    orderId: '',
    orderNumber: '',
    riderName: '',
    previousStatus: 'pending',
    newStatus: 'pending',
    totalAmount: 0,
    storeId: payload.storeId,
    storeName: payload.storeName,
    sellerName: payload.sellerName,
    sellerUid: payload.sellerUid,
    requestId: appealId,
    actionTarget: 'seller_governance',
    eventTimestampMs: nowMs,
  });

  return {
    ...payload,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}

export async function adminResolveSellerAppeal(params: {
  appeal: SellerAppeal;
  store?: Pick<MarketplaceStore, 'storeId' | 'ownerUid' | 'name' | 'strikeCount' | 'approvalStatus'> | null;
  adminUid: string;
  decision: 'approved_reinstated' | 'rejected';
  adminDecisionNote: string;
  resetAllStrikesOnReinstate?: boolean;
}): Promise<void> {
  const { appeal, adminUid, decision } = params;
  const cleanNote = sanitizeStr(params.adminDecisionNote, 400);
  if (cleanNote.length < 4) {
    throw new Error('Please provide a clear Admin decision note (at least 4 characters).');
  }

  const appealRef = doc(db, 'sellerAppeals', appeal.appealId);
  const storeRef = doc(db, 'stores', appeal.storeId);
  const userRef = doc(db, 'users', appeal.sellerUid);
  const violationRef = appeal.violationId ? doc(db, 'sellerViolations', appeal.violationId) : null;

  try {
    await runTransaction(db, async (tx) => {
      const [appealSnap, storeSnap, userSnap, violationSnap] = await Promise.all([
        tx.get(appealRef),
        tx.get(storeRef),
        tx.get(userRef),
        violationRef ? tx.get(violationRef) : Promise.resolve(null),
      ]);

      if (!appealSnap.exists()) {
        throw new Error('Seller appeal record could not be found.');
      }

      tx.update(appealRef, {
        status: decision,
        adminDecisionNote: cleanNote,
        reviewedByAdminUid: sanitizeStr(adminUid, 128),
        reviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      if (decision === 'approved_reinstated') {
        let nextStrikes = Number(storeSnap.data()?.strikeCount ?? 0);
        if (violationSnap?.exists() && violationSnap.data().status === 'active') {
          const hadStrike = Number(violationSnap.data().strikeNumber || 0) > 0;
          tx.update(violationRef!, {
            status: 'dismissed',
            resolvedByAdminUid: sanitizeStr(adminUid, 128),
            resolutionNote: `Appeal approved: ${cleanNote}`.slice(0, 300),
            updatedAt: serverTimestamp(),
          });
          if (hadStrike) {
            nextStrikes = Math.max(0, nextStrikes - 1);
          }
        }
        if (params.resetAllStrikesOnReinstate) {
          nextStrikes = 0;
        }

        if (storeSnap.exists()) {
          const storeUpdate: Record<string, unknown> = {
            strikeCount: Math.max(0, nextStrikes),
            updatedAt: serverTimestamp(),
          };
          if (storeSnap.data().approvalStatus === 'SUSPENDED') {
            storeUpdate.approvalStatus = 'APPROVED';
            storeUpdate.isActive = true;
            storeUpdate.activeSuspensionUntilMs = null;
            storeUpdate.suspensionReason = '';
            if (userSnap.exists()) {
              tx.update(userRef, {
                sellerStatus: 'APPROVED',
                updatedAt: serverTimestamp(),
              });
            }
          }
          tx.update(storeRef, storeUpdate);
        }
      }
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sellerAppeals/${appeal.appealId}`);
  }

  await createSellerNotification({
    notificationId: `applres_${appeal.appealId}`,
    recipientUid: appeal.sellerUid,
    storeId: appeal.storeId,
    storeName: appeal.storeName,
    type: 'seller_appeal_update',
    title:
      decision === 'approved_reinstated'
        ? `Appeal Approved — Store Restored (${appeal.storeName})`
        : `Appeal Decision (${appeal.storeName})`,
    message:
      decision === 'approved_reinstated'
        ? `Your appeal "${appeal.subject}" was approved! ${cleanNote}`
        : `Your appeal "${appeal.subject}" was not approved. Admin note: ${cleanNote}`,
    actionTarget: 'governance',
  });
}

export async function adminReinstateSuspendedStore(params: {
  store: MarketplaceStore;
  adminUid: string;
  reason: string;
  resetStrikeCount?: boolean;
}): Promise<void> {
  const { store, adminUid, resetStrikeCount } = params;
  const cleanReason = sanitizeStr(params.reason, 300) || 'Store reinstated after Admin review.';

  const batch = writeBatch(db);
  batch.update(doc(db, 'stores', store.storeId), {
    approvalStatus: 'APPROVED',
    isActive: true,
    activeSuspensionUntilMs: null,
    suspensionReason: '',
    rejectionReason: '',
    ...(resetStrikeCount ? { strikeCount: 0 } : {}),
    updatedAt: serverTimestamp(),
  });

  const userSnap = await getDoc(doc(db, 'users', store.ownerUid)).catch(() => null);
  if (userSnap?.exists()) {
    const existingRole = String(userSnap.data()?.role || 'seller');
    batch.update(doc(db, 'users', store.ownerUid), {
      role: existingRole === 'admin' ? 'admin' : 'seller',
      sellerStatus: 'APPROVED',
      updatedAt: serverTimestamp(),
    });
  }

  // Also close any active suspension violations nicely if strike count is reset
  if (resetStrikeCount) {
    try {
      const violSnap = await getDocs(
        query(collection(db, 'sellerViolations'), where('storeId', '==', store.storeId), limit(40))
      );
      violSnap.docs.forEach((d) => {
        if (d.data().status === 'active') {
          batch.update(d.ref, {
            status: 'dismissed',
            resolvedByAdminUid: sanitizeStr(adminUid, 128),
            resolutionNote: `Store reinstated: ${cleanReason}`.slice(0, 260),
            updatedAt: serverTimestamp(),
          });
        }
      });
    } catch {
      // Non-fatal
    }
  }

  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stores/${store.storeId}`);
  }

  await createSellerNotification({
    notificationId: `reinstate_${store.storeId}_${Date.now().toString(36)}`,
    recipientUid: store.ownerUid,
    storeId: store.storeId,
    storeName: store.name,
    type: 'store_status',
    title: `Store Reinstated: ${store.name}`,
    message: `Your store "${store.name}" has been reinstated and restored to APPROVED status. ${cleanReason}`,
    actionTarget: 'governance',
  });
}

// ============================================================================
// REFUND & PAYMENT DISPUTES
// ============================================================================

export async function adminCreateRefundDispute(params: {
  orderId: string;
  orderNumber: string;
  customerId?: string;
  customerName: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  refundAmount: number;
  commissionAmount?: number;
  reason: string;
  adminUid: string;
}): Promise<RefundDispute> {
  const refundAmount = roundPeso(Number(params.refundAmount));
  if (!Number.isFinite(refundAmount) || refundAmount <= 0) {
    throw new Error('Refund amount must be greater than ₱0.00.');
  }
  const cleanReason = sanitizeStr(params.reason, 400);
  if (cleanReason.length < 5) {
    throw new Error('Please describe the verified refund dispute reason.');
  }

  const disputeId = sanitizeGovernanceId(generateSafeId('rdisp'));
  const nowMs = Date.now();
  const payload = {
    disputeId,
    orderId: sanitizeStr(params.orderId, 128),
    orderNumber: sanitizeStr(params.orderNumber || params.orderId, 60),
    customerId: sanitizeStr(params.customerId || '', 128),
    customerName: sanitizeStr(params.customerName || 'Customer', 100),
    sellerUid: params.sellerUid,
    storeId: params.storeId,
    storeName: sanitizeStr(params.storeName, 100),
    refundAmount,
    commissionAmount: Math.max(0, roundPeso(Number(params.commissionAmount || 0))),
    reason: cleanReason,
    sellerEvidenceNote: '',
    status: 'pending' as RefundDisputeStatus,
    deductedFromSellerWallet: false,
    walletTransactionId: '',
    commissionReversed: false,
    adminResolutionNote: '',
    createdByUid: sanitizeStr(params.adminUid, 128),
    resolvedByAdminUid: '',
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'refundDisputes', disputeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `refundDisputes/${disputeId}`);
  }

  await createSellerNotification({
    notificationId: `rdisp_${disputeId}`,
    recipientUid: params.sellerUid,
    storeId: params.storeId,
    storeName: params.storeName,
    type: 'refund_dispute_update',
    title: `Refund / Payment Dispute Opened (#${payload.orderNumber})`,
    message: `Admin logged a refund dispute for Order #${payload.orderNumber} (${formatPesoAmount(refundAmount)}): ${cleanReason}. You may submit your explanation before final resolution.`,
    relatedOrderId: payload.orderId,
    orderNumber: payload.orderNumber,
    actionTarget: 'governance',
  });

  return {
    ...payload,
    createdAt: nowMs,
    updatedAt: nowMs,
  };
}

export async function sellerSubmitRefundDisputeResponse(params: {
  dispute: RefundDispute;
  sellerEvidenceNote: string;
}): Promise<void> {
  const cleanNote = sanitizeStr(params.sellerEvidenceNote, 500);
  if (cleanNote.length < 5) {
    throw new Error('Please enter your response or evidence note (at least 5 characters).');
  }
  try {
    await updateDoc(doc(db, 'refundDisputes', params.dispute.disputeId), {
      sellerEvidenceNote: cleanNote,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `refundDisputes/${params.dispute.disputeId}`);
  }
}

export async function adminProcessRefundDispute(params: {
  dispute: RefundDispute;
  adminUid: string;
  nextStatus: Exclude<RefundDisputeStatus, 'pending'>;
  adminResolutionNote: string;
  deductFromSellerEarnings?: boolean;
  reverseCommissionIfEligible?: boolean;
}): Promise<void> {
  const { dispute, adminUid, nextStatus } = params;
  const cleanNote = sanitizeStr(params.adminResolutionNote, 400);
  if (cleanNote.length < 4) {
    throw new Error('Please provide a clear Admin resolution note (at least 4 characters).');
  }

  const shouldDeduct =
    (nextStatus === 'approved' || nextStatus === 'completed') &&
    Boolean(params.deductFromSellerEarnings) &&
    !dispute.deductedFromSellerWallet &&
    dispute.refundAmount > 0;

  const txId = shouldDeduct ? generateWalletRecordId('rfd_ded') : dispute.walletTransactionId || '';
  const logId = generateWalletRecordId('log_rfd');
  const nowMs = Date.now();

  const disputeRef = doc(db, 'refundDisputes', dispute.disputeId);
  const walletRef = doc(db, 'sellerWallets', dispute.sellerUid);

  try {
    await runTransaction(db, async (tx) => {
      const [disputeSnap, walletSnap] = await Promise.all([
        tx.get(disputeRef),
        shouldDeduct ? tx.get(walletRef) : Promise.resolve(null),
      ]);
      if (!disputeSnap.exists()) {
        throw new Error('Refund dispute record not found.');
      }
      const liveDispute = disputeSnap.data() as Record<string, unknown>;
      const alreadyDeducted = Boolean(liveDispute.deductedFromSellerWallet);

      let appliedDeduction = false;
      if (shouldDeduct && !alreadyDeducted && walletSnap?.exists()) {
        const wData = walletSnap.data() as Record<string, unknown>;
        const prevAvail = roundPeso(Number(wData.availableBalance || 0));
        const dedAmount = Math.min(prevAvail, roundPeso(dispute.refundAmount));
        if (dedAmount > 0) {
          const nextAvail = roundPeso(prevAvail - dedAmount);
          tx.update(walletRef, {
            availableBalance: nextAvail,
            lastTransactionId: txId,
            updatedAt: serverTimestamp(),
          });

          tx.set(doc(db, 'walletTransactions', txId), {
            transactionId: txId,
            sellerUid: dispute.sellerUid,
            storeId: dispute.storeId,
            storeName: dispute.storeName,
            orderId: dispute.orderId,
            orderNumber: dispute.orderNumber,
            withdrawalRequestId: '',
            type: 'refund_dispute_deduction',
            amount: -dedAmount,
            grossAmount: dedAmount,
            commissionDeduction: 0,
            previousBalance: prevAvail,
            newBalance: nextAvail,
            status: 'completed',
            authorizedSource: 'refund_dispute_resolution',
            authorizedByUid: sanitizeStr(adminUid, 128),
            description: `Verified Refund Dispute Deduction (#${dispute.orderNumber}): ${cleanNote}`.slice(0, 300),
            payoutReference: dispute.disputeId,
            walletBucket: 'earning',
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
          });

          tx.set(doc(db, 'walletAuditLogs', logId), {
            logId,
            action: 'manual_adjustment',
            adminUid: sanitizeStr(adminUid, 128),
            sellerUid: dispute.sellerUid,
            storeId: dispute.storeId,
            relatedId: dispute.disputeId,
            amount: -dedAmount,
            previousBalance: prevAvail,
            newBalance: nextAvail,
            reason: `Refund Dispute ${nextStatus} (#${dispute.orderNumber}): ${cleanNote}`.slice(0, 300),
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
          });
          appliedDeduction = true;
        }
      }

      tx.update(disputeRef, {
        status: nextStatus,
        adminResolutionNote: cleanNote,
        resolvedByAdminUid: sanitizeStr(adminUid, 128),
        deductedFromSellerWallet: alreadyDeducted || appliedDeduction,
        ...(appliedDeduction ? { walletTransactionId: txId } : {}),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `refundDisputes/${dispute.disputeId}`);
  }

  // Optional idempotent commission reversal if refund dispute approved/completed and order commission exists
  if (
    (nextStatus === 'approved' || nextStatus === 'completed') &&
    params.reverseCommissionIfEligible &&
    dispute.orderId &&
    !dispute.commissionReversed
  ) {
    try {
      const rev = await adminReverseOrderCommission({
        orderId: dispute.orderId,
        orderNumber: dispute.orderNumber || dispute.orderId,
        sellerUid: dispute.sellerUid,
        storeId: dispute.storeId,
        storeName: dispute.storeName,
        adminUid,
        reason: `Refund Dispute #${dispute.disputeId}: ${cleanNote}`,
      });
      if (rev.reversed || rev.alreadyReversed) {
        await updateDoc(disputeRef, {
          commissionReversed: true,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }
    } catch {
      // Non-fatal if pre-launch or no commission existed
    }
  }

  await createSellerNotification({
    notificationId: `rdispres_${dispute.disputeId}_${nextStatus}`,
    recipientUid: dispute.sellerUid,
    storeId: dispute.storeId,
    storeName: dispute.storeName,
    type: 'refund_dispute_update',
    title: `Refund Dispute ${nextStatus.toUpperCase()} (#${dispute.orderNumber})`,
    message: `Refund dispute for Order #${dispute.orderNumber} (${formatPesoAmount(dispute.refundAmount)}) was marked ${nextStatus.toUpperCase()}. Admin note: ${cleanNote}`,
    relatedOrderId: dispute.orderId,
    orderNumber: dispute.orderNumber,
    actionTarget: 'governance',
  });
}
