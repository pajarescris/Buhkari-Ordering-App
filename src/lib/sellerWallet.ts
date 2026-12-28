import {
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  where,
  type Unsubscribe,
} from 'firebase/firestore';
import { apiRequest, isNativeBundledApp } from './api';
import { db, handleFirestoreError, OperationType } from './firebase';
import { assertOfficialLaunchModeClient } from './launchMode';
import {
  FLAGSHIP_STORE_ID,
  type CommissionTransaction,
  type KycVerificationStatus,
  type MarketplaceStore,
  type Order,
  type RiderCodCollection,
  type RiderCollectionSellerAllocation,
  type SellerCommissionConfig,
  type SellerNotificationType,
  type SellerPayoutAccount,
  type SellerWallet,
  type SellerWalletStatus,
  type StoreApprovalStatus,
  type WalletAuditLog,
  type WalletAuthorizedSource,
  type WalletSettings,
  type WalletTransaction,
  type WithdrawalMethod,
  type WithdrawalRequest,
} from '../types';

export const DEFAULT_WALLET_SETTINGS: WalletSettings = {
  settingId: 'default',
  commissionRatePercent: 10,
  minWithdrawalAmount: 100,
  maxWithdrawalAmount: 50000,
  requireKycForWithdrawal: true,
  updatedByAdminUid: 'system',
  updatedAt: null,
};

export function getKycWithdrawalMessage(status: KycVerificationStatus | undefined | null): string {
  switch (status) {
    case 'pending':
      return 'Your KYC application is under review. Please wait for admin approval.';
    case 'rejected':
      return "Your KYC application was rejected. Please review the admin's remarks and resubmit your documents.";
    case 'verified':
      return 'Your account is verified. You can now withdraw your available earnings.';
    case 'not_submitted':
    default:
      return 'Complete your KYC verification to withdraw your earnings.';
  }
}

export function generateWithdrawalIdempotencyKey(sellerUid: string): string {
  const uidPart = sanitizeStr(sellerUid, 12).replace(/[^a-zA-Z0-9]/g, '') || 'seller';
  const rand = Math.random().toString(36).slice(2, 10);
  return `${uidPart}_${Date.now().toString(36)}_${rand}`;
}

function sanitizeStr(value: unknown, maxLen: number): string {
  return String(value ?? '')
    .trim()
    .slice(0, maxLen);
}

export function roundPeso(value: number): number {
  return Math.round((Number(value || 0) + Number.EPSILON) * 100) / 100;
}

