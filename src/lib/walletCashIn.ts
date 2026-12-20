import {
  collection,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';
import { app, auth, db, handleFirestoreError, OperationType } from './firebase';
import { assertOfficialLaunchModeClient } from './launchMode';
import { uploadMarketplaceImage } from './marketplace';
import { getWalletTimestampMs, roundPeso } from './sellerWallet';
import type {
  CashInRequest,
  CashInRequestStatus,
  GcashPaymentSettings,
  MarketplaceStore,
  WalletReconciliationDiscrepancy,
  WalletReconciliationReport,
  WalletSecurityLog,
} from '../types';

export const DEFAULT_GCASH_PAYMENT_SETTINGS: GcashPaymentSettings = {
  settingId: 'default',
  gcashAccountName: 'Bailen Food Hub Official',
  gcashNumber: '0917 000 0000',
  gcashQrImageUrl: '',
  paymentInstructions:
    'Send the exact cash-in amount via GCash to the official Bailen Food Hub account above, take a screenshot of your receipt, and submit it below with your GCash Reference Number for Admin verification.',
  minCashInAmount: 50,
  maxCashInAmount: 50000,
  enabled: true,
  updatedByAdminUid: '',
  updatedAt: null,
};

const inFlightTransfers = new Set<string>();
const inFlightCashInReviews = new Set<string>();

function sanitizeStr(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, maxLen);
}

