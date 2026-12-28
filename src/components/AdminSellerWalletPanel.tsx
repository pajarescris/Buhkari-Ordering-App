import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Ban,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileCheck2,
  Landmark,
  Loader2,
  QrCode,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Upload,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  DEFAULT_WALLET_SETTINGS,
  adminApproveWithdrawalRequest,
  adminManualWalletAdjustment,
  adminMarkWithdrawalRequestPaid,
  adminRejectWithdrawalRequest,
  adminReviewSellerKyc,
  adminSaveWalletSettings,
  adminSyncUncreditedCodOrder,
  adminToggleSellerWalletSuspension,
  computeOrderSellerAllocations,
  computePlatformPendingCodMap,
  ensureApprovedSellerWallet,
  formatPesoAmount,
  getWalletTimestampMs,
  makeSafeWalletId,
  roundPeso,
  subscribeToAllPayoutAccountsAdmin,
  subscribeToAllSellerCommissionConfigsAdmin,
  subscribeToAllSellerWalletsAdmin,
  subscribeToAllWalletTransactionsAdmin,
  subscribeToAllWithdrawalsAdmin,
  subscribeToWalletAuditLogsAdmin,
  subscribeToWalletSettings,
} from '../lib/sellerWallet';
import {
  DEFAULT_GCASH_PAYMENT_SETTINGS,
  adminApproveCashInRequest,
  adminRejectCashInRequest,
  adminRunWalletReconciliation,
  adminSaveGcashPaymentSettings,
  subscribeToAllCashInRequestsAdmin,
  subscribeToGcashPaymentSettings,
  subscribeToWalletReconciliationReportsAdmin,
  subscribeToWalletSecurityLogsAdmin,
  uploadAdminGcashQrImage,
} from '../lib/walletCashIn';
import { adminReconcileCodCollection } from '../lib/riderService';
import { subscribeToAllStoresAdmin } from '../lib/marketplace';
import { useAuth } from '../context/AuthContext';
import { formatDateTime } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import { FoodImage } from './FoodImage';
import {
  FLAGSHIP_STORE_ID,
  type CashInRequest,
  type CashInRequestStatus,
  type GcashPaymentSettings,
  type MarketplaceStore,
  type Order,
  type RiderCodCollection,
  type SellerCommissionConfig,
  type SellerPayoutAccount,
  type SellerWallet,
  type WalletAuditLog,
  type WalletReconciliationReport,
  type WalletSecurityLog,
  type WalletSettings,
  type WalletTransaction,
  type WithdrawalRequest,
  type WithdrawalStatus,
} from '../types';

export type AdminWalletSubTab =
  | 'requests'
  | 'cashin'
  | 'remittances'
  | 'wallets'
  | 'gcash_settings'
  | 'security_audit'
  | 'reports';

interface AdminSellerWalletPanelProps {
  adminUid: string;
  codCollections: RiderCodCollection[];
  orders: Order[];
  initialSubTab?: AdminWalletSubTab;
  initialWithdrawalFilter?: 'all' | WithdrawalStatus | null;
  initialWithdrawalRequestId?: string | null;
  initialCashInFilter?: 'all' | CashInRequestStatus | null;
  initialCashInRequestId?: string | null;
  onConsumeDeepLink?: () => void;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
  onPendingCountChange?: (count: number) => void;
  onPendingCashInCountChange?: (count: number) => void;
  onReconciliationAlertChange?: (count: number) => void;
}

function isSafeDisplayUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('fsmedia://')) return true;
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return true;
  if (trimmed.startsWith('data:image/')) return true;
  return false;
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  // Guard against CSV formula injection when opened in Excel/Sheets
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatWalletDate(ts: unknown, fallbackMs?: number): string {
  const ms = fallbackMs || getWalletTimestampMs(ts);
  if (!ms) return 'Just now';
  return formatDateTime(new Date(ms).toISOString());
}

const WITHDRAWAL_STATUS_STYLE: Record<
  WithdrawalStatus,
  { label: string; badge: string }