export function formatPesoAmount(value: number): string {
  return `₱${Number(value || 0).toLocaleString('en-PH', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

export function makeSafeWalletId(prefix: string, suffix: string): string {
  return `${prefix}_${suffix}`.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function generateWalletRecordId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return makeSafeWalletId(prefix, `${Date.now().toString(36)}_${rand}`);
}

export function getWalletTimestampMs(value: unknown): number {
  if (!value) return 0;
  if (typeof value === 'number') return value;
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isNaN(parsed) ? 0 : parsed;
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis?: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  return 0;
}

export interface ResolvedSellerCommissionRate {
  commissionEnabled: boolean;
  useDefaultRate: boolean;
  effectiveRatePercent: number;
  rateLabel: string;
}

/**
 * Resolves the effective commission percentage for a specific seller.
 * - If commission collection is disabled for this seller -> 0%
 * - If custom rate is configured -> clamped customCommissionRatePercent (0..50)
 * - Otherwise -> platform defaultCommissionRatePercent (0..50)
 */
export function resolveSellerEffectiveCommissionRate(
  defaultCommissionRatePercent: number,
  config?: SellerCommissionConfig | null
): ResolvedSellerCommissionRate {
  const safeDefault = Math.max(
    0,
    Math.min(50, roundPeso(Number(defaultCommissionRatePercent || 0)))
  );
  if (!config) {
    return {
      commissionEnabled: true,
      useDefaultRate: true,
      effectiveRatePercent: safeDefault,
      rateLabel: `${safeDefault}% (Default)`,
    };
  }
  if (!config.commissionEnabled) {
    return {
      commissionEnabled: false,
      useDefaultRate: config.useDefaultRate,
      effectiveRatePercent: 0,
      rateLabel: '0% (Disabled)',
    };
  }
  if (!config.useDefaultRate) {
    const safeCustom = Math.max(
      0,
      Math.min(50, roundPeso(Number(config.customCommissionRatePercent || 0)))
    );
    return {
      commissionEnabled: true,
      useDefaultRate: false,
      effectiveRatePercent: safeCustom,
      rateLabel: `${safeCustom}% (Custom)`,
    };
  }
  return {
    commissionEnabled: true,
    useDefaultRate: true,
    effectiveRatePercent: safeDefault,
    rateLabel: `${safeDefault}% (Default)`,
  };
}

/**
 * Computes per-seller gross food subtotal, Buhkari House commission, and net seller earnings.
 * Strictly calculates commission on eligible partner food subtotal ONLY — excludes delivery fees,
 * tips, and other non-seller charges. Supports both global default and per-seller commission rules.
 */
export function computeOrderSellerAllocations(
  order: Partial<Order> | Record<string, unknown>,
  defaultCommissionRatePercent: number,
  fallbackCollection?: Partial<RiderCodCollection>,
  sellerConfigMap?: Map<string, SellerCommissionConfig>
): RiderCollectionSellerAllocation[] {
  const sellerMap = new Map<
    string,
    { sellerUid: string; storeId: string; storeName: string; grossSubtotal: number }
  >();

  const rawItems = Array.isArray((order as Record<string, unknown>).items)
    ? ((order as Record<string, unknown>).items as Array<Record<string, unknown>>)
    : [];

  const orderStoreId = sanitizeStr(
    (order as Record<string, unknown>).storeId || fallbackCollection?.storeId,
    128
  );
  const orderOwnerUid = sanitizeStr(
    (order as Record<string, unknown>).storeOwnerUid || fallbackCollection?.sellerUid,
    128
  );
  const orderStoreName =
    sanitizeStr(
      (order as Record<string, unknown>).storeName || fallbackCollection?.storeName,
      100
    ) || 'Partner Store';

  for (const item of rawItems) {
    const itemStoreId = sanitizeStr(item.storeId || orderStoreId, 128);
    const itemOwnerUid = sanitizeStr(
      item.ownerUid || item.storeOwnerUid || orderOwnerUid,
      128
    );
    const itemStoreName =
      sanitizeStr(item.storeName || orderStoreName, 100) || 'Partner Store';

    if (!itemStoreId || itemStoreId === FLAGSHIP_STORE_ID || !itemOwnerUid) {
      continue;
    }

    const rawLine = Number(
      item.lineTotal ?? Number(item.unitPrice || 0) * Number(item.quantity || 1)
    );
    if (!Number.isFinite(rawLine) || rawLine <= 0) continue;
    const lineTotal = roundPeso(rawLine);

    const existing = sellerMap.get(itemOwnerUid);
    if (existing) {
      existing.grossSubtotal = roundPeso(existing.grossSubtotal + lineTotal);
    } else {
      sellerMap.set(itemOwnerUid, {
        sellerUid: itemOwnerUid,
        storeId: itemStoreId,
        storeName: itemStoreName,
        grossSubtotal: lineTotal,
      });
    }
  }

  // Fallback to order food subtotal if items lacked line-level totals (strictly excludes deliveryFee)
  if (
    sellerMap.size === 0 &&
    orderStoreId &&
    orderStoreId !== FLAGSHIP_STORE_ID &&
    orderOwnerUid
  ) {
    const rawFallback = Number(
      (order as Record<string, unknown>).subtotal ??
        fallbackCollection?.foodSubtotal ??
        Math.max(
          0,
          Number(fallbackCollection?.collectedAmount || 0) -
            Number(fallbackCollection?.deliveryFee || 0)
        )
    );
    const fallbackFood = Number.isFinite(rawFallback) ? roundPeso(rawFallback) : 0;
    if (fallbackFood > 0) {
      sellerMap.set(orderOwnerUid, {
        sellerUid: orderOwnerUid,
        storeId: orderStoreId,
        storeName: orderStoreName,
        grossSubtotal: fallbackFood,
      });
    }
  }

  return Array.from(sellerMap.values()).map((entry) => {
    const sellerConfig = sellerConfigMap?.get(entry.sellerUid) ?? null;
    const resolved = resolveSellerEffectiveCommissionRate(
      defaultCommissionRatePercent,
      sellerConfig
    );
    const rate = resolved.effectiveRatePercent;
    const commissionAmount = roundPeso((entry.grossSubtotal * rate) / 100);
    const netEarnings = roundPeso(Math.max(0, entry.grossSubtotal - commissionAmount));
    return {
      sellerUid: entry.sellerUid,
      storeId: entry.storeId,
      storeName: entry.storeName,
      grossSubtotal: entry.grossSubtotal,
      commissionRatePercent: rate,
      commissionAmount,
      netEarnings,
    };
  });
}

export interface PendingCodOrderEntry {
  orderId: string;
  orderNumber: string;
  customerName: string;
  riderName: string;
  deliveredAtMs: number;
  grossSubtotal: number;
  commissionRatePercent: number;
  commissionAmount: number;
  expectedNetEarnings: number;
}

export interface SellerPendingCodSummary {
  pendingCodBalance: number;
  pendingCodGross: number;
  pendingCodCommission: number;
  orders: PendingCodOrderEntry[];
}

/**
 * Computes live Pending COD Balance for a specific seller:
 * orders already marked Delivered (`status === 'delivered'`) whose COD payment has NOT yet been
 * confirmed collected (`paymentStatus !== 'collected'`).
 */
export function computePendingCodSummaryForSeller(
  orders: Order[],
  sellerUid: string,
  storeId: string,
  defaultCommissionRatePercent: number,
  sellerConfig?: SellerCommissionConfig | null
): SellerPendingCodSummary {
  const entries: PendingCodOrderEntry[] = [];
  let totalNet = 0;
  let totalGross = 0;
  let totalComm = 0;
  const configMap = sellerConfig
    ? new Map<string, SellerCommissionConfig>([[sellerUid, sellerConfig]])
    : undefined;

  for (const order of orders) {
    if (order.status !== 'delivered') continue;
    if (order.paymentStatus === 'collected') continue;

    const allocs = computeOrderSellerAllocations(
      order,
      defaultCommissionRatePercent,
      undefined,
      configMap
    );
    const match = allocs.find(
      (a) => a.sellerUid === sellerUid || (storeId && a.storeId === storeId)
    );
    if (!match || match.netEarnings <= 0) continue;

    totalNet = roundPeso(totalNet + match.netEarnings);
    totalGross = roundPeso(totalGross + match.grossSubtotal);
    totalComm = roundPeso(totalComm + match.commissionAmount);

    entries.push({
      orderId: order.id,
      orderNumber: order.orderNumber || order.id,
      customerName: order.customerName || order.deliveryAddress?.fullName || 'Customer',
      riderName: order.riderName || 'Assigned Rider',
      deliveredAtMs:
        getWalletTimestampMs(order.deliveredAt) || getWalletTimestampMs(order.updatedAt),
      grossSubtotal: match.grossSubtotal,
      commissionRatePercent: match.commissionRatePercent,
      commissionAmount: match.commissionAmount,
      expectedNetEarnings: match.netEarnings,
    });
  }

  entries.sort((a, b) => b.deliveredAtMs - a.deliveredAtMs);
  return {
    pendingCodBalance: totalNet,
    pendingCodGross: totalGross,
    pendingCodCommission: totalComm,
    orders: entries,
  };
}

/**
 * Computes platform-wide and per-seller Pending COD Balance & Pending Commission from delivered,
 * uncollected orders so Admin Commission, Admin Wallet, and Seller Wallet stay 100% synchronized.
 */
export function computePlatformPendingCodMap(
  orders: Order[],
  defaultCommissionRatePercent: number,
  sellerConfigMap?: Map<string, SellerCommissionConfig>
): {
  bySellerUid: Map<
    string,
    {
      pendingCodBalance: number;
      pendingCodCommission: number;
      pendingCodGross: number;
      orderCount: number;
    }
  >;
  totalPendingCodBalance: number;
  totalPendingCommission: number;
  totalPendingCodOrderCount: number;
} {
  const bySellerUid = new Map<
    string,
    {
      pendingCodBalance: number;
      pendingCodCommission: number;
      pendingCodGross: number;
      orderCount: number;
    }
  >();
  let totalPendingCodBalance = 0;
  let totalPendingCommission = 0;
  let totalPendingCodOrderCount = 0;

  for (const order of orders) {
    if (order.status !== 'delivered') continue;
    if (order.paymentStatus === 'collected') continue;

    const allocs = computeOrderSellerAllocations(
      order,
      defaultCommissionRatePercent,
      undefined,
      sellerConfigMap
    );
    if (allocs.length === 0) continue;

    totalPendingCodOrderCount += 1;
    for (const alloc of allocs) {
      if (alloc.grossSubtotal <= 0) continue;
      totalPendingCodBalance = roundPeso(totalPendingCodBalance + alloc.netEarnings);
      totalPendingCommission = roundPeso(totalPendingCommission + alloc.commissionAmount);
      const prev = bySellerUid.get(alloc.sellerUid);
      if (prev) {
        prev.pendingCodBalance = roundPeso(prev.pendingCodBalance + alloc.netEarnings);
        prev.pendingCodCommission = roundPeso(prev.pendingCodCommission + alloc.commissionAmount);
        prev.pendingCodGross = roundPeso(prev.pendingCodGross + alloc.grossSubtotal);
        prev.orderCount += 1;
      } else {
        bySellerUid.set(alloc.sellerUid, {
          pendingCodBalance: alloc.netEarnings,
          pendingCodCommission: alloc.commissionAmount,
          pendingCodGross: alloc.grossSubtotal,
          orderCount: 1,
        });
      }
    }
  }

  return {
    bySellerUid,
    totalPendingCodBalance,
    totalPendingCommission,
    totalPendingCodOrderCount,
  };
}

// === Normalizers ===

function normalizeWalletSettings(raw: Record<string, unknown> | undefined): WalletSettings {
  if (!raw) return DEFAULT_WALLET_SETTINGS;
  const minWithdrawalAmount = Math.max(
    1,
    Number(raw.minWithdrawalAmount ?? DEFAULT_WALLET_SETTINGS.minWithdrawalAmount)
  );
  const maxWithdrawalAmount = Math.max(
    minWithdrawalAmount,
    Number(raw.maxWithdrawalAmount ?? DEFAULT_WALLET_SETTINGS.maxWithdrawalAmount)
  );
  return {
    settingId: 'default',
    commissionRatePercent: Math.max(
      0,
      Math.min(50, Number(raw.commissionRatePercent ?? DEFAULT_WALLET_SETTINGS.commissionRatePercent))
    ),
    minWithdrawalAmount,
    maxWithdrawalAmount,
    requireKycForWithdrawal: true,
    updatedByAdminUid: sanitizeStr(raw.updatedByAdminUid, 128) || 'system',
    updatedAt: (raw.updatedAt as WalletSettings['updatedAt']) ?? null,
  };
}

function normalizeSellerWallet(id: string, raw: Record<string, unknown>): SellerWallet {
  const statusRaw = String(raw.walletStatus || 'active');
  const walletStatus: SellerWalletStatus =
    statusRaw === 'suspended' || statusRaw === 'inactive' ? statusRaw : 'active';
  return {
    sellerUid: sanitizeStr(raw.sellerUid || id, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100) || 'Partner Store',
    sellerName: sanitizeStr(raw.sellerName, 100) || 'Partner Seller',
    sellerEmail: sanitizeStr(raw.sellerEmail, 160),
    availableBalance: Math.max(0, roundPeso(Number(raw.availableBalance || 0))),
    topUpBalance: Math.max(0, roundPeso(Number(raw.topUpBalance || 0))),
    pendingBalance: Math.max(0, roundPeso(Number(raw.pendingBalance || 0))),
    totalEarnings: Math.max(0, roundPeso(Number(raw.totalEarnings || 0))),
    totalWithdrawals: Math.max(0, roundPeso(Number(raw.totalWithdrawals || 0))),
    totalCommissionPaid: Math.max(0, roundPeso(Number(raw.totalCommissionPaid || 0))),
    totalTopUps: Math.max(0, roundPeso(Number(raw.totalTopUps || 0))),
    totalPromoSpent: Math.max(0, roundPeso(Number(raw.totalPromoSpent || 0))),
    walletStatus,
    suspensionReason: sanitizeStr(raw.suspensionReason, 300),
    lastTransactionId: sanitizeStr(raw.lastTransactionId, 128),
    createdAt: (raw.createdAt as SellerWallet['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as SellerWallet['updatedAt']) ?? null,
  };
}

function normalizePayoutAccount(id: string, raw: Record<string, unknown>): SellerPayoutAccount {
  const rawKyc = String(raw.kycStatus || 'not_submitted');
  const kycStatus: KycVerificationStatus =
    rawKyc === 'pending' || rawKyc === 'verified' || rawKyc === 'rejected'
      ? rawKyc
      : 'not_submitted';
  return {
    sellerUid: sanitizeStr(raw.sellerUid || id, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100),
    defaultMethod: raw.defaultMethod === 'bank_transfer' ? 'bank_transfer' : 'gcash',
    gcashNumber: sanitizeStr(raw.gcashNumber, 24),
    gcashAccountName: sanitizeStr(raw.gcashAccountName, 100),
    bankName: sanitizeStr(raw.bankName, 80),
    bankAccountNumber: sanitizeStr(raw.bankAccountNumber, 40),
    bankAccountName: sanitizeStr(raw.bankAccountName, 100),
    kycStatus,
    kycDocumentType: sanitizeStr(raw.kycDocumentType, 60),
    kycDocumentUrl: sanitizeStr(raw.kycDocumentUrl, 500),
    kycRejectionReason: sanitizeStr(raw.kycRejectionReason, 300),
    kycSubmittedAt: (raw.kycSubmittedAt as SellerPayoutAccount['kycSubmittedAt']) ?? null,
    kycReviewedAt: (raw.kycReviewedAt as SellerPayoutAccount['kycReviewedAt']) ?? null,
    kycReviewedByAdminUid: sanitizeStr(raw.kycReviewedByAdminUid, 128),
    createdAt: (raw.createdAt as SellerPayoutAccount['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as SellerPayoutAccount['updatedAt']) ?? null,
  };
}

function normalizeWalletTransaction(id: string, raw: Record<string, unknown>): WalletTransaction {
  return {
    transactionId: sanitizeStr(raw.transactionId || id, 128),
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100),
    orderId: sanitizeStr(raw.orderId, 128),
    orderNumber: sanitizeStr(raw.orderNumber, 40),
    withdrawalRequestId: sanitizeStr(raw.withdrawalRequestId, 128),
    type: (raw.type as WalletTransaction['type']) || 'order_earnings',
    amount: roundPeso(Number(raw.amount || 0)),
    grossAmount: Math.max(0, roundPeso(Number(raw.grossAmount || 0))),
    commissionDeduction: Math.max(0, roundPeso(Number(raw.commissionDeduction || 0))),
    previousBalance: Math.max(0, roundPeso(Number(raw.previousBalance || 0))),
    newBalance: Math.max(0, roundPeso(Number(raw.newBalance || 0))),
    status: (raw.status as WalletTransaction['status']) || 'completed',
    authorizedSource:
      (raw.authorizedSource as WalletTransaction['authorizedSource']) ||
      'rider_remittance_reconciliation',
    authorizedByUid: sanitizeStr(raw.authorizedByUid, 128),
    description: sanitizeStr(raw.description, 300),
    payoutReference: sanitizeStr(raw.payoutReference, 120),
    walletBucket:
      raw.walletBucket === 'topup' || raw.walletBucket === 'earning'
        ? raw.walletBucket
        : raw.type === 'cash_in_credit' ||
            raw.type === 'earning_to_topup_in' ||
            raw.type === 'topup_adjustment'
          ? 'topup'
          : 'earning',
    sourceWallet: sanitizeStr(raw.sourceWallet, 40) || undefined,
    destinationWallet: sanitizeStr(raw.destinationWallet, 40) || undefined,
    cashInRequestId: sanitizeStr(raw.cashInRequestId, 128) || undefined,
    idempotencyKey: sanitizeStr(raw.idempotencyKey, 128) || undefined,
    createdAt: (raw.createdAt as WalletTransaction['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs || getWalletTimestampMs(raw.createdAt) || 0),
  };
}

function normalizeWithdrawalRequest(id: string, raw: Record<string, unknown>): WithdrawalRequest {
  const statusRaw = String(raw.status || 'pending');
  const status: WithdrawalRequest['status'] =
    statusRaw === 'processing' || statusRaw === 'paid' || statusRaw === 'rejected'
      ? statusRaw
      : 'pending';
  const kycRaw = String(raw.kycStatusSnapshot || 'not_submitted');
  const kycStatusSnapshot: KycVerificationStatus =
    kycRaw === 'pending' || kycRaw === 'verified' || kycRaw === 'rejected'
      ? kycRaw
      : 'not_submitted';
  return {
    requestId: sanitizeStr(raw.requestId || id, 128),
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    sellerName: sanitizeStr(raw.sellerName, 100) || 'Partner Seller',
    sellerEmail: sanitizeStr(raw.sellerEmail, 160),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100) || 'Partner Store',
    requestedAmount: Math.max(0, roundPeso(Number(raw.requestedAmount || 0))),
    withdrawalMethod: raw.withdrawalMethod === 'bank_transfer' ? 'bank_transfer' : 'gcash',
    accountNumber: sanitizeStr(raw.accountNumber, 40),
    accountHolderName: sanitizeStr(raw.accountHolderName, 100),
    bankName: sanitizeStr(raw.bankName, 80),
    kycStatusSnapshot,
    status,
    payoutReference: sanitizeStr(raw.payoutReference, 120),
    rejectionReason: sanitizeStr(raw.rejectionReason, 300),
    adminNote: sanitizeStr(raw.adminNote, 300),
    processedByAdminUid: sanitizeStr(raw.processedByAdminUid, 128),
    paidByAdminUid: sanitizeStr(raw.paidByAdminUid, 128),
    approvedAt: (raw.approvedAt as WithdrawalRequest['approvedAt']) ?? null,
    paidAt: (raw.paidAt as WithdrawalRequest['paidAt']) ?? null,
    rejectedAt: (raw.rejectedAt as WithdrawalRequest['rejectedAt']) ?? null,
    requestedAtMs: Number(raw.requestedAtMs || getWalletTimestampMs(raw.createdAt) || 0),
    createdAt: (raw.createdAt as WithdrawalRequest['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as WithdrawalRequest['updatedAt']) ?? null,
  };
}

function normalizeAuditLog(id: string, raw: Record<string, unknown>): WalletAuditLog {
  return {
    logId: sanitizeStr(raw.logId || id, 128),
    action: (raw.action as WalletAuditLog['action']) || 'manual_adjustment',
    adminUid: sanitizeStr(raw.adminUid, 128),
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    relatedId: sanitizeStr(raw.relatedId, 128),
    amount: roundPeso(Number(raw.amount || 0)),
    previousBalance: Math.max(0, roundPeso(Number(raw.previousBalance || 0))),
    newBalance: Math.max(0, roundPeso(Number(raw.newBalance || 0))),
    reason: sanitizeStr(raw.reason, 300),
    createdAt: (raw.createdAt as WalletAuditLog['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs || getWalletTimestampMs(raw.createdAt) || 0),
  };
}

function normalizeSellerCommissionConfig(
  id: string,
  raw: Record<string, unknown>
): SellerCommissionConfig {
  return {
    sellerUid: sanitizeStr(raw.sellerUid || id, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100) || 'Partner Store',
    sellerName: sanitizeStr(raw.sellerName, 100) || 'Partner Seller',
    commissionEnabled: raw.commissionEnabled !== false,
    useDefaultRate: raw.useDefaultRate !== false,
    customCommissionRatePercent: Math.max(
      0,
      Math.min(50, roundPeso(Number(raw.customCommissionRatePercent ?? 0)))
    ),
    notes: sanitizeStr(raw.notes, 240),
    updatedByAdminUid: sanitizeStr(raw.updatedByAdminUid, 128) || 'system',
    createdAt: (raw.createdAt as SellerCommissionConfig['createdAt']) ?? null,
    updatedAt: (raw.updatedAt as SellerCommissionConfig['updatedAt']) ?? null,
  };
}

function normalizeCommissionTransaction(
  id: string,
  raw: Record<string, unknown>
): CommissionTransaction {
  const entryTypeRaw = String(raw.entryType || 'deduction');
  const statusRaw = String(raw.status || 'paid');
  return {
    commissionId: sanitizeStr(raw.commissionId || id, 128),
    orderId: sanitizeStr(raw.orderId, 128),
    orderNumber: sanitizeStr(raw.orderNumber, 40) || sanitizeStr(raw.orderId, 40),
    sellerUid: sanitizeStr(raw.sellerUid, 128),
    storeId: sanitizeStr(raw.storeId, 128),
    storeName: sanitizeStr(raw.storeName, 100) || 'Partner Store',
    sellerName: sanitizeStr(raw.sellerName, 100),
    entryType: entryTypeRaw === 'reversal' ? 'reversal' : 'deduction',
    grossFoodSubtotal: Math.max(0, roundPeso(Number(raw.grossFoodSubtotal || 0))),
    deliveryFeeExcluded: Math.max(0, roundPeso(Number(raw.deliveryFeeExcluded || 0))),
    commissionRatePercent: Math.max(
      0,
      Math.min(50, roundPeso(Number(raw.commissionRatePercent || 0)))
    ),
    commissionAmount: roundPeso(Number(raw.commissionAmount || 0)),
    sellerNetEarnings: roundPeso(Number(raw.sellerNetEarnings || 0)),
    status:
      statusRaw === 'pending' || statusRaw === 'reversed' ? statusRaw : 'paid',
    walletTransactionId: sanitizeStr(raw.walletTransactionId, 128),
    authorizedSource:
      (raw.authorizedSource as CommissionTransaction['authorizedSource']) ||
      'rider_cod_collection',
    authorizedByUid: sanitizeStr(raw.authorizedByUid, 128),
    reason: sanitizeStr(raw.reason, 300),
    createdAt: (raw.createdAt as CommissionTransaction['createdAt']) ?? null,
    createdAtMs: Number(raw.createdAtMs || getWalletTimestampMs(raw.createdAt) || 0),
  };
}

// === Internal Notification Helper ===

async function emitWalletSellerNotification(params: {
  notificationId?: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  type: SellerNotificationType;
  title: string;
  message: string;
  relatedOrderId?: string;
  orderNumber?: string;
}): Promise<void> {
  if (!params.sellerUid) return;
  const notificationId = params.notificationId
    ? makeSafeWalletId('wnotif', params.notificationId)
    : generateWalletRecordId('wnotif');
  try {
    await setDoc(doc(db, 'notifications', notificationId), {
      notificationId,
      recipientUid: params.sellerUid,
      storeId: sanitizeStr(params.storeId, 128),
      storeName: sanitizeStr(params.storeName, 100),
      type: params.type,
      title: sanitizeStr(params.title, 140),
      message: sanitizeStr(params.message, 600),
      relatedOrderId: sanitizeStr(params.relatedOrderId || '', 128),
      orderNumber: sanitizeStr(params.orderNumber || '', 40),
      actionTarget: 'wallet',
      isRead: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    console.warn(`Wallet notification write note (notifications/${notificationId}):`, err);
  }
}

// === Real-Time Subscriptions (All Bounded) ===

export function subscribeToWalletSettings(
  onSettings: (settings: WalletSettings) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'walletSettings', 'default'),
    (snap) => {
      onSettings(
        snap.exists()
          ? normalizeWalletSettings(snap.data() as Record<string, unknown>)
          : DEFAULT_WALLET_SETTINGS
      );
    },
    (err) => {
      console.warn('Wallet settings listener note:', err);
      onSettings(DEFAULT_WALLET_SETTINGS);
      onError?.(err);
    }
  );
}

export async function fetchWalletSettingsOnce(): Promise<WalletSettings> {
  try {
    const snap = await getDoc(doc(db, 'walletSettings', 'default'));
    return snap.exists()
      ? normalizeWalletSettings(snap.data() as Record<string, unknown>)
      : DEFAULT_WALLET_SETTINGS;
  } catch {
    return DEFAULT_WALLET_SETTINGS;
  }
}

export function subscribeToSellerWallet(
  sellerUid: string,
  onWallet: (wallet: SellerWallet | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'sellerWallets', sellerUid),
    (snap) => {
      if (!snap.exists()) {
        onWallet(null);
        return;
      }
      onWallet(normalizeSellerWallet(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      console.warn('Seller wallet listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllSellerWalletsAdmin(
  onWallets: (wallets: SellerWallet[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'sellerWallets'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerWallet(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => b.availableBalance - a.availableBalance || a.storeName.localeCompare(b.storeName));
      onWallets(list);
    },
    (err) => {
      console.warn('Admin seller wallets listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerPayoutAccount(
  sellerUid: string,
  onAccount: (account: SellerPayoutAccount | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'sellerPayoutAccounts', sellerUid),
    (snap) => {
      if (!snap.exists()) {
        onAccount(null);
        return;
      }
      onAccount(normalizePayoutAccount(snap.id, snap.data() as Record<string, unknown>));
    },
    (err) => {
      console.warn('Seller payout account listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllPayoutAccountsAdmin(
  onAccounts: (accounts: SellerPayoutAccount[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'sellerPayoutAccounts'), limit(250));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs.map((d) =>
        normalizePayoutAccount(d.id, d.data() as Record<string, unknown>)
      );
      onAccounts(list);
    },
    (err) => {
      console.warn('Admin payout accounts listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerWalletTransactions(
  sellerUid: string,
  onTransactions: (txs: WalletTransaction[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'walletTransactions'),
    where('sellerUid', '==', sellerUid),
    limit(200)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeWalletTransaction(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.createdAtMs || getWalletTimestampMs(b.createdAt)) -
            (a.createdAtMs || getWalletTimestampMs(a.createdAt))
        );
      onTransactions(list);
    },
    (err) => {
      console.warn('Seller wallet transactions listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllWalletTransactionsAdmin(
  onTransactions: (txs: WalletTransaction[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'walletTransactions'), limit(400));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeWalletTransaction(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.createdAtMs || getWalletTimestampMs(b.createdAt)) -
            (a.createdAtMs || getWalletTimestampMs(a.createdAt))
        );
      onTransactions(list);
    },
    (err) => {
      console.warn('Admin wallet transactions listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToSellerWithdrawals(
  sellerUid: string,
  onRequests: (reqs: WithdrawalRequest[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(
    collection(db, 'withdrawalRequests'),
    where('sellerUid', '==', sellerUid),
    limit(150)
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeWithdrawalRequest(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.requestedAtMs || getWalletTimestampMs(b.createdAt)) -
            (a.requestedAtMs || getWalletTimestampMs(a.createdAt))
        );
      onRequests(list);
    },
    (err) => {
      console.warn('Seller withdrawals listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllWithdrawalsAdmin(
  onRequests: (reqs: WithdrawalRequest[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'withdrawalRequests'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeWithdrawalRequest(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.requestedAtMs || getWalletTimestampMs(b.createdAt)) -
            (a.requestedAtMs || getWalletTimestampMs(a.createdAt))
        );
      onRequests(list);
    },
    (err) => {
      console.warn('Admin withdrawals listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToWalletAuditLogsAdmin(
  onLogs: (logs: WalletAuditLog[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'walletAuditLogs'), limit(200));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeAuditLog(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.createdAtMs || getWalletTimestampMs(b.createdAt)) -
            (a.createdAtMs || getWalletTimestampMs(a.createdAt))
        );
      onLogs(list);
    },
    (err) => {
      console.warn('Admin wallet audit logs listener note:', err);
      onError?.(err);
    }
  );
}

export async function fetchSellerCommissionConfigOnce(
  sellerUid: string
): Promise<SellerCommissionConfig | null> {
  if (!sellerUid) return null;
  try {
    const snap = await getDoc(doc(db, 'sellerCommissionSettings', sellerUid));
    return snap.exists()
      ? normalizeSellerCommissionConfig(snap.id, snap.data() as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function subscribeToSellerCommissionConfig(
  sellerUid: string,
  onConfig: (config: SellerCommissionConfig | null) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'sellerCommissionSettings', sellerUid),
    (snap) => {
      onConfig(
        snap.exists()
          ? normalizeSellerCommissionConfig(snap.id, snap.data() as Record<string, unknown>)
          : null
      );
    },
    (err) => {
      console.warn('Seller commission config listener note:', err);
      onConfig(null);
      onError?.(err);
    }
  );
}

export function subscribeToAllSellerCommissionConfigsAdmin(
  onConfigs: (configs: SellerCommissionConfig[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'sellerCommissionSettings'), limit(300));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeSellerCommissionConfig(d.id, d.data() as Record<string, unknown>))
        .sort((a, b) => a.storeName.localeCompare(b.storeName));
      onConfigs(list);
    },
    (err) => {
      console.warn('Admin seller commission configs listener note:', err);
      onError?.(err);
    }
  );
}

export function subscribeToAllCommissionTransactionsAdmin(
  onTransactions: (txs: CommissionTransaction[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'commissionTransactions'), limit(500));
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => normalizeCommissionTransaction(d.id, d.data() as Record<string, unknown>))
        .sort(
          (a, b) =>
            (b.createdAtMs || getWalletTimestampMs(b.createdAt)) -
            (a.createdAtMs || getWalletTimestampMs(a.createdAt))
        );
      onTransactions(list);
    },
    (err) => {
      console.warn('Admin commission transactions listener note:', err);
      onError?.(err);
    }
  );
}

// === Automatic Seller Wallet Creation & Lifecycle Sync (Admin-Authorized) ===

export async function ensureApprovedSellerWallet(
  store: Pick<MarketplaceStore, 'ownerUid' | 'storeId' | 'name' | 'ownerName' | 'ownerEmail'>,
  adminUid: string
): Promise<void> {
  if (!store.ownerUid || !store.storeId) return;
  const walletRef = doc(db, 'sellerWallets', store.ownerUid);
  const nowMs = Date.now();
  const logId = generateWalletRecordId('log_winit');

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(walletRef);
      if (!snap.exists()) {
        tx.set(walletRef, {
          sellerUid: store.ownerUid,
          storeId: store.storeId,
          storeName: sanitizeStr(store.name, 100) || 'Partner Store',
          sellerName: sanitizeStr(store.ownerName, 100) || 'Partner Seller',
          sellerEmail: sanitizeStr(store.ownerEmail, 160),
          availableBalance: 0,
          topUpBalance: 0,
          pendingBalance: 0,
          totalEarnings: 0,
          totalWithdrawals: 0,
          totalCommissionPaid: 0,
          totalTopUps: 0,
          totalPromoSpent: 0,
          walletStatus: 'active',
          suspensionReason: '',
          lastTransactionId: '',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'walletAuditLogs', logId), {
          logId,
          action: 'wallet_created',
          adminUid: sanitizeStr(adminUid, 128),
          sellerUid: store.ownerUid,
          storeId: store.storeId,
          relatedId: store.storeId,
          amount: 0,
          previousBalance: 0,
          newBalance: 0,
          reason: `Automatic seller wallet initialized for approved store "${sanitizeStr(store.name, 80)}".`,
          createdAt: serverTimestamp(),
          createdAtMs: nowMs,
        });
      } else {
        tx.update(walletRef, {
          storeId: store.storeId,
          storeName: sanitizeStr(store.name, 100) || 'Partner Store',
          sellerName: sanitizeStr(store.ownerName, 100) || 'Partner Seller',
          sellerEmail: sanitizeStr(store.ownerEmail, 160),
          walletStatus: 'active',
          suspensionReason: '',
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (err) {
    console.warn(`Ensure approved seller wallet note (sellerWallets/${store.ownerUid}):`, err);
  }
}

export async function syncWalletOnStoreStatusChange(params: {
  store: Pick<MarketplaceStore, 'ownerUid' | 'storeId' | 'name' | 'ownerName' | 'ownerEmail'>;
  nextStatus: StoreApprovalStatus;
  adminUid: string;
  reason?: string;
}): Promise<void> {
  const { store, nextStatus, adminUid } = params;
  if (!store.ownerUid) return;

  if (nextStatus === 'APPROVED') {
    await ensureApprovedSellerWallet(store, adminUid);
    return;
  }

  // Suspended Seller Protection: a store suspension (e.g. 3-strike policy) restricts new orders
  // and marketplace visibility, but NEVER locks legitimate verified Earning Balance withdrawals
  // unless Admin explicitly suspends the wallet for fraud/security via adminToggleSellerWalletSuspension.
  if (nextStatus === 'SUSPENDED') {
    await emitWalletSellerNotification({
      sellerUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'wallet_suspended',
      title: 'Store Restricted — Existing Earnings Protected',
      message: `Your store "${store.name}" is temporarily suspended from receiving new orders, but your legitimate Earning Balance and transaction history remain protected and withdrawable (subject to KYC verification).`,
    });
    return;
  }

  const walletRef = doc(db, 'sellerWallets', store.ownerUid);
  const nextWalletStatus: SellerWalletStatus = 'inactive';
  const cleanReason =
    sanitizeStr(params.reason, 240) || `Store status changed to ${nextStatus}.`;
  const logId = generateWalletRecordId('log_wsusp');
  const nowMs = Date.now();
  let updated = false;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(walletRef);
      if (!snap.exists()) return;
      const prevAvail = roundPeso(Number(snap.data().availableBalance || 0));
      tx.update(walletRef, {
        walletStatus: nextWalletStatus,
        suspensionReason: cleanReason,
        updatedAt: serverTimestamp(),
      });
      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'wallet_suspended',
        adminUid: sanitizeStr(adminUid, 128),
        sellerUid: store.ownerUid,
        storeId: store.storeId,
        relatedId: store.storeId,
        amount: 0,
        previousBalance: prevAvail,
        newBalance: prevAvail,
        reason: cleanReason,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
      updated = true;
    });
  } catch (err) {
    console.warn(`Sync wallet status note (sellerWallets/${store.ownerUid}):`, err);
  }

  if (updated) {
    await emitWalletSellerNotification({
      sellerUid: store.ownerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'wallet_suspended',
      title: 'Seller Wallet Marked Inactive',
      message: `Withdrawals for "${store.name}" are paused because your store status is ${nextStatus}. ${cleanReason}`,
    });
  }
}

// === Atomic Idempotent Seller Wallet Settlement (Rider COD Confirmation & Admin Reconciliation) ===

export async function creditCodOrderToSellerWallets(params: {
  order: Partial<Order> & { id: string; orderNumber?: string };
  collectedAmount?: number;
  actorUid: string;
  source: WalletAuthorizedSource;
  fallbackCollection?: Partial<RiderCodCollection>;
  writeAdminAuditLog?: boolean;
}): Promise<{
  settledSellers: number;
  totalNetCredited: number;
  totalCommission: number;
  commissionRatePercent: number;
  allocations: RiderCollectionSellerAllocation[];
  alreadySettled: boolean;
}> {
  await assertOfficialLaunchModeClient('Seller COD wallet settlement');
  const { order, actorUid, source, fallbackCollection } = params;
  const settings = await fetchWalletSettingsOnce();
  const orderRef = doc(db, 'orders', order.id);

  // Read fresh order snapshot from Firestore to validate status, paymentStatus, and subtotal
  let orderData: Record<string, unknown> = order as Record<string, unknown>;
  try {
    const orderSnap = await getDoc(orderRef);
    if (orderSnap.exists()) {
      orderData = orderSnap.data() as Record<string, unknown>;
    }
  } catch {
    // Fallback to provided order payload if snapshot read fails
  }

  const orderNumber =
    sanitizeStr(orderData.orderNumber || order.orderNumber || fallbackCollection?.orderNumber, 40) ||
    order.id;
  const deliveryFeeExcluded = Math.max(
    0,
    roundPeso(Number(orderData.deliveryFee ?? fallbackCollection?.deliveryFee ?? 0))
  );

  // Discover partner sellers on this order, then load their individual commission configs
  const initialAllocs = computeOrderSellerAllocations(
    orderData,
    settings.commissionRatePercent,
    fallbackCollection
  );
  const sellerConfigMap = new Map<string, SellerCommissionConfig>();
  if (initialAllocs.length > 0) {
    const uniqueSellerUids = Array.from(new Set(initialAllocs.map((a) => a.sellerUid)));
    const configs = await Promise.all(
      uniqueSellerUids.map((uid) => fetchSellerCommissionConfigOnce(uid))
    );
    configs.forEach((cfg, idx) => {
      if (cfg) sellerConfigMap.set(uniqueSellerUids[idx], cfg);
    });
  }

  const allocations = computeOrderSellerAllocations(
    orderData,
    settings.commissionRatePercent,
    fallbackCollection,
    sellerConfigMap
  );

  if (allocations.length === 0) {
    return {
      settledSellers: 0,
      totalNetCredited: 0,
      totalCommission: 0,
      commissionRatePercent: settings.commissionRatePercent,
      allocations: [],
      alreadySettled: false,
    };
  }

  const nowMs = Date.now();
  let settledSellers = 0;
  let alreadySettledCount = 0;
  let totalNetCredited = 0;
  let totalCommission = 0;

  for (const alloc of allocations) {
    if (!Number.isFinite(alloc.grossSubtotal) || alloc.grossSubtotal <= 0) continue;

    const earnTxId = makeSafeWalletId('earn', `${order.id}_${alloc.sellerUid}`);
    const commTxId = makeSafeWalletId('comm', `${order.id}_${alloc.sellerUid}`);
    const logId = makeSafeWalletId('log_rem', `${order.id}_${alloc.sellerUid}`);

    const walletRef = doc(db, 'sellerWallets', alloc.sellerUid);
    const earnTxRef = doc(db, 'walletTransactions', earnTxId);
    const commTxRef = doc(db, 'walletTransactions', commTxId);
    const commLedgerRef = doc(db, 'commissionTransactions', commTxId);
    const storeRef = doc(db, 'stores', alloc.storeId);

    let creditedInThisRun = false;
    let existedAlready = false;

    try {
      await runTransaction(db, async (tx) => {
        const existingEarn = await tx.get(earnTxRef);
        if (existingEarn.exists()) {
          // Strict idempotency: never credit or deduct commission for the same order + seller twice
          existedAlready = true;
          return;
        }

        const [walletSnap, storeSnap] = await Promise.all([tx.get(walletRef), tx.get(storeRef)]);
        const storeData = (storeSnap.exists() ? storeSnap.data() : {}) as Record<string, unknown>;
        const prevBalance = walletSnap.exists()
          ? roundPeso(Number(walletSnap.data().availableBalance || 0))
          : 0;
        const prevTotalEarnings = walletSnap.exists()
          ? roundPeso(Number(walletSnap.data().totalEarnings || 0))
          : 0;
        const prevCommPaid = walletSnap.exists()
          ? roundPeso(Number(walletSnap.data().totalCommissionPaid || 0))
          : 0;

        const newBalance = roundPeso(prevBalance + alloc.netEarnings);
        const resolvedStoreName =
          sanitizeStr(storeData.name || alloc.storeName, 100) || alloc.storeName;
        const resolvedSellerName =
          sanitizeStr(
            storeData.ownerName || (walletSnap.exists() ? walletSnap.data().sellerName : ''),
            100
          ) || 'Partner Seller';

        const commissionNote =
          alloc.commissionRatePercent > 0
            ? `${alloc.commissionRatePercent}% commission deducted`
            : '0% commission';
        const sourceDesc =
          source === 'rider_cod_collection'
            ? `COD payment collected by rider for Order #${orderNumber} (${commissionNote}).`
            : `Verified COD earnings for Order #${orderNumber} (${commissionNote}).`;

        if (!walletSnap.exists()) {
          tx.set(walletRef, {
            sellerUid: alloc.sellerUid,
            storeId: alloc.storeId,
            storeName: resolvedStoreName,
            sellerName: resolvedSellerName,
            sellerEmail: sanitizeStr(storeData.ownerEmail, 160),
            availableBalance: newBalance,
            pendingBalance: 0,
            totalEarnings: alloc.netEarnings,
            totalWithdrawals: 0,
            totalCommissionPaid: alloc.commissionAmount,
            walletStatus:
              storeData.approvalStatus === 'APPROVED' && storeData.isActive === true
                ? 'active'
                : 'inactive',
            suspensionReason: '',
            lastTransactionId: earnTxId,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          // Strictly update only the allowed credit fields so Firestore rules' affectedKeys check passes
          tx.update(walletRef, {
            availableBalance: newBalance,
            totalEarnings: roundPeso(prevTotalEarnings + alloc.netEarnings),
            totalCommissionPaid: roundPeso(prevCommPaid + alloc.commissionAmount),
            lastTransactionId: earnTxId,
            updatedAt: serverTimestamp(),
          });
        }

        tx.set(earnTxRef, {
          transactionId: earnTxId,
          sellerUid: alloc.sellerUid,
          storeId: alloc.storeId,
          storeName: resolvedStoreName,
          orderId: order.id,
          orderNumber,
          withdrawalRequestId: '',
          type: 'order_earnings',
          amount: alloc.netEarnings,
          grossAmount: alloc.grossSubtotal,
          commissionDeduction: alloc.commissionAmount,
          previousBalance: prevBalance,
          newBalance,
          status: 'completed',
          authorizedSource: source,
          authorizedByUid: sanitizeStr(actorUid, 128),
          description: sourceDesc,
          payoutReference: '',
          createdAt: serverTimestamp(),
          createdAtMs: nowMs,
        });

        if (alloc.commissionAmount > 0) {
          tx.set(commTxRef, {
            transactionId: commTxId,
            sellerUid: alloc.sellerUid,
            storeId: alloc.storeId,
            storeName: resolvedStoreName,
            orderId: order.id,
            orderNumber,
            withdrawalRequestId: '',
            type: 'commission_deduction',
            amount: -alloc.commissionAmount,
            grossAmount: alloc.grossSubtotal,
            commissionDeduction: alloc.commissionAmount,
            previousBalance: roundPeso(prevBalance + alloc.grossSubtotal),
            newBalance,
            status: 'completed',
            authorizedSource: source,
            authorizedByUid: sanitizeStr(actorUid, 128),
            description: `Bailen Food Hub ${alloc.commissionRatePercent}% commission on Order #${orderNumber}.`,
            payoutReference: '',
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
          });

          // Atomic mirror entry in Admin Commission Ledger (idempotent by comm_${orderId}_${sellerUid})
          tx.set(commLedgerRef, {
            commissionId: commTxId,
            orderId: order.id,
            orderNumber,
            sellerUid: alloc.sellerUid,
            storeId: alloc.storeId,
            storeName: resolvedStoreName,
            sellerName: resolvedSellerName,
            entryType: 'deduction',
            grossFoodSubtotal: alloc.grossSubtotal,
            deliveryFeeExcluded,
            commissionRatePercent: alloc.commissionRatePercent,
            commissionAmount: alloc.commissionAmount,
            sellerNetEarnings: alloc.netEarnings,
            status: 'paid',
            walletTransactionId: commTxId,
            authorizedSource: source,
            authorizedByUid: sanitizeStr(actorUid, 128),
            reason: `Automatic ${alloc.commissionRatePercent}% platform commission on food subtotal for Order #${orderNumber} (delivery fee excluded).`,
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
          });
        }

        if (params.writeAdminAuditLog) {
          tx.set(doc(db, 'walletAuditLogs', logId), {
            logId,
            action: 'remittance_settled',
            adminUid: sanitizeStr(actorUid, 128),
            sellerUid: alloc.sellerUid,
            storeId: alloc.storeId,
            relatedId: order.id,
            amount: alloc.netEarnings,
            previousBalance: prevBalance,
            newBalance,
            reason: `COD earnings settled for Order #${orderNumber}. Gross ${formatPesoAmount(alloc.grossSubtotal)}, commission ${formatPesoAmount(alloc.commissionAmount)} (${alloc.commissionRatePercent}%).`,
            createdAt: serverTimestamp(),
            createdAtMs: nowMs,
          });
        }

        creditedInThisRun = true;
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `sellerWallets/${alloc.sellerUid}`);
    }

    totalNetCredited = roundPeso(totalNetCredited + alloc.netEarnings);
    totalCommission = roundPeso(totalCommission + alloc.commissionAmount);
    if (existedAlready) {
      alreadySettledCount += 1;
    }
    if (creditedInThisRun) {
      settledSellers += 1;
      await emitWalletSellerNotification({
        notificationId: `earn_${order.id}_${alloc.sellerUid}`,
        sellerUid: alloc.sellerUid,
        storeId: alloc.storeId,
        storeName: alloc.storeName,
        type: 'wallet_earnings',
        title: `COD Credited: ${formatPesoAmount(alloc.netEarnings)}`,
        message:
          alloc.commissionAmount > 0
            ? `COD payment confirmed for Order #${orderNumber}! ${formatPesoAmount(alloc.netEarnings)} (after ${formatPesoAmount(alloc.commissionAmount)} platform commission at ${alloc.commissionRatePercent}%) moved from Pending COD to your Available Wallet Balance.`
            : `COD payment confirmed for Order #${orderNumber}! ${formatPesoAmount(alloc.netEarnings)} (0% commission) moved from Pending COD to your Available Wallet Balance.`,
        relatedOrderId: order.id,
        orderNumber,
      });
    }
  }

  // Finalize any seller-funded free shipping reserve (audit settle only; never double-deducts)
  const sellerShipFee = roundPeso(
    Math.max(0, Number(orderData.sellerFundedShippingAmount ?? order.sellerFundedShippingAmount ?? 0))
  );
  if (sellerShipFee > 0 && allocations.length > 0) {
    try {
      const { settleSellerShippingPromoAtomic } = await import('./promoService');
      const primaryAlloc = allocations[0];
      await settleSellerShippingPromoAtomic({
        orderId: order.id,
        orderNumber,
        sellerUid: sanitizeStr(orderData.storeOwnerUid || primaryAlloc.sellerUid, 128),
        storeId: sanitizeStr(orderData.storeId || primaryAlloc.storeId, 128),
        storeName: sanitizeStr(orderData.storeName || primaryAlloc.storeName, 120),
        promoCode: sanitizeStr(orderData.promoCode || orderData.shippingPromoCode || '', 40),
        originalDeliveryFee: Math.max(
          sellerShipFee,
          roundPeso(Number(orderData.originalDeliveryFee ?? deliveryFeeExcluded))
        ),
        sellerFundedShippingAmount: sellerShipFee,
        actorUid,
      });
    } catch (err) {
      console.warn('Free shipping settlement hook note:', err);
    }
  }

  return {
    settledSellers,
    totalNetCredited,
    totalCommission,
    commissionRatePercent:
      allocations.length === 1 ? allocations[0].commissionRatePercent : settings.commissionRatePercent,
    allocations,
    alreadySettled: settledSellers === 0 && alreadySettledCount === allocations.length,
  };
}