function sanitizeId(raw: string, fallback = 'id'): string {
  const cleaned = String(raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  return cleaned || `${fallback}_${Date.now()}`;
}

function formatPhp(n: number): string {
  return `₱${roundPeso(n).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function generateCashInReferenceNumber(): string {
  const ts = Date.now().toString(36).toUpperCase().slice(-6);
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `CIN-${ts}-${rand}`;
}

export function generateWalletTransferIdempotencyKey(sellerUid: string): string {
  const prefix = sanitizeId(sellerUid, 'slr').slice(0, 10);
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function shouldFallbackFromCallableError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();

  if (
    code.includes('failed-precondition') ||
    code.includes('already-exists') ||
    code.includes('invalid-argument') ||
    code.includes('permission-denied') ||
    code.includes('unauthenticated')
  ) {
    return false;
  }

  return (
    code.includes('not-found') ||
    code.includes('unimplemented') ||
    code.includes('unavailable') ||
    code.includes('internal') ||
    code.includes('unknown') ||
    code.includes('deadline-exceeded') ||
    code.includes('aborted') ||
    code.includes('cancelled') ||
    code.includes('resource-exhausted') ||
    msg.includes('failed to fetch') ||
    msg.includes('load failed') ||
    msg.includes('networkerror') ||
    msg.includes('timeout') ||
    msg.includes('cors') ||
    msg.includes('network')
  );
}

async function callCallableWithTimeout<TData, TResult>(
  fnName: string,
  payload: TData,
  timeoutMs = 9000
): Promise<TResult> {
  const fns = getFunctions(app);
  const callable = httpsCallable<TData, TResult>(fns, fnName);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const res = await Promise.race([
      callable(payload),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const timeoutErr = new Error('Cloud Function request timeout');
          (timeoutErr as { code?: string }).code = 'deadline-exceeded';
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);
    return res.data;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function normalizeGcashSettings(raw?: Record<string, unknown> | null): GcashPaymentSettings {
  if (!raw) return DEFAULT_GCASH_PAYMENT_SETTINGS;
  const minAmt = Math.max(1, roundPeso(Number(raw.minCashInAmount ?? DEFAULT_GCASH_PAYMENT_SETTINGS.minCashInAmount)));
  const maxAmt = Math.max(minAmt, roundPeso(Number(raw.maxCashInAmount ?? DEFAULT_GCASH_PAYMENT_SETTINGS.maxCashInAmount)));
  return {
    settingId: 'default',
    gcashAccountName:
      sanitizeStr(raw.gcashAccountName, 120) || DEFAULT_GCASH_PAYMENT_SETTINGS.gcashAccountName,
    gcashNumber: sanitizeStr(raw.gcashNumber, 24) || DEFAULT_GCASH_PAYMENT_SETTINGS.gcashNumber,
    gcashQrImageUrl: sanitizeStr(raw.gcashQrImageUrl, 1000),
    paymentInstructions:
      sanitizeStr(raw.paymentInstructions, 800) ||
      DEFAULT_GCASH_PAYMENT_SETTINGS.paymentInstructions,
    minCashInAmount: minAmt,
    maxCashInAmount: maxAmt,
    enabled: raw.enabled !== false,
    updatedByAdminUid: sanitizeStr(raw.updatedByAdminUid, 128),
    updatedAt: (raw.updatedAt as GcashPaymentSettings['updatedAt']) ?? null,
  };
}

function normalizeCashInRequest(id: string, raw: Record<string, unknown>): CashInRequest {
  const rawStatus = String(raw.status || 'pending_verification');
  const status: CashInRequestStatus =
    rawStatus === 'approved' || rawStatus === 'rejected' ? rawStatus : 'pending_verification';
  return {
    requestId: sanitizeStr(raw.requestId || id, 128),
    referenceNumber: sanitizeStr(raw.referenceNumber, 64) || `CIN-${id.slice(-8).toUpperCase()}`,
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    sellerName: sanitizeStr(raw.sellerName, 100) || 'Partner Seller',
    sellerEmail: sanitizeStr(raw.sellerEmail, 160),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100) || 'Partner Store',
    requestedAmount: Math.max(0, roundPeso(Number(raw.requestedAmount || 0))),
    gcashReferenceNumber: sanitizeStr(raw.gcashReferenceNumber, 80),
    paymentDate: sanitizeStr(raw.paymentDate, 40),
    proofImageUrl: sanitizeStr(raw.proofImageUrl, 1000),
    gcashRecipientNameSnapshot: sanitizeStr(raw.gcashRecipientNameSnapshot, 120),
    gcashRecipientNumberSnapshot: sanitizeStr(raw.gcashRecipientNumberSnapshot, 30),
    status,
    rejectionReason: sanitizeStr(raw.rejectionReason, 300),
    adminNote: sanitizeStr(raw.adminNote, 300),
    verifiedByAdminUid: sanitizeStr(raw.verifiedByAdminUid, 128),
    walletTransactionId: sanitizeStr(raw.walletTransactionId, 128),
    verifiedAt: (raw.verifiedAt as CashInRequest['verifiedAt']) ?? null,
    verifiedAtMs: Number(raw.verifiedAtMs || getWalletTimestampMs(raw.verifiedAt) || 0),
    submittedAtMs: Number(raw.submittedAtMs || getWalletTimestampMs(raw.createdAt) || 0),
    createdAt: (raw.createdAt as CashInRequest['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as CashInRequest['updatedAt']) ?? null,
  };
}

function normalizeReconciliationReport(
  id: string,
  raw: Record<string, unknown>
): WalletReconciliationReport {
  const rawList = Array.isArray(raw.discrepancies) ? raw.discrepancies : [];
  const discrepancies: WalletReconciliationDiscrepancy[] = rawList.map((item) => {
    const r = (item || {}) as Record<string, unknown>;
    return {
      sellerUid: sanitizeStr(r.sellerUid, 128),
      storeId: sanitizeStr(r.storeId, 128),
      storeName: sanitizeStr(r.storeName, 100) || 'Partner Store',
      sellerName: sanitizeStr(r.sellerName, 100) || 'Partner Seller',
      walletBucket: r.walletBucket === 'topup' ? 'topup' : 'earning',
      recordedBalance: roundPeso(Number(r.recordedBalance || 0)),
      ledgerExpectedBalance: roundPeso(Number(r.ledgerExpectedBalance || 0)),
      difference: roundPeso(Number(r.difference || 0)),
      issueType: (r.issueType as WalletReconciliationDiscrepancy['issueType']) || 'balance_mismatch',
      details: sanitizeStr(r.details, 300),
    };
  });
  return {
    reportId: sanitizeStr(raw.reportId || id, 128),
    triggeredByUid: sanitizeStr(raw.triggeredByUid, 128),
    triggerSource:
      raw.triggerSource === 'scheduled_function' ? 'scheduled_function' : 'admin_manual',
    walletsChecked: Math.max(0, Number(raw.walletsChecked || 0)),
    transactionsChecked: Math.max(0, Number(raw.transactionsChecked || 0)),
    discrepancyCount: Math.max(0, Number(raw.discrepancyCount ?? discrepancies.length)),
    status: raw.status === 'discrepancies_found' ? 'discrepancies_found' : 'healthy',
    summary: sanitizeStr(raw.summary, 500),
    discrepancies,
    createdAt: (raw.createdAt as WalletReconciliationReport['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs || getWalletTimestampMs(raw.createdAt) || 0),
  };
}

function normalizeSecurityLog(id: string, raw: Record<string, unknown>): WalletSecurityLog {
  const sev = String(raw.severity || 'info');
  return {
    logId: sanitizeStr(raw.logId || id, 128),
    eventType: (raw.eventType as WalletSecurityLog['eventType']) || 'cashin_submitted',
    severity: sev === 'critical' || sev === 'warning' ? sev : 'info',
    actorUid: sanitizeStr(raw.actorUid, 128),
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    relatedId: sanitizeStr(raw.relatedId, 128),
    amount: roundPeso(Number(raw.amount || 0)),
    message: sanitizeStr(raw.message, 400),
    createdAt: (raw.createdAt as WalletSecurityLog['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs || getWalletTimestampMs(raw.createdAt) || 0),
  };
}

// ============================================================================
// SAFE IMAGE UPLOAD VALIDATION (GCASH RECEIPT PROOF & ADMIN QR CODE)
// ============================================================================

const MAX_PROOF_BYTES = 10 * 1024 * 1024; // 10MB (auto-compressed before saving)

function validateCashInImageFile(file: File, label: string): void {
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

  if (
    isBlockedNonImage ||
    (mime && !mime.startsWith('image/') && mime !== 'application/octet-stream' && !isImageExt)
  ) {
    throw new Error(`Only JPG, PNG, or WEBP ${label} are allowed.`);
  }
  if (file.size <= 0 || file.size > MAX_PROOF_BYTES) {
    throw new Error(`${label.charAt(0).toUpperCase() + label.slice(1)} must be 10 MB or smaller.`);
  }
}

export async function uploadCashInProofImage(file: File): Promise<string> {
  validateCashInImageFile(file, 'receipt screenshots');
  return uploadMarketplaceImage(file, 'cashin');
}

export async function uploadAdminGcashQrImage(file: File): Promise<string> {
  validateCashInImageFile(file, 'QR code images');
  return uploadMarketplaceImage(file, 'gcash_qr');
}

// ============================================================================
// REAL-TIME SUBSCRIPTIONS
// ============================================================================

export function subscribeToGcashPaymentSettings(
  onData: (settings: GcashPaymentSettings) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'gcashPaymentSettings', 'default'),
    (snap) => {
      onData(snap.exists() ? normalizeGcashSettings(snap.data() as Record<string, unknown>) : DEFAULT_GCASH_PAYMENT_SETTINGS);
    },
    (err) => {
      console.warn('GCash settings subscription fallback:', err);
      onData(DEFAULT_GCASH_PAYMENT_SETTINGS);
    }
  );
}

export function subscribeToSellerCashInRequests(
  sellerUid: string,
  onData: (requests: CashInRequest[]) => void
): Unsubscribe {
  const q = query(collection(db, 'cashInRequests'), where('sellerUid', '==', sellerUid));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeCashInRequest(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
      onData(list);
    },
    (err) => {
      console.error('Seller Cash-In requests subscription error:', err);
      onData([]);
    }
  );
}

export function subscribeToAllCashInRequestsAdmin(
  onData: (requests: CashInRequest[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'cashInRequests'),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeCashInRequest(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.submittedAtMs - a.submittedAtMs);
      onData(list);
    },
    (err) => {
      console.error('Admin Cash-In requests subscription error:', err);
      onData([]);
    }
  );
}

export function subscribeToWalletReconciliationReportsAdmin(
  onData: (reports: WalletReconciliationReport[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'walletReconciliationReports'),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeReconciliationReport(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      console.error('Wallet reconciliation reports subscription error:', err);
      onData([]);
    }
  );
}

export function subscribeToWalletSecurityLogsAdmin(
  onData: (logs: WalletSecurityLog[]) => void
): Unsubscribe {
  return onSnapshot(
    collection(db, 'walletSecurityLogs'),
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSecurityLog(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.createdAtMs - a.createdAtMs);
      onData(list);
    },
    (err) => {
      console.error('Wallet security logs subscription error:', err);
      onData([]);
    }
  );
}

// ============================================================================
// HELPER: SECURITY LOG & SELLER NOTIFICATION WRITERS
// ============================================================================

export async function logWalletSecurityEvent(entry: {
  eventType: WalletSecurityLog['eventType'];
  severity: WalletSecurityLog['severity'];
  sellerUid: string;
  storeId: string;
  relatedId: string;
  amount: number;
  message: string;
}): Promise<void> {
  const actorUid = auth.currentUser?.uid;
  if (!actorUid) return;
  const nowMs = Date.now();
  const logId = sanitizeId(`wsec_${nowMs}_${Math.random().toString(36).slice(2, 7)}`);
  try {
    await setDoc(doc(db, 'walletSecurityLogs', logId), {
      logId,
      eventType: entry.eventType,
      severity: entry.severity,
      actorUid,
      sellerUid: sanitizeStr(entry.sellerUid, 128),
      storeId: sanitizeStr(entry.storeId, 128),
      relatedId: sanitizeStr(entry.relatedId, 128),
      amount: roundPeso(Number(entry.amount) || 0),
      message: sanitizeStr(entry.message, 400),
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });
  } catch {
    // Non-fatal
  }
}

async function emitCashInNotification(params: {
  notificationId: string;
  recipientUid: string;
  storeId: string;
  storeName: string;
  type:
    | 'cashin_submitted'
    | 'cashin_approved'
    | 'cashin_rejected'
    | 'wallet_transfer_completed';
  title: string;
  message: string;
  relatedId: string;
  referenceNumber: string;
}): Promise<void> {
  const notifId = sanitizeId(params.notificationId);
  try {
    await setDoc(doc(db, 'notifications', notifId), {
      notificationId: notifId,
      recipientUid: params.recipientUid,
      storeId: sanitizeStr(params.storeId, 128),
      storeName: sanitizeStr(params.storeName, 100) || 'Partner Store',
      type: params.type,
      title: sanitizeStr(params.title, 140),
      message: sanitizeStr(params.message, 600),
      relatedOrderId: sanitizeStr(params.relatedId, 128),
      orderNumber: sanitizeStr(params.referenceNumber, 40),
      actionTarget: 'wallet',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Non-fatal
  }
}

// ============================================================================
// SELLER ACTIONS: MANUAL GCASH CASH-IN & EARNING-TO-TOP-UP TRANSFER
// ============================================================================

export interface SubmitManualCashInInput {
  store: MarketplaceStore;
  sellerName: string;
  sellerEmail: string;
  requestedAmount: number;
  referenceNumber: string;
  gcashReferenceNumber: string;
  paymentDate: string;
  proofImageUrl: string;
  gcashSettings: GcashPaymentSettings;
}

export async function submitManualCashInRequest(
  input: SubmitManualCashInInput
): Promise<{ requestId: string; referenceNumber: string }> {
  await assertOfficialLaunchModeClient('Manual GCash Cash-In requests');
  const uid = auth.currentUser?.uid;
  if (!uid || uid !== input.store.ownerUid) {
    throw new Error('Please sign in with your seller account first.');
  }
  if (input.store.approvalStatus !== 'APPROVED' || !input.store.isActive) {
    throw new Error('Only approved active partner stores can submit Cash-In requests.');
  }
  if (!input.gcashSettings.enabled) {
    throw new Error('Manual GCash Cash-In is temporarily paused by Admin.');
  }

  const amount = roundPeso(Number(input.requestedAmount) || 0);
  if (
    !Number.isFinite(amount) ||
    amount < input.gcashSettings.minCashInAmount ||
    amount > input.gcashSettings.maxCashInAmount
  ) {
    throw new Error(
      `Cash-In amount must be between ${formatPhp(input.gcashSettings.minCashInAmount)} and ${formatPhp(input.gcashSettings.maxCashInAmount)}.`
    );
  }

  const gcashRef = sanitizeStr(input.gcashReferenceNumber, 80);
  const payDate = sanitizeStr(input.paymentDate, 40);
  const proofUrl = sanitizeStr(input.proofImageUrl, 1000);
  const refNum = sanitizeStr(input.referenceNumber, 64) || generateCashInReferenceNumber();

  if (gcashRef.length < 4) {
    throw new Error('Please enter your valid GCash payment reference number (at least 4 characters).');
  }
  if (payDate.length < 4) {
    throw new Error('Please select the date of your GCash payment.');
  }
  if (proofUrl.length < 4) {
    throw new Error('Please upload a clear screenshot of your GCash payment receipt.');
  }

  // 1. Try server-side Cloud Function first (with timeout fallback)
  try {
    const resData = await callCallableWithTimeout<
      Record<string, unknown>,
      { requestId: string; referenceNumber: string }
    >('submitSellerCashInRequest', {
      storeId: input.store.storeId,
      requestedAmount: amount,
      referenceNumber: refNum,
      gcashReferenceNumber: gcashRef,
      paymentDate: payDate,
      proofImageUrl: proofUrl,
    });
    if (resData?.requestId) {
      return { requestId: resData.requestId, referenceNumber: resData.referenceNumber || refNum };
    }
  } catch (fnErr) {
    if (!shouldFallbackFromCallableError(fnErr)) {
      const msg = fnErr instanceof Error ? fnErr.message.replace(/^FirebaseError:\s*/i, '') : String(fnErr);
      throw new Error(msg || 'Could not submit Cash-In request.');
    }
  }

  // 2. Hardened Firestore write fallback (enforced by firestore.rules: pending_verification ONLY)
  const nowMs = Date.now();
  const requestId = sanitizeId(`cinreq_${uid.slice(0, 10)}_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
  const storeName = sanitizeStr(input.store.name, 100) || 'Partner Store';
  const sellerName = sanitizeStr(input.sellerName || input.store.ownerName, 100) || 'Partner Seller';
  const sellerEmail = sanitizeStr(input.sellerEmail || input.store.ownerEmail, 160);

  try {
    await setDoc(doc(db, 'cashInRequests', requestId), {
      requestId,
      referenceNumber: refNum,
      sellerUid: uid,
      sellerName,
      sellerEmail,
      storeId: input.store.storeId,
      storeName,
      requestedAmount: amount,
      gcashReferenceNumber: gcashRef,
      paymentDate: payDate,
      proofImageUrl: proofUrl,
      gcashRecipientNameSnapshot: sanitizeStr(input.gcashSettings.gcashAccountName, 120),
      gcashRecipientNumberSnapshot: sanitizeStr(input.gcashSettings.gcashNumber, 30),
      status: 'pending_verification',
      rejectionReason: '',
      adminNote: '',
      verifiedByAdminUid: '',
      walletTransactionId: '',
      verifiedAt: null,
      verifiedAtMs: 0,
      submittedAtMs: nowMs,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `cashInRequests/${requestId}`);
  }

  await Promise.allSettled([
    emitCashInNotification({
      notificationId: `cin_sub_${requestId}`,
      recipientUid: uid,
      storeId: input.store.storeId,
      storeName,
      type: 'cashin_submitted',
      title: 'Cash-In Request Submitted',
      message: `Your manual GCash cash-in of ${formatPhp(amount)} (Ref: ${refNum}) has been submitted and is pending Admin verification.`,
      relatedId: requestId,
      referenceNumber: refNum,
    }),
    logWalletSecurityEvent({
      eventType: 'cashin_submitted',
      severity: 'info',
      sellerUid: uid,
      storeId: input.store.storeId,
      relatedId: requestId,
      amount,
      message: `Manual GCash cash-in submitted for ${formatPhp(amount)} (GCash Ref: ${gcashRef}).`,
    }),
  ]);

  return { requestId, referenceNumber: refNum };
}

export interface EarningToTopUpTransferResult {
  transferId: string;
  amount: number;
  newEarningBalance: number;
  newTopUpBalance: number;
  deduplicated?: boolean;
}

/**
 * Atomically transfers funds from the seller's Earning Balance (availableBalance)
 * into their Top-Up Balance (topUpBalance). Blocks transfers exceeding transferable
 * Earning Balance (excluding unreserved pending withdrawal requests).
 */
export async function transferSellerEarningToTopUp(params: {
  store: MarketplaceStore;
  amount: number;
  pendingUnreservedWithdrawals: number;
  idempotencyKey?: string;
}): Promise<EarningToTopUpTransferResult> {
  await assertOfficialLaunchModeClient('Wallet balance transfers');
  const uid = auth.currentUser?.uid;
  if (!uid || uid !== params.store.ownerUid) {
    throw new Error('Please sign in with your seller account first.');
  }
  const amount = roundPeso(Number(params.amount) || 0);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Enter a valid transfer amount greater than ₱0.00.');
  }

  const lockKey = `xfer:${uid}`;
  if (inFlightTransfers.has(lockKey)) {
    throw new Error('A wallet transfer is already in progress. Please wait a moment.');
  }

  const idempotencyKey = sanitizeId(
    params.idempotencyKey || generateWalletTransferIdempotencyKey(uid),
    'xfer'
  ).slice(0, 80);

  inFlightTransfers.add(lockKey);
  try {
    // 1. Try server-side Cloud Function first (with timeout fallback)
    try {
      const resData = await callCallableWithTimeout<
        { amount: number; idempotencyKey: string },
        EarningToTopUpTransferResult
      >('transferEarningToTopUp', { amount, idempotencyKey });
      if (resData?.transferId) {
        return resData;
      }
    } catch (fnErr) {
      if (!shouldFallbackFromCallableError(fnErr)) {
        const msg = fnErr instanceof Error ? fnErr.message.replace(/^FirebaseError:\s*/i, '') : String(fnErr);
        throw new Error(msg || 'Could not complete wallet transfer.');
      }
    }

    // 2. Hardened Atomic Firestore Transaction fallback (enforced by firestore.rules)
    const outTxId = `xout_${idempotencyKey}`;
    const inTxId = `xin_${idempotencyKey}`;
    const walletRef = doc(db, 'sellerWallets', uid);
    const outTxRef = doc(db, 'walletTransactions', outTxId);
    const inTxRef = doc(db, 'walletTransactions', inTxId);
    const nowMs = Date.now();
    const pendingHold = Math.max(0, roundPeso(Number(params.pendingUnreservedWithdrawals) || 0));

    const result = await runTransaction(db, async (tx) => {
      const [walletSnap, existingInSnap] = await Promise.all([tx.get(walletRef), tx.get(inTxRef)]);
      if (existingInSnap.exists()) {
        const ex = existingInSnap.data() as Record<string, unknown>;
        return {
          deduplicated: true,
          transferId: inTxId,
          amount: roundPeso(Number(ex.amount) || amount),
          newEarningBalance: roundPeso(Number(walletSnap.data()?.availableBalance) || 0),
          newTopUpBalance: roundPeso(Number(ex.newBalance) || 0),
          storeName: sanitizeStr(ex.storeName || params.store.name, 100),
        };
      }

      if (!walletSnap.exists()) {
        throw new Error('Seller Wallet not found.');
      }
      const wallet = walletSnap.data() as Record<string, unknown>;
      if (String(wallet.walletStatus || 'active') !== 'active') {
        throw new Error('Your Seller Wallet is currently suspended or inactive.');
      }

      const prevEarning = roundPeso(Number(wallet.availableBalance) || 0);
      const prevTopUp = roundPeso(Number(wallet.topUpBalance) || 0);
      const transferable = roundPeso(Math.max(0, prevEarning - pendingHold));

      if (amount > transferable) {
        throw new Error(
          `Insufficient transferable Earning Balance. Available to transfer: ${formatPhp(transferable)}${
            pendingHold > 0 ? ` (after reserving ${formatPhp(pendingHold)} for pending withdrawals)` : ''
          }.`
        );
      }

      const nextEarning = roundPeso(prevEarning - amount);
      const nextTopUp = roundPeso(prevTopUp + amount);
      const storeName = sanitizeStr(wallet.storeName || params.store.name, 100) || 'Partner Store';

      tx.update(walletRef, {
        availableBalance: nextEarning,
        topUpBalance: nextTopUp,
        lastTransactionId: inTxId,
        updatedAt: serverTimestamp(),
      });

      tx.set(outTxRef, {
        transactionId: outTxId,
        sellerUid: uid,
        storeId: params.store.storeId,
        storeName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: '',
        type: 'earning_to_topup_out',
        amount: -amount,
        grossAmount: amount,
        commissionDeduction: 0,
        previousBalance: prevEarning,
        newBalance: nextEarning,
        status: 'completed',
        authorizedSource: 'seller_earning_transfer',
        authorizedByUid: uid,
        description: `Transferred ${formatPhp(amount)} from Earning Balance to Top-Up Balance.`,
        payoutReference: inTxId,
        walletBucket: 'earning',
        sourceWallet: 'earning',
        destinationWallet: 'topup',
        idempotencyKey,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.set(inTxRef, {
        transactionId: inTxId,
        sellerUid: uid,
        storeId: params.store.storeId,
        storeName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: '',
        type: 'earning_to_topup_in',
        amount,
        grossAmount: amount,
        commissionDeduction: 0,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        status: 'completed',
        authorizedSource: 'seller_earning_transfer',
        authorizedByUid: uid,
        description: `Received ${formatPhp(amount)} top-up transfer from Earning Balance.`,
        payoutReference: outTxId,
        walletBucket: 'topup',
        sourceWallet: 'earning',
        destinationWallet: 'topup',
        idempotencyKey,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs + 1,
      });

      return {
        deduplicated: false,
        transferId: inTxId,
        amount,
        newEarningBalance: nextEarning,
        newTopUpBalance: nextTopUp,
        storeName,
      };
    });

    if (!result.deduplicated) {
      await Promise.allSettled([
        emitCashInNotification({
          notificationId: `xfer_${result.transferId}`,
          recipientUid: uid,
          storeId: params.store.storeId,
          storeName: result.storeName,
          type: 'wallet_transfer_completed',
          title: 'Earning-to-Top-Up Transfer Completed',
          message: `${formatPhp(result.amount)} was transferred from your Earning Balance to your Top-Up Balance. New Top-Up Balance: ${formatPhp(result.newTopUpBalance)}.`,
          relatedId: result.transferId,
          referenceNumber: '',
        }),
        logWalletSecurityEvent({
          eventType: 'earning_to_topup_transfer',
          severity: 'info',
          sellerUid: uid,
          storeId: params.store.storeId,
          relatedId: result.transferId,
          amount: result.amount,
          message: `Transferred ${formatPhp(result.amount)} from Earning Balance to Top-Up Balance.`,
        }),
      ]);
    }

    return result;
  } finally {
    inFlightTransfers.delete(lockKey);
  }
}

// ============================================================================
// ADMIN ACTIONS: APPROVE / REJECT CASH-IN, GCASH SETTINGS & RECONCILIATION
// ============================================================================

export async function adminApproveCashInRequest(params: {
  requestId: string;
  adminNote?: string;
}): Promise<{ amount: number; nextTopUp: number; referenceNumber: string }> {
  await assertOfficialLaunchModeClient('Approving Cash-In requests');
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) {
    throw new Error('Admin authentication required.');
  }
  const requestId = sanitizeId(params.requestId, 'req').slice(0, 110);
  if (inFlightCashInReviews.has(requestId)) {
    throw new Error('This Cash-In request is already being verified.');
  }

  const adminNote = sanitizeStr(params.adminNote, 300);
  inFlightCashInReviews.add(requestId);
  try {
    // 1. Try server-side Cloud Function first (with timeout fallback)
    try {
      const resData = await callCallableWithTimeout<
        { requestId: string; adminNote: string },
        { amount: number; nextTopUp: number; referenceNumber: string }
      >('adminApproveCashInRequest', { requestId, adminNote });
      if (resData && typeof resData.nextTopUp === 'number') {
        return resData;
      }
    } catch (fnErr) {
      if (!shouldFallbackFromCallableError(fnErr)) {
        const msg = fnErr instanceof Error ? fnErr.message.replace(/^FirebaseError:\s*/i, '') : String(fnErr);
        throw new Error(msg || 'Could not approve Cash-In request.');
      }
    }

    // 2. Hardened Atomic Firestore Transaction fallback
    const reqRef = doc(db, 'cashInRequests', requestId);
    const txId = `cin_${requestId}`;
    const walletTxRef = doc(db, 'walletTransactions', txId);
    const nowMs = Date.now();

    const result = await runTransaction(db, async (tx) => {
      const [reqSnap, existingTxSnap] = await Promise.all([tx.get(reqRef), tx.get(walletTxRef)]);
      if (!reqSnap.exists()) {
        throw new Error('Cash-In request not found.');
      }
      const req = reqSnap.data() as Record<string, unknown>;
      if (req.status !== 'pending_verification' || existingTxSnap.exists()) {
        throw new Error(`This Cash-In request was already ${String(req.status || 'processed')}. Duplicate approval blocked.`);
      }

      const sellerUid = sanitizeStr(req.sellerUid, 128);
      const storeId = sanitizeStr(req.storeId, 128);
      const storeName = sanitizeStr(req.storeName, 100) || 'Partner Store';
      const sellerName = sanitizeStr(req.sellerName, 100) || 'Partner Seller';
      const sellerEmail = sanitizeStr(req.sellerEmail, 160);
      const amount = roundPeso(Number(req.requestedAmount) || 0);
      const referenceNumber = sanitizeStr(req.referenceNumber, 64);
      const gcashReferenceNumber = sanitizeStr(req.gcashReferenceNumber, 80);

      if (amount <= 0) {
        throw new Error('Invalid cash-in amount.');
      }

      const walletRef = doc(db, 'sellerWallets', sellerUid);
      const walletSnap = await tx.get(walletRef);
      const prevTopUp = walletSnap.exists() ? roundPeso(Number(walletSnap.data()?.topUpBalance) || 0) : 0;
      const prevTotalTopUps = walletSnap.exists() ? roundPeso(Number(walletSnap.data()?.totalTopUps) || 0) : 0;
      const nextTopUp = roundPeso(prevTopUp + amount);
      const nextTotalTopUps = roundPeso(prevTotalTopUps + amount);

      if (!walletSnap.exists()) {
        tx.set(walletRef, {
          sellerUid,
          storeId,
          storeName,
          sellerName,
          sellerEmail,
          availableBalance: 0,
          topUpBalance: nextTopUp,
          pendingBalance: 0,
          totalEarnings: 0,
          totalWithdrawals: 0,
          totalCommissionPaid: 0,
          totalTopUps: nextTotalTopUps,
          totalPromoSpent: 0,
          walletStatus: 'active',
          suspensionReason: '',
          lastTransactionId: txId,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(walletRef, {
          topUpBalance: nextTopUp,
          totalTopUps: nextTotalTopUps,
          lastTransactionId: txId,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(walletTxRef, {
        transactionId: txId,
        sellerUid,
        storeId,
        storeName,
        orderId: '',
        orderNumber: referenceNumber,
        withdrawalRequestId: '',
        type: 'cash_in_credit',
        amount,
        grossAmount: amount,
        commissionDeduction: 0,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        status: 'completed',
        authorizedSource: 'admin_cashin_approval',
        authorizedByUid: adminUid,
        description: `Manual GCash Cash-In Verified (${referenceNumber} · GCash Ref: ${gcashReferenceNumber}).`,
        payoutReference: gcashReferenceNumber,
        walletBucket: 'topup',
        sourceWallet: 'manual_gcash',
        destinationWallet: 'topup',
        cashInRequestId: requestId,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.update(reqRef, {
        status: 'approved',
        adminNote,
        verifiedByAdminUid: adminUid,
        walletTransactionId: txId,
        verifiedAt: serverTimestamp(),
        verifiedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });

      const auditId = sanitizeId(`aud_cin_app_${requestId}`);
      tx.set(doc(db, 'walletAuditLogs', auditId), {
        logId: auditId,
        action: 'cashin_approved',
        adminUid,
        sellerUid,
        storeId,
        relatedId: requestId,
        amount,
        previousBalance: prevTopUp,
        newBalance: nextTopUp,
        reason: adminNote || `Approved manual GCash cash-in (${referenceNumber} · GCash Ref: ${gcashReferenceNumber}).`,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      return { sellerUid, storeId, storeName, amount, prevTopUp, nextTopUp, referenceNumber };
    });

    await Promise.allSettled([
      emitCashInNotification({
        notificationId: `cin_app_${requestId}`,
        recipientUid: result.sellerUid,
        storeId: result.storeId,
        storeName: result.storeName,
        type: 'cashin_approved',
        title: 'Cash-In Approved & Credited',
        message: `${formatPhp(result.amount)} has been verified and credited to your Top-Up Balance (Ref: ${result.referenceNumber}). New Top-Up Balance: ${formatPhp(result.nextTopUp)}.`,
        relatedId: requestId,
        referenceNumber: result.referenceNumber,
      }),
      logWalletSecurityEvent({
        eventType: 'cashin_approved',
        severity: 'info',
        sellerUid: result.sellerUid,
        storeId: result.storeId,
        relatedId: requestId,
        amount: result.amount,
        message: `Admin approved Cash-In ${result.referenceNumber} for ${formatPhp(result.amount)}. Top-Up Balance: ${formatPhp(result.prevTopUp)} -> ${formatPhp(result.nextTopUp)}.`,
      }),
    ]);

    return {
      amount: result.amount,
      nextTopUp: result.nextTopUp,
      referenceNumber: result.referenceNumber,
    };
  } finally {
    inFlightCashInReviews.delete(requestId);
  }
}

export async function adminRejectCashInRequest(params: {
  requestId: string;
  rejectionReason: string;
  adminNote?: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Rejecting Cash-In requests');
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) {
    throw new Error('Admin authentication required.');
  }
  const requestId = sanitizeId(params.requestId);
  const rejectionReason = sanitizeStr(params.rejectionReason, 300);
  const adminNote = sanitizeStr(params.adminNote, 300);
  if (rejectionReason.length < 4) {
    throw new Error('Please enter a clear rejection reason (at least 4 characters).');
  }

  if (inFlightCashInReviews.has(requestId)) {
    throw new Error('This Cash-In request is already being processed.');
  }

  inFlightCashInReviews.add(requestId);
  try {
    // 1. Try server-side Cloud Function first (with timeout fallback)
    try {
      const resData = await callCallableWithTimeout<
        { requestId: string; rejectionReason: string; adminNote: string },
        { status: string }
      >('adminRejectCashInRequest', { requestId, rejectionReason, adminNote });
      if (resData?.status === 'rejected') {
        return;
      }
    } catch (fnErr) {
      if (!shouldFallbackFromCallableError(fnErr)) {
        const msg = fnErr instanceof Error ? fnErr.message.replace(/^FirebaseError:\s*/i, '') : String(fnErr);
        throw new Error(msg || 'Could not reject Cash-In request.');
      }
    }

    // 2. Hardened Atomic Firestore Transaction fallback
    const reqRef = doc(db, 'cashInRequests', requestId);
    const nowMs = Date.now();

    const result = await runTransaction(db, async (tx) => {
      const reqSnap = await tx.get(reqRef);
      if (!reqSnap.exists()) {
        throw new Error('Cash-In request not found.');
      }
      const req = reqSnap.data() as Record<string, unknown>;
      if (req.status !== 'pending_verification') {
        throw new Error(`This Cash-In request is already ${String(req.status)}.`);
      }

      const sellerUid = sanitizeStr(req.sellerUid, 128);
      const storeId = sanitizeStr(req.storeId, 128);
      const storeName = sanitizeStr(req.storeName, 100) || 'Partner Store';
      const amount = roundPeso(Number(req.requestedAmount) || 0);
      const referenceNumber = sanitizeStr(req.referenceNumber, 64);

      tx.update(reqRef, {
        status: 'rejected',
        rejectionReason,
        adminNote,
        verifiedByAdminUid: adminUid,
        walletTransactionId: '',
        verifiedAt: serverTimestamp(),
        verifiedAtMs: nowMs,
        updatedAt: serverTimestamp(),
      });

      const auditId = sanitizeId(`aud_cin_rej_${requestId}`);
      tx.set(doc(db, 'walletAuditLogs', auditId), {
        logId: auditId,
        action: 'cashin_rejected',
        adminUid,
        sellerUid,
        storeId,
        relatedId: requestId,
        amount,
        previousBalance: 0,
        newBalance: 0,
        reason: rejectionReason,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      return { sellerUid, storeId, storeName, amount, referenceNumber };
    });

    await Promise.allSettled([
      emitCashInNotification({
        notificationId: `cin_rej_${requestId}`,
        recipientUid: result.sellerUid,
        storeId: result.storeId,
        storeName: result.storeName,
        type: 'cashin_rejected',
        title: 'Cash-In Request Rejected',
        message: `Your Cash-In request of ${formatPhp(result.amount)} (Ref: ${result.referenceNumber}) was rejected. Reason: ${rejectionReason}`,
        relatedId: requestId,
        referenceNumber: result.referenceNumber,
      }),
      logWalletSecurityEvent({
        eventType: 'cashin_rejected',
        severity: 'warning',
        sellerUid: result.sellerUid,
        storeId: result.storeId,
        relatedId: requestId,
        amount: result.amount,
        message: `Admin rejected Cash-In ${result.referenceNumber} (${formatPhp(result.amount)}). Reason: ${rejectionReason}`,
      }),
    ]);
  } finally {
    inFlightCashInReviews.delete(requestId);
  }
}

export async function adminSaveGcashPaymentSettings(input: {
  gcashAccountName: string;
  gcashNumber: string;
  gcashQrImageUrl: string;
  paymentInstructions: string;
  minCashInAmount: number;
  maxCashInAmount: number;
  enabled: boolean;
}): Promise<void> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) {
    throw new Error('Admin authentication required.');
  }
  const gcashAccountName = sanitizeStr(input.gcashAccountName, 120);
  const gcashNumber = sanitizeStr(input.gcashNumber, 24);
  const gcashQrImageUrl = sanitizeStr(input.gcashQrImageUrl, 1000);
  const paymentInstructions = sanitizeStr(input.paymentInstructions, 800);
  const minCashInAmount = roundPeso(Number(input.minCashInAmount) || 0);
  const maxCashInAmount = roundPeso(Number(input.maxCashInAmount) || 0);
  const enabled = Boolean(input.enabled);

  if (gcashAccountName.length < 2) {
    throw new Error('Please enter the official GCash Account Holder Name.');
  }
  if (gcashNumber.length < 7) {
    throw new Error('Please enter a valid official GCash Mobile Number.');
  }
  if (minCashInAmount <= 0 || maxCashInAmount < minCashInAmount) {
    throw new Error('Maximum Cash-In amount must be greater than or equal to Minimum Cash-In amount.');
  }

  // 1. Try server-side Cloud Function first (with timeout fallback)
  try {
    const resData = await callCallableWithTimeout<Record<string, unknown>, { ok: boolean }>(
      'adminUpdateGcashPaymentSettings',
      {
        gcashAccountName,
        gcashNumber,
        gcashQrImageUrl,
        paymentInstructions,
        minCashInAmount,
        maxCashInAmount,
        enabled,
      }
    );
    if (resData?.ok) return;
  } catch (fnErr) {
    if (!shouldFallbackFromCallableError(fnErr)) {
      const msg = fnErr instanceof Error ? fnErr.message.replace(/^FirebaseError:\s*/i, '') : String(fnErr);
      throw new Error(msg || 'Could not save GCash payment settings.');
    }
  }

  // 2. Direct Admin Firestore write fallback
  const nowMs = Date.now();
  try {
    await setDoc(doc(db, 'gcashPaymentSettings', 'default'), {
      settingId: 'default',
      gcashAccountName,
      gcashNumber,
      gcashQrImageUrl,
      paymentInstructions,
      minCashInAmount,
      maxCashInAmount,
      enabled,
      updatedByAdminUid: adminUid,
      updatedAt: serverTimestamp(),
    });
    const auditId = sanitizeId(`aud_gcash_${nowMs}`);
    await setDoc(doc(db, 'walletAuditLogs', auditId), {
      logId: auditId,
      action: 'gcash_settings_updated',
      adminUid,
      sellerUid: '',
      storeId: '',
      relatedId: 'default',
      amount: 0,
      previousBalance: 0,
      newBalance: 0,
      reason: `Updated official GCash payment details (${gcashAccountName} · ${gcashNumber}; limits ${formatPhp(minCashInAmount)}–${formatPhp(maxCashInAmount)}; ${enabled ? 'enabled' : 'disabled'}).`,
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'gcashPaymentSettings/default');
  }
}

/**
 * Runs a read-only balance reconciliation comparing every Seller Wallet's
 * Earning Balance and Top-Up Balance against the immutable walletTransactions ledger.
 * Flags suspicious discrepancies for Admin investigation WITHOUT overwriting balances.
 */
export async function adminRunWalletReconciliation(): Promise<WalletReconciliationReport> {
  const adminUid = auth.currentUser?.uid;
  if (!adminUid) {
    throw new Error('Admin authentication required.');
  }

  // 1. Try server-side Cloud Function first (with timeout fallback)
  try {
    const resData = await callCallableWithTimeout<Record<string, never>, Record<string, unknown>>(
      'runWalletBalanceReconciliation',
      {},
      15000
    );
    if (resData && resData.reportId) {
      return normalizeReconciliationReport(String(resData.reportId), resData);
    }
  } catch (fnErr) {
    if (!shouldFallbackFromCallableError(fnErr)) {
      const msg = fnErr instanceof Error ? fnErr.message.replace(/^FirebaseError:\s*/i, '') : String(fnErr);
      throw new Error(msg || 'Could not run wallet reconciliation.');
    }
  }

  // 2. Client-side Admin read-only reconciliation audit fallback
  const [walletsSnap, txSnap] = await Promise.all([
    getDocs(collection(db, 'sellerWallets')),
    getDocs(collection(db, 'walletTransactions')),
  ]);

  const txBySeller = new Map<string, Array<Record<string, unknown>>>();
  for (const d of txSnap.docs) {
    const row = d.data() as Record<string, unknown>;
    const uid = sanitizeStr(row.sellerUid, 128);
    if (!uid) continue;
    const list = txBySeller.get(uid) || [];
    list.push({ ...row, transactionId: d.id });
    txBySeller.set(uid, list);
  }

  const discrepancies: WalletReconciliationDiscrepancy[] = [];

  for (const wDoc of walletsSnap.docs) {
    const w = wDoc.data() as Record<string, unknown>;
    const sellerUid = wDoc.id;
    const storeId = sanitizeStr(w.storeId, 128);
    const storeName = sanitizeStr(w.storeName, 100) || 'Partner Store';
    const sellerName = sanitizeStr(w.sellerName, 100) || 'Partner Seller';
    const recordedEarning = roundPeso(Number(w.availableBalance) || 0);
    const recordedTopUp = roundPeso(Number(w.topUpBalance) || 0);

    const txs = txBySeller.get(sellerUid) || [];
    let ledgerEarning = 0;
    let ledgerTopUp = 0;
    const seenCashInIds = new Set<string>();

    for (const tx of txs) {
      const txType = sanitizeStr(tx.type, 40);
      const txBucket = sanitizeStr(tx.walletBucket, 20);
      const amt = roundPeso(Number(tx.amount) || 0);

      if (txType === 'cash_in_credit') {
        const cinId = sanitizeStr(tx.cashInRequestId, 128);
        if (cinId && seenCashInIds.has(cinId)) {
          discrepancies.push({
            sellerUid,
            storeId,
            storeName,
            sellerName,
            walletBucket: 'topup',
            recordedBalance: recordedTopUp,
            ledgerExpectedBalance: roundPeso(ledgerTopUp),
            difference: amt,
            issueType: 'duplicate_credit',
            details: `Duplicate cash_in_credit ledger entry detected for Cash-In request ${cinId}.`,
          });
        }
        if (cinId) seenCashInIds.add(cinId);
        ledgerTopUp = roundPeso(ledgerTopUp + amt);
      } else if (txType === 'earning_to_topup_in' || txType === 'topup_adjustment') {
        ledgerTopUp = roundPeso(ledgerTopUp + amt);
      } else if (txType === 'featured_menu_fee') {
        if (txBucket === 'topup') {
          ledgerTopUp = roundPeso(ledgerTopUp + amt);
        } else {
          ledgerEarning = roundPeso(ledgerEarning + amt);
        }
      } else if (
        txType === 'order_earnings' ||
        txType === 'withdrawal_reservation' ||
        txType === 'withdrawal_refund' ||
        txType === 'admin_adjustment' ||
        txType === 'earning_to_topup_out' ||
        txType === 'commission_refund' ||
        txType === 'promo_shipping_reserve' ||
        txType === 'promo_shipping_refund'
      ) {
        ledgerEarning = roundPeso(ledgerEarning + amt);
      }
    }

    if (recordedEarning < 0) {
      discrepancies.push({
        sellerUid,
        storeId,
        storeName,
        sellerName,
        walletBucket: 'earning',
        recordedBalance: recordedEarning,
        ledgerExpectedBalance: ledgerEarning,
        difference: roundPeso(recordedEarning - ledgerEarning),
        issueType: 'negative_balance',
        details: `Negative Earning Balance detected (${formatPhp(recordedEarning)}).`,
      });
    }
    if (recordedTopUp < 0) {
      discrepancies.push({
        sellerUid,
        storeId,
        storeName,
        sellerName,
        walletBucket: 'topup',
        recordedBalance: recordedTopUp,
        ledgerExpectedBalance: ledgerTopUp,
        difference: roundPeso(recordedTopUp - ledgerTopUp),
        issueType: 'negative_balance',
        details: `Negative Top-Up Balance detected (${formatPhp(recordedTopUp)}).`,
      });
    }
    if (Math.abs(recordedEarning - ledgerEarning) > 0.05) {
      discrepancies.push({
        sellerUid,
        storeId,
        storeName,
        sellerName,
        walletBucket: 'earning',
        recordedBalance: recordedEarning,
        ledgerExpectedBalance: ledgerEarning,
        difference: roundPeso(recordedEarning - ledgerEarning),
        issueType: txs.length === 0 ? 'missing_transaction' : 'balance_mismatch',
        details: `Recorded Earning Balance (${formatPhp(recordedEarning)}) differs from ledger sum (${formatPhp(ledgerEarning)}).`,
      });
    }
    if (Math.abs(recordedTopUp - ledgerTopUp) > 0.05) {
      discrepancies.push({
        sellerUid,
        storeId,
        storeName,
        sellerName,
        walletBucket: 'topup',
        recordedBalance: recordedTopUp,
        ledgerExpectedBalance: ledgerTopUp,
        difference: roundPeso(recordedTopUp - ledgerTopUp),
        issueType: txs.length === 0 ? 'missing_transaction' : 'balance_mismatch',
        details: `Recorded Top-Up Balance (${formatPhp(recordedTopUp)}) differs from ledger sum (${formatPhp(ledgerTopUp)}).`,
      });
    }
  }

  const nowMs = Date.now();
  const reportId = sanitizeId(`recon_${nowMs}`);
  const status = discrepancies.length === 0 ? 'healthy' : 'discrepancies_found';
  const summary =
    discrepancies.length === 0
      ? `All ${walletsSnap.size} seller wallets match ${txSnap.size} ledger transactions with zero discrepancies.`
      : `Flagged ${discrepancies.length} potential balance discrepancy(ies) across ${walletsSnap.size} seller wallets for Admin review. No balances were auto-overwritten.`;

  const payload = {
    reportId,
    triggeredByUid: adminUid,
    triggerSource: 'admin_manual' as const,
    walletsChecked: walletsSnap.size,
    transactionsChecked: txSnap.size,
    discrepancyCount: discrepancies.length,
    status: status as 'healthy' | 'discrepancies_found',
    summary,
    discrepancies: discrepancies.slice(0, 100),
    createdAt: serverTimestamp(),
    createdAtMs: nowMs,
  };

  await setDoc(doc(db, 'walletReconciliationReports', reportId), payload);

  await Promise.allSettled([
    setDoc(doc(db, 'walletAuditLogs', sanitizeId(`aud_recon_${nowMs}`)), {
      logId: sanitizeId(`aud_recon_${nowMs}`),
      action: 'reconciliation_run',
      adminUid,
      sellerUid: '',
      storeId: '',
      relatedId: reportId,
      amount: 0,
      previousBalance: 0,
      newBalance: 0,
      reason: summary.slice(0, 300),
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    }),
    discrepancies.length > 0
      ? logWalletSecurityEvent({
          eventType: 'reconciliation_alert',
          severity: 'critical',
          sellerUid: '',
          storeId: '',
          relatedId: reportId,
          amount: 0,
          message: summary,
        })
      : Promise.resolve(),
  ]);

  return {
    ...payload,
    createdAt: null,
  };
}