> = {
  pending: {
    label: 'Pending Approval',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  processing: {
    label: 'Approved · Processing Payout',
    badge: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  },
  paid: {
    label: 'Paid',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  rejected: {
    label: 'Rejected',
    badge: 'bg-red-500/15 text-red-300 border-red-500/30',
  },
};

const KYC_STATUS_STYLE: Record<
  SellerPayoutAccount['kycStatus'],
  { label: string; cls: string }
> = {
  verified: {
    label: 'KYC Verified',
    cls: 'text-emerald-300 bg-emerald-500/10 border-emerald-500/30',
  },
  pending: {
    label: 'KYC Pending',
    cls: 'text-amber-300 bg-amber-500/10 border-amber-500/30',
  },
  rejected: {
    label: 'KYC Rejected',
    cls: 'text-red-300 bg-red-500/10 border-red-500/30',
  },
  not_submitted: {
    label: 'No KYC ID',
    cls: 'text-zinc-400 bg-zinc-800 border-zinc-700',
  },
};

const TX_TYPE_LABEL: Record<WalletTransaction['type'], string> = {
  order_earnings: 'Order Earnings',
  commission_deduction: 'Platform Commission',
  commission_refund: 'Commission Refund',
  withdrawal_reservation: 'Withdrawal Reserved',
  withdrawal_payment: 'Withdrawal Paid',
  withdrawal_refund: 'Withdrawal Refund',
  admin_adjustment: 'Admin Adjustment',
  featured_menu_fee: 'Featured Menu Fee',
  store_featured_fee: 'Featured Store Ad Fee',
  cash_in_credit: 'Manual Cash-In Credit',
  earning_to_topup_out: 'Transfer to Top-Up',
  earning_to_topup_in: 'Top-Up from Earnings',
  topup_adjustment: 'Top-Up Adjustment',
  promo_shipping_reserve: 'Free Shipping Reserved',
  promo_shipping_refund: 'Free Shipping Refunded',
  promo_shipping_settled: 'Free Shipping Settled',
  refund_dispute_deduction: 'Refund Dispute Deduction',
};

const CASHIN_STATUS_STYLE: Record<
  CashInRequestStatus,
  { label: string; badge: string }
> = {
  pending_verification: {
    label: 'Pending Verification',
    badge: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  },
  approved: {
    label: 'Approved & Credited',
    badge: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  rejected: {
    label: 'Rejected',
    badge: 'bg-red-500/15 text-red-300 border-red-500/30',
  },
};

const SECURITY_SEVERITY_STYLE: Record<WalletSecurityLog['severity'], string> = {
  info: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  warning: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  critical: 'bg-red-500/15 text-red-300 border-red-500/30',
};

export function AdminSellerWalletPanel({
  adminUid,
  codCollections,
  orders,
  initialSubTab = 'requests',
  initialWithdrawalFilter = null,
  initialWithdrawalRequestId = null,
  initialCashInFilter = null,
  initialCashInRequestId = null,
  onConsumeDeepLink,
  onNotify,
  onPendingCountChange,
  onPendingCashInCountChange,
  onReconciliationAlertChange,
}: AdminSellerWalletPanelProps) {
  const { isPreLaunchMode } = useAuth();
  const [subTab, setSubTab] = useState<AdminWalletSubTab>(initialSubTab);

  useEffect(() => {
    setSubTab(initialSubTab);
  }, [initialSubTab]);
  const [wallets, setWallets] = useState<SellerWallet[]>([]);
  const [payoutAccounts, setPayoutAccounts] = useState<SellerPayoutAccount[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [auditLogs, setAuditLogs] = useState<WalletAuditLog[]>([]);
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [sellerCommissionConfigs, setSellerCommissionConfigs] = useState<SellerCommissionConfig[]>(
    []
  );
  const [settings, setSettings] = useState<WalletSettings>(DEFAULT_WALLET_SETTINGS);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Filters — Withdrawal Requests
  const [reqStatusFilter, setReqStatusFilter] = useState<'all' | WithdrawalStatus>(
    initialWithdrawalFilter || 'all'
  );
  const [reqSearch, setReqSearch] = useState('');

  // Filters — Rider Remittances
  const [remittanceFilter, setRemittanceFilter] = useState<
    'awaiting' | 'settled' | 'discrepancy' | 'all'
  >('awaiting');

  // Filters — Seller Wallets
  const [walletSearch, setWalletSearch] = useState('');

  // Filters — Reports Ledger
  const [reportDateFrom, setReportDateFrom] = useState('');
  const [reportDateTo, setReportDateTo] = useState('');
  const [reportSellerUid, setReportSellerUid] = useState('all');
  const [reportTxType, setReportTxType] = useState<'all' | WalletTransaction['type']>('all');
  const [reportTxStatus, setReportTxStatus] = useState<'all' | WalletTransaction['status']>('all');
  const [showAuditLogs, setShowAuditLogs] = useState(false);

  // Settings form state
  const [commissionRateInput, setCommissionRateInput] = useState(
    String(DEFAULT_WALLET_SETTINGS.commissionRatePercent)
  );
  const [minWithdrawInput, setMinWithdrawInput] = useState(
    String(DEFAULT_WALLET_SETTINGS.minWithdrawalAmount)
  );
  const [maxWithdrawInput, setMaxWithdrawInput] = useState(
    String(DEFAULT_WALLET_SETTINGS.maxWithdrawalAmount)
  );
  const [requireKycInput, setRequireKycInput] = useState(
    DEFAULT_WALLET_SETTINGS.requireKycForWithdrawal
  );
  const [savingSettings, setSavingSettings] = useState(false);

  // Action Modals
  const [approveModalReq, setApproveModalReq] = useState<WithdrawalRequest | null>(null);
  const [approveNote, setApproveNote] = useState('');

  const [markPaidModalReq, setMarkPaidModalReq] = useState<WithdrawalRequest | null>(null);
  const [payoutRefInput, setPayoutRefInput] = useState('');
  const [payoutNoteInput, setPayoutNoteInput] = useState('');

  const [rejectModalReq, setRejectModalReq] = useState<WithdrawalRequest | null>(null);
  const [rejectReasonInput, setRejectReasonInput] = useState('');

  const [detailModalReq, setDetailModalReq] = useState<WithdrawalRequest | null>(null);

  const [adjustModalWallet, setAdjustModalWallet] = useState<SellerWallet | null>(null);
  const [adjustType, setAdjustType] = useState<'credit' | 'debit'>('credit');
  const [adjustAmountInput, setAdjustAmountInput] = useState('');
  const [adjustReasonInput, setAdjustReasonInput] = useState('');

  const [suspendModalWallet, setSuspendModalWallet] = useState<SellerWallet | null>(null);
  const [suspendReasonInput, setSuspendReasonInput] = useState('');

  const [kycModalAccount, setKycModalAccount] = useState<SellerPayoutAccount | null>(null);
  const [kycRejectReason, setKycRejectReason] = useState('');

  const [cashInRequests, setCashInRequests] = useState<CashInRequest[]>([]);
  const [gcashSettings, setGcashSettings] = useState<GcashPaymentSettings>(
    DEFAULT_GCASH_PAYMENT_SETTINGS
  );
  const [reconciliationReports, setReconciliationReports] = useState<
    WalletReconciliationReport[]
  >([]);
  const [securityLogs, setSecurityLogs] = useState<WalletSecurityLog[]>([]);

  // Filters — Cash-In Verification
  const [cashInStatusFilter, setCashInStatusFilter] = useState<'all' | CashInRequestStatus>(
    'pending_verification'
  );
  const [cashInSearch, setCashInSearch] = useState('');

  // GCash Payment Settings form state
  const [gcashNameInput, setGcashNameInput] = useState(
    DEFAULT_GCASH_PAYMENT_SETTINGS.gcashAccountName
  );
  const [gcashNumberInput, setGcashNumberInput] = useState(
    DEFAULT_GCASH_PAYMENT_SETTINGS.gcashNumber
  );
  const [gcashQrInput, setGcashQrInput] = useState(
    DEFAULT_GCASH_PAYMENT_SETTINGS.gcashQrImageUrl
  );
  const [gcashInstructionsInput, setGcashInstructionsInput] = useState(
    DEFAULT_GCASH_PAYMENT_SETTINGS.paymentInstructions
  );
  const [gcashMinInput, setGcashMinInput] = useState(
    String(DEFAULT_GCASH_PAYMENT_SETTINGS.minCashInAmount)
  );
  const [gcashMaxInput, setGcashMaxInput] = useState(
    String(DEFAULT_GCASH_PAYMENT_SETTINGS.maxCashInAmount)
  );
  const [gcashEnabledInput, setGcashEnabledInput] = useState(
    DEFAULT_GCASH_PAYMENT_SETTINGS.enabled
  );
  const [uploadingGcashQr, setUploadingGcashQr] = useState(false);
  const [savingGcashSettings, setSavingGcashSettings] = useState(false);

  // Security & Reconciliation Audit state
  const [runningReconciliation, setRunningReconciliation] = useState(false);
  const [auditViewMode, setAuditViewMode] = useState<'ledger' | 'security' | 'admin_audit'>(
    'ledger'
  );
  const [auditSellerUid, setAuditSellerUid] = useState('all');
  const [auditTxIdSearch, setAuditTxIdSearch] = useState('');
  const [auditTypeFilter, setAuditTypeFilter] = useState('all');
  const [auditDateFrom, setAuditDateFrom] = useState('');
  const [auditDateTo, setAuditDateTo] = useState('');

  // Cash-In Action Modals
  const [approveCashInModal, setApproveCashInModal] = useState<CashInRequest | null>(null);
  const [approveCashInNote, setApproveCashInNote] = useState('');
  const [rejectCashInModal, setRejectCashInModal] = useState<CashInRequest | null>(null);
  const [rejectCashInReason, setRejectCashInReason] = useState('');
  const [rejectCashInNote, setRejectCashInNote] = useState('');
  const [cashInReviewError, setCashInReviewError] = useState<string | null>(null);
  const [proofLightboxReq, setProofLightboxReq] = useState<CashInRequest | null>(null);

  const [discrepancyCol, setDiscrepancyCol] = useState<RiderCodCollection | null>(null);
  const [discrepancyNote, setDiscrepancyNote] = useState('');

  // Deep-link handlers for Withdrawal & Cash-In Admin notifications
  useEffect(() => {
    if (initialWithdrawalFilter) {
      setReqStatusFilter(initialWithdrawalFilter);
    }
  }, [initialWithdrawalFilter]);

  useEffect(() => {
    if (initialCashInFilter) {
      setCashInStatusFilter(initialCashInFilter);
    }
  }, [initialCashInFilter]);

  useEffect(() => {
    if (!initialWithdrawalRequestId || withdrawals.length === 0) return;
    const matched = withdrawals.find((w) => w.requestId === initialWithdrawalRequestId);
    if (!matched) return;
    setSubTab('requests');
    setReqStatusFilter(matched.status);
    setDetailModalReq(matched);
    onConsumeDeepLink?.();
  }, [initialWithdrawalRequestId, withdrawals, onConsumeDeepLink]);

  useEffect(() => {
    if (!initialCashInRequestId || cashInRequests.length === 0) return;
    const matched = cashInRequests.find(
      (c) =>
        c.requestId === initialCashInRequestId ||
        c.referenceNumber === initialCashInRequestId
    );
    if (!matched) return;
    setSubTab('cashin');
    setCashInStatusFilter(matched.status);
    setProofLightboxReq(matched);
    onConsumeDeepLink?.();
  }, [initialCashInRequestId, cashInRequests, onConsumeDeepLink]);

  // Real-time Firestore listeners (all bounded)
  useEffect(() => {
    let mounted = true;
    const unsubs = [
      subscribeToAllSellerWalletsAdmin((list) => {
        if (!mounted) return;
        setWallets(list);
        setLoading(false);
      }),
      subscribeToAllPayoutAccountsAdmin((list) => {
        if (mounted) setPayoutAccounts(list);
      }),
      subscribeToAllWithdrawalsAdmin((list) => {
        if (!mounted) return;
        setWithdrawals(list);
      }),
      subscribeToAllWalletTransactionsAdmin((list) => {
        if (mounted) setTransactions(list);
      }),
      subscribeToWalletAuditLogsAdmin((list) => {
        if (mounted) setAuditLogs(list);
      }),
      subscribeToAllStoresAdmin((list) => {
        if (mounted) setStores(list);
      }),
      subscribeToAllSellerCommissionConfigsAdmin((list) => {
        if (mounted) setSellerCommissionConfigs(list);
      }),
      subscribeToWalletSettings((cfg) => {
        if (!mounted) return;
        setSettings(cfg);
        setCommissionRateInput(String(cfg.commissionRatePercent));
        setMinWithdrawInput(String(cfg.minWithdrawalAmount));
        setMaxWithdrawInput(String(cfg.maxWithdrawalAmount));
        setRequireKycInput(cfg.requireKycForWithdrawal);
      }),
      subscribeToAllCashInRequestsAdmin((list) => {
        if (mounted) setCashInRequests(list);
      }),
      subscribeToGcashPaymentSettings((cfg) => {
        if (!mounted) return;
        setGcashSettings(cfg);
        setGcashNameInput(cfg.gcashAccountName);
        setGcashNumberInput(cfg.gcashNumber);
        setGcashQrInput(cfg.gcashQrImageUrl);
        setGcashInstructionsInput(cfg.paymentInstructions);
        setGcashMinInput(String(cfg.minCashInAmount));
        setGcashMaxInput(String(cfg.maxCashInAmount));
        setGcashEnabledInput(cfg.enabled);
      }),
      subscribeToWalletReconciliationReportsAdmin((list) => {
        if (mounted) setReconciliationReports(list);
      }),
      subscribeToWalletSecurityLogsAdmin((list) => {
        if (mounted) setSecurityLogs(list);
      }),
    ];
    return () => {
      mounted = false;
      for (const unsub of unsubs) unsub();
    };
  }, []);

  // Keep parent Admin navigation badges synchronized in real time
  useEffect(() => {
    const pendingWithdrawals = withdrawals.filter((r) => r.status === 'pending').length;
    const pendingCashIns = cashInRequests.filter(
      (c) => c.status === 'pending_verification'
    ).length;
    const reconAlerts = reconciliationReports[0]?.discrepancyCount ?? 0;
    onPendingCountChange?.(pendingWithdrawals);
    onPendingCashInCountChange?.(pendingCashIns);
    onReconciliationAlertChange?.(reconAlerts);
  }, [
    withdrawals,
    cashInRequests,
    reconciliationReports,
    onPendingCountChange,
    onPendingCashInCountChange,
    onReconciliationAlertChange,
  ]);

  const payoutBySeller = useMemo(() => {
    const map = new Map<string, SellerPayoutAccount>();
    for (const acc of payoutAccounts) map.set(acc.sellerUid, acc);
    return map;
  }, [payoutAccounts]);

  const walletBySeller = useMemo(() => {
    const map = new Map<string, SellerWallet>();
    for (const w of wallets) map.set(w.sellerUid, w);
    return map;
  }, [wallets]);

  const orderById = useMemo(() => {
    const map = new Map<string, Order>();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  const codCollectionByOrderId = useMemo(() => {
    const map = new Map<string, RiderCodCollection>();
    for (const c of codCollections) map.set(c.orderId, c);
    return map;
  }, [codCollections]);

  const sellerCommissionConfigMap = useMemo(() => {
    const map = new Map<string, SellerCommissionConfig>();
    for (const cfg of sellerCommissionConfigs) map.set(cfg.sellerUid, cfg);
    return map;
  }, [sellerCommissionConfigs]);

  // Live Pending COD Balance across all delivered orders not yet confirmed as COD Collected
  const platformPendingCod = useMemo(
    () =>
      computePlatformPendingCodMap(
        orders,
        settings.commissionRatePercent,
        sellerCommissionConfigMap
      ),
    [orders, settings.commissionRatePercent, sellerCommissionConfigMap]
  );

  // Delivered + COD Collected partner orders whose deterministic wallet credit transaction does not yet exist
  const uncreditedCollectedOrders = useMemo(() => {
    const txIdSet = new Set(transactions.map((t) => t.transactionId));
    return orders.filter((order) => {
      if (order.status !== 'delivered' || order.paymentStatus !== 'collected') return false;
      const allocs = computeOrderSellerAllocations(
        order,
        settings.commissionRatePercent,
        codCollectionByOrderId.get(order.id),
        sellerCommissionConfigMap
      );
      if (allocs.length === 0) return false;
      return allocs.some(
        (alloc) => !txIdSet.has(makeSafeWalletId('earn', `${order.id}_${alloc.sellerUid}`))
      );
    });
  }, [
    orders,
    transactions,
    settings.commissionRatePercent,
    codCollectionByOrderId,
    sellerCommissionConfigMap,
  ]);

  // Approved partner stores that do not yet have a seller wallet document
  const approvedStoresMissingWallet = useMemo(() => {
    return stores.filter(
      (s) =>
        s.approvalStatus === 'APPROVED' &&
        s.isActive &&
        s.storeId !== FLAGSHIP_STORE_ID &&
        Boolean(s.ownerUid) &&
        !walletBySeller.has(s.ownerUid)
    );
  }, [stores, walletBySeller]);

  // Financial Metrics (Executive Reports)
  const metrics = useMemo(() => {
    const totalAvailable = roundPeso(
      wallets.reduce((sum, w) => sum + Number(w.availableBalance || 0), 0)
    );
    const totalTopUpBalances = roundPeso(
      wallets.reduce((sum, w) => sum + Number(w.topUpBalance || 0), 0)
    );
    const totalPending = roundPeso(
      wallets.reduce((sum, w) => sum + Number(w.pendingBalance || 0), 0)
    );
    const totalLiabilities = roundPeso(totalAvailable + totalTopUpBalances + totalPending);
    const totalCommissions = roundPeso(
      wallets.reduce((sum, w) => sum + Number(w.totalCommissionPaid || 0), 0)
    );

    const pendingRequests = withdrawals.filter((r) => r.status === 'pending');
    const processingRequests = withdrawals.filter((r) => r.status === 'processing');
    const paidRequests = withdrawals.filter((r) => r.status === 'paid');

    const totalWithdrawalRequestsSum = roundPeso(
      withdrawals.reduce((sum, r) => sum + Number(r.requestedAmount || 0), 0)
    );
    const totalCompletedPayouts = roundPeso(
      paidRequests.reduce((sum, r) => sum + Number(r.requestedAmount || 0), 0)
    );

    const pendingCashIns = cashInRequests.filter((c) => c.status === 'pending_verification');
    const approvedCashIns = cashInRequests.filter((c) => c.status === 'approved');
    const rejectedCashIns = cashInRequests.filter((c) => c.status === 'rejected');
    const pendingCashInSum = roundPeso(
      pendingCashIns.reduce((sum, c) => sum + Number(c.requestedAmount || 0), 0)
    );
    const approvedCashInSum = roundPeso(
      approvedCashIns.reduce((sum, c) => sum + Number(c.requestedAmount || 0), 0)
    );
    const latestReconciliationDiscrepancies = reconciliationReports[0]?.discrepancyCount ?? 0;

    const awaitingRemittances = codCollections.filter(
      (c) => c.reconciliationStatus !== 'verified' || c.walletSettled !== true
    );
    const awaitingRemittancesSum = roundPeso(
      awaitingRemittances.reduce((sum, c) => sum + Number(c.collectedAmount || 0), 0)
    );

    const pendingKycCount = payoutAccounts.filter((a) => a.kycStatus === 'pending').length;

    return {
      totalAvailable,
      totalTopUpBalances,
      totalPending,
      totalLiabilities,
      totalCommissions,
      pendingRequestsCount: pendingRequests.length,
      processingRequestsCount: processingRequests.length,
      totalWithdrawalRequestsCount: withdrawals.length,
      totalWithdrawalRequestsSum,
      paidRequestsCount: paidRequests.length,
      totalCompletedPayouts,
      pendingCashInCount: pendingCashIns.length,
      approvedCashInCount: approvedCashIns.length,
      rejectedCashInCount: rejectedCashIns.length,
      pendingCashInSum,
      approvedCashInSum,
      latestReconciliationDiscrepancies,
      awaitingRemittancesCount: awaitingRemittances.length,
      awaitingRemittancesSum,
      pendingKycCount,
    };
  }, [wallets, withdrawals, cashInRequests, reconciliationReports, codCollections, payoutAccounts]);

  // Filtered Withdrawal Requests
  const filteredWithdrawals = useMemo(() => {
    const q = reqSearch.trim().toLowerCase();
    return withdrawals.filter((r) => {
      if (reqStatusFilter !== 'all' && r.status !== reqStatusFilter) return false;
      if (!q) return true;
      return (
        r.requestId.toLowerCase().includes(q) ||
        r.storeName.toLowerCase().includes(q) ||
        r.sellerName.toLowerCase().includes(q) ||
        r.sellerUid.toLowerCase().includes(q) ||
        r.accountNumber.toLowerCase().includes(q) ||
        r.accountHolderName.toLowerCase().includes(q) ||
        r.payoutReference.toLowerCase().includes(q)
      );
    });
  }, [withdrawals, reqStatusFilter, reqSearch]);

  // Filtered Rider Remittances
  const filteredRemittances = useMemo(() => {
    return codCollections.filter((c) => {
      if (remittanceFilter === 'awaiting') {
        return (
          c.reconciliationStatus === 'pending_verification' ||
          (c.reconciliationStatus === 'verified' && c.walletSettled !== true)
        );
      }
      if (remittanceFilter === 'settled') {
        return c.reconciliationStatus === 'verified' && c.walletSettled === true;
      }
      if (remittanceFilter === 'discrepancy') {
        return c.reconciliationStatus === 'discrepancy';
      }
      return true;
    });
  }, [codCollections, remittanceFilter]);

  // Filtered Seller Wallets
  const filteredWallets = useMemo(() => {
    const q = walletSearch.trim().toLowerCase();
    if (!q) return wallets;
    return wallets.filter(
      (w) =>
        w.storeName.toLowerCase().includes(q) ||
        w.sellerName.toLowerCase().includes(q) ||
        w.sellerEmail.toLowerCase().includes(q) ||
        w.sellerUid.toLowerCase().includes(q)
    );
  }, [wallets, walletSearch]);

  // Filtered Cash-In Requests
  const filteredCashInRequests = useMemo(() => {
    const q = cashInSearch.trim().toLowerCase();
    return cashInRequests.filter((req) => {
      if (cashInStatusFilter !== 'all' && req.status !== cashInStatusFilter) return false;
      if (!q) return true;
      return (
        req.referenceNumber.toLowerCase().includes(q) ||
        req.requestId.toLowerCase().includes(q) ||
        req.gcashReferenceNumber.toLowerCase().includes(q) ||
        req.sellerName.toLowerCase().includes(q) ||
        req.storeName.toLowerCase().includes(q) ||
        req.sellerUid.toLowerCase().includes(q) ||
        req.sellerEmail.toLowerCase().includes(q)
      );
    });
  }, [cashInRequests, cashInStatusFilter, cashInSearch]);

  // Filtered Security & Audit Inspector collections
  const auditFilteredTransactions = useMemo(() => {
    const q = auditTxIdSearch.trim().toLowerCase();
    const fromMs = auditDateFrom ? Date.parse(`${auditDateFrom}T00:00:00`) : 0;
    const toMs = auditDateTo ? Date.parse(`${auditDateTo}T23:59:59.999`) : Number.MAX_SAFE_INTEGER;
    return transactions.filter((t) => {
      if (auditSellerUid !== 'all' && t.sellerUid !== auditSellerUid) return false;
      if (auditTypeFilter !== 'all' && t.type !== auditTypeFilter) return false;
      if (q) {
        const hay = `${t.transactionId} ${t.orderNumber} ${t.payoutReference} ${t.withdrawalRequestId} ${t.cashInRequestId || ''} ${t.storeName} ${t.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const ms = t.createdAtMs || getWalletTimestampMs(t.createdAt);
      if (fromMs && ms < fromMs) return false;
      if (auditDateTo && ms > toMs) return false;
      return true;
    });
  }, [transactions, auditSellerUid, auditTypeFilter, auditTxIdSearch, auditDateFrom, auditDateTo]);

  const auditFilteredSecurityLogs = useMemo(() => {
    const q = auditTxIdSearch.trim().toLowerCase();
    const fromMs = auditDateFrom ? Date.parse(`${auditDateFrom}T00:00:00`) : 0;
    const toMs = auditDateTo ? Date.parse(`${auditDateTo}T23:59:59.999`) : Number.MAX_SAFE_INTEGER;
    return securityLogs.filter((l) => {
      if (auditSellerUid !== 'all' && l.sellerUid !== auditSellerUid) return false;
      if (auditTypeFilter !== 'all' && l.eventType !== auditTypeFilter) return false;
      if (q) {
        const hay = `${l.logId} ${l.relatedId} ${l.eventType} ${l.sellerUid} ${l.message}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const ms = l.createdAtMs || getWalletTimestampMs(l.createdAt);
      if (fromMs && ms < fromMs) return false;
      if (auditDateTo && ms > toMs) return false;
      return true;
    });
  }, [securityLogs, auditSellerUid, auditTypeFilter, auditTxIdSearch, auditDateFrom, auditDateTo]);

  const auditFilteredAdminLogs = useMemo(() => {
    const q = auditTxIdSearch.trim().toLowerCase();
    const fromMs = auditDateFrom ? Date.parse(`${auditDateFrom}T00:00:00`) : 0;
    const toMs = auditDateTo ? Date.parse(`${auditDateTo}T23:59:59.999`) : Number.MAX_SAFE_INTEGER;
    return auditLogs.filter((l) => {
      if (auditSellerUid !== 'all' && l.sellerUid !== auditSellerUid) return false;
      if (auditTypeFilter !== 'all' && l.action !== auditTypeFilter) return false;
      if (q) {
        const hay = `${l.logId} ${l.relatedId} ${l.action} ${l.sellerUid} ${l.reason}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const ms = l.createdAtMs || getWalletTimestampMs(l.createdAt);
      if (fromMs && ms < fromMs) return false;
      if (auditDateTo && ms > toMs) return false;
      return true;
    });
  }, [auditLogs, auditSellerUid, auditTypeFilter, auditTxIdSearch, auditDateFrom, auditDateTo]);

  // Filtered Report Transactions
  const filteredTransactions = useMemo(() => {
    const fromMs = reportDateFrom ? Date.parse(`${reportDateFrom}T00:00:00`) : 0;
    const toMs = reportDateTo ? Date.parse(`${reportDateTo}T23:59:59.999`) : Number.MAX_SAFE_INTEGER;
    return transactions.filter((t) => {
      if (reportSellerUid !== 'all' && t.sellerUid !== reportSellerUid) return false;
      if (reportTxType !== 'all' && t.type !== reportTxType) return false;
      if (reportTxStatus !== 'all' && t.status !== reportTxStatus) return false;
      const ms = t.createdAtMs || getWalletTimestampMs(t.createdAt);
      if (fromMs && ms < fromMs) return false;
      if (reportDateTo && ms > toMs) return false;
      return true;
    });
  }, [transactions, reportDateFrom, reportDateTo, reportSellerUid, reportTxType, reportTxStatus]);

  // === Handlers ===

  async function handleConfirmApprove() {
    if (!approveModalReq) return;
    if (isPreLaunchMode) {
      onNotify('Withdrawal approvals are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(approveModalReq.requestId);
    try {
      await adminApproveWithdrawalRequest({
        request: approveModalReq,
        adminUid,
        adminNote: approveNote,
      });
      onNotify(
        `Withdrawal ${approveModalReq.requestId} approved (${formatPesoAmount(approveModalReq.requestedAmount)} reserved). Send payout externally, then click "Mark as Paid".`,
        'success'
      );
      setApproveModalReq(null);
      setApproveNote('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmMarkPaid() {
    if (!markPaidModalReq) return;
    if (isPreLaunchMode) {
      onNotify('Withdrawal payout confirmations are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(markPaidModalReq.requestId);
    try {
      await adminMarkWithdrawalRequestPaid({
        request: markPaidModalReq,
        adminUid,
        payoutReference: payoutRefInput,
        adminNote: payoutNoteInput,
      });
      onNotify(
        `Withdrawal ${markPaidModalReq.requestId} marked as Paid (Ref: ${payoutRefInput.trim()}). Seller has been notified.`,
        'success'
      );
      setMarkPaidModalReq(null);
      setPayoutRefInput('');
      setPayoutNoteInput('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmReject() {
    if (!rejectModalReq) return;
    if (isPreLaunchMode) {
      onNotify('Withdrawal payout processing is disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(rejectModalReq.requestId);
    try {
      await adminRejectWithdrawalRequest({
        request: rejectModalReq,
        adminUid,
        rejectionReason: rejectReasonInput,
      });
      onNotify(
        `Withdrawal ${rejectModalReq.requestId} rejected.${rejectModalReq.status === 'processing' ? ' Reserved funds returned to seller available balance.' : ''}`,
        'success'
      );
      setRejectModalReq(null);
      setRejectReasonInput('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleVerifyAndReleaseRemittance(col: RiderCodCollection) {
    if (isPreLaunchMode) {
      onNotify('COD remittance settlement is disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId(col.collectionId);
    try {
      const result = await adminReconcileCodCollection({
        collection: col,
        reconciliationStatus: 'verified',
        reconciliationNote:
          col.reconciliationNote || 'Rider remittance verified and released to Seller Wallet.',
        adminUid,
      });
      if (result.alreadySettled) {
        onNotify(
          `Cash handover verified for Order #${col.orderNumber} (seller wallet was already credited on COD collection — no duplicate credit).`,
          'success'
        );
      } else if (result.settledSellers > 0) {
        onNotify(
          `Remittance verified! Credited ${formatPesoAmount(result.totalNetCredited)} across ${result.settledSellers} seller wallet(s) for Order #${col.orderNumber}.`,
          'success'
        );
      } else {
        onNotify(
          `Order #${col.orderNumber} remittance verified (Flagship Bailen Food Hub order — no partner wallet credit required).`,
          'success'
        );
      }
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSyncAllUncreditedCodOrders() {
    if (uncreditedCollectedOrders.length === 0) return;
    if (isPreLaunchMode) {
      onNotify('COD wallet settlement sync is disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setBusyId('sync_uncredited_cod');
    let creditedOrders = 0;
    let totalCredited = 0;
    try {
      for (const order of uncreditedCollectedOrders) {
        const res = await adminSyncUncreditedCodOrder({
          order,
          adminUid,
          matchingCollection: codCollectionByOrderId.get(order.id) || null,
        });
        if (res.settledSellers > 0) {
          creditedOrders += 1;
          totalCredited = roundPeso(totalCredited + res.totalNetCredited);
        }
      }
      if (creditedOrders > 0) {
        onNotify(
          `Synchronized ${creditedOrders} collected COD order(s) and credited ${formatPesoAmount(totalCredited)} to seller wallets.`,
          'success'
        );
      } else {
        onNotify('All collected COD orders are already synced to seller wallets.', 'success');
      }
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleFlagDiscrepancy() {
    if (!discrepancyCol) return;
    if (isPreLaunchMode) {
      onNotify('COD remittance reconciliation is disabled during Pre-Launch Mode.', 'error');
      return;
    }
    if (discrepancyNote.trim().length < 4) {
      onNotify('Please enter a short discrepancy note (at least 4 characters).', 'error');
      return;
    }
    setBusyId(discrepancyCol.collectionId);
    try {
      await adminReconcileCodCollection({
        collection: discrepancyCol,
        reconciliationStatus: 'discrepancy',
        reconciliationNote: discrepancyNote.trim(),
        adminUid,
      });
      onNotify(
        `Order #${discrepancyCol.orderNumber} flagged as remittance discrepancy. Seller wallet was NOT credited.`,
        'success'
      );
      setDiscrepancyCol(null);
      setDiscrepancyNote('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleInitializeMissingWallets() {
    if (approvedStoresMissingWallet.length === 0) return;
    setBusyId('init_wallets');
    try {
      for (const s of approvedStoresMissingWallet) {
        await ensureApprovedSellerWallet(s, adminUid);
      }
      onNotify(
        `Initialized ${approvedStoresMissingWallet.length} seller wallet(s) for approved partner stores.`,
        'success'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmAdjustment() {
    if (!adjustModalWallet) return;
    if (isPreLaunchMode) {
      onNotify('Manual balance adjustments are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    const numeric = Number(adjustAmountInput);
    setBusyId(adjustModalWallet.sellerUid);
    try {
      await adminManualWalletAdjustment({
        wallet: adjustModalWallet,
        adminUid,
        adjustmentType: adjustType,
        amount: numeric,
        reason: adjustReasonInput,
      });
      onNotify(
        `Wallet ${adjustType === 'credit' ? 'credited' : 'debited'} by ${formatPesoAmount(Math.abs(numeric))} for ${adjustModalWallet.storeName}. Logged in audit trail.`,
        'success'
      );
      setAdjustModalWallet(null);
      setAdjustAmountInput('');
      setAdjustReasonInput('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmToggleSuspend() {
    if (!suspendModalWallet) return;
    const willSuspend = suspendModalWallet.walletStatus === 'active';
    setBusyId(suspendModalWallet.sellerUid);
    try {
      await adminToggleSellerWalletSuspension({
        wallet: suspendModalWallet,
        adminUid,
        suspend: willSuspend,
        reason: suspendReasonInput,
      });
      onNotify(
        willSuspend
          ? `Wallet suspended for ${suspendModalWallet.storeName}. Withdrawals are now blocked.`
          : `Wallet reactivated for ${suspendModalWallet.storeName}.`,
        'success'
      );
      setSuspendModalWallet(null);
      setSuspendReasonInput('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleKycDecision(decision: 'verified' | 'rejected') {
    if (!kycModalAccount) return;
    setBusyId(kycModalAccount.sellerUid);
    try {
      await adminReviewSellerKyc({
        account: kycModalAccount,
        adminUid,
        decision,
        rejectionReason: decision === 'rejected' ? kycRejectReason : '',
      });
      onNotify(
        decision === 'verified'
          ? `KYC verified for ${kycModalAccount.storeName || kycModalAccount.sellerUid}.`
          : `KYC rejected for ${kycModalAccount.storeName || kycModalAccount.sellerUid}.`,
        'success'
      );
      setKycModalAccount(null);
      setKycRejectReason('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await adminSaveWalletSettings({
        adminUid,
        commissionRatePercent: Number(commissionRateInput),
        minWithdrawalAmount: Number(minWithdrawInput),
        maxWithdrawalAmount: Number(maxWithdrawInput),
        requireKycForWithdrawal: requireKycInput,
      });
      onNotify('Platform wallet commission and withdrawal limits saved.', 'success');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingSettings(false);
    }
  }

  async function handleConfirmApproveCashIn() {
    if (!approveCashInModal) return;
    if (isPreLaunchMode) {
      onNotify('Cash-In verification approvals are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setCashInReviewError(null);
    setBusyId(approveCashInModal.requestId);
    try {
      const res = await adminApproveCashInRequest({
        requestId: approveCashInModal.requestId,
        adminNote: approveCashInNote,
      });
      onNotify(
        `Cash-In ${res.referenceNumber} approved! ${formatPesoAmount(res.amount)} credited to ${approveCashInModal.storeName}'s Top-Up Balance (New balance: ${formatPesoAmount(res.nextTopUp)}).`,
        'success'
      );
      setApproveCashInModal(null);
      setApproveCashInNote('');
      setCashInReviewError(null);
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setCashInReviewError(msg);
      onNotify(msg, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleConfirmRejectCashIn() {
    if (!rejectCashInModal) return;
    if (isPreLaunchMode) {
      onNotify('Cash-In verification actions are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    setCashInReviewError(null);
    if (rejectCashInReason.trim().length < 4) {
      const msg = 'Please enter a clear rejection reason (at least 4 characters).';
      setCashInReviewError(msg);
      onNotify(msg, 'error');
      return;
    }
    setBusyId(rejectCashInModal.requestId);
    try {
      await adminRejectCashInRequest({
        requestId: rejectCashInModal.requestId,
        rejectionReason: rejectCashInReason,
        adminNote: rejectCashInNote,
      });
      onNotify(
        `Cash-In ${rejectCashInModal.referenceNumber} rejected. Seller Top-Up Balance was not credited.`,
        'success'
      );
      setRejectCashInModal(null);
      setRejectCashInReason('');
      setRejectCashInNote('');
      setCashInReviewError(null);
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setCashInReviewError(msg);
      onNotify(msg, 'error');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUploadGcashQr(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingGcashQr(true);
    try {
      const url = await uploadAdminGcashQrImage(file);
      setGcashQrInput(url);
      onNotify('GCash QR code image uploaded. Click "Save GCash Settings" to publish.', 'success');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setUploadingGcashQr(false);
    }
  }

  async function handleSaveGcashSettings(e: React.FormEvent) {
    e.preventDefault();
    setSavingGcashSettings(true);
    try {
      await adminSaveGcashPaymentSettings({
        gcashAccountName: gcashNameInput,
        gcashNumber: gcashNumberInput,
        gcashQrImageUrl: gcashQrInput,
        paymentInstructions: gcashInstructionsInput,
        minCashInAmount: Number(gcashMinInput),
        maxCashInAmount: Number(gcashMaxInput),
        enabled: gcashEnabledInput,
      });
      onNotify(
        'Official GCash Payment Settings saved and synced live to all Seller Cash-In forms.',
        'success'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingGcashSettings(false);
    }
  }

  async function handleRunReconciliation() {
    setRunningReconciliation(true);
    try {
      const report = await adminRunWalletReconciliation();
      onNotify(
        report.discrepancyCount === 0
          ? `Balance Reconciliation Healthy: ${report.walletsChecked} wallets matched ${report.transactionsChecked} ledger entries.`
          : `Reconciliation flagged ${report.discrepancyCount} potential discrepancy(ies) for review. No balances were auto-overwritten.`,
        report.discrepancyCount === 0 ? 'success' : 'error'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setRunningReconciliation(false);
    }
  }

  function handleExportTransactionsCsv() {
    const headers = [
      'Date',
      'Transaction ID',
      'Seller UID',
      'Store Name',
      'Wallet Bucket',
      'Type',
      'Order Number',
      'Withdrawal Request ID',
      'Gross Amount (PHP)',
      'Commission Deduction (PHP)',
      'Net Amount (PHP)',
      'Previous Balance (PHP)',
      'New Balance (PHP)',
      'Status',
      'Payout Reference',
      'Authorized Source',
      'Authorized By UID',
      'Description',
    ];
    const rows = filteredTransactions.map((t) => [
      formatWalletDate(t.createdAt, t.createdAtMs),
      t.transactionId,
      t.sellerUid,
      t.storeName,
      t.walletBucket === 'topup' ? 'Top-Up Balance' : 'Earning Balance',
      TX_TYPE_LABEL[t.type] || t.type,
      t.orderNumber,
      t.withdrawalRequestId,
      t.grossAmount.toFixed(2),
      t.commissionDeduction.toFixed(2),
      t.amount.toFixed(2),
      t.previousBalance.toFixed(2),
      t.newBalance.toFixed(2),
      t.status,
      t.payoutReference,
      t.authorizedSource,
      t.authorizedByUid,
      t.description,
    ]);
    const csvContent = [headers, ...rows]
      .map((line) => line.map(escapeCsvCell).join(','))
      .join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bailen-food-hub-seller-wallet-ledger-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onNotify(`Exported ${filteredTransactions.length} wallet transaction(s) to CSV.`, 'success');
  }

  // Related transactions for Detail Modal
  const detailModalTransactions = useMemo(() => {
    if (!detailModalReq) return [];
    return transactions.filter(
      (t) =>
        t.withdrawalRequestId === detailModalReq.requestId ||
        (t.sellerUid === detailModalReq.sellerUid &&
          t.type === 'order_earnings')
    ).slice(0, 12);
  }, [detailModalReq, transactions]);

  return (
    <div className="space-y-6">
      {isPreLaunchMode && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-4 py-3 text-xs text-amber-200 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
          <div>
            <span className="font-bold text-amber-100">
              Pre-Launch Financial Freeze Active:
            </span>{' '}
            Withdrawals, Cash-In approvals, COD remittance credits, and manual wallet balance adjustments are disabled until Official Launch Mode. Seller KYC review, zero-balance wallet initialization, GCash settings, and wallet limits remain available.
          </div>
        </div>
      )}

      {/* Header & Sub-Navigation */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-amber-400">
            Financial Governance & Payouts
          </p>
          <h2 className="font-display text-2xl font-bold text-white mt-1">
            Seller Withdrawal Requests & Wallet Management
          </h2>
          <p className="text-xs text-zinc-400 mt-1">
            Two-stage payout control (Approve → Processing → Mark as Paid), rider remittance release, KYC review, and financial ledger.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              ['requests', 'Withdrawals', metrics.pendingRequestsCount],
              ['cashin', 'Cash-In Verification', metrics.pendingCashInCount],
              ['remittances', 'Rider Remittances', metrics.awaitingRemittancesCount],
              ['wallets', 'Seller Wallets & KYC', metrics.pendingKycCount],
              ['gcash_settings', 'GCash Settings', 0],
              [
                'security_audit',
                'Security & Audit',
                metrics.latestReconciliationDiscrepancies,
              ],
              ['reports', 'Reports & Limits', 0],
            ] as const
          ).map(([key, label, badge]) => (
            <button
              key={key}
              type="button"
              onClick={() => setSubTab(key)}
              className={`min-h-[40px] px-3 py-2 rounded-xl text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap ${
                subTab === key
                  ? 'bg-[#991B1B] text-white'
                  : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white hover:border-zinc-700'
              }`}
            >
              <span>{label}</span>
              {badge > 0 && (
                <span
                  className={`min-w-[18px] h-[18px] px-1 rounded-full font-mono text-[10px] font-bold flex items-center justify-center ${
                    key === 'security_audit'
                      ? 'bg-red-500 text-white'
                      : 'bg-amber-500 text-zinc-950'
                  }`}
                >
                  {badge > 99 ? '99+' : badge}
                </span>
              )}
            </button>
          ))}
        </div>
      </div>

      {/* Executive Summary Strip (always visible for quick glance) */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Pending Withdrawals
          </p>
          <p className="font-mono text-2xl font-bold text-amber-300 mt-1 tabular-nums">
            {metrics.pendingRequestsCount}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {metrics.processingRequestsCount} approved & processing
          </p>
        </div>
        <button
          type="button"
          onClick={() => setSubTab('cashin')}
          className="text-left rounded-xl bg-sky-950/20 border border-sky-500/30 hover:border-sky-400/60 p-4 transition-colors"
        >
          <p className="text-[11px] uppercase tracking-wider text-sky-300 font-semibold">
            Pending Cash-Ins
          </p>
          <p className="font-mono text-2xl font-bold text-sky-300 mt-1 tabular-nums">
            {metrics.pendingCashInCount}
          </p>
          <p className="text-[11px] text-sky-200/70 mt-1 truncate">
            {formatPesoAmount(metrics.pendingCashInSum)} awaiting proof check
          </p>
        </button>
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Total Wallet Liabilities
          </p>
          <p className="font-mono text-xl font-bold text-white mt-1 tabular-nums">
            {formatPesoAmount(metrics.totalLiabilities)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            Earn {formatPesoAmount(metrics.totalAvailable)} · Top-Up{' '}
            {formatPesoAmount(metrics.totalTopUpBalances)}
          </p>
        </div>
        <div className="rounded-xl bg-amber-950/20 border border-amber-500/30 p-4">
          <p className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
            Pending COD Balance
          </p>
          <p className="font-mono text-xl font-bold text-amber-300 mt-1 tabular-nums">
            {formatPesoAmount(platformPendingCod.totalPendingCodBalance)}
          </p>
          <p className="text-[11px] text-amber-200/70 mt-1">
            {platformPendingCod.totalPendingCodOrderCount} delivered · uncollected
          </p>
        </div>
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Awaiting Cash Handover
          </p>
          <p className="font-mono text-xl font-bold text-sky-300 mt-1 tabular-nums">
            {formatPesoAmount(metrics.awaitingRemittancesSum)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            {metrics.awaitingRemittancesCount} rider collection(s)
          </p>
        </div>
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
            Completed Payouts
          </p>
          <p className="font-mono text-xl font-bold text-emerald-400 mt-1 tabular-nums">
            {formatPesoAmount(metrics.totalCompletedPayouts)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            Commission: {formatPesoAmount(metrics.totalCommissions)}
          </p>
        </div>
      </div>

      {loading && wallets.length === 0 && withdrawals.length === 0 ? (
        <div className="py-12 flex items-center justify-center gap-2 text-sm text-zinc-400">
          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
          <span>Loading Seller Wallet records...</span>
        </div>
      ) : null}

      {/* ===================================================================== */}
      {/* SUB-TAB 1: SELLER WITHDRAWAL REQUESTS                                 */}
      {/* ===================================================================== */}
      {subTab === 'requests' && (
        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['all', `All (${withdrawals.length})`],
                  ['pending', `Pending (${metrics.pendingRequestsCount})`],
                  ['processing', `Approved / Processing (${metrics.processingRequestsCount})`],
                  ['paid', `Paid (${metrics.paidRequestsCount})`],
                  ['rejected', `Rejected (${withdrawals.filter((w) => w.status === 'rejected').length})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setReqStatusFilter(key)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    reqStatusFilter === key
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-zinc-900 text-zinc-300 border border-zinc-800 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
                placeholder="Search request ID, store, account, ref..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {filteredWithdrawals.length === 0 ? (
            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-10 text-center">
              <Wallet className="w-8 h-8 text-zinc-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-zinc-200">No withdrawal requests match your filter</p>
              <p className="text-xs text-zinc-500 mt-1">
                When approved partner sellers request a payout from their available wallet balance, requests appear here in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredWithdrawals.map((req) => {
                const statusMeta = WITHDRAWAL_STATUS_STYLE[req.status];
                const liveAccount = payoutBySeller.get(req.sellerUid);
                const liveKyc = liveAccount?.kycStatus || req.kycStatusSnapshot || 'not_submitted';
                const kycMeta = KYC_STATUS_STYLE[liveKyc];
                const sellerWallet = walletBySeller.get(req.sellerUid);
                const isBusy = busyId === req.requestId;

                return (
                  <article
                    key={req.requestId}
                    className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-amber-300">
                            {req.requestId}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${statusMeta.badge}`}
                          >
                            {statusMeta.label}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[11px] font-semibold ${kycMeta.cls}`}
                          >
                            {kycMeta.label}
                          </span>
                        </div>

                        <h3 className="text-base font-bold text-white truncate">
                          {req.storeName}{' '}
                          <span className="text-xs font-normal text-zinc-400">
                            · {req.sellerName}
                          </span>
                        </h3>
                        <p className="text-[11px] text-zinc-500 font-mono truncate">
                          Seller UID: {req.sellerUid} · Requested: {formatWalletDate(req.createdAt, req.requestedAtMs)}
                        </p>
                      </div>

                      <div className="text-left lg:text-right shrink-0">
                        <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                          Requested Amount
                        </p>
                        <p className="font-mono text-2xl font-bold text-white tabular-nums">
                          {formatPesoAmount(req.requestedAmount)}
                        </p>
                        {sellerWallet && (
                          <p className="text-[11px] text-zinc-400 font-mono tabular-nums">
                            Wallet Avail: {formatPesoAmount(sellerWallet.availableBalance)} · Reserved:{' '}
                            {formatPesoAmount(sellerWallet.pendingBalance)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Payout Account Details Grid */}
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 text-xs">
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                          Payout Channel
                        </p>
                        <p className="text-zinc-200 font-semibold mt-0.5 flex items-center gap-1.5">
                          {req.withdrawalMethod === 'gcash' ? (
                            <Smartphone className="w-3.5 h-3.5 text-sky-400" />
                          ) : (
                            <Landmark className="w-3.5 h-3.5 text-amber-400" />
                          )}
                          <span>
                            {req.withdrawalMethod === 'gcash'
                              ? 'GCash'
                              : `Bank Transfer (${req.bankName || 'Bank'})`}
                          </span>
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                          Account / Mobile Number
                        </p>
                        <p className="font-mono text-zinc-100 font-semibold mt-0.5">
                          {req.accountNumber}
                        </p>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                          Account Holder Name
                        </p>
                        <p className="text-zinc-100 font-semibold mt-0.5">
                          {req.accountHolderName}
                        </p>
                      </div>
                    </div>

                    {/* Status Audit Details */}
                    {(req.payoutReference || req.rejectionReason || req.adminNote) && (
                      <div className="flex flex-wrap gap-3 text-xs">
                        {req.payoutReference && (
                          <div className="px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-200">
                            <span className="text-emerald-400 font-semibold">Payout Ref:</span>{' '}
                            <span className="font-mono font-bold">{req.payoutReference}</span>
                            {req.paidAt && (
                              <span className="text-emerald-300/80 ml-2">
                                · Paid {formatWalletDate(req.paidAt)}
                              </span>
                            )}
                          </div>
                        )}
                        {req.rejectionReason && (
                          <div className="px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-200">
                            <span className="text-red-400 font-semibold">Rejection Reason:</span>{' '}
                            {req.rejectionReason}
                          </div>
                        )}
                        {req.adminNote && !req.rejectionReason && (
                          <div className="px-3 py-1.5 rounded-lg bg-zinc-800/80 border border-zinc-700 text-zinc-300">
                            <span className="text-zinc-400 font-semibold">Admin Note:</span>{' '}
                            {req.adminNote}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Governance Action Bar */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
                      <button
                        type="button"
                        onClick={() => setDetailModalReq(req)}
                        className="min-h-[40px] px-3 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Transaction Details</span>
                      </button>

                      <div className="flex flex-wrap items-center gap-2">
                        {req.status === 'pending' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode || liveKyc !== 'verified'}
                              title={
                                isPreLaunchMode
                                  ? 'Disabled during Pre-Launch Mode'
                                  : liveKyc !== 'verified'
                                    ? 'Seller KYC must be verified before approving a withdrawal.'
                                    : 'Approve and reserve withdrawal funds'
                              }
                              onClick={() => {
                                setApproveModalReq(req);
                                setApproveNote('');
                              }}
                              className="min-h-[40px] px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {liveKyc !== 'verified'
                                  ? 'KYC Required to Approve'
                                  : 'Approve Withdrawal'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => {
                                setRejectModalReq(req);
                                setRejectReasonInput('');
                              }}
                              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-red-950/80 hover:bg-red-900 border border-red-800/70 disabled:opacity-50 disabled:cursor-not-allowed text-red-200 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject</span>
                            </button>
                          </>
                        )}

                        {req.status === 'processing' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => {
                                setMarkPaidModalReq(req);
                                setPayoutRefInput('');
                                setPayoutNoteInput(req.adminNote || '');
                              }}
                              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5"
                            >
                              {isBusy ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FileCheck2 className="w-3.5 h-3.5" />
                              )}
                              <span>Mark as Paid</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || isPreLaunchMode}
                              onClick={() => {
                                setRejectModalReq(req);
                                setRejectReasonInput('');
                              }}
                              className="min-h-[40px] px-3.5 py-2 rounded-lg bg-red-950/80 hover:bg-red-900 border border-red-800/70 disabled:opacity-50 disabled:cursor-not-allowed text-red-200 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Reject & Refund</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 2: RIDER REMITTANCE RECONCILIATION & WALLET RELEASE           */}
      {/* ===================================================================== */}
      {subTab === 'remittances' && (
        <section className="space-y-4">
          <div className="rounded-xl bg-sky-950/30 border border-sky-800/50 p-3.5 text-xs text-sky-200 flex items-start gap-2.5">
            <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-semibold text-sky-100">
                Automatic COD Wallet Credit &amp; Rider Cash Remittance Verification
              </p>
              <p className="text-sky-300/80 mt-0.5">
                When a rider confirms <strong className="text-white">COD Collected</strong> on a delivered order, net seller earnings (minus {settings.commissionRatePercent}% platform commission) move automatically and idempotently from Pending COD Balance into the seller&apos;s Available Balance. Use this queue to verify physical cash handover from riders (each order can only be credited once).
              </p>
            </div>
          </div>

          {uncreditedCollectedOrders.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-amber-200">
                    {uncreditedCollectedOrders.length} collected COD order(s) have not been credited to seller wallets yet
                  </p>
                  <p className="text-amber-300/80 mt-0.5">
                    Orders marked COD Collected prior to automatic settlement can be safely credited right now with duplicate-credit protection.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busyId === 'sync_uncredited_cod' || isPreLaunchMode}
                onClick={() => void handleSyncAllUncreditedCodOrders()}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-950 text-xs font-bold whitespace-nowrap flex items-center gap-1.5"
              >
                {busyId === 'sync_uncredited_cod' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Sync &amp; Credit {uncreditedCollectedOrders.length} COD Order(s)</span>
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['awaiting', `Awaiting Reconciliation (${metrics.awaitingRemittancesCount})`],
                ['settled', `Verified & Settled (${codCollections.filter((c) => c.reconciliationStatus === 'verified' && c.walletSettled === true).length})`],
                ['discrepancy', `Discrepancies (${codCollections.filter((c) => c.reconciliationStatus === 'discrepancy').length})`],
                ['all', `All (${codCollections.length})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRemittanceFilter(key)}
                className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  remittanceFilter === key
                    ? 'bg-amber-500 text-zinc-950'
                    : 'bg-zinc-900 text-zinc-300 border border-zinc-800 hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {filteredRemittances.length === 0 ? (
            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-10 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-500/70 mx-auto mb-2" />
              <p className="text-sm font-semibold text-zinc-200">
                No rider collections in this queue
              </p>
              <p className="text-xs text-zinc-500 mt-1">
                Completed COD/GCash rider collections will appear here for remittance verification.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRemittances.map((col) => {
                const linkedOrder = orderById.get(col.orderId);
                const previewAllocs =
                  col.walletSettled && Array.isArray(col.sellerAllocations) && col.sellerAllocations.length > 0
                    ? col.sellerAllocations
                    : computeOrderSellerAllocations(
                        linkedOrder || {},
                        col.commissionRatePercent ?? settings.commissionRatePercent,
                        col
                      );
                const estNetTotal = roundPeso(
                  previewAllocs.reduce((sum, a) => sum + a.netEarnings, 0)
                );
                const estCommTotal = roundPeso(
                  previewAllocs.reduce((sum, a) => sum + a.commissionAmount, 0)
                );
                const isBusy = busyId === col.collectionId;

                return (
                  <article
                    key={col.collectionId}
                    className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
                  >
                    <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-bold text-amber-300">
                            Order #{col.orderNumber}
                          </span>
                          <span className="text-[11px] font-mono text-zinc-400">
                            {col.paymentMethod || 'COD'}
                          </span>
                          {col.walletSettled ? (
                            <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
                              Wallet Credited
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                              Wallet Not Credited Yet
                            </span>
                          )}
                          {col.reconciliationStatus === 'verified' ? (
                            <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-sky-300 text-[11px] font-semibold">
                              Cash Handover Verified
                            </span>
                          ) : col.reconciliationStatus === 'discrepancy' ? (
                            <span className="px-2 py-0.5 rounded-md bg-red-500/15 border border-red-500/30 text-red-300 text-[11px] font-semibold">
                              Discrepancy Flagged
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-zinc-800 border border-zinc-700 text-zinc-300 text-[11px] font-semibold">
                              Pending Cash Handover
                            </span>
                          )}
                        </div>

                        <p className="text-sm font-semibold text-white">
                          Rider: {col.riderName}{' '}
                          <span className="text-xs font-normal text-zinc-400">
                            ({col.riderId || col.riderDocId}) · Customer: {col.customerName}
                          </span>
                        </p>
                        <p className="text-[11px] text-zinc-500 font-mono">
                          Collected: {formatWalletDate(col.collectedAt, col.collectedAtMs)} · Expected:{' '}
                          {formatPesoAmount(col.expectedAmount)} · Actual Collected:{' '}
                          <span className="text-zinc-200 font-semibold">
                            {formatPesoAmount(col.collectedAmount)}
                          </span>{' '}
                          (Delivery Fee: {formatPesoAmount(col.deliveryFee)})
                        </p>
                      </div>

                      <div className="text-left lg:text-right shrink-0">
                        <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">
                          {previewAllocs.length > 0 ? 'Net Seller Wallet Release' : 'Flagship Order'}
                        </p>
                        <p className="font-mono text-xl font-bold text-emerald-400 tabular-nums">
                          {formatPesoAmount(estNetTotal)}
                        </p>
                        {previewAllocs.length > 0 && (
                          <p className="text-[11px] text-zinc-400 font-mono tabular-nums">
                            Commission ({col.commissionRatePercent ?? settings.commissionRatePercent}%):{' '}
                            {formatPesoAmount(estCommTotal)}
                          </p>
                        )}
                      </div>
                    </div>

                    {/* Per-Seller Breakdown (supports multi-seller orders) */}
                    {previewAllocs.length > 0 ? (
                      <div className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-1.5">
                        <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                          Partner Seller Allocation ({previewAllocs.length})
                        </p>
                        {previewAllocs.map((a) => (
                          <div
                            key={`${col.collectionId}_${a.sellerUid}`}
                            className="flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <span className="text-zinc-200 font-medium">
                              {a.storeName}{' '}
                              <span className="font-mono text-[10px] text-zinc-500">
                                ({a.sellerUid.slice(0, 10)}...)
                              </span>
                            </span>
                            <span className="font-mono text-zinc-300 tabular-nums">
                              Gross {formatPesoAmount(a.grossSubtotal)} − Comm{' '}
                              {formatPesoAmount(a.commissionAmount)} ={' '}
                              <strong className="text-emerald-300">
                                {formatPesoAmount(a.netEarnings)}
                              </strong>
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-zinc-500">
                        Flagship Bailen Food Hub order — verifying remittance marks reconciliation complete without crediting external partner wallets.
                      </p>
                    )}

                    {col.reconciliationNote && (
                      <p className="text-xs text-zinc-400">
                        <span className="font-semibold text-zinc-300">Note:</span>{' '}
                        {col.reconciliationNote}
                      </p>
                    )}

                    {(col.reconciliationStatus !== 'verified' || !col.walletSettled) && (
                      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-zinc-800/80">
                        {col.reconciliationStatus !== 'verified' && (
                          <button
                            type="button"
                            disabled={isBusy || isPreLaunchMode}
                            onClick={() => {
                              setDiscrepancyCol(col);
                              setDiscrepancyNote(col.reconciliationNote || '');
                            }}
                            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed text-amber-300 text-xs font-semibold flex items-center gap-1.5"
                          >
                            <AlertTriangle className="w-3.5 h-3.5" />
                            <span>Flag Discrepancy</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy || isPreLaunchMode}
                          onClick={() => void handleVerifyAndReleaseRemittance(col)}
                          className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-1.5"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {!col.walletSettled && previewAllocs.length > 0
                              ? 'Verify Remittance & Credit Seller Wallet'
                              : col.walletSettled
                                ? 'Verify Cash Handover'
                                : 'Verify Flagship Remittance'}
                          </span>
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 3: SELLER WALLETS, KYC VERIFICATION & MANUAL ADJUSTMENTS      */}
      {/* ===================================================================== */}
      {subTab === 'wallets' && (
        <section className="space-y-4">
          {approvedStoresMissingWallet.length > 0 && (
            <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <p className="font-semibold text-amber-200">
                    {approvedStoresMissingWallet.length} approved partner store(s) need wallet initialization
                  </p>
                  <p className="text-amber-300/80 mt-0.5">
                    Stores approved prior to wallet activation can be initialized with zero balances right now.
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={busyId === 'init_wallets'}
                onClick={() => void handleInitializeMissingWallets()}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold whitespace-nowrap flex items-center gap-1.5"
              >
                {busyId === 'init_wallets' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Initialize Approved Wallets</span>
              </button>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-zinc-400">
              Showing <span className="font-mono text-zinc-200">{filteredWallets.length}</span>{' '}
              seller wallet(s)
            </p>
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={walletSearch}
                onChange={(e) => setWalletSearch(e.target.value)}
                placeholder="Search store, seller, email, UID..."
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {filteredWallets.length === 0 ? (
            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 p-10 text-center">
              <Building2 className="w-8 h-8 text-zinc-600 mx-auto mb-2" />
              <p className="text-sm font-semibold text-zinc-200">No seller wallets found</p>
              <p className="text-xs text-zinc-500 mt-1">
                Wallets are automatically provisioned when partner store applications are approved.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
              {filteredWallets.map((w) => {
                const account = payoutBySeller.get(w.sellerUid) || null;
                const kycMeta = KYC_STATUS_STYLE[account?.kycStatus || 'not_submitted'];
                const isActive = w.walletStatus === 'active';

                return (
                  <article
                    key={w.sellerUid}
                    className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-bold text-white truncate">{w.storeName}</h3>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold uppercase ${
                              isActive
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                : 'bg-red-500/15 text-red-300 border-red-500/30'
                            }`}
                          >
                            {w.walletStatus}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold ${kycMeta.cls}`}
                          >
                            {kycMeta.label}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-400 mt-0.5 truncate">
                          {w.sellerName} {w.sellerEmail ? `· ${w.sellerEmail}` : ''}
                        </p>
                        <p className="font-mono text-[10px] text-zinc-500 truncate">
                          UID: {w.sellerUid}
                        </p>
                      </div>
                    </div>

                    {/* 6 Synchronized Separate Balance Numbers */}
                    {(() => {
                      const sellerPendingCod = platformPendingCod.bySellerUid.get(w.sellerUid);
                      return (
                        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3">
                          <div>
                            <p className="text-[10px] uppercase text-emerald-400 font-semibold">
                              Earning Bal.
                            </p>
                            <p className="font-mono text-sm font-bold text-emerald-400 tabular-nums mt-0.5">
                              {formatPesoAmount(w.availableBalance)}
                            </p>
                            <p className="text-[9px] text-zinc-500">Withdrawable</p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-sky-400 font-semibold">
                              Top-Up Bal.
                            </p>
                            <p className="font-mono text-sm font-bold text-sky-300 tabular-nums mt-0.5">
                              {formatPesoAmount(w.topUpBalance || 0)}
                            </p>
                            <p className="text-[9px] text-zinc-500">Promo Only</p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-amber-400 font-semibold">
                              Pending COD
                            </p>
                            <p className="font-mono text-sm font-bold text-amber-300 tabular-nums mt-0.5">
                              {formatPesoAmount(sellerPendingCod?.pendingCodBalance || 0)}
                            </p>
                            {sellerPendingCod && sellerPendingCod.orderCount > 0 && (
                              <p className="text-[9px] text-amber-300/70">
                                {sellerPendingCod.orderCount} order(s)
                              </p>
                            )}
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-zinc-500 font-semibold">
                              Reserved
                            </p>
                            <p className="font-mono text-sm font-bold text-zinc-200 tabular-nums mt-0.5">
                              {formatPesoAmount(w.pendingBalance)}
                            </p>
                            <p className="text-[9px] text-zinc-500">In Payout</p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-zinc-500 font-semibold">
                              Total Earned
                            </p>
                            <p className="font-mono text-sm font-semibold text-zinc-200 tabular-nums mt-0.5">
                              {formatPesoAmount(w.totalEarnings)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] uppercase text-zinc-500 font-semibold">
                              Withdrawn
                            </p>
                            <p className="font-mono text-sm font-semibold text-zinc-200 tabular-nums mt-0.5">
                              {formatPesoAmount(w.totalWithdrawals)}
                            </p>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Registered Payout Details Summary */}
                    <div className="text-xs text-zinc-400 flex flex-wrap items-center gap-x-4 gap-y-1">
                      {account ? (
                        <>
                          {account.gcashNumber && (
                            <span>
                              GCash:{' '}
                              <strong className="font-mono text-zinc-200">
                                {account.gcashNumber}
                              </strong>{' '}
                              ({account.gcashAccountName})
                            </span>
                          )}
                          {account.bankAccountNumber && (
                            <span>
                              {account.bankName || 'Bank'}:{' '}
                              <strong className="font-mono text-zinc-200">
                                {account.bankAccountNumber}
                              </strong>{' '}
                              ({account.bankAccountName})
                            </span>
                          )}
                        </>
                      ) : (
                        <span className="text-zinc-500">No payout account registered yet.</span>
                      )}
                    </div>

                    {w.suspensionReason && !isActive && (
                      <p className="text-xs text-red-300 bg-red-950/50 border border-red-900/60 rounded-lg px-3 py-2">
                        Suspension reason: {w.suspensionReason}
                      </p>
                    )}

                    {/* Action Bar */}
                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-zinc-800/80">
                      <button
                        type="button"
                        disabled={isPreLaunchMode}
                        title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                        onClick={() => {
                          setAdjustModalWallet(w);
                          setAdjustType('credit');
                          setAdjustAmountInput('');
                          setAdjustReasonInput('');
                        }}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-100 text-xs font-semibold flex items-center gap-1.5"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                        <span>Manual Adjustment</span>
                      </button>

                      {account && (
                        <button
                          type="button"
                          onClick={() => {
                            setKycModalAccount(account);
                            setKycRejectReason(account.kycRejectionReason || '');
                          }}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold flex items-center gap-1.5"
                        >
                          <ShieldCheck className="w-3.5 h-3.5 text-sky-400" />
                          <span>Review KYC</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          setSuspendModalWallet(w);
                          setSuspendReasonInput(w.suspensionReason || '');
                        }}
                        className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 ml-auto ${
                          isActive
                            ? 'bg-red-950/70 hover:bg-red-900 border border-red-800/70 text-red-200'
                            : 'bg-emerald-700 hover:bg-emerald-600 text-white'
                        }`}
                      >
                        {isActive ? (
                          <>
                            <Ban className="w-3.5 h-3.5" />
                            <span>Suspend Wallet</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Reactivate Wallet</span>
                          </>
                        )}
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 4: WALLET REPORTS, LEDGER EXPORT & PLATFORM SETTINGS          */}
      {/* ===================================================================== */}
      {subTab === 'reports' && (
        <section className="space-y-6">
          {/* 7 Required Financial Report Metrics */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Total Seller Wallet Liabilities
              </p>
              <p className="font-mono text-xl font-bold text-white mt-1 tabular-nums">
                {formatPesoAmount(metrics.totalLiabilities)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">Available + Reserved across all sellers</p>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Total Available Balances
              </p>
              <p className="font-mono text-xl font-bold text-emerald-400 mt-1 tabular-nums">
                {formatPesoAmount(metrics.totalAvailable)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">Ready for seller withdrawal</p>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Total Pending / Reserved
              </p>
              <p className="font-mono text-xl font-bold text-amber-300 mt-1 tabular-nums">
                {formatPesoAmount(metrics.totalPending)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">Approved withdrawals in payout queue</p>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Total Platform Commissions
              </p>
              <p className="font-mono text-xl font-bold text-amber-400 mt-1 tabular-nums">
                {formatPesoAmount(metrics.totalCommissions)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                Active rate: {settings.commissionRatePercent}%
              </p>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Total Withdrawal Requests
              </p>
              <p className="font-mono text-xl font-bold text-white mt-1 tabular-nums">
                {formatPesoAmount(metrics.totalWithdrawalRequestsSum)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                {metrics.totalWithdrawalRequestsCount} request(s) submitted
              </p>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Total Completed Withdrawals
              </p>
              <p className="font-mono text-xl font-bold text-emerald-400 mt-1 tabular-nums">
                {formatPesoAmount(metrics.totalCompletedPayouts)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                {metrics.paidRequestsCount} payout(s) marked Paid
              </p>
            </div>

            <div className="rounded-xl bg-amber-950/20 border border-amber-500/30 p-4">
              <p className="text-[11px] uppercase tracking-wider text-amber-300 font-semibold">
                Pending COD Balance
              </p>
              <p className="font-mono text-xl font-bold text-amber-300 mt-1 tabular-nums">
                {formatPesoAmount(platformPendingCod.totalPendingCodBalance)}
              </p>
              <p className="text-[11px] text-amber-200/70 mt-1">
                {platformPendingCod.totalPendingCodOrderCount} delivered order(s) awaiting rider COD confirmation
              </p>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-4">
              <p className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                Rider Cash Awaiting Handover
              </p>
              <p className="font-mono text-xl font-bold text-sky-300 mt-1 tabular-nums">
                {formatPesoAmount(metrics.awaitingRemittancesSum)}
              </p>
              <p className="text-[11px] text-zinc-500 mt-1">
                {metrics.awaitingRemittancesCount} rider remittance(s) awaiting cash reconciliation
              </p>
            </div>
          </div>

          {/* Platform Wallet Settings (Commission % & Min/Max Limits) */}
          <form
            onSubmit={handleSaveSettings}
            className="rounded-xl bg-zinc-900 border border-zinc-800 p-5 space-y-4"
          >
            <div className="flex items-center gap-2">
              <Settings className="w-4 h-4 text-amber-400" />
              <h3 className="text-sm font-bold text-white">
                Platform Wallet Rules & Withdrawal Limits
              </h3>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                  Bailen Food Hub Commission (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={50}
                  step="0.5"
                  value={commissionRateInput}
                  onChange={(e) => setCommissionRateInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-sm text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                  Min Withdrawal Limit (PHP)
                </label>
                <input
                  type="number"
                  min={1}
                  step="1"
                  value={minWithdrawInput}
                  onChange={(e) => setMinWithdrawInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-sm text-white focus:outline-none focus:border-amber-500"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-zinc-400 mb-1.5">
                  Max Withdrawal Limit (PHP)
                </label>
                <input
                  type="number"
                  min={1}
                  step="1"
                  value={maxWithdrawInput}
                  onChange={(e) => setMaxWithdrawInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 font-mono text-sm text-white focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-zinc-800">
              <label className="inline-flex items-center gap-2.5 text-xs text-emerald-300">
                <input
                  type="checkbox"
                  checked={true}
                  disabled={true}
                  onChange={() => setRequireKycInput(true)}
                  className="w-4 h-4 rounded accent-emerald-500"
                />
                <span>
                  Mandatory Admin-verified KYC ID is permanently enforced for all seller withdrawals
                </span>
              </label>

              <button
                type="submit"
                disabled={savingSettings}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-xs font-semibold flex items-center justify-center gap-2"
              >
                {savingSettings && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>Save Wallet Settings</span>
              </button>
            </div>
          </form>

          {/* Filterable Wallet Ledger + CSV Export */}
          <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  Wallet Transaction Ledger ({filteredTransactions.length})
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Filter by date range, seller/store, type, or status and export for accounting.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAuditLogs((v) => !v)}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold"
                >
                  {showAuditLogs ? 'Hide Admin Audit Logs' : `Admin Audit Logs (${auditLogs.length})`}
                </button>
                <button
                  type="button"
                  onClick={handleExportTransactionsCsv}
                  disabled={filteredTransactions.length === 0}
                  className="min-h-[40px] px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-bold flex items-center gap-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Filter Bar */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  value={reportDateFrom}
                  onChange={(e) => setReportDateFrom(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  value={reportDateTo}
                  onChange={(e) => setReportDateTo(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  Seller / Store
                </label>
                <select
                  value={reportSellerUid}
                  onChange={(e) => setReportSellerUid(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                >
                  <option value="all">All Sellers</option>
                  {wallets.map((w) => (
                    <option key={w.sellerUid} value={w.sellerUid}>
                      {w.storeName} ({w.sellerName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  Type
                </label>
                <select
                  value={reportTxType}
                  onChange={(e) =>
                    setReportTxType(e.target.value as 'all' | WalletTransaction['type'])
                  }
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                >
                  <option value="all">All Types</option>
                  <option value="order_earnings">Order Earnings</option>
                  <option value="commission_deduction">Platform Commission</option>
                  <option value="commission_refund">Commission Refund</option>
                  <option value="withdrawal_reservation">Withdrawal Reserved</option>
                  <option value="withdrawal_payment">Withdrawal Paid</option>
                  <option value="withdrawal_refund">Withdrawal Refund</option>
                  <option value="cash_in_credit">Manual Cash-In Credit</option>
                  <option value="earning_to_topup_out">Transfer to Top-Up</option>
                  <option value="earning_to_topup_in">Top-Up from Earnings</option>
                  <option value="featured_menu_fee">Featured Menu Fee</option>
                  <option value="admin_adjustment">Admin Adjustment</option>
                  <option value="topup_adjustment">Top-Up Adjustment</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  Status
                </label>
                <select
                  value={reportTxStatus}
                  onChange={(e) =>
                    setReportTxStatus(e.target.value as 'all' | WalletTransaction['status'])
                  }
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                >
                  <option value="all">All Statuses</option>
                  <option value="completed">Completed</option>
                  <option value="reserved">Reserved</option>
                  <option value="pending">Pending</option>
                  <option value="refunded">Refunded</option>
                  <option value="failed">Failed</option>
                </select>
              </div>
            </div>

            {filteredTransactions.length === 0 ? (
              <p className="text-xs text-zinc-500 py-8 text-center">
                No wallet transactions match the selected filters.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-wider text-zinc-500">
                      <th className="py-2.5 pr-3">Date & ID</th>
                      <th className="py-2.5 pr-3">Store</th>
                      <th className="py-2.5 pr-3">Type</th>
                      <th className="py-2.5 pr-3">Reference</th>
                      <th className="py-2.5 pr-3 text-right">Amount</th>
                      <th className="py-2.5 pr-3 text-right">Balance</th>
                      <th className="py-2.5 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/70">
                    {filteredTransactions.slice(0, 120).map((t) => {
                      const isPositive = t.amount >= 0;
                      return (
                        <tr key={t.transactionId} className="hover:bg-zinc-950/60">
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <p className="text-zinc-200 font-mono text-[11px]">
                              {formatWalletDate(t.createdAt, t.createdAtMs)}
                            </p>
                            <p className="text-[10px] text-zinc-500 font-mono">
                              {t.transactionId}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3">
                            <p className="text-zinc-200 font-semibold">{t.storeName}</p>
                            <p className="text-[10px] text-zinc-500 max-w-[240px] truncate">
                              {t.description}
                            </p>
                          </td>
                          <td className="py-2.5 pr-3 whitespace-nowrap">
                            <span className="inline-flex items-center gap-1 text-zinc-300 font-medium">
                              {isPositive ? (
                                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-400" />
                              ) : (
                                <ArrowUpRight className="w-3.5 h-3.5 text-amber-400" />
                              )}
                              {TX_TYPE_LABEL[t.type] || t.type}
                            </span>
                          </td>
                          <td className="py-2.5 pr-3 font-mono text-[11px] text-zinc-400 whitespace-nowrap">
                            {t.orderNumber
                              ? `Order #${t.orderNumber}`
                              : t.payoutReference
                                ? `Ref: ${t.payoutReference}`
                                : t.withdrawalRequestId || '—'}
                          </td>
                          <td
                            className={`py-2.5 pr-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                              isPositive ? 'text-emerald-400' : 'text-amber-300'
                            }`}
                          >
                            {isPositive ? '+' : ''}
                            {formatPesoAmount(t.amount)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                            {formatPesoAmount(t.previousBalance)} →{' '}
                            <span className="text-zinc-200">{formatPesoAmount(t.newBalance)}</span>
                          </td>
                          <td className="py-2.5 text-right whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-300 text-[10px] font-semibold uppercase">
                              {t.status}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          {/* Immutable Admin Audit Log */}
          {showAuditLogs && (
            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">
                Immutable Admin Wallet Audit Logs ({auditLogs.length})
              </h3>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-zinc-500">No audit entries recorded yet.</p>
              ) : (
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {auditLogs.map((log) => (
                    <div
                      key={log.logId}
                      className="rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-zinc-800 text-amber-300 font-mono text-[10px] font-bold uppercase">
                            {log.action}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {formatWalletDate(log.createdAt, log.createdAtMs)}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            Admin: {log.adminUid.slice(0, 12)}...
                          </span>
                        </div>
                        <p className="text-zinc-200">{log.reason}</p>
                      </div>
                      <div className="font-mono text-right shrink-0 tabular-nums">
                        {log.amount !== 0 && (
                          <p className="font-bold text-zinc-100">
                            {formatPesoAmount(log.amount)}
                          </p>
                        )}
                        <p className="text-[10px] text-zinc-500">
                          {formatPesoAmount(log.previousBalance)} → {formatPesoAmount(log.newBalance)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 5: ADMIN CASH-IN VERIFICATION DASHBOARD                       */}
      {/* ===================================================================== */}
      {subTab === 'cashin' && (
        <section className="space-y-4">
          <div className="rounded-xl bg-sky-950/25 border border-sky-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Receipt className="w-4 h-4 text-sky-400" />
                <span>Manual GCash Cash-In Verification Queue</span>
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Inspect every seller&apos;s uploaded GCash payment receipt and reference number before approving. Approved Cash-Ins credit the seller&apos;s non-withdrawable Top-Up Balance atomically (single-credit protected).
              </p>
            </div>
            <div className="flex items-center gap-4 shrink-0 text-right">
              <div>
                <p className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">
                  Verified Cash-Ins
                </p>
                <p className="font-mono text-sm font-bold text-emerald-400 tabular-nums">
                  {formatPesoAmount(metrics.approvedCashInSum)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSubTab('gcash_settings')}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold flex items-center gap-1.5"
              >
                <QrCode className="w-3.5 h-3.5 text-amber-400" />
                <span>Edit GCash Details</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['pending_verification', `Pending Verification (${metrics.pendingCashInCount})`],
                  ['approved', `Approved (${metrics.approvedCashInCount})`],
                  ['rejected', `Rejected (${metrics.rejectedCashInCount})`],
                  ['all', `All (${cashInRequests.length})`],
                ] as const
              ).map(([st, label]) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setCashInStatusFilter(st)}
                  className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    cashInStatusFilter === st
                      ? 'bg-amber-500 text-zinc-950'
                      : 'bg-zinc-900 border border-zinc-800 text-zinc-300 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="relative w-full md:w-80">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={cashInSearch}
                onChange={(e) => setCashInSearch(e.target.value)}
                placeholder="Search Ref, GCash Ref, seller, store..."
                className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white placeholder:text-zinc-500 focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {filteredCashInRequests.length === 0 ? (
            <div className="rounded-xl bg-zinc-900/70 border border-zinc-800 py-12 px-4 text-center space-y-2">
              <Receipt className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-semibold text-zinc-300">
                No Cash-In requests match this filter
              </p>
              <p className="text-xs text-zinc-500">
                Seller manual GCash top-up submissions will appear here in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCashInRequests.map((req) => {
                const statusMeta = CASHIN_STATUS_STYLE[req.status];
                const sellerWallet = walletBySeller.get(req.sellerUid);
                const isPending = req.status === 'pending_verification';

                return (
                  <article
                    key={req.requestId}
                    className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4 flex flex-col lg:flex-row gap-4"
                  >
                    {/* Proof Thumbnail */}
                    <div className="w-full lg:w-36 shrink-0">
                      {isSafeDisplayUrl(req.proofImageUrl) ? (
                        <button
                          type="button"
                          onClick={() => setProofLightboxReq(req)}
                          className="group relative w-full h-36 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-950 block"
                          title="Click to inspect full-size GCash receipt"
                        >
                          <FoodImage
                            src={req.proofImageUrl}
                            alt={`GCash receipt ${req.referenceNumber}`}
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                          />
                          <span className="absolute inset-x-0 bottom-0 bg-black/75 text-[10px] font-semibold text-white py-1 flex items-center justify-center gap-1">
                            <Eye className="w-3 h-3" />
                            Inspect Receipt
                          </span>
                        </button>
                      ) : (
                        <div className="w-full h-36 rounded-xl border border-zinc-800 bg-zinc-950 flex flex-col items-center justify-center text-zinc-500 text-[11px] gap-1">
                          <AlertTriangle className="w-5 h-5 text-amber-400" />
                          <span>No Proof</span>
                        </div>
                      )}
                    </div>

                    {/* Details */}
                    <div className="flex-1 min-w-0 space-y-2.5">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-xs font-bold text-amber-300">
                              {req.referenceNumber}
                            </span>
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase ${statusMeta.badge}`}
                            >
                              {statusMeta.label}
                            </span>
                            {req.walletTransactionId && (
                              <span className="font-mono text-[10px] text-emerald-400 bg-emerald-950/60 border border-emerald-800/50 px-2 py-0.5 rounded">
                                Ledger: {req.walletTransactionId}
                              </span>
                            )}
                          </div>
                          <h4 className="text-sm font-bold text-white mt-1 truncate">
                            {req.storeName}{' '}
                            <span className="text-zinc-400 font-normal">
                              · {req.sellerName}
                            </span>
                          </h4>
                          <p className="font-mono text-[10px] text-zinc-500 truncate">
                            Seller UID: {req.sellerUid}
                            {req.sellerEmail ? ` · ${req.sellerEmail}` : ''}
                          </p>
                        </div>

                        <div className="text-left sm:text-right shrink-0">
                          <p className="text-[10px] uppercase text-zinc-400 font-semibold">
                            Requested Cash-In
                          </p>
                          <p className="font-mono text-xl font-bold text-white tabular-nums">
                            {formatPesoAmount(req.requestedAmount)}
                          </p>
                          {sellerWallet && (
                            <p className="text-[10px] text-sky-300 font-mono">
                              Current Top-Up: {formatPesoAmount(sellerWallet.topUpBalance || 0)}
                            </p>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 rounded-lg bg-zinc-950/70 border border-zinc-800/80 p-3 text-xs">
                        <div>
                          <p className="text-[10px] uppercase text-zinc-500 font-semibold">
                            GCash Reference No.
                          </p>
                          <p className="font-mono font-bold text-zinc-100 mt-0.5 break-all">
                            {req.gcashReferenceNumber || '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] uppercase text-zinc-500 font-semibold">
                            Payment Date
                          </p>
                          <p className="font-mono text-zinc-200 mt-0.5">
                            {req.paymentDate || '—'}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] uppercase text-zinc-500 font-semibold">
                            Submitted Date & Time
                          </p>
                          <p className="font-mono text-zinc-200 mt-0.5">
                            {formatWalletDate(req.createdAt, req.submittedAtMs)}
                          </p>
                        </div>
                      </div>

                      {req.gcashRecipientNumberSnapshot && (
                        <p className="text-[11px] text-zinc-400">
                          Sent to configured GCash:{' '}
                          <strong className="text-zinc-200">
                            {req.gcashRecipientNameSnapshot}
                          </strong>{' '}
                          <span className="font-mono text-zinc-300">
                            ({req.gcashRecipientNumberSnapshot})
                          </span>
                        </p>
                      )}

                      {req.status === 'rejected' && req.rejectionReason && (
                        <div className="rounded-lg bg-red-950/50 border border-red-800/60 px-3 py-2 text-xs text-red-200">
                          <strong>Rejection Reason:</strong> {req.rejectionReason}
                        </div>
                      )}

                      {req.adminNote && (
                        <p className="text-xs text-zinc-400">
                          <strong className="text-zinc-300">Admin Note:</strong> {req.adminNote}
                        </p>
                      )}

                      {/* Actions */}
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80">
                        <div className="text-[11px] text-zinc-500 font-mono">
                          {req.verifiedByAdminUid
                            ? `Reviewed by ${req.verifiedByAdminUid.slice(0, 12)}... · ${formatWalletDate(req.verifiedAt, req.verifiedAtMs)}`
                            : 'Awaiting Admin receipt verification'}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          {isSafeDisplayUrl(req.proofImageUrl) && (
                            <button
                              type="button"
                              onClick={() => setProofLightboxReq(req)}
                              className="min-h-[38px] px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 text-zinc-200 text-xs font-semibold flex items-center gap-1.5"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>View Proof</span>
                            </button>
                          )}
                          {isPending && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === req.requestId || isPreLaunchMode}
                                onClick={() => {
                                  setCashInReviewError(null);
                                  setRejectCashInModal(req);
                                  setRejectCashInReason('');
                                  setRejectCashInNote('');
                                }}
                                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-red-950/70 hover:bg-red-900 border border-red-800/70 disabled:opacity-50 disabled:cursor-not-allowed text-red-200 text-xs font-semibold flex items-center gap-1.5"
                              >
                                <XCircle className="w-3.5 h-3.5" />
                                <span>Reject</span>
                              </button>
                              <button
                                type="button"
                                disabled={busyId === req.requestId || isPreLaunchMode}
                                onClick={() => {
                                  setCashInReviewError(null);
                                  setApproveCashInModal(req);
                                  setApproveCashInNote('');
                                }}
                                className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold flex items-center gap-1.5"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Approve & Credit Top-Up</span>
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 6: ADMIN GCASH PAYMENT SETTINGS                               */}
      {/* ===================================================================== */}
      {subTab === 'gcash_settings' && (
        <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <form
            onSubmit={handleSaveGcashSettings}
            className="lg:col-span-2 rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4"
          >
            <div className="flex items-start justify-between gap-3 border-b border-zinc-800 pb-4">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Smartphone className="w-4 h-4 text-sky-400" />
                  <span>Official Bailen Food Hub GCash Cash-In Settings</span>
                </h3>
                <p className="text-xs text-zinc-400 mt-1">
                  Changes here immediately update the official GCash recipient details, QR code, and cash-in limits displayed in every Seller&apos;s Cash-In modal.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 bg-zinc-950 border border-zinc-800 rounded-xl px-3 py-2">
                <input
                  type="checkbox"
                  checked={gcashEnabledInput}
                  onChange={(e) => setGcashEnabledInput(e.target.checked)}
                  className="w-4 h-4 accent-emerald-500"
                />
                <span className="text-xs font-semibold text-zinc-200">
                  {gcashEnabledInput ? 'Cash-In Enabled' : 'Cash-In Disabled'}
                </span>
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Official GCash Account Holder Name <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={120}
                  value={gcashNameInput}
                  onChange={(e) => setGcashNameInput(e.target.value)}
                  placeholder="e.g., Bailen Food Hub Official"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Official GCash Mobile Number <span className="text-red-400">*</span>
                </label>
                <input
                  type="text"
                  required
                  maxLength={24}
                  value={gcashNumberInput}
                  onChange={(e) => setGcashNumberInput(e.target.value)}
                  placeholder="e.g., 0917 123 4567"
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 font-mono text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Minimum Cash-In Amount (₱)
                </label>
                <input
                  type="number"
                  min={1}
                  step="1"
                  required
                  value={gcashMinInput}
                  onChange={(e) => setGcashMinInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 font-mono text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                  Maximum Cash-In Amount (₱)
                </label>
                <input
                  type="number"
                  min={1}
                  step="1"
                  required
                  value={gcashMaxInput}
                  onChange={(e) => setGcashMaxInput(e.target.value)}
                  className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 font-mono text-xs text-white focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Seller Payment Instructions
              </label>
              <textarea
                rows={3}
                maxLength={800}
                value={gcashInstructionsInput}
                onChange={(e) => setGcashInstructionsInput(e.target.value)}
                placeholder="Instructions shown to sellers inside the Manual GCash Cash-In modal..."
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Optional Official GCash QR Code Image (JPG, PNG, WEBP · Max 10MB)
              </label>
              <div className="flex flex-wrap items-center gap-3">
                <label className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-xs font-semibold text-zinc-100 cursor-pointer inline-flex items-center gap-2">
                  {uploadingGcashQr ? (
                    <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                  ) : (
                    <Upload className="w-4 h-4 text-sky-400" />
                  )}
                  <span>{gcashQrInput ? 'Replace QR Image' : 'Upload GCash QR Code'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    onChange={handleUploadGcashQr}
                    disabled={uploadingGcashQr}
                    className="hidden"
                  />
                </label>
                {gcashQrInput && (
                  <button
                    type="button"
                    onClick={() => setGcashQrInput('')}
                    className="min-h-[40px] px-3 py-2 rounded-xl bg-red-950/60 hover:bg-red-900 border border-red-800/60 text-red-200 text-xs font-semibold inline-flex items-center gap-1.5"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Remove QR</span>
                  </button>
                )}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-zinc-800">
              <button
                type="submit"
                disabled={savingGcashSettings || uploadingGcashQr}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2"
              >
                {savingGcashSettings && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save GCash Payment Settings</span>
              </button>
            </div>
          </form>

          {/* Live Seller Preview Card */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-amber-400">
                Live Seller Preview
              </h4>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                  gcashEnabledInput
                    ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                    : 'bg-red-500/15 text-red-300 border border-red-500/30'
                }`}
              >
                {gcashEnabledInput ? 'Active' : 'Disabled'}
              </span>
            </div>

            <div className="rounded-xl bg-white text-zinc-900 p-4 space-y-3">
              <div className="flex items-center gap-2 text-sky-700 font-bold text-xs uppercase tracking-wider">
                <Smartphone className="w-4 h-4" />
                <span>Send GCash Payment To</span>
              </div>
              <div>
                <p className="text-[11px] text-zinc-500">Account Name</p>
                <p className="text-sm font-bold text-zinc-900">
                  {gcashNameInput || gcashSettings.gcashAccountName}
                </p>
              </div>
              <div>
                <p className="text-[11px] text-zinc-500">GCash Mobile Number</p>
                <p className="font-mono text-base font-extrabold text-sky-700">
                  {gcashNumberInput || gcashSettings.gcashNumber}
                </p>
              </div>
              {isSafeDisplayUrl(gcashQrInput) && (
                <div className="rounded-xl border border-zinc-200 p-2 bg-zinc-50">
                  <FoodImage
                    src={gcashQrInput}
                    alt="Official Bailen Food Hub GCash QR Code"
                    className="w-full max-h-52 object-contain mx-auto"
                  />
                </div>
              )}
              <p className="text-[11px] text-zinc-600 leading-relaxed">
                {gcashInstructionsInput || gcashSettings.paymentInstructions}
              </p>
              <div className="pt-2 border-t border-zinc-200 flex items-center justify-between text-[11px] text-zinc-500 font-mono">
                <span>Min: {formatPesoAmount(Number(gcashMinInput) || 0)}</span>
                <span>Max: {formatPesoAmount(Number(gcashMaxInput) || 0)}</span>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* SUB-TAB 7: AUTOMATED BALANCE RECONCILIATION & SECURITY AUDIT LOGS     */}
      {/* ===================================================================== */}
      {subTab === 'security_audit' && (
        <section className="space-y-6">
          {/* Automated Balance Reconciliation Panel */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400" />
                  <span>Automated Wallet Balance Reconciliation</span>
                </h3>
                <p className="text-xs text-zinc-400 mt-1">
                  Compares every seller&apos;s recorded Earning Balance and Top-Up Balance against the immutable wallet transaction ledger, checking for mismatches, negative balances, or duplicate Cash-In credits without overwriting any balance.
                </p>
              </div>
              <button
                type="button"
                disabled={runningReconciliation}
                onClick={() => void handleRunReconciliation()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-2 shrink-0"
              >
                {runningReconciliation ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>Run Balance Reconciliation Now</span>
              </button>
            </div>

            {reconciliationReports.length === 0 ? (
              <div className="rounded-xl bg-zinc-950/70 border border-zinc-800 p-6 text-center text-xs text-zinc-500">
                No reconciliation audit reports recorded yet. Click &quot;Run Balance Reconciliation Now&quot; to audit all seller wallets.
              </div>
            ) : (
              (() => {
                const latest = reconciliationReports[0];
                const isHealthy = latest.status === 'healthy';
                return (
                  <div className="space-y-3">
                    <div
                      className={`rounded-xl border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                        isHealthy
                          ? 'bg-emerald-950/30 border-emerald-500/30'
                          : 'bg-red-950/30 border-red-500/40'
                      }`}
                    >
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${
                              isHealthy
                                ? 'bg-emerald-500/20 text-emerald-300'
                                : 'bg-red-500/20 text-red-300'
                            }`}
                          >
                            {isHealthy
                              ? 'Healthy · Zero Discrepancies'
                              : `${latest.discrepancyCount} Discrepancy Alert(s)`}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {formatWalletDate(latest.createdAt, latest.createdAtMs)}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            {latest.reportId} ({latest.triggerSource})
                          </span>
                        </div>
                        <p className="text-xs text-zinc-200">{latest.summary}</p>
                      </div>
                      <div className="flex items-center gap-4 shrink-0 font-mono text-xs">
                        <div>
                          <p className="text-[10px] text-zinc-500 uppercase">Wallets</p>
                          <p className="font-bold text-white">{latest.walletsChecked}</p>
                        </div>
                        <div>
                          <p className="text-[10px] text-zinc-500 uppercase">Ledger Txs</p>
                          <p className="font-bold text-white">{latest.transactionsChecked}</p>
                        </div>
                      </div>
                    </div>

                    {latest.discrepancies.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-red-300 uppercase tracking-wider">
                          Flagged Discrepancies (Read-Only Alert — Requires Admin Investigation)
                        </p>
                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                          {latest.discrepancies.map((d, idx) => (
                            <div
                              key={`${d.sellerUid}_${d.walletBucket}_${idx}`}
                              className="rounded-xl bg-zinc-950 border border-red-900/60 p-3 text-xs space-y-1.5"
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-bold text-white truncate">
                                  {d.storeName} ({d.sellerName})
                                </span>
                                <span className="px-2 py-0.5 rounded bg-red-500/15 text-red-300 font-mono text-[10px] uppercase shrink-0">
                                  {d.walletBucket} · {d.issueType}
                                </span>
                              </div>
                              <p className="text-zinc-300">{d.details}</p>
                              <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-zinc-400 pt-1 border-t border-zinc-800/80">
                                <span>Recorded: {formatPesoAmount(d.recordedBalance)}</span>
                                <span>Ledger: {formatPesoAmount(d.ledgerExpectedBalance)}</span>
                                <span className="text-red-300 font-bold">
                                  Diff: {formatPesoAmount(d.difference)}
                                </span>
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {reconciliationReports.length > 1 && (
                      <div className="pt-2 border-t border-zinc-800/80">
                        <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500 mb-2">
                          Recent Reconciliation History
                        </p>
                        <div className="space-y-1.5 max-h-40 overflow-y-auto pr-1">
                          {reconciliationReports.slice(1, 10).map((rep) => (
                            <div
                              key={rep.reportId}
                              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-950/60 border border-zinc-800/70 px-3 py-2 text-[11px]"
                            >
                              <div className="flex items-center gap-2 min-w-0">
                                <span
                                  className={`w-2 h-2 rounded-full shrink-0 ${
                                    rep.status === 'healthy' ? 'bg-emerald-400' : 'bg-red-400'
                                  }`}
                                />
                                <span className="font-mono text-zinc-400">
                                  {formatWalletDate(rep.createdAt, rep.createdAtMs)}
                                </span>
                                <span className="text-zinc-300 truncate">{rep.summary}</span>
                              </div>
                              <span className="font-mono text-zinc-500 shrink-0">
                                {rep.discrepancyCount} flag(s)
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()
            )}
          </div>

          {/* Unified Wallet Security, Audit & Ledger Inspector */}
          <div className="rounded-2xl bg-zinc-900 border border-zinc-800 p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-amber-400" />
                  <span>Wallet Security & Audit Log Inspector</span>
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Filter immutable wallet transactions, fraud/security telemetry, and admin governance actions by Seller, Transaction/Ref ID, Type, and Date.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['ledger', `Wallet Ledger (${auditFilteredTransactions.length})`],
                    ['security', `Security Events (${auditFilteredSecurityLogs.length})`],
                    ['admin_audit', `Admin Audit (${auditFilteredAdminLogs.length})`],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      setAuditViewMode(mode);
                      setAuditTypeFilter('all');
                    }}
                    className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      auditViewMode === mode
                        ? 'bg-amber-500 text-zinc-950'
                        : 'bg-zinc-950 border border-zinc-800 text-zinc-300 hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Required Filters: Seller, Transaction ID, Type, Date */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  Seller
                </label>
                <select
                  value={auditSellerUid}
                  onChange={(e) => setAuditSellerUid(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                >
                  <option value="all">All Sellers</option>
                  {wallets.map((w) => (
                    <option key={w.sellerUid} value={w.sellerUid}>
                      {w.storeName} ({w.sellerName})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  Transaction / Ref ID
                </label>
                <input
                  type="text"
                  value={auditTxIdSearch}
                  onChange={(e) => setAuditTxIdSearch(e.target.value)}
                  placeholder="TXN / CIN / GCash Ref..."
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-white placeholder:text-zinc-500"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  Transaction / Event Type
                </label>
                <select
                  value={auditTypeFilter}
                  onChange={(e) => setAuditTypeFilter(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                >
                  <option value="all">All Types</option>
                  {auditViewMode === 'ledger' &&
                    (Object.keys(TX_TYPE_LABEL) as Array<WalletTransaction['type']>).map((k) => (
                      <option key={k} value={k}>
                        {TX_TYPE_LABEL[k]}
                      </option>
                    ))}
                  {auditViewMode === 'security' && (
                    <>
                      <option value="cashin_submitted">Cash-In Submitted</option>
                      <option value="cashin_approved">Cash-In Approved</option>
                      <option value="cashin_rejected">Cash-In Rejected</option>
                      <option value="earning_to_topup_transfer">Earning → Top-Up Transfer</option>
                      <option value="featured_promo_debit">Featured Promo Debit</option>
                      <option value="reconciliation_alert">Reconciliation Alert</option>
                      <option value="duplicate_attempt_blocked">Duplicate Attempt Blocked</option>
                      <option value="unauthorized_action_blocked">Unauthorized Action Blocked</option>
                    </>
                  )}
                  {auditViewMode === 'admin_audit' && (
                    <>
                      <option value="cashin_approved">Cash-In Approved</option>
                      <option value="cashin_rejected">Cash-In Rejected</option>
                      <option value="gcash_settings_updated">GCash Settings Updated</option>
                      <option value="reconciliation_run">Reconciliation Run</option>
                      <option value="withdrawal_approved">Withdrawal Approved</option>
                      <option value="withdrawal_paid">Withdrawal Paid</option>
                      <option value="withdrawal_rejected">Withdrawal Rejected</option>
                      <option value="manual_credit">Manual Credit</option>
                      <option value="manual_debit">Manual Debit</option>
                    </>
                  )}
                </select>
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  From Date
                </label>
                <input
                  type="date"
                  value={auditDateFrom}
                  onChange={(e) => setAuditDateFrom(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                />
              </div>
              <div>
                <label className="block text-[10px] uppercase text-zinc-500 font-semibold mb-1">
                  To Date
                </label>
                <input
                  type="date"
                  value={auditDateTo}
                  onChange={(e) => setAuditDateTo(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                />
              </div>
            </div>

            {auditViewMode === 'ledger' && (
              auditFilteredTransactions.length === 0 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  No ledger entries match your filters.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-zinc-800 text-[10px] uppercase tracking-wider text-zinc-500">
                        <th className="py-2 pr-3">Date & TX ID</th>
                        <th className="py-2 pr-3">Store</th>
                        <th className="py-2 pr-3">Bucket</th>
                        <th className="py-2 pr-3">Type</th>
                        <th className="py-2 pr-3 text-right">Amount</th>
                        <th className="py-2 text-right">Before → After</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-800/70">
                      {auditFilteredTransactions.slice(0, 100).map((t) => {
                        const isTopUp =
                          t.walletBucket === 'topup' ||
                          t.type === 'cash_in_credit' ||
                          t.type === 'earning_to_topup_in' ||
                          t.type === 'topup_adjustment';
                        return (
                          <tr key={t.transactionId} className="hover:bg-zinc-950/60">
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <p className="font-mono text-[11px] text-zinc-200">
                                {formatWalletDate(t.createdAt, t.createdAtMs)}
                              </p>
                              <p className="font-mono text-[10px] text-zinc-500">
                                {t.transactionId}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3">
                              <p className="font-semibold text-zinc-200">{t.storeName}</p>
                              <p className="text-[10px] text-zinc-500 max-w-[260px] truncate">
                                {t.description}
                              </p>
                            </td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <span
                                className={`px-2 py-0.5 rounded text-[10px] font-semibold border ${
                                  isTopUp
                                    ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                                    : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                                }`}
                              >
                                {isTopUp ? 'Top-Up' : 'Earning'}
                              </span>
                            </td>
                            <td className="py-2.5 pr-3 text-zinc-300 whitespace-nowrap">
                              {TX_TYPE_LABEL[t.type] || t.type}
                            </td>
                            <td
                              className={`py-2.5 pr-3 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                                t.amount >= 0 ? 'text-emerald-400' : 'text-amber-300'
                              }`}
                            >
                              {t.amount >= 0 ? '+' : ''}
                              {formatPesoAmount(t.amount)}
                            </td>
                            <td className="py-2.5 text-right font-mono text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                              {formatPesoAmount(t.previousBalance)} →{' '}
                              <span className="text-zinc-200">{formatPesoAmount(t.newBalance)}</span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )
            )}

            {auditViewMode === 'security' && (
              auditFilteredSecurityLogs.length === 0 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  No security events recorded for the selected filters.
                </p>
              ) : (
                <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                  {auditFilteredSecurityLogs.slice(0, 120).map((log) => (
                    <div
                      key={log.logId}
                      className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`px-2 py-0.5 rounded border font-mono text-[10px] font-bold uppercase ${SECURITY_SEVERITY_STYLE[log.severity]}`}
                          >
                            {log.severity}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-zinc-800 text-zinc-200 font-mono text-[10px]">
                            {log.eventType}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {formatWalletDate(log.createdAt, log.createdAtMs)}
                          </span>
                          {log.relatedId && (
                            <span className="font-mono text-[10px] text-zinc-500">
                              Ref: {log.relatedId}
                            </span>
                          )}
                        </div>
                        <p className="text-zinc-200">{log.message}</p>
                        <p className="font-mono text-[10px] text-zinc-500">
                          Actor: {log.actorUid.slice(0, 14)}
                          {log.sellerUid ? ` · Seller: ${log.sellerUid.slice(0, 14)}` : ''}
                        </p>
                      </div>
                      {log.amount !== 0 && (
                        <span className="font-mono font-bold text-zinc-100 shrink-0 tabular-nums">
                          {formatPesoAmount(log.amount)}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              )
            )}

            {auditViewMode === 'admin_audit' && (
              auditFilteredAdminLogs.length === 0 ? (
                <p className="text-xs text-zinc-500 py-8 text-center">
                  No admin audit logs match the selected filters.
                </p>
              ) : (
                <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
                  {auditFilteredAdminLogs.slice(0, 120).map((log) => (
                    <div
                      key={log.logId}
                      className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                    >
                      <div className="space-y-0.5 min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="px-2 py-0.5 rounded bg-zinc-800 text-amber-300 font-mono text-[10px] font-bold uppercase">
                            {log.action}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-400">
                            {formatWalletDate(log.createdAt, log.createdAtMs)}
                          </span>
                          <span className="font-mono text-[10px] text-zinc-500">
                            Admin: {log.adminUid.slice(0, 12)}...
                          </span>
                        </div>
                        <p className="text-zinc-200">{log.reason}</p>
                      </div>
                      <div className="font-mono text-right shrink-0 tabular-nums">
                        {log.amount !== 0 && (
                          <p className="font-bold text-zinc-100">
                            {formatPesoAmount(log.amount)}
                          </p>
                        )}
                        <p className="text-[10px] text-zinc-500">
                          {formatPesoAmount(log.previousBalance)} →{' '}
                          {formatPesoAmount(log.newBalance)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )
            )}
          </div>
        </section>
      )}

      {/* ===================================================================== */}
      {/* MODALS                                                                */}
      {/* ===================================================================== */}

      {/* 1. Approve Withdrawal Modal (Strictly moves pending -> processing) */}
      {approveModalReq && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Approve Withdrawal Request</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {approveModalReq.requestId} · {approveModalReq.storeName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApproveModalReq(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-sky-950/40 border border-sky-800/60 p-3.5 text-xs space-y-1">
              <p className="font-semibold text-sky-200">
                Stage 1 of 2: Reserve Funds & Move to Processing
              </p>
              <p className="text-sky-300/80">
                Approving reserves{' '}
                <strong className="font-mono text-white">
                  {formatPesoAmount(approveModalReq.requestedAmount)}
                </strong>{' '}
                from Available Balance to Reserved/Pending Balance. This does{' '}
                <strong>not</strong> mark the request as Paid yet — after transferring via{' '}
                {approveModalReq.bankName || 'GCash'}, click &quot;Mark as Paid&quot; with the payout reference number.
              </p>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Optional Admin Processing Note
              </label>
              <input
                type="text"
                maxLength={240}
                value={approveNote}
                onChange={(e) => setApproveNote(e.target.value)}
                placeholder="e.g., Queued for afternoon GCash batch..."
                className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setApproveModalReq(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === approveModalReq.requestId}
                onClick={() => void handleConfirmApprove()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {busyId === approveModalReq.requestId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Confirm Approve & Reserve</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 2. Mark as Paid Modal (Stage 2: Requires Payout Reference Number) */}
      {markPaidModalReq && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Mark Withdrawal as Paid</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {markPaidModalReq.requestId} · {markPaidModalReq.storeName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMarkPaidModalReq(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-zinc-400">Amount Paid</span>
                <span className="font-mono font-bold text-emerald-400">
                  {formatPesoAmount(markPaidModalReq.requestedAmount)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Destination</span>
                <span className="text-zinc-100 font-semibold">
                  {markPaidModalReq.bankName || 'GCash'} · {markPaidModalReq.accountNumber}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Account Holder</span>
                <span className="text-zinc-100">{markPaidModalReq.accountHolderName}</span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                GCash / Bank Payout Reference Number <span className="text-red-400">*</span>
              </label>
              <input
                type="text"
                maxLength={120}
                value={payoutRefInput}
                onChange={(e) => setPayoutRefInput(e.target.value)}
                placeholder="e.g., GCASH-9018273645 or BDO-20261213-881"
                className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 font-mono text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Optional Payout Note
              </label>
              <input
                type="text"
                maxLength={240}
                value={payoutNoteInput}
                onChange={(e) => setPayoutNoteInput(e.target.value)}
                placeholder="Receipt verified by finance admin"
                className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setMarkPaidModalReq(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === markPaidModalReq.requestId || payoutRefInput.trim().length < 3}
                onClick={() => void handleConfirmMarkPaid()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {busyId === markPaidModalReq.requestId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Confirm Payout Completed</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 3. Reject Withdrawal Modal */}
      {rejectModalReq && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Reject Withdrawal Request</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {rejectModalReq.requestId} · {formatPesoAmount(rejectModalReq.requestedAmount)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setRejectModalReq(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {rejectModalReq.status === 'processing' && (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 text-xs text-amber-200">
                Reserved funds ({formatPesoAmount(rejectModalReq.requestedAmount)}) will be automatically returned to the seller&apos;s Available Balance.
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Rejection Reason (sent to seller) <span className="text-red-400">*</span>
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={rejectReasonInput}
                onChange={(e) => setRejectReasonInput(e.target.value)}
                placeholder="e.g., GCash account holder name does not match verified store owner ID."
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-red-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setRejectModalReq(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === rejectModalReq.requestId || rejectReasonInput.trim().length < 4}
                onClick={() => void handleConfirmReject()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {busyId === rejectModalReq.requestId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Confirm Rejection</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 4. View Transaction Details Modal */}
      {detailModalReq && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-2xl max-h-[85vh] overflow-y-auto rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Withdrawal Audit & Related Transactions
                </h3>
                <p className="text-xs text-zinc-400 font-mono mt-0.5">
                  {detailModalReq.requestId} · {detailModalReq.storeName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDetailModalReq(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-xl bg-zinc-950 border border-zinc-800 p-4 text-xs">
              <div>
                <span className="text-zinc-500">Seller:</span>{' '}
                <strong className="text-zinc-100">{detailModalReq.sellerName}</strong>
              </div>
              <div>
                <span className="text-zinc-500">Status:</span>{' '}
                <strong className="text-amber-300 uppercase">{detailModalReq.status}</strong>
              </div>
              <div>
                <span className="text-zinc-500">Requested Amount:</span>{' '}
                <strong className="font-mono text-white">
                  {formatPesoAmount(detailModalReq.requestedAmount)}
                </strong>
              </div>
              <div>
                <span className="text-zinc-500">Payout Account:</span>{' '}
                <strong className="font-mono text-zinc-200">
                  {detailModalReq.bankName || 'GCash'} · {detailModalReq.accountNumber}
                </strong>
              </div>
              <div>
                <span className="text-zinc-500">Approved By Admin UID:</span>{' '}
                <span className="font-mono text-zinc-300">
                  {detailModalReq.processedByAdminUid || '—'}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">Paid By Admin UID:</span>{' '}
                <span className="font-mono text-zinc-300">
                  {detailModalReq.paidByAdminUid || '—'}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">Payout Reference:</span>{' '}
                <span className="font-mono text-emerald-300">
                  {detailModalReq.payoutReference || '—'}
                </span>
              </div>
              <div>
                <span className="text-zinc-500">Paid Date:</span>{' '}
                <span className="font-mono text-zinc-300">
                  {detailModalReq.paidAt ? formatWalletDate(detailModalReq.paidAt) : '—'}
                </span>
              </div>
            </div>

            <div className="space-y-2">
              <p className="text-xs font-semibold text-zinc-300">
                Related Wallet Ledger Entries
              </p>
              {detailModalTransactions.length === 0 ? (
                <p className="text-xs text-zinc-500">No ledger entries recorded for this request yet.</p>
              ) : (
                <div className="space-y-2">
                  {detailModalTransactions.map((t) => (
                    <div
                      key={t.transactionId}
                      className="rounded-lg bg-zinc-950 border border-zinc-800 p-3 text-xs flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-zinc-100">
                          {TX_TYPE_LABEL[t.type] || t.type}{' '}
                          <span className="font-mono text-[10px] text-zinc-500">
                            ({t.transactionId})
                          </span>
                        </p>
                        <p className="text-zinc-400 truncate">{t.description}</p>
                        <p className="text-[10px] font-mono text-zinc-500">
                          {formatWalletDate(t.createdAt, t.createdAtMs)}
                        </p>
                      </div>
                      <div className="text-right font-mono shrink-0 tabular-nums">
                        <p
                          className={`font-bold ${
                            t.amount >= 0 ? 'text-emerald-400' : 'text-amber-300'
                          }`}
                        >
                          {t.amount >= 0 ? '+' : ''}
                          {formatPesoAmount(t.amount)}
                        </p>
                        <p className="text-[10px] text-zinc-500">
                          {formatPesoAmount(t.previousBalance)} → {formatPesoAmount(t.newBalance)}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 5. Manual Wallet Adjustment Modal */}
      {adjustModalWallet && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Manual Wallet Adjustment</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {adjustModalWallet.storeName} · Current Available:{' '}
                  <span className="font-mono text-emerald-400">
                    {formatPesoAmount(adjustModalWallet.availableBalance)}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAdjustModalWallet(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustType('credit')}
                className={`min-h-[40px] rounded-xl text-xs font-semibold border ${
                  adjustType === 'credit'
                    ? 'bg-emerald-600/20 border-emerald-500 text-emerald-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                + Credit Wallet
              </button>
              <button
                type="button"
                onClick={() => setAdjustType('debit')}
                className={`min-h-[40px] rounded-xl text-xs font-semibold border ${
                  adjustType === 'debit'
                    ? 'bg-red-600/20 border-red-500 text-red-300'
                    : 'bg-zinc-900 border-zinc-800 text-zinc-400'
                }`}
              >
                − Debit Wallet
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Adjustment Amount (PHP) <span className="text-red-400">*</span>
              </label>
              <input
                type="number"
                min={1}
                step="0.01"
                value={adjustAmountInput}
                onChange={(e) => setAdjustAmountInput(e.target.value)}
                placeholder="0.00"
                className="w-full min-h-[42px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 font-mono text-sm text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Mandatory Audit Reason <span className="text-red-400">*</span>
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={adjustReasonInput}
                onChange={(e) => setAdjustReasonInput(e.target.value)}
                placeholder="e.g., Dispute settlement credit for Order #BH-2041 verified by finance."
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setAdjustModalWallet(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyId === adjustModalWallet.sellerUid ||
                  Number(adjustAmountInput) <= 0 ||
                  adjustReasonInput.trim().length < 4
                }
                onClick={() => void handleConfirmAdjustment()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-bold flex items-center gap-1.5"
              >
                {busyId === adjustModalWallet.sellerUid && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Apply & Log Adjustment</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 6. Suspend / Reactivate Wallet Modal */}
      {suspendModalWallet && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  {suspendModalWallet.walletStatus === 'active'
                    ? 'Suspend Seller Wallet'
                    : 'Reactivate Seller Wallet'}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">{suspendModalWallet.storeName}</p>
              </div>
              <button
                type="button"
                onClick={() => setSuspendModalWallet(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                {suspendModalWallet.walletStatus === 'active'
                  ? 'Reason for Wallet Suspension *'
                  : 'Reactivation Note (optional)'}
              </label>
              <textarea
                rows={3}
                maxLength={300}
                value={suspendReasonInput}
                onChange={(e) => setSuspendReasonInput(e.target.value)}
                placeholder={
                  suspendModalWallet.walletStatus === 'active'
                    ? 'e.g., Pending investigation of order dispute / unverified payout details.'
                    : 'e.g., KYC verified and compliance review cleared.'
                }
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setSuspendModalWallet(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyId === suspendModalWallet.sellerUid ||
                  (suspendModalWallet.walletStatus === 'active' &&
                    suspendReasonInput.trim().length < 4)
                }
                onClick={() => void handleConfirmToggleSuspend()}
                className={`min-h-[40px] px-4 py-2 rounded-xl disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5 ${
                  suspendModalWallet.walletStatus === 'active'
                    ? 'bg-[#991B1B] hover:bg-[#B91C1C]'
                    : 'bg-emerald-600 hover:bg-emerald-500'
                }`}
              >
                {busyId === suspendModalWallet.sellerUid && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>
                  {suspendModalWallet.walletStatus === 'active'
                    ? 'Confirm Suspend Wallet'
                    : 'Confirm Reactivate'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 7. KYC Review Modal */}
      {kycModalAccount && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Seller Payout & KYC Verification</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {kycModalAccount.storeName || kycModalAccount.sellerUid}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setKycModalAccount(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-3.5 text-xs space-y-1.5">
              <p>
                <span className="text-zinc-500">Seller UID:</span>{' '}
                <strong className="font-mono text-zinc-300">{kycModalAccount.sellerUid}</strong>
              </p>
              <p>
                <span className="text-zinc-500">Current KYC Status:</span>{' '}
                <strong
                  className={`uppercase ${
                    kycModalAccount.kycStatus === 'verified'
                      ? 'text-emerald-300'
                      : kycModalAccount.kycStatus === 'rejected'
                      ? 'text-red-300'
                      : 'text-amber-300'
                  }`}
                >
                  {kycModalAccount.kycStatus}
                </strong>
              </p>
              <p>
                <span className="text-zinc-500">Document Type:</span>{' '}
                <strong className="text-zinc-200">
                  {kycModalAccount.kycDocumentType || 'Not specified'}
                </strong>
              </p>
              <p>
                <span className="text-zinc-500">Submitted At:</span>{' '}
                <strong className="text-zinc-200">
                  {kycModalAccount.kycSubmittedAt
                    ? formatWalletDate(kycModalAccount.kycSubmittedAt)
                    : 'Not submitted yet'}
                </strong>
              </p>
              {kycModalAccount.kycReviewedAt && (
                <p>
                  <span className="text-zinc-500">
                    {kycModalAccount.kycStatus === 'verified' ? 'Verified At:' : 'Reviewed At:'}
                  </span>{' '}
                  <strong className="text-zinc-200">
                    {formatWalletDate(kycModalAccount.kycReviewedAt)}
                  </strong>
                </p>
              )}
              {kycModalAccount.kycReviewedByAdminUid && (
                <p>
                  <span className="text-zinc-500">Reviewed By Admin UID:</span>{' '}
                  <strong className="font-mono text-zinc-300">
                    {kycModalAccount.kycReviewedByAdminUid}
                  </strong>
                </p>
              )}
              {kycModalAccount.kycRejectionReason && (
                <p className="text-red-300">
                  <span className="text-red-400 font-semibold">Previous Remarks:</span>{' '}
                  {kycModalAccount.kycRejectionReason}
                </p>
              )}
              {kycModalAccount.gcashNumber && (
                <p>
                  <span className="text-zinc-500">GCash:</span>{' '}
                  <strong className="font-mono text-zinc-200">
                    {kycModalAccount.gcashNumber}
                  </strong>{' '}
                  ({kycModalAccount.gcashAccountName})
                </p>
              )}
              {kycModalAccount.bankAccountNumber && (
                <p>
                  <span className="text-zinc-500">Bank:</span>{' '}
                  <strong className="text-zinc-200">{kycModalAccount.bankName}</strong> ·{' '}
                  <strong className="font-mono text-zinc-200">
                    {kycModalAccount.bankAccountNumber}
                  </strong>{' '}
                  ({kycModalAccount.bankAccountName})
                </p>
              )}
            </div>

            {isSafeDisplayUrl(kycModalAccount.kycDocumentUrl) ? (
              <div className="rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
                <FoodImage
                  src={kycModalAccount.kycDocumentUrl}
                  alt="Seller KYC Identity Document"
                  className="w-full max-h-64 object-contain"
                />
              </div>
            ) : (
              <div className="rounded-xl bg-zinc-950 border border-zinc-800 p-6 text-center text-xs text-zinc-500">
                <ShieldAlert className="w-6 h-6 text-zinc-600 mx-auto mb-1.5" />
                No KYC identity document uploaded by seller yet.
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Rejection Reason (required only if rejecting KYC)
              </label>
              <input
                type="text"
                maxLength={240}
                value={kycRejectReason}
                onChange={(e) => setKycRejectReason(e.target.value)}
                placeholder="e.g., ID photo is blurry or name does not match GCash account."
                className="w-full min-h-[40px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
              <button
                type="button"
                disabled={
                  busyId === kycModalAccount.sellerUid || kycRejectReason.trim().length < 4
                }
                onClick={() => void handleKycDecision('rejected')}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-red-950 hover:bg-red-900 border border-red-800 disabled:opacity-50 text-red-200 text-xs font-semibold"
              >
                Reject KYC
              </button>
              <button
                type="button"
                disabled={busyId === kycModalAccount.sellerUid}
                onClick={() => void handleKycDecision('verified')}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold flex items-center gap-1.5"
              >
                {busyId === kycModalAccount.sellerUid && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Verify KYC</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 8. Discrepancy Modal */}
      {discrepancyCol && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Flag Remittance Discrepancy</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Order #{discrepancyCol.orderNumber} · Rider {discrepancyCol.riderName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setDiscrepancyCol(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Discrepancy Details <span className="text-red-400">*</span>
              </label>
              <textarea
                rows={3}
                maxLength={240}
                value={discrepancyNote}
                onChange={(e) => setDiscrepancyNote(e.target.value)}
                placeholder="e.g., Remitted ₱50 short of expected COD collection."
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDiscrepancyCol(null)}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === discrepancyCol.collectionId || discrepancyNote.trim().length < 4}
                onClick={() => void handleFlagDiscrepancy()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-bold"
              >
                Save Discrepancy
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 9. Approve Cash-In Request Modal */}
      {approveCashInModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Approve Cash-In & Credit Top-Up Balance
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {approveCashInModal.referenceNumber} · {approveCashInModal.storeName}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setApproveCashInModal(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {(() => {
              const w = walletBySeller.get(approveCashInModal.sellerUid);
              const curTopUp = roundPeso(w?.topUpBalance || 0);
              const nextTopUp = roundPeso(curTopUp + approveCashInModal.requestedAmount);
              return (
                <div className="rounded-xl bg-emerald-950/35 border border-emerald-700/50 p-3.5 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">GCash Reference No.</span>
                    <span className="font-mono font-bold text-white">
                      {approveCashInModal.gcashReferenceNumber}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Payment Date</span>
                    <span className="font-mono text-zinc-200">
                      {approveCashInModal.paymentDate}
                    </span>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-emerald-800/50">
                    <span className="text-emerald-200 font-semibold">Amount to Credit (Top-Up)</span>
                    <span className="font-mono text-base font-extrabold text-emerald-400">
                      +{formatPesoAmount(approveCashInModal.requestedAmount)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-[11px] text-zinc-300 font-mono">
                    <span>Seller Top-Up Balance</span>
                    <span>
                      {formatPesoAmount(curTopUp)} →{' '}
                      <strong className="text-emerald-300">{formatPesoAmount(nextTopUp)}</strong>
                    </span>
                  </div>
                </div>
              );
            })()}

            {isSafeDisplayUrl(approveCashInModal.proofImageUrl) && (
              <div className="rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950">
                <FoodImage
                  src={approveCashInModal.proofImageUrl}
                  alt="GCash Payment Proof"
                  className="w-full max-h-56 object-contain"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Optional Admin Verification Note
              </label>
              <input
                type="text"
                maxLength={240}
                value={approveCashInNote}
                onChange={(e) => setApproveCashInNote(e.target.value)}
                placeholder="e.g., Matched GCash SMS notification and receipt."
                className="w-full min-h-[40px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-emerald-500"
              />
            </div>

            {cashInReviewError && (
              <div className="rounded-xl border border-red-500/45 bg-red-950/45 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{cashInReviewError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setApproveCashInModal(null);
                  setCashInReviewError(null);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busyId === approveCashInModal.requestId}
                onClick={() => void handleConfirmApproveCashIn()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
              >
                {busyId === approveCashInModal.requestId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Confirm & Credit Top-Up</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 10. Reject Cash-In Request Modal */}
      {rejectCashInModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#18181B] border border-zinc-700 p-5 space-y-4 text-zinc-100">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Reject Cash-In Request</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {rejectCashInModal.referenceNumber} · {rejectCashInModal.storeName} (
                  {formatPesoAmount(rejectCashInModal.requestedAmount)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setRejectCashInModal(null);
                  setCashInReviewError(null);
                }}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-red-950/40 border border-red-800/60 p-3 text-xs text-red-200">
              Rejecting this request will <strong>not</strong> credit the seller&apos;s Top-Up Balance and will immediately notify the seller with your reason.
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Rejection Reason (visible to seller) <span className="text-red-400">*</span>
              </label>
              <textarea
                rows={3}
                maxLength={280}
                value={rejectCashInReason}
                onChange={(e) => {
                  setRejectCashInReason(e.target.value);
                  setCashInReviewError(null);
                }}
                placeholder="e.g., GCash reference number was not found in our account statement or receipt amount does not match."
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-red-500"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Internal Admin Note (optional)
              </label>
              <input
                type="text"
                maxLength={240}
                value={rejectCashInNote}
                onChange={(e) => setRejectCashInNote(e.target.value)}
                placeholder="Optional internal audit note..."
                className="w-full min-h-[40px] px-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
              />
            </div>

            {cashInReviewError && (
              <div className="rounded-xl border border-red-500/45 bg-red-950/45 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <span>{cashInReviewError}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  setRejectCashInModal(null);
                  setCashInReviewError(null);
                }}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={
                  busyId === rejectCashInModal.requestId || rejectCashInReason.trim().length < 4
                }
                onClick={() => void handleConfirmRejectCashIn()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-red-600 hover:bg-red-500 disabled:opacity-50 text-white text-xs font-bold flex items-center gap-1.5"
              >
                {busyId === rejectCashInModal.requestId && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>Confirm Rejection</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 11. Cash-In Proof Lightbox Modal */}
      {proofLightboxReq && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setProofLightboxReq(null)}
        >
          <div
            className="w-full max-w-2xl rounded-2xl bg-[#18181B] border border-zinc-700 p-4 space-y-3 text-zinc-100"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-white">
                  GCash Proof of Payment · {proofLightboxReq.referenceNumber}
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  {proofLightboxReq.storeName} · {formatPesoAmount(proofLightboxReq.requestedAmount)}{' '}
                  · GCash Ref:{' '}
                  <span className="font-mono text-zinc-200">
                    {proofLightboxReq.gcashReferenceNumber}
                  </span>{' '}
                  · Paid {proofLightboxReq.paymentDate}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setProofLightboxReq(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 flex items-center justify-center max-h-[72vh]">
              <FoodImage
                src={proofLightboxReq.proofImageUrl}
                alt={`GCash Receipt ${proofLightboxReq.referenceNumber}`}
                className="w-full max-h-[70vh] object-contain"
              />
            </div>

            {proofLightboxReq.status === 'pending_verification' && (
              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isPreLaunchMode}
                  onClick={() => {
                    const target = proofLightboxReq;
                    setProofLightboxReq(null);
                    setCashInReviewError(null);
                    setRejectCashInModal(target);
                    setRejectCashInReason('');
                    setRejectCashInNote('');
                  }}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-red-950 hover:bg-red-900 border border-red-800 disabled:opacity-50 disabled:cursor-not-allowed text-red-200 text-xs font-semibold"
                >
                  Reject
                </button>
                <button
                  type="button"
                  disabled={isPreLaunchMode}
                  onClick={() => {
                    const target = proofLightboxReq;
                    setProofLightboxReq(null);
                    setCashInReviewError(null);
                    setApproveCashInModal(target);
                    setApproveCashInNote('');
                  }}
                  className="min-h-[38px] px-4 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed text-white text-xs font-bold"
                >
                  Approve & Credit Top-Up
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