export async function settleVerifiedCodCollectionToSellerWallets(params: {
  collection: RiderCodCollection;
  adminUid: string;
  note?: string;
}): Promise<{
  settledSellers: number;
  totalNetCredited: number;
  totalCommission: number;
  alreadySettled: boolean;
}> {
  await assertOfficialLaunchModeClient('COD remittance settlement');
  const { collection: col, adminUid } = params;
  const colRef = doc(db, 'rider_cod_collections', col.collectionId);
  const nowMs = Date.now();
  const noteClean = sanitizeStr(params.note || col.reconciliationNote, 240);

  // Idempotently credit any seller wallets not yet settled when rider collected COD
  const creditResult = await creditCodOrderToSellerWallets({
    order: { id: col.orderId, orderNumber: col.orderNumber },
    collectedAmount: col.collectedAmount,
    actorUid: adminUid,
    source: 'rider_remittance_reconciliation',
    fallbackCollection: col,
    writeAdminAuditLog: true,
  });

  // Always stamp remittance reconciliation status as verified & walletSettled: true
  try {
    await runTransaction(db, async (tx) => {
      const cSnap = await tx.get(colRef);
      if (!cSnap.exists()) return;
      tx.update(colRef, {
        reconciliationStatus: 'verified',
        reconciliationNote: noteClean,
        verifiedAt: serverTimestamp(),
        verifiedByAdminUid: sanitizeStr(adminUid, 128),
        storeId: creditResult.allocations[0]?.storeId || sanitizeStr(col.storeId, 128),
        storeName: creditResult.allocations[0]?.storeName || sanitizeStr(col.storeName, 100),
        sellerUid: creditResult.allocations[0]?.sellerUid || sanitizeStr(col.sellerUid, 128),
        foodSubtotal:
          creditResult.allocations.length > 0
            ? roundPeso(creditResult.allocations.reduce((s, a) => s + a.grossSubtotal, 0))
            : Number(col.foodSubtotal || 0),
        walletSettled: true,
        walletSettledAtMs: Number(cSnap.data().walletSettledAtMs || nowMs),
        commissionRatePercent: creditResult.commissionRatePercent,
        commissionAmount: creditResult.totalCommission,
        netSellerAmount: creditResult.totalNetCredited,
        sellerAllocations: creditResult.allocations.slice(0, 10),
        updatedAt: serverTimestamp(),
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `rider_cod_collections/${col.collectionId}`);
  }

  return {
    settledSellers: creditResult.settledSellers,
    totalNetCredited: creditResult.totalNetCredited,
    totalCommission: creditResult.totalCommission,
    alreadySettled: creditResult.alreadySettled,
  };
}

/**
 * Admin recovery helper: idempotently credits any previously delivered + COD-collected order
 * whose seller wallet was not yet credited, and marks any matching rider_cod_collections doc as walletSettled.
 */
export async function adminSyncUncreditedCodOrder(params: {
  order: Order;
  adminUid: string;
  matchingCollection?: RiderCodCollection | null;
}): Promise<{
  settledSellers: number;
  totalNetCredited: number;
  alreadySettled: boolean;
}> {
  await assertOfficialLaunchModeClient('Uncredited COD order synchronization');
  const { order, adminUid, matchingCollection } = params;
  const creditResult = await creditCodOrderToSellerWallets({
    order,
    collectedAmount: Number(
      matchingCollection?.collectedAmount ?? order.codCollectedAmount ?? order.totalAmount ?? 0
    ),
    actorUid: adminUid,
    source: 'rider_remittance_reconciliation',
    fallbackCollection: matchingCollection || undefined,
    writeAdminAuditLog: true,
  });

  if (matchingCollection && !matchingCollection.walletSettled) {
    const colRef = doc(db, 'rider_cod_collections', matchingCollection.collectionId);
    const nowMs = Date.now();
    try {
      await runTransaction(db, async (tx) => {
        const cSnap = await tx.get(colRef);
        if (!cSnap.exists()) return;
        tx.update(colRef, {
          walletSettled: true,
          walletSettledAtMs: Number(cSnap.data().walletSettledAtMs || nowMs),
          commissionRatePercent: creditResult.commissionRatePercent,
          commissionAmount: creditResult.totalCommission,
          netSellerAmount: creditResult.totalNetCredited,
          sellerAllocations: creditResult.allocations.slice(0, 10),
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      console.warn(`Sync rider_cod_collections walletSettled note (${matchingCollection.collectionId}):`, err);
    }
  }

  return {
    settledSellers: creditResult.settledSellers,
    totalNetCredited: creditResult.totalNetCredited,
    alreadySettled: creditResult.alreadySettled,
  };
}

// === Seller Payout Account & KYC Management ===

export async function saveSellerPayoutAccount(params: {
  sellerUid: string;
  store: MarketplaceStore;
  existing: SellerPayoutAccount | null;
  defaultMethod: WithdrawalMethod;
  gcashNumber: string;
  gcashAccountName: string;
  bankName: string;
  bankAccountNumber: string;
  bankAccountName: string;
  kycDocumentType: string;
  kycDocumentUrl: string;
}): Promise<void> {
  const gcashNumber = sanitizeStr(params.gcashNumber, 24);
  const gcashAccountName = sanitizeStr(params.gcashAccountName, 100);
  const bankName = sanitizeStr(params.bankName, 80);
  const bankAccountNumber = sanitizeStr(params.bankAccountNumber, 40);
  const bankAccountName = sanitizeStr(params.bankAccountName, 100);
  const kycDocumentType = sanitizeStr(params.kycDocumentType, 60);
  const kycDocumentUrl = sanitizeStr(params.kycDocumentUrl, 500);

  if (params.defaultMethod === 'gcash') {
    if (gcashNumber.length < 7 || gcashAccountName.length < 2) {
      throw new Error('Please enter a valid GCash mobile number and account holder name.');
    }
  } else {
    if (bankName.length < 2 || bankAccountNumber.length < 4 || bankAccountName.length < 2) {
      throw new Error('Please enter your Bank Name, Account Number, and Account Holder Name.');
    }
  }

  const ref = doc(db, 'sellerPayoutAccounts', params.sellerUid);
  const uploadedNewDoc =
    Boolean(kycDocumentUrl) && kycDocumentUrl !== (params.existing?.kycDocumentUrl || '');
  const nextKycStatus: KycVerificationStatus = uploadedNewDoc
    ? 'pending'
    : params.existing?.kycStatus || (kycDocumentUrl ? 'pending' : 'not_submitted');

  try {
    if (!params.existing) {
      await setDoc(ref, {
        sellerUid: params.sellerUid,
        storeId: params.store.storeId,
        storeName: sanitizeStr(params.store.name, 100),
        defaultMethod: params.defaultMethod,
        gcashNumber,
        gcashAccountName,
        bankName,
        bankAccountNumber,
        bankAccountName,
        kycStatus: kycDocumentUrl ? 'pending' : 'not_submitted',
        kycDocumentType,
        kycDocumentUrl,
        kycRejectionReason: '',
        ...(kycDocumentUrl ? { kycSubmittedAt: serverTimestamp() } : {}),
        kycReviewedByAdminUid: '',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(ref);
        if (!snap.exists()) {
          throw new Error('Payout account record was not found.');
        }
        const liveData = snap.data();
        const isAlreadyVerified = liveData.kycStatus === 'verified';
        const updatePayload: Record<string, unknown> = {
          storeName: sanitizeStr(params.store.name, 100),
          defaultMethod: params.defaultMethod,
          gcashNumber,
          gcashAccountName,
          bankName,
          bankAccountNumber,
          bankAccountName,
          updatedAt: serverTimestamp(),
        };
        if (!isAlreadyVerified) {
          updatePayload.kycDocumentType = kycDocumentType;
          updatePayload.kycDocumentUrl = kycDocumentUrl;
          updatePayload.kycStatus = nextKycStatus;
          if (uploadedNewDoc) {
            updatePayload.kycSubmittedAt = serverTimestamp();
          }
        }
        tx.update(ref, updatePayload);
      });
    }
  } catch (err) {
    handleFirestoreError(
      err,
      params.existing ? OperationType.UPDATE : OperationType.CREATE,
      `sellerPayoutAccounts/${params.sellerUid}`
    );
  }
}

// === Seller Withdrawal Request Submission (Never Directly Modifies Wallet Balance) ===

export async function submitSellerWithdrawalRequest(params: {
  sellerUid: string;
  store: MarketplaceStore;
  wallet: SellerWallet;
  payoutAccount: SellerPayoutAccount | null;
  settings: WalletSettings;
  requestedAmount: number;
  withdrawalMethod: WithdrawalMethod;
  existingPendingRequests: WithdrawalRequest[];
  idempotencyKey?: string;
}): Promise<string> {
  await assertOfficialLaunchModeClient('Seller withdrawal requests');
  const { sellerUid, store, wallet, payoutAccount, settings, withdrawalMethod } = params;
  const amount = roundPeso(params.requestedAmount);

  // Mandatory KYC Verification Gate (cannot be bypassed)
  const kycStatus: KycVerificationStatus = payoutAccount?.kycStatus || 'not_submitted';
  if (kycStatus !== 'verified') {
    throw new Error(getKycWithdrawalMessage(kycStatus));
  }

  if (store.approvalStatus !== 'APPROVED' || !store.isActive) {
    throw new Error('Only approved and active stores can request withdrawals.');
  }
  if (wallet.walletStatus !== 'active') {
    throw new Error(
      `Your wallet is currently ${wallet.walletStatus}.${wallet.suspensionReason ? ` ${wallet.suspensionReason}` : ''}`
    );
  }
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Please enter a valid withdrawal amount greater than ₱0.');
  }
  if (amount < settings.minWithdrawalAmount) {
    throw new Error(
      `Minimum withdrawal amount is ${formatPesoAmount(settings.minWithdrawalAmount)}.`
    );
  }
  if (amount > settings.maxWithdrawalAmount) {
    throw new Error(
      `Maximum withdrawal amount per request is ${formatPesoAmount(settings.maxWithdrawalAmount)}.`
    );
  }

  // Prevent submitting multiple pending requests whose sum exceeds available Earning Balance
  const unreservedPendingSum = roundPeso(
    params.existingPendingRequests
      .filter((r) => r.status === 'pending')
      .reduce((sum, r) => sum + Number(r.requestedAmount || 0), 0)
  );
  const withdrawableAfterPending = roundPeso(
    Math.max(0, wallet.availableBalance - unreservedPendingSum)
  );
  if (amount > withdrawableAfterPending) {
    throw new Error(
      unreservedPendingSum > 0
        ? `Insufficient Earning Balance after existing pending requests (${formatPesoAmount(withdrawableAfterPending)} available).`
        : `Requested amount exceeds your available Earning Balance (${formatPesoAmount(wallet.availableBalance)}).`
    );
  }

  if (!payoutAccount) {
    throw new Error('Please register your GCash or Bank payout account first.');
  }

  const accountNumber =
    withdrawalMethod === 'gcash'
      ? sanitizeStr(payoutAccount.gcashNumber, 40)
      : sanitizeStr(payoutAccount.bankAccountNumber, 40);
  const accountHolderName =
    withdrawalMethod === 'gcash'
      ? sanitizeStr(payoutAccount.gcashAccountName, 100)
      : sanitizeStr(payoutAccount.bankAccountName, 100);
  const bankName =
    withdrawalMethod === 'gcash' ? 'GCash' : sanitizeStr(payoutAccount.bankName, 80);

  if (
    (withdrawalMethod === 'gcash' && (accountNumber.length < 7 || accountHolderName.length < 2)) ||
    (withdrawalMethod === 'bank_transfer' &&
      (bankName.length < 2 || accountNumber.length < 4 || accountHolderName.length < 2))
  ) {
    throw new Error(
      `Please complete your ${withdrawalMethod === 'gcash' ? 'GCash' : 'Bank'} payout account details first.`
    );
  }

  const cleanKey = sanitizeStr(params.idempotencyKey || '', 80).replace(/[^a-zA-Z0-9_-]/g, '');
  const idempotencyKey = cleanKey || generateWithdrawalIdempotencyKey(sellerUid);
  let requestId = makeSafeWalletId('wdr', idempotencyKey);

  if (!isNativeBundledApp()) {
    // Primary path: Trusted server-side validation endpoint (verifies Firebase Auth token,
    // live Firestore KYC status, Earning Balance, limits, and duplicate-request prevention)
    const response = await apiRequest<{ ok: true; requestId: string }>('/api/seller/withdrawals', {
      method: 'POST',
      requireAuth: true,
      body: {
        requestedAmount: amount,
        withdrawalMethod,
        idempotencyKey,
      },
    });
    requestId = response.requestId || requestId;
  } else {
    // Native standalone APK path: atomic Firestore transaction protected by hardened firestore.rules
    const nowMs = Date.now();
    const reqRef = doc(db, 'withdrawalRequests', requestId);
    const walletRef = doc(db, 'sellerWallets', sellerUid);
    const payoutRef = doc(db, 'sellerPayoutAccounts', sellerUid);

    try {
      await runTransaction(db, async (tx) => {
        const [existingReqSnap, liveWalletSnap, livePayoutSnap] = await Promise.all([
          tx.get(reqRef),
          tx.get(walletRef),
          tx.get(payoutRef),
        ]);

        if (existingReqSnap.exists()) {
          throw new Error(
            'This withdrawal request was already submitted. Please check your withdrawal history.'
          );
        }
        if (!livePayoutSnap.exists()) {
          throw new Error(getKycWithdrawalMessage('not_submitted'));
        }
        const liveKyc = (livePayoutSnap.data().kycStatus || 'not_submitted') as KycVerificationStatus;
        if (liveKyc !== 'verified') {
          throw new Error(getKycWithdrawalMessage(liveKyc));
        }
        if (!liveWalletSnap.exists() || liveWalletSnap.data().walletStatus !== 'active') {
          throw new Error('Your seller wallet must be active to submit a withdrawal.');
        }
        const liveAvail = roundPeso(Number(liveWalletSnap.data().availableBalance || 0));
        if (amount > roundPeso(Math.max(0, liveAvail - unreservedPendingSum))) {
          throw new Error('Requested amount exceeds your available Earning Balance.');
        }

        tx.set(reqRef, {
          requestId,
          sellerUid,
          sellerName: sanitizeStr(store.ownerName || wallet.sellerName, 100) || 'Partner Seller',
          sellerEmail: sanitizeStr(store.ownerEmail || wallet.sellerEmail, 160),
          storeId: store.storeId,
          storeName: sanitizeStr(store.name, 100),
          requestedAmount: amount,
          withdrawalMethod,
          accountNumber,
          accountHolderName,
          bankName,
          kycStatusSnapshot: 'verified',
          status: 'pending',
          payoutReference: '',
          rejectionReason: '',
          adminNote: '',
          processedByAdminUid: '',
          paidByAdminUid: '',
          requestedAtMs: nowMs,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `withdrawalRequests/${requestId}`);
    }
  }

  try {
    await emitWalletSellerNotification({
      notificationId: `sub_${requestId}`,
      sellerUid,
      storeId: store.storeId,
      storeName: store.name,
      type: 'withdrawal_submitted',
      title: `Withdrawal Submitted: ${formatPesoAmount(amount)}`,
      message: `Request ${requestId} for ${formatPesoAmount(amount)} to ${bankName} (${accountNumber}) has been submitted for Admin approval.`,
    });
  } catch (notifErr) {
    console.warn('Non-fatal withdrawal notification note:', notifErr);
  }

  return requestId;
}

// === Admin Withdrawal Governance (Strictly Two-Stage: Approve -> Processing, Then Mark Paid) ===

export async function adminApproveWithdrawalRequest(params: {
  request: WithdrawalRequest;
  adminUid: string;
  adminNote?: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Approving seller withdrawals');
  const { request: req, adminUid } = params;
  const noteClean = sanitizeStr(params.adminNote || '', 300);
  const reqRef = doc(db, 'withdrawalRequests', req.requestId);
  const walletRef = doc(db, 'sellerWallets', req.sellerUid);
  const payoutRef = doc(db, 'sellerPayoutAccounts', req.sellerUid);
  const txId = makeSafeWalletId('wres', req.requestId);
  const logId = makeSafeWalletId('log_wapp', req.requestId);
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, walletSnap, payoutSnap] = await Promise.all([
        tx.get(reqRef),
        tx.get(walletRef),
        tx.get(payoutRef),
      ]);
      if (!reqSnap.exists()) throw new Error('Withdrawal request not found.');
      if (!walletSnap.exists()) throw new Error('Seller wallet not found.');

      const reqData = reqSnap.data();
      if (reqData.status !== 'pending') {
        throw new Error('Only pending withdrawal requests can be approved.');
      }
      if (!payoutSnap.exists() || payoutSnap.data().kycStatus !== 'verified') {
        throw new Error(
          'Cannot approve withdrawal: seller KYC verification status is not verified.'
        );
      }
      const walletData = walletSnap.data();
      if (walletData.walletStatus !== 'active') {
        throw new Error('Cannot approve withdrawal while seller wallet is suspended or inactive.');
      }

      const amount = roundPeso(Number(reqData.requestedAmount || 0));
      const prevAvail = roundPeso(Number(walletData.availableBalance || 0));
      const prevPending = roundPeso(Number(walletData.pendingBalance || 0));
      if (prevAvail < amount) {
        throw new Error(
          `Insufficient available balance (${formatPesoAmount(prevAvail)}) to reserve ${formatPesoAmount(amount)}.`
        );
      }

      const nextAvail = roundPeso(prevAvail - amount);
      const nextPending = roundPeso(prevPending + amount);

      tx.update(walletRef, {
        availableBalance: nextAvail,
        pendingBalance: nextPending,
        lastTransactionId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.update(reqRef, {
        status: 'processing',
        adminNote: noteClean,
        processedByAdminUid: sanitizeStr(adminUid, 128),
        approvedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletTransactions', txId), {
        transactionId: txId,
        sellerUid: req.sellerUid,
        storeId: req.storeId,
        storeName: req.storeName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: req.requestId,
        type: 'withdrawal_reservation',
        amount: -amount,
        grossAmount: amount,
        commissionDeduction: 0,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        status: 'reserved',
        authorizedSource: 'admin_withdrawal_approval',
        authorizedByUid: sanitizeStr(adminUid, 128),
        description: `Funds reserved for approved withdrawal ${req.requestId} (Processing payout).`,
        payoutReference: '',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'withdrawal_approved',
        adminUid: sanitizeStr(adminUid, 128),
        sellerUid: req.sellerUid,
        storeId: req.storeId,
        relatedId: req.requestId,
        amount,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        reason: noteClean || 'Withdrawal approved and funds reserved for payout.',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `withdrawalRequests/${req.requestId}`);
  }

  await emitWalletSellerNotification({
    notificationId: `wapp_${req.requestId}`,
    sellerUid: req.sellerUid,
    storeId: req.storeId,
    storeName: req.storeName,
    type: 'withdrawal_approved',
    title: `Withdrawal Approved: ${formatPesoAmount(req.requestedAmount)}`,
    message: `Admin approved request ${req.requestId}. ${formatPesoAmount(req.requestedAmount)} is reserved and being processed for payout to ${req.bankName || 'your account'} (${req.accountNumber}).`,
  });
}

export async function adminMarkWithdrawalRequestPaid(params: {
  request: WithdrawalRequest;
  adminUid: string;
  payoutReference: string;
  adminNote?: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Marking withdrawals as paid');
  const { request: req, adminUid } = params;
  const refClean = sanitizeStr(params.payoutReference, 120);
  const noteClean = sanitizeStr(params.adminNote || req.adminNote || '', 300);

  if (refClean.length < 3) {
    throw new Error('Please enter the GCash / Bank payout reference number (min 3 characters).');
  }

  const reqRef = doc(db, 'withdrawalRequests', req.requestId);
  const walletRef = doc(db, 'sellerWallets', req.sellerUid);
  const txId = makeSafeWalletId('wpay', req.requestId);
  const logId = makeSafeWalletId('log_wpay', req.requestId);
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, walletSnap] = await Promise.all([tx.get(reqRef), tx.get(walletRef)]);
      if (!reqSnap.exists()) throw new Error('Withdrawal request not found.');
      if (!walletSnap.exists()) throw new Error('Seller wallet not found.');

      const reqData = reqSnap.data();
      if (reqData.status !== 'processing') {
        throw new Error(
          'Only Approved (Processing) withdrawal requests can be marked as Paid. Approve the request first.'
        );
      }

      const walletData = walletSnap.data();
      const amount = roundPeso(Number(reqData.requestedAmount || 0));
      const prevAvail = roundPeso(Number(walletData.availableBalance || 0));
      const prevPending = roundPeso(Number(walletData.pendingBalance || 0));
      const prevTotalWithdrawals = roundPeso(Number(walletData.totalWithdrawals || 0));

      if (prevPending < amount) {
        throw new Error(
          `Reserved pending balance (${formatPesoAmount(prevPending)}) is lower than requested payout (${formatPesoAmount(amount)}).`
        );
      }

      const nextPending = roundPeso(prevPending - amount);
      const nextTotalWithdrawals = roundPeso(prevTotalWithdrawals + amount);

      tx.update(walletRef, {
        pendingBalance: nextPending,
        totalWithdrawals: nextTotalWithdrawals,
        lastTransactionId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.update(reqRef, {
        status: 'paid',
        payoutReference: refClean,
        adminNote: noteClean,
        paidByAdminUid: sanitizeStr(adminUid, 128),
        paidAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletTransactions', txId), {
        transactionId: txId,
        sellerUid: req.sellerUid,
        storeId: req.storeId,
        storeName: req.storeName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: req.requestId,
        type: 'withdrawal_payment',
        amount: -amount,
        grossAmount: amount,
        commissionDeduction: 0,
        previousBalance: prevAvail,
        newBalance: prevAvail,
        status: 'completed',
        authorizedSource: 'admin_withdrawal_payment',
        authorizedByUid: sanitizeStr(adminUid, 128),
        description: `Payout completed for ${req.requestId} via ${req.bankName || req.withdrawalMethod}. Ref: ${refClean}.`,
        payoutReference: refClean,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'withdrawal_paid',
        adminUid: sanitizeStr(adminUid, 128),
        sellerUid: req.sellerUid,
        storeId: req.storeId,
        relatedId: req.requestId,
        amount,
        previousBalance: prevPending,
        newBalance: nextPending,
        reason: `Marked Paid with reference ${refClean}.${noteClean ? ` Note: ${noteClean}` : ''}`.slice(0, 300),
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `withdrawalRequests/${req.requestId}`);
  }

  await emitWalletSellerNotification({
    notificationId: `wpay_${req.requestId}`,
    sellerUid: req.sellerUid,
    storeId: req.storeId,
    storeName: req.storeName,
    type: 'withdrawal_paid',
    title: `Withdrawal Paid: ${formatPesoAmount(req.requestedAmount)}`,
    message: `Your withdrawal (${req.requestId}) of ${formatPesoAmount(req.requestedAmount)} has been paid via ${req.bankName || 'GCash'}. Payout Reference: ${refClean}.`,
  });
}

export async function adminRejectWithdrawalRequest(params: {
  request: WithdrawalRequest;
  adminUid: string;
  rejectionReason: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Rejecting seller withdrawals');
  const { request: req, adminUid } = params;
  const reasonClean = sanitizeStr(params.rejectionReason, 300);
  if (reasonClean.length < 4) {
    throw new Error('Please provide a clear rejection reason (at least 4 characters).');
  }

  const reqRef = doc(db, 'withdrawalRequests', req.requestId);
  const walletRef = doc(db, 'sellerWallets', req.sellerUid);
  const txId = makeSafeWalletId('wref', req.requestId);
  const logId = makeSafeWalletId('log_wrej', req.requestId);
  const nowMs = Date.now();
  let refundedReserved = false;

  try {
    await runTransaction(db, async (tx) => {
      const [reqSnap, walletSnap] = await Promise.all([tx.get(reqRef), tx.get(walletRef)]);
      if (!reqSnap.exists()) throw new Error('Withdrawal request not found.');
      if (!walletSnap.exists()) throw new Error('Seller wallet not found.');

      const reqData = reqSnap.data();
      if (reqData.status !== 'pending' && reqData.status !== 'processing') {
        throw new Error('Only pending or processing withdrawal requests can be rejected.');
      }

      const walletData = walletSnap.data();
      const amount = roundPeso(Number(reqData.requestedAmount || 0));
      const prevAvail = roundPeso(Number(walletData.availableBalance || 0));
      const prevPending = roundPeso(Number(walletData.pendingBalance || 0));
      const wasReserved = reqData.status === 'processing';
      const nextAvail = wasReserved ? roundPeso(prevAvail + amount) : prevAvail;
      const nextPending = wasReserved ? roundPeso(Math.max(0, prevPending - amount)) : prevPending;

      if (wasReserved) {
        tx.update(walletRef, {
          availableBalance: nextAvail,
          pendingBalance: nextPending,
          lastTransactionId: txId,
          updatedAt: serverTimestamp(),
        });
        tx.set(doc(db, 'walletTransactions', txId), {
          transactionId: txId,
          sellerUid: req.sellerUid,
          storeId: req.storeId,
          storeName: req.storeName,
          orderId: '',
          orderNumber: '',
          withdrawalRequestId: req.requestId,
          type: 'withdrawal_refund',
          amount,
          grossAmount: amount,
          commissionDeduction: 0,
          previousBalance: prevAvail,
          newBalance: nextAvail,
          status: 'refunded',
          authorizedSource: 'admin_withdrawal_rejection',
          authorizedByUid: sanitizeStr(adminUid, 128),
          description: `Reserved funds returned for rejected withdrawal ${req.requestId}: ${reasonClean}`,
          payoutReference: '',
          createdAt: serverTimestamp(),
          createdAtMs: nowMs,
        });
        refundedReserved = true;
      }

      tx.update(reqRef, {
        status: 'rejected',
        rejectionReason: reasonClean,
        processedByAdminUid: sanitizeStr(adminUid, 128),
        rejectedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'withdrawal_rejected',
        adminUid: sanitizeStr(adminUid, 128),
        sellerUid: req.sellerUid,
        storeId: req.storeId,
        relatedId: req.requestId,
        amount,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        reason: reasonClean,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `withdrawalRequests/${req.requestId}`);
  }

  await emitWalletSellerNotification({
    notificationId: `wrej_${req.requestId}`,
    sellerUid: req.sellerUid,
    storeId: req.storeId,
    storeName: req.storeName,
    type: 'withdrawal_rejected',
    title: `Withdrawal Rejected: ${formatPesoAmount(req.requestedAmount)}`,
    message: `Withdrawal request ${req.requestId} was rejected. Reason: ${reasonClean}${refundedReserved ? ' Reserved funds have been returned to your available wallet balance.' : ''}`,
  });
}

// === Admin Manual Wallet Adjustment, Suspension, KYC & Settings ===

export async function adminManualWalletAdjustment(params: {
  wallet: SellerWallet;
  adminUid: string;
  adjustmentType: 'credit' | 'debit';
  amount: number;
  reason: string;
}): Promise<void> {
  await assertOfficialLaunchModeClient('Manual wallet balance adjustments');
  const absAmount = roundPeso(Math.abs(params.amount));
  const reasonClean = sanitizeStr(params.reason, 300);
  if (!Number.isFinite(absAmount) || absAmount <= 0) {
    throw new Error('Adjustment amount must be greater than ₱0.');
  }
  if (reasonClean.length < 4) {
    throw new Error('Please enter an audit reason (at least 4 characters).');
  }

  const signedAmount = params.adjustmentType === 'credit' ? absAmount : -absAmount;
  const walletRef = doc(db, 'sellerWallets', params.wallet.sellerUid);
  const txId = generateWalletRecordId('adj');
  const logId = generateWalletRecordId('log_adj');
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(walletRef);
      if (!snap.exists()) throw new Error('Seller wallet not found.');
      const data = snap.data();
      const prevAvail = roundPeso(Number(data.availableBalance || 0));
      const nextAvail = roundPeso(prevAvail + signedAmount);
      if (nextAvail < 0) {
        throw new Error(
          `Debit rejected: balance (${formatPesoAmount(prevAvail)}) cannot become negative.`
        );
      }
      const prevTotalEarnings = roundPeso(Number(data.totalEarnings || 0));

      tx.update(walletRef, {
        availableBalance: nextAvail,
        totalEarnings:
          signedAmount > 0 ? roundPeso(prevTotalEarnings + signedAmount) : prevTotalEarnings,
        lastTransactionId: txId,
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletTransactions', txId), {
        transactionId: txId,
        sellerUid: params.wallet.sellerUid,
        storeId: params.wallet.storeId,
        storeName: params.wallet.storeName,
        orderId: '',
        orderNumber: '',
        withdrawalRequestId: '',
        type: 'admin_adjustment',
        amount: signedAmount,
        grossAmount: absAmount,
        commissionDeduction: 0,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        status: 'completed',
        authorizedSource: 'admin_manual_adjustment',
        authorizedByUid: sanitizeStr(params.adminUid, 128),
        description: `Admin ${params.adjustmentType === 'credit' ? 'credit' : 'debit'}: ${reasonClean}`,
        payoutReference: '',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'manual_adjustment',
        adminUid: sanitizeStr(params.adminUid, 128),
        sellerUid: params.wallet.sellerUid,
        storeId: params.wallet.storeId,
        relatedId: txId,
        amount: signedAmount,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        reason: reasonClean,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sellerWallets/${params.wallet.sellerUid}`);
  }

  if (signedAmount > 0) {
    await emitWalletSellerNotification({
      notificationId: `adj_${txId}`,
      sellerUid: params.wallet.sellerUid,
      storeId: params.wallet.storeId,
      storeName: params.wallet.storeName,
      type: 'wallet_earnings',
      title: `Wallet Credited: ${formatPesoAmount(absAmount)}`,
      message: `Bailen Food Hub Admin applied a manual credit of ${formatPesoAmount(absAmount)}. Reason: ${reasonClean}`,
    });
  }
}

export async function adminToggleSellerWalletSuspension(params: {
  wallet: SellerWallet;
  adminUid: string;
  suspend: boolean;
  reason: string;
}): Promise<void> {
  const reasonClean = sanitizeStr(params.reason, 300);
  if (params.suspend && reasonClean.length < 4) {
    throw new Error('Please enter a reason for suspending this seller wallet.');
  }

  const walletRef = doc(db, 'sellerWallets', params.wallet.sellerUid);
  const logId = generateWalletRecordId('log_wsusp');
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(walletRef);
      if (!snap.exists()) throw new Error('Seller wallet not found.');
      const prevAvail = roundPeso(Number(snap.data().availableBalance || 0));

      tx.update(walletRef, {
        walletStatus: params.suspend ? 'suspended' : 'active',
        suspensionReason: params.suspend ? reasonClean : '',
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: params.suspend ? 'wallet_suspended' : 'wallet_reactivated',
        adminUid: sanitizeStr(params.adminUid, 128),
        sellerUid: params.wallet.sellerUid,
        storeId: params.wallet.storeId,
        relatedId: params.wallet.sellerUid,
        amount: 0,
        previousBalance: prevAvail,
        newBalance: prevAvail,
        reason: params.suspend ? reasonClean : reasonClean || 'Wallet reactivated by Admin.',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sellerWallets/${params.wallet.sellerUid}`);
  }

  if (params.suspend) {
    await emitWalletSellerNotification({
      sellerUid: params.wallet.sellerUid,
      storeId: params.wallet.storeId,
      storeName: params.wallet.storeName,
      type: 'wallet_suspended',
      title: 'Seller Wallet Temporarily Suspended',
      message: `Your Seller Wallet for "${params.wallet.storeName}" has been temporarily suspended by Admin. Reason: ${reasonClean}`,
    });
  }
}

export async function adminReviewSellerKyc(params: {
  account: SellerPayoutAccount;
  adminUid: string;
  decision: 'verified' | 'rejected';
  rejectionReason?: string;
}): Promise<void> {
  const reasonClean = sanitizeStr(params.rejectionReason || '', 300);
  if (params.decision === 'rejected' && reasonClean.length < 4) {
    throw new Error('Please provide a clear reason when rejecting KYC verification.');
  }

  const ref = doc(db, 'sellerPayoutAccounts', params.account.sellerUid);
  const logId = generateWalletRecordId('log_kyc');
  const nowMs = Date.now();

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists()) throw new Error('Seller payout/KYC record not found.');

      tx.update(ref, {
        kycStatus: params.decision,
        kycRejectionReason: params.decision === 'rejected' ? reasonClean : '',
        kycReviewedByAdminUid: sanitizeStr(params.adminUid, 128),
        kycReviewedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: params.decision === 'verified' ? 'kyc_verified' : 'kyc_rejected',
        adminUid: sanitizeStr(params.adminUid, 128),
        sellerUid: params.account.sellerUid,
        storeId: params.account.storeId,
        relatedId: params.account.sellerUid,
        amount: 0,
        previousBalance: 0,
        newBalance: 0,
        reason:
          params.decision === 'verified'
            ? 'Seller KYC identity document verified by Admin.'
            : reasonClean,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(
      err,
      OperationType.UPDATE,
      `sellerPayoutAccounts/${params.account.sellerUid}`
    );
  }
}

export async function adminSaveWalletSettings(params: {
  adminUid: string;
  commissionRatePercent: number;
  minWithdrawalAmount: number;
  maxWithdrawalAmount: number;
  requireKycForWithdrawal: boolean;
}): Promise<void> {
  const commission = roundPeso(Number(params.commissionRatePercent));
  const minW = roundPeso(Number(params.minWithdrawalAmount));
  const maxW = roundPeso(Number(params.maxWithdrawalAmount));

  if (!Number.isFinite(commission) || commission < 0 || commission > 50) {
    throw new Error('Platform commission rate must be between 0% and 50%.');
  }
  if (!Number.isFinite(minW) || minW < 1) {
    throw new Error('Minimum withdrawal limit must be at least ₱1.');
  }
  if (!Number.isFinite(maxW) || maxW < minW) {
    throw new Error('Maximum withdrawal limit must be greater than or equal to the minimum limit.');
  }

  const logId = generateWalletRecordId('log_wcfg');
  const nowMs = Date.now();

  try {
    await setDoc(doc(db, 'walletSettings', 'default'), {
      settingId: 'default',
      commissionRatePercent: commission,
      minWithdrawalAmount: minW,
      maxWithdrawalAmount: maxW,
      requireKycForWithdrawal: true,
      updatedByAdminUid: sanitizeStr(params.adminUid, 128),
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(db, 'walletAuditLogs', logId), {
      logId,
      action: 'settings_updated',
      adminUid: sanitizeStr(params.adminUid, 128),
      sellerUid: '',
      storeId: '',
      relatedId: 'default',
      amount: commission,
      previousBalance: 0,
      newBalance: 0,
      reason: `Updated commission=${commission}%, minWithdrawal=${formatPesoAmount(minW)}, maxWithdrawal=${formatPesoAmount(maxW)}, requireKyc=${params.requireKycForWithdrawal}.`,
      createdAt: serverTimestamp(),
      createdAtMs: nowMs,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'walletSettings/default');
  }
}

// === Admin Commission Management (Default Rate, Per-Seller Rules & Idempotent Reversals) ===

export async function adminUpdateDefaultCommissionRate(params: {
  adminUid: string;
  commissionRatePercent: number;
  currentSettings?: WalletSettings;
}): Promise<void> {
  const commission = roundPeso(Number(params.commissionRatePercent));
  if (!Number.isFinite(commission) || commission < 0 || commission > 50) {
    throw new Error('Default commission percentage must be between 0% and 50%.');
  }

  const settingsRef = doc(db, 'walletSettings', 'default');
  const logId = generateWalletRecordId('log_ccfg');
  const nowMs = Date.now();
  const fallback = params.currentSettings || DEFAULT_WALLET_SETTINGS;

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(settingsRef);
      const existing = snap.exists()
        ? normalizeWalletSettings(snap.data() as Record<string, unknown>)
        : fallback;

      tx.set(settingsRef, {
        settingId: 'default',
        commissionRatePercent: commission,
        minWithdrawalAmount: existing.minWithdrawalAmount,
        maxWithdrawalAmount: existing.maxWithdrawalAmount,
        requireKycForWithdrawal: existing.requireKycForWithdrawal,
        updatedByAdminUid: sanitizeStr(params.adminUid, 128),
        updatedAt: serverTimestamp(),
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'commission_settings_updated',
        adminUid: sanitizeStr(params.adminUid, 128),
        sellerUid: '',
        storeId: '',
        relatedId: 'default',
        amount: commission,
        previousBalance: existing.commissionRatePercent,
        newBalance: commission,
        reason: `Updated default platform commission rate from ${existing.commissionRatePercent}% to ${commission}% (applied to food subtotal only).`,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'walletSettings/default');
  }
}

export async function adminSaveSellerCommissionConfig(params: {
  adminUid: string;
  store: Pick<MarketplaceStore, 'ownerUid' | 'storeId' | 'name' | 'ownerName'>;
  commissionEnabled: boolean;
  useDefaultRate: boolean;
  customCommissionRatePercent: number;
  notes?: string;
}): Promise<void> {
  const { adminUid, store, commissionEnabled, useDefaultRate } = params;
  const customRate = roundPeso(Number(params.customCommissionRatePercent));

  if (!store.ownerUid || !store.storeId) {
    throw new Error('Seller UID and Store ID are required.');
  }
  if (!Number.isFinite(customRate) || customRate < 0 || customRate > 50) {
    throw new Error('Custom commission percentage must be between 0% and 50%.');
  }

  const configRef = doc(db, 'sellerCommissionSettings', store.ownerUid);
  const logId = generateWalletRecordId('log_scfg');
  const nowMs = Date.now();
  const cleanStoreName = sanitizeStr(store.name, 100) || 'Partner Store';
  const cleanSellerName = sanitizeStr(store.ownerName, 100) || 'Partner Seller';
  const cleanNotes = sanitizeStr(params.notes || '', 240);

  try {
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(configRef);
      const prevRate = snap.exists()
        ? roundPeso(Number(snap.data().customCommissionRatePercent || 0))
        : 0;

      if (!snap.exists()) {
        tx.set(configRef, {
          sellerUid: store.ownerUid,
          storeId: store.storeId,
          storeName: cleanStoreName,
          sellerName: cleanSellerName,
          commissionEnabled: Boolean(commissionEnabled),
          useDefaultRate: Boolean(useDefaultRate),
          customCommissionRatePercent: customRate,
          notes: cleanNotes,
          updatedByAdminUid: sanitizeStr(adminUid, 128),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        tx.update(configRef, {
          storeId: store.storeId,
          storeName: cleanStoreName,
          sellerName: cleanSellerName,
          commissionEnabled: Boolean(commissionEnabled),
          useDefaultRate: Boolean(useDefaultRate),
          customCommissionRatePercent: customRate,
          notes: cleanNotes,
          updatedByAdminUid: sanitizeStr(adminUid, 128),
          updatedAt: serverTimestamp(),
        });
      }

      const modeSummary = !commissionEnabled
        ? 'Commission DISABLED (0%)'
        : useDefaultRate
          ? 'Using platform default rate'
          : `Custom rate ${customRate}%`;

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'commission_settings_updated',
        adminUid: sanitizeStr(adminUid, 128),
        sellerUid: store.ownerUid,
        storeId: store.storeId,
        relatedId: store.ownerUid,
        amount: commissionEnabled && !useDefaultRate ? customRate : 0,
        previousBalance: prevRate,
        newBalance: customRate,
        reason: `Updated seller commission for "${cleanStoreName}": ${modeSummary}.${cleanNotes ? ` Note: ${cleanNotes}` : ''}`.slice(
          0,
          300
        ),
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `sellerCommissionSettings/${store.ownerUid}`);
  }
}

/**
 * Idempotently refunds/reverses the platform commission deducted for a cancelled or refunded order.
 * Credits the deducted commission amount back to the seller's available wallet balance and writes
 * immutable reversal entries in both `walletTransactions` and `commissionTransactions`.
 */
export async function adminReverseOrderCommission(params: {
  orderId: string;
  orderNumber: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName?: string;
  deliveryFeeExcluded?: number;
  adminUid: string;
  reason: string;
}): Promise<{
  reversed: boolean;
  alreadyReversed: boolean;
  refundedAmount: number;
}> {
  await assertOfficialLaunchModeClient('Commission reversals');
  const { orderId, sellerUid, storeId, adminUid } = params;
  const orderNumber = sanitizeStr(params.orderNumber, 40) || orderId;
  const cleanStoreName = sanitizeStr(params.storeName, 100) || 'Partner Store';
  const cleanSellerName = sanitizeStr(params.sellerName || '', 100) || 'Partner Seller';
  const cleanReason =
    sanitizeStr(params.reason, 280) ||
    `Commission reversed for cancelled/refunded Order #${orderNumber}.`;
  if (cleanReason.length < 4) {
    throw new Error('Please enter a clear reason for reversing this commission (min 4 characters).');
  }

  const commTxId = makeSafeWalletId('comm', `${orderId}_${sellerUid}`);
  const revId = makeSafeWalletId('commrev', `${orderId}_${sellerUid}`);
  const logId = makeSafeWalletId('log_crev', `${orderId}_${sellerUid}`);

  const revCommRef = doc(db, 'commissionTransactions', revId);
  const revWalletTxRef = doc(db, 'walletTransactions', revId);
  const origCommRef = doc(db, 'commissionTransactions', commTxId);
  const origWalletCommRef = doc(db, 'walletTransactions', commTxId);
  const walletRef = doc(db, 'sellerWallets', sellerUid);
  const nowMs = Date.now();

  let reversed = false;
  let alreadyReversed = false;
  let refundedAmount = 0;

  try {
    await runTransaction(db, async (tx) => {
      const [revCommSnap, revWalletSnap, origCommSnap, origWalletSnap, walletSnap] =
        await Promise.all([
          tx.get(revCommRef),
          tx.get(revWalletTxRef),
          tx.get(origCommRef),
          tx.get(origWalletCommRef),
          tx.get(walletRef),
        ]);

      if (revCommSnap.exists() || revWalletSnap.exists()) {
        alreadyReversed = true;
        return;
      }

      let origCommAmount = 0;
      let grossFoodSubtotal = 0;
      let ratePercent = 0;
      let sellerNet = 0;
      let deliveryFeeExcluded = Math.max(0, roundPeso(Number(params.deliveryFeeExcluded || 0)));
      let resolvedStoreName = cleanStoreName;
      let resolvedSellerName = cleanSellerName;

      if (origCommSnap.exists()) {
        const d = origCommSnap.data();
        origCommAmount = Math.abs(roundPeso(Number(d.commissionAmount || 0)));
        grossFoodSubtotal = Math.max(0, roundPeso(Number(d.grossFoodSubtotal || 0)));
        ratePercent = Math.max(0, Math.min(50, roundPeso(Number(d.commissionRatePercent || 0))));
        sellerNet = Math.max(0, roundPeso(Number(d.sellerNetEarnings || 0)));
        deliveryFeeExcluded = Math.max(0, roundPeso(Number(d.deliveryFeeExcluded ?? deliveryFeeExcluded)));
        resolvedStoreName = sanitizeStr(d.storeName || cleanStoreName, 100) || cleanStoreName;
        resolvedSellerName = sanitizeStr(d.sellerName || cleanSellerName, 100) || cleanSellerName;
      } else if (origWalletSnap.exists()) {
        const d = origWalletSnap.data();
        origCommAmount = Math.abs(
          roundPeso(Number(d.commissionDeduction || Math.abs(Number(d.amount || 0))))
        );
        grossFoodSubtotal = Math.max(0, roundPeso(Number(d.grossAmount || 0)));
        ratePercent =
          grossFoodSubtotal > 0
            ? Math.max(0, Math.min(50, roundPeso((origCommAmount / grossFoodSubtotal) * 100)))
            : 0;
        sellerNet = roundPeso(Math.max(0, grossFoodSubtotal - origCommAmount));
        resolvedStoreName = sanitizeStr(d.storeName || cleanStoreName, 100) || cleanStoreName;
      } else {
        // No commission was ever deducted for this order + seller
        return;
      }

      if (origCommAmount <= 0) return;
      if (!walletSnap.exists()) {
        throw new Error('Seller wallet not found for commission reversal.');
      }

      const wData = walletSnap.data();
      const prevAvail = roundPeso(Number(wData.availableBalance || 0));
      const nextAvail = roundPeso(prevAvail + origCommAmount);
      const prevCommPaid = roundPeso(Number(wData.totalCommissionPaid || 0));
      const nextCommPaid = roundPeso(Math.max(0, prevCommPaid - origCommAmount));

      tx.update(walletRef, {
        availableBalance: nextAvail,
        totalCommissionPaid: nextCommPaid,
        lastTransactionId: revId,
        updatedAt: serverTimestamp(),
      });

      tx.set(revWalletTxRef, {
        transactionId: revId,
        sellerUid,
        storeId,
        storeName: resolvedStoreName,
        orderId,
        orderNumber,
        withdrawalRequestId: '',
        type: 'commission_refund',
        amount: origCommAmount,
        grossAmount: grossFoodSubtotal,
        commissionDeduction: 0,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        status: 'reversed',
        authorizedSource: 'admin_commission_reversal',
        authorizedByUid: sanitizeStr(adminUid, 128),
        description: `Commission reversed (${formatPesoAmount(origCommAmount)}) for Order #${orderNumber}: ${cleanReason}`.slice(
          0,
          300
        ),
        payoutReference: '',
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.set(revCommRef, {
        commissionId: revId,
        orderId,
        orderNumber,
        sellerUid,
        storeId,
        storeName: resolvedStoreName,
        sellerName: resolvedSellerName,
        entryType: 'reversal',
        grossFoodSubtotal,
        deliveryFeeExcluded,
        commissionRatePercent: ratePercent,
        commissionAmount: -origCommAmount,
        sellerNetEarnings: sellerNet,
        status: 'reversed',
        walletTransactionId: revId,
        authorizedSource: 'admin_commission_reversal',
        authorizedByUid: sanitizeStr(adminUid, 128),
        reason: cleanReason,
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      tx.set(doc(db, 'walletAuditLogs', logId), {
        logId,
        action: 'commission_reversed',
        adminUid: sanitizeStr(adminUid, 128),
        sellerUid,
        storeId,
        relatedId: orderId,
        amount: origCommAmount,
        previousBalance: prevAvail,
        newBalance: nextAvail,
        reason: `Reversed ${formatPesoAmount(origCommAmount)} commission for Order #${orderNumber}: ${cleanReason}`.slice(
          0,
          300
        ),
        createdAt: serverTimestamp(),
        createdAtMs: nowMs,
      });

      reversed = true;
      refundedAmount = origCommAmount;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `commissionTransactions/${revId}`);
  }

  if (reversed && refundedAmount > 0) {
    await emitWalletSellerNotification({
      notificationId: `crev_${orderId}_${sellerUid}`,
      sellerUid,
      storeId,
      storeName: cleanStoreName,
      type: 'wallet_earnings',
      title: `Commission Refunded: ${formatPesoAmount(refundedAmount)}`,
      message: `Bailen Food Hub refunded ${formatPesoAmount(refundedAmount)} platform commission to your wallet for cancelled/refunded Order #${orderNumber}. Reason: ${cleanReason}`,
      relatedOrderId: orderId,
      orderNumber,
    });
  }

  return { reversed, alreadyReversed, refundedAmount };
}

/**
 * Automatically reverses any previously deducted partner-seller commissions when an order is cancelled
 * or refunded by Admin. Safe & idempotent — skips orders with no deducted commission.
 */
export async function adminReverseAllCommissionsForOrder(params: {
  order: Order;
  adminUid: string;
  reason?: string;
}): Promise<{ reversedCount: number; totalRefunded: number }> {
  await assertOfficialLaunchModeClient('Order commission reversals');
  const { order, adminUid } = params;
  const allocs = computeOrderSellerAllocations(order, 10);
  if (allocs.length === 0) return { reversedCount: 0, totalRefunded: 0 };

  let reversedCount = 0;
  let totalRefunded = 0;
  const reason =
    sanitizeStr(params.reason || order.cancelReason, 240) ||
    `Automatic commission reversal for cancelled Order #${order.orderNumber || order.id}.`;

  for (const alloc of allocs) {
    try {
      const res = await adminReverseOrderCommission({
        orderId: order.id,
        orderNumber: order.orderNumber || order.id,
        sellerUid: alloc.sellerUid,
        storeId: alloc.storeId,
        storeName: alloc.storeName,
        deliveryFeeExcluded: Number(order.deliveryFee || 0),
        adminUid,
        reason,
      });
      if (res.reversed && res.refundedAmount > 0) {
        reversedCount += 1;
        totalRefunded = roundPeso(totalRefunded + res.refundedAmount);
      }
    } catch (err) {
      console.warn(`Order commission reversal note (${order.id}/${alloc.sellerUid}):`, err);
    }
  }

  return { reversedCount, totalRefunded };
}
