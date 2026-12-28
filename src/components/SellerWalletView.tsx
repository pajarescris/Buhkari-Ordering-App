import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Eye,
  FileCheck2,
  Loader2,
  Lock,
  PlusCircle,
  Receipt,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Upload,
  Wallet,
  X,
} from 'lucide-react';
import { formatUserFriendlyError } from '../lib/firebase';
import { uploadMarketplaceImage } from '../lib/marketplace';
import {
  DEFAULT_WALLET_SETTINGS,
  computePendingCodSummaryForSeller,
  formatPesoAmount,
  generateWithdrawalIdempotencyKey,
  getKycWithdrawalMessage,
  getWalletTimestampMs,
  resolveSellerEffectiveCommissionRate,
  roundPeso,
  saveSellerPayoutAccount,
  submitSellerWithdrawalRequest,
  subscribeToSellerCommissionConfig,
  subscribeToSellerPayoutAccount,
  subscribeToSellerWallet,
  subscribeToSellerWalletTransactions,
  subscribeToSellerWithdrawals,
  subscribeToWalletSettings,
} from '../lib/sellerWallet';
import {
  DEFAULT_GCASH_PAYMENT_SETTINGS,
  generateCashInReferenceNumber,
  generateWalletTransferIdempotencyKey,
  submitManualCashInRequest,
  subscribeToGcashPaymentSettings,
  subscribeToSellerCashInRequests,
  transferSellerEarningToTopUp,
  uploadCashInProofImage,
} from '../lib/walletCashIn';
import type {
  CashInRequest,
  GcashPaymentSettings,
  KycVerificationStatus,
  MarketplaceStore,
  Order,
  SellerCommissionConfig,
  SellerPayoutAccount,
  SellerWallet,
  WalletSettings,
  WalletTransaction,
  WalletTransactionType,
  WithdrawalMethod,
  WithdrawalRequest,
} from '../types';
import { useAuth } from '../context/AuthContext';
import { FoodImage } from './FoodImage';

interface SellerWalletViewProps {
  sellerUid: string;
  store: MarketplaceStore;
  orders: Order[];
  onNotify: (text: string, kind?: 'ok' | 'err') => void;
  initialOpenCashIn?: boolean;
  onConsumeOpenCashIn?: () => void;
}

type WalletSubTab =
  | 'pending_cod'
  | 'transactions'
  | 'cash_in_history'
  | 'withdrawals'
  | 'payout_settings';
type TxTypeFilter = 'all' | 'transfers' | WalletTransactionType;

const TX_TYPE_LABELS: Record<WalletTransactionType, string> = {
  order_earnings: 'Order Earnings',
  commission_deduction: 'Commission Deduction',
  commission_refund: 'Commission Refund',
  withdrawal_reservation: 'Withdrawal Reserved',
  withdrawal_refund: 'Withdrawal Refund',
  withdrawal_payment: 'Withdrawal Paid',
  admin_adjustment: 'Admin Adjustment',
  featured_menu_fee: 'Featured Menu Promotion',
  store_featured_fee: 'Featured Store Ad Promotion',
  cash_in_credit: 'Manual GCash Cash-In',
  earning_to_topup_out: 'Transfer to Top-Up Balance',
  earning_to_topup_in: 'Received from Earning Balance',
  topup_adjustment: 'Top-Up Adjustment',
  promo_shipping_reserve: 'Free Shipping Reserved',
  promo_shipping_refund: 'Free Shipping Refunded',
  promo_shipping_settled: 'Free Shipping Settled',
  refund_dispute_deduction: 'Refund Dispute Deduction',
};

const SOURCE_LABELS: Record<string, string> = {
  rider_cod_collection: 'Rider COD Collection Confirmed',
  rider_remittance_reconciliation: 'Verified COD Remittance',
  admin_withdrawal_approval: 'Admin Withdrawal Approval',
  admin_withdrawal_payment: 'Admin Payout Release',
  admin_withdrawal_rejection: 'Admin Rejection Refund',
  admin_manual_adjustment: 'Admin Adjustment',
  admin_commission_reversal: 'Commission Reversal Refund',
  featured_menu_payment: 'Featured Menu Promotion Payment',
  featured_store_payment: 'Paid Featured Store Ad Payment',
  admin_cashin_approval: 'Admin Verified GCash Cash-In',
  seller_earning_transfer: 'Earning → Top-Up Transfer',
  promo_shipping_reserve: 'Seller-Funded Free Shipping Reserve',
  promo_shipping_refund: 'Cancelled Order Free Shipping Refund',
  promo_shipping_settlement: 'Delivered Free Shipping Settlement',
  refund_dispute_resolution: 'Admin Refund Dispute Settlement',
  cloud_function: 'Platform Settlement',
};

const CASHIN_STATUS_META: Record<
  CashInRequest['status'],
  { label: string; badgeClass: string }
> = {
  pending_verification: {
    label: 'Pending Verification',
    badgeClass: 'bg-amber-500/15 border-amber-500/40 text-amber-300',
  },
  approved: {
    label: 'Approved & Credited',
    badgeClass: 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300',
  },
  rejected: {
    label: 'Rejected',
    badgeClass: 'bg-red-500/15 border-red-500/40 text-red-300',
  },
};

const WITHDRAWAL_STATUS_META: Record<
  WithdrawalRequest['status'],
  { label: string; colorClass: string }
> = {
  pending: { label: 'Pending Review', colorClass: 'text-amber-300' },
  processing: { label: 'Processing (Reserved)', colorClass: 'text-sky-300' },
  paid: { label: 'Paid', colorClass: 'text-emerald-300' },
  rejected: { label: 'Rejected', colorClass: 'text-red-300' },
};

const KYC_STATUS_META = {
  not_submitted: { label: 'Not Submitted', colorClass: 'text-zinc-400' },
  pending: { label: 'Pending Admin Review', colorClass: 'text-amber-300' },
  verified: { label: 'KYC Verified', colorClass: 'text-emerald-300' },
  rejected: { label: 'KYC Rejected — Re-upload Required', colorClass: 'text-red-300' },
} as const;

const KYC_ID_TYPES = [
  'Philippine National ID (PhilSys)',
  'Driver’s License',
  'UMID / SSS ID',
  'Passport',
  'Barangay / DTI Business Permit',
  'Postal / Voter’s ID',
];

function formatDateTime(msOrTs: unknown): string {
  const ms = getWalletTimestampMs(msOrTs);
  if (!ms) return 'Just now';
  return new Date(ms).toLocaleString('en-PH', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function SellerWalletView({
  sellerUid,
  store,
  orders,
  onNotify,
  initialOpenCashIn,
  onConsumeOpenCashIn,
}: SellerWalletViewProps) {
  const { isPreLaunchMode } = useAuth();
  const [wallet, setWallet] = useState<SellerWallet | null>(null);
  const [payoutAccount, setPayoutAccount] = useState<SellerPayoutAccount | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>([]);
  const [cashInRequests, setCashInRequests] = useState<CashInRequest[]>([]);
  const [gcashSettings, setGcashSettings] = useState<GcashPaymentSettings>(
    DEFAULT_GCASH_PAYMENT_SETTINGS
  );
  const [settings, setSettings] = useState<WalletSettings>(DEFAULT_WALLET_SETTINGS);
  const [commissionConfig, setCommissionConfig] = useState<SellerCommissionConfig | null>(null);
  const [loading, setLoading] = useState(true);

  const [subTab, setSubTab] = useState<WalletSubTab>('transactions');
  const [txFilter, setTxFilter] = useState<TxTypeFilter>('all');

  // Cash-In Modal state (Manual GCash & Earning Balance Transfer)
  const [cashInModalOpen, setCashInModalOpen] = useState(false);
  const [cashInMode, setCashInMode] = useState<'gcash' | 'earning_transfer'>('gcash');
  const [cashInAmount, setCashInAmount] = useState('');
  const [cashInRefNumber, setCashInRefNumber] = useState(() => generateCashInReferenceNumber());
  const [gcashPaymentRef, setGcashPaymentRef] = useState('');
  const [gcashPaymentDate, setGcashPaymentDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [proofImageUrl, setProofImageUrl] = useState('');
  const [uploadingProof, setUploadingProof] = useState(false);
  const [submittingCashIn, setSubmittingCashIn] = useState(false);
  const [cashInModalError, setCashInModalError] = useState<string | null>(null);
  const [cashInProofUploadedNote, setCashInProofUploadedNote] = useState<string | null>(null);

  // Earning -> Top-Up Transfer state
  const [transferAmount, setTransferAmount] = useState('');
  const [transferConfirmStep, setTransferConfirmStep] = useState(false);
  const [transferIdempotencyKey, setTransferIdempotencyKey] = useState('');
  const [submittingTransfer, setSubmittingTransfer] = useState(false);

  // Proof image viewer lightbox
  const [previewProofUrl, setPreviewProofUrl] = useState<string | null>(null);

  // Withdraw modal state
  const [withdrawModalOpen, setWithdrawModalOpen] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [withdrawMethod, setWithdrawMethod] = useState<WithdrawalMethod>('gcash');
  const [withdrawIdempotencyKey, setWithdrawIdempotencyKey] = useState('');
  const [submittingWithdraw, setSubmittingWithdraw] = useState(false);

  // Payout account & KYC form state
  const [defaultMethod, setDefaultMethod] = useState<WithdrawalMethod>('gcash');
  const [gcashNumber, setGcashNumber] = useState('');
  const [gcashAccountName, setGcashAccountName] = useState('');
  const [bankName, setBankName] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [kycDocumentType, setKycDocumentType] = useState(KYC_ID_TYPES[0]);
  const [kycDocumentUrl, setKycDocumentUrl] = useState('');
  const [uploadingKyc, setUploadingKyc] = useState(false);
  const [savingPayout, setSavingPayout] = useState(false);

  useEffect(() => {
    setLoading(true);
    let initialLoaded = false;

    const unsubSettings = subscribeToWalletSettings(setSettings);
    const unsubGcash = subscribeToGcashPaymentSettings(setGcashSettings);
    const unsubCommConfig = subscribeToSellerCommissionConfig(sellerUid, setCommissionConfig);
    const unsubWallet = subscribeToSellerWallet(sellerUid, (w) => {
      setWallet(w);
      if (!initialLoaded) {
        initialLoaded = true;
        setLoading(false);
      }
    });
    const unsubPayout = subscribeToSellerPayoutAccount(sellerUid, (acct) => {
      setPayoutAccount(acct);
      if (acct) {
        setDefaultMethod(acct.defaultMethod);
        setWithdrawMethod(acct.defaultMethod);
        setGcashNumber(acct.gcashNumber);
        setGcashAccountName(acct.gcashAccountName);
        setBankName(acct.bankName);
        setBankAccountNumber(acct.bankAccountNumber);
        setBankAccountName(acct.bankAccountName);
        setKycDocumentType(acct.kycDocumentType || KYC_ID_TYPES[0]);
        setKycDocumentUrl(acct.kycDocumentUrl);
      }
    });
    const unsubTx = subscribeToSellerWalletTransactions(sellerUid, setTransactions);
    const unsubWdr = subscribeToSellerWithdrawals(sellerUid, setWithdrawals);
    const unsubCashIns = subscribeToSellerCashInRequests(sellerUid, setCashInRequests);

    const timer = window.setTimeout(() => setLoading(false), 1200);
    return () => {
      window.clearTimeout(timer);
      unsubSettings();
      unsubGcash();
      unsubCommConfig();
      unsubWallet();
      unsubPayout();
      unsubTx();
      unsubWdr();
      unsubCashIns();
    };
  }, [sellerUid]);

  // Deep-link from Featured Menu "Cash In Now" button
  useEffect(() => {
    if (!initialOpenCashIn) return;
    if (isPreLaunchMode) {
      onNotify(
        'Cash-In and balance top-ups are disabled during Pre-Launch Mode (Official Launch in January 2027).',
        'err'
      );
      onConsumeOpenCashIn?.();
      return;
    }
    if (store.approvalStatus === 'APPROVED' && store.isActive && (!wallet || wallet.walletStatus === 'active')) {
      setCashInMode('gcash');
      setCashInRefNumber(generateCashInReferenceNumber());
      setCashInAmount('');
      setGcashPaymentRef('');
      setGcashPaymentDate(new Date().toISOString().slice(0, 10));
      setProofImageUrl('');
      setCashInProofUploadedNote(null);
      setCashInModalError(null);
      setTransferAmount('');
      setTransferConfirmStep(false);
      setTransferIdempotencyKey(generateWalletTransferIdempotencyKey(sellerUid));
      setCashInModalOpen(true);
    } else {
      onNotify(
        wallet?.walletStatus === 'suspended'
          ? `Your wallet is currently suspended.${wallet.suspensionReason ? ` ${wallet.suspensionReason}` : ''}`
          : 'Your store must be approved and active to Cash In.',
        'err'
      );
    }
    onConsumeOpenCashIn?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialOpenCashIn, isPreLaunchMode]);

  const activePendingCount = useMemo(
    () => withdrawals.filter((w) => w.status === 'pending' || w.status === 'processing').length,
    [withdrawals]
  );

  const pendingCashInCount = useMemo(
    () => cashInRequests.filter((r) => r.status === 'pending_verification').length,
    [cashInRequests]
  );

  const unreservedPendingSum = useMemo(
    () =>
      roundPeso(
        withdrawals
          .filter((w) => w.status === 'pending')
          .reduce((sum, w) => sum + Number(w.requestedAmount || 0), 0)
      ),
    [withdrawals]
  );

  const effectiveCommission = useMemo(
    () => resolveSellerEffectiveCommissionRate(settings.commissionRatePercent, commissionConfig),
    [settings.commissionRatePercent, commissionConfig]
  );

  const pendingCodSummary = useMemo(
    () =>
      computePendingCodSummaryForSeller(
        orders,
        sellerUid,
        store.storeId,
        settings.commissionRatePercent,
        commissionConfig
      ),
    [orders, sellerUid, store.storeId, settings.commissionRatePercent, commissionConfig]
  );

  const availableBalance = wallet?.availableBalance ?? 0;
  const topUpBalance = wallet?.topUpBalance ?? 0;
  const pendingBalance = wallet?.pendingBalance ?? 0;
  const totalEarnings = wallet?.totalEarnings ?? 0;
  const totalWithdrawals = wallet?.totalWithdrawals ?? 0;
  const withdrawableNow = roundPeso(Math.max(0, availableBalance - unreservedPendingSum));
  const walletIsActive =
    store.approvalStatus === 'APPROVED' &&
    store.isActive &&
    wallet !== null &&
    wallet.walletStatus === 'active';
  const canCashIn =
    store.approvalStatus === 'APPROVED' &&
    store.isActive &&
    (!wallet || wallet.walletStatus === 'active');

  // Deterministic, clean display IDs (TXN-000001, TXN-000002, ...) that stay stable across filters
  // while preserving original Firestore transactionId references untouched.
  const displayTransactionIdMap = useMemo(() => {
    const chronological = [...transactions].sort((a, b) => {
      const aMs = a.createdAtMs || getWalletTimestampMs(a.createdAt);
      const bMs = b.createdAtMs || getWalletTimestampMs(b.createdAt);
      if (aMs !== bMs) return aMs - bMs;
      return a.transactionId.localeCompare(b.transactionId);
    });
    const map = new Map<string, string>();
    chronological.forEach((tx, index) => {
      map.set(tx.transactionId, `TXN-${String(index + 1).padStart(6, '0')}`);
    });
    return map;
  }, [transactions]);

  const filteredTransactions = useMemo(() => {
    if (txFilter === 'all') return transactions;
    if (txFilter === 'commission_deduction') {
      return transactions.filter(
        (t) => t.type === 'commission_deduction' || t.type === 'commission_refund'
      );
    }
    if (txFilter === 'transfers') {
      return transactions.filter(
        (t) => t.type === 'earning_to_topup_out' || t.type === 'earning_to_topup_in'
      );
    }
    return transactions.filter((t) => t.type === txFilter);
  }, [transactions, txFilter]);

  const hasGcashConfigured =
    Boolean(payoutAccount?.gcashNumber && payoutAccount.gcashNumber.length >= 7) &&
    Boolean(payoutAccount?.gcashAccountName && payoutAccount.gcashAccountName.length >= 2);
  const hasBankConfigured =
    Boolean(payoutAccount?.bankName && payoutAccount.bankName.length >= 2) &&
    Boolean(payoutAccount?.bankAccountNumber && payoutAccount.bankAccountNumber.length >= 4) &&
    Boolean(payoutAccount?.bankAccountName && payoutAccount.bankAccountName.length >= 2);

  const handleOpenCashInModal = (initialMode: 'gcash' | 'earning_transfer' = 'gcash') => {
    if (isPreLaunchMode) {
      onNotify(
        'Cash-In and balance transfers are disabled during Pre-Launch Mode (Official Launch in January 2027).',
        'err'
      );
      return;
    }
    if (!canCashIn) {
      onNotify(
        wallet?.walletStatus === 'suspended'
          ? `Your wallet is currently suspended.${wallet.suspensionReason ? ` ${wallet.suspensionReason}` : ''}`
          : 'Your store must be approved and active to Cash In.',
        'err'
      );
      return;
    }
    setCashInMode(initialMode);
    setCashInRefNumber(generateCashInReferenceNumber());
    setCashInAmount('');
    setGcashPaymentRef('');
    setGcashPaymentDate(new Date().toISOString().slice(0, 10));
    setProofImageUrl('');
    setCashInProofUploadedNote(null);
    setCashInModalError(null);
    setTransferAmount('');
    setTransferConfirmStep(false);
    setTransferIdempotencyKey(generateWalletTransferIdempotencyKey(sellerUid));
    setCashInModalOpen(true);
  };

  const handleUploadCashInProof = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setCashInModalError(null);
    setCashInProofUploadedNote(null);
    setUploadingProof(true);
    try {
      const url = await uploadCashInProofImage(file);
      setProofImageUrl(url);
      setCashInProofUploadedNote('Receipt uploaded. Enter your details and tap Submit Payment Proof.');
      onNotify('GCash payment receipt uploaded. Enter your reference number and submit.', 'ok');
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setCashInModalError(msg);
      onNotify(msg, 'err');
    } finally {
      setUploadingProof(false);
    }
  };

  const handleSubmitManualCashIn = async (e: FormEvent) => {
    e.preventDefault();
    setCashInModalError(null);
    if (isPreLaunchMode) {
      const msg =
        'Manual Cash-In is disabled during Pre-Launch Mode (Official Launch in January 2027).';
      setCashInModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    const numericAmount = roundPeso(Number(cashInAmount));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      const msg = 'Please enter a valid cash-in amount.';
      setCashInModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (
      numericAmount < gcashSettings.minCashInAmount ||
      numericAmount > gcashSettings.maxCashInAmount
    ) {
      const msg = `Cash-In amount must be between ${formatPesoAmount(gcashSettings.minCashInAmount)} and ${formatPesoAmount(gcashSettings.maxCashInAmount)}.`;
      setCashInModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (gcashPaymentRef.trim().length < 4) {
      const msg = 'Please enter your valid GCash payment reference number (at least 4 characters).';
      setCashInModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (gcashPaymentDate.trim().length < 4) {
      const msg = 'Please select the date of your GCash payment.';
      setCashInModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    if (!proofImageUrl) {
      const msg = 'Please upload a clear screenshot of your GCash payment receipt first.';
      setCashInModalError(msg);
      onNotify(msg, 'err');
      return;
    }
    setSubmittingCashIn(true);
    try {
      const res = await submitManualCashInRequest({
        store,
        sellerName: wallet?.sellerName || store.ownerName || store.name,
        sellerEmail: wallet?.sellerEmail || store.ownerEmail || '',
        requestedAmount: numericAmount,
        referenceNumber: cashInRefNumber,
        gcashReferenceNumber: gcashPaymentRef,
        paymentDate: gcashPaymentDate,
        proofImageUrl,
        gcashSettings,
      });
      setCashInModalOpen(false);
      setCashInModalError(null);
      setCashInProofUploadedNote(null);
      setSubTab('cash_in_history');
      onNotify(
        `Cash-In request ${res.referenceNumber} for ${formatPesoAmount(numericAmount)} submitted! Pending Admin verification before crediting Top-Up Balance.`,
        'ok'
      );
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setCashInModalError(msg);
      onNotify(msg, 'err');
    } finally {
      setSubmittingCashIn(false);
    }
  };

  const numericTransferAmount = roundPeso(Number(transferAmount) || 0);
  const transferValid =
    Number.isFinite(numericTransferAmount) &&
    numericTransferAmount > 0 &&
    numericTransferAmount <= withdrawableNow;

  const handleReviewEarningTransfer = () => {
    setCashInModalError(null);
    if (isPreLaunchMode) {
      setCashInModalError(
        'Earning-to-Top-Up transfers are disabled during Pre-Launch Mode (Official Launch in January 2027).'
      );
      return;
    }
    if (!Number.isFinite(numericTransferAmount) || numericTransferAmount <= 0) {
      setCashInModalError('Please enter a transfer amount greater than ₱0.00.');
      return;
    }
    if (numericTransferAmount > withdrawableNow) {
      setCashInModalError(
        `Amount exceeds your transferable Earning Balance (${formatPesoAmount(withdrawableNow)}).`
      );
      return;
    }
    setTransferIdempotencyKey(generateWalletTransferIdempotencyKey(sellerUid));
    setTransferConfirmStep(true);
  };

  const handleConfirmEarningTransfer = async () => {
    if (submittingTransfer) return;
    if (isPreLaunchMode) {
      setCashInModalError(
        'Earning-to-Top-Up transfers are disabled during Pre-Launch Mode.'
      );
      return;
    }
    if (!transferValid) {
      setCashInModalError(
        `Enter a valid amount up to ${formatPesoAmount(withdrawableNow)} to transfer.`
      );
      return;
    }
    setCashInModalError(null);
    setSubmittingTransfer(true);
    try {
      const res = await transferSellerEarningToTopUp({
        store,
        amount: numericTransferAmount,
        pendingUnreservedWithdrawals: unreservedPendingSum,
        idempotencyKey: transferIdempotencyKey || generateWalletTransferIdempotencyKey(sellerUid),
      });
      setCashInModalOpen(false);
      setTransferConfirmStep(false);
      setTransferAmount('');
      setCashInModalError(null);
      setSubTab('transactions');
      setTxFilter('transfers');
      onNotify(
        `Transferred ${formatPesoAmount(res.amount)} from Earning Balance to Top-Up Balance! New Top-Up Balance: ${formatPesoAmount(res.newTopUpBalance)}.`,
        'ok'
      );
    } catch (err) {
      const msg = formatUserFriendlyError(err);
      setCashInModalError(msg);
      onNotify(msg, 'err');
    } finally {
      setSubmittingTransfer(false);
    }
  };

  const handleCopyText = async (val: string, label: string) => {
    try {
      await navigator.clipboard.writeText(val);
      onNotify(`${label} copied to clipboard.`, 'ok');
    } catch {
      onNotify(`Copy ${label}: ${val}`, 'ok');
    }
  };

  const kycStatus: KycVerificationStatus = payoutAccount?.kycStatus || 'not_submitted';
  const isKycVerified = kycStatus === 'verified';
  const kycMeta = KYC_STATUS_META[kycStatus];
  const kycStatusMessage = getKycWithdrawalMessage(kycStatus);

  // Immediately close Withdraw modal if Admin rejects or revokes KYC in real time
  useEffect(() => {
    if (withdrawModalOpen && !isKycVerified) {
      setWithdrawModalOpen(false);
      onNotify(getKycWithdrawalMessage(kycStatus), 'err');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [withdrawModalOpen, isKycVerified, kycStatus]);

  const handleOpenWithdrawModal = () => {
    if (isPreLaunchMode) {
      onNotify(
        'Withdrawals are disabled during Pre-Launch Mode (Official Launch in January 2027). You can still save your Payout Account & KYC ID.',
        'err'
      );
      return;
    }
    if (!isKycVerified) {
      onNotify(kycStatusMessage, 'err');
      if (kycStatus === 'not_submitted' || kycStatus === 'rejected') {
        setSubTab('payout_settings');
      }
      return;
    }
    if (!wallet || !walletIsActive) {
      onNotify(
        wallet?.walletStatus === 'suspended'
          ? `Your wallet is currently suspended.${wallet.suspensionReason ? ` ${wallet.suspensionReason}` : ''}`
          : 'Your wallet is initializing or has no withdrawable Earning Balance yet.',
        'err'
      );
      return;
    }
    if (!hasGcashConfigured && !hasBankConfigured) {
      setSubTab('payout_settings');
      onNotify('Please register your GCash or Bank payout account first before withdrawing.', 'err');
      return;
    }
    const preferred: WithdrawalMethod =
      payoutAccount?.defaultMethod === 'bank_transfer' && hasBankConfigured
        ? 'bank_transfer'
        : hasGcashConfigured
        ? 'gcash'
        : 'bank_transfer';
    setWithdrawMethod(preferred);
    setWithdrawAmount(withdrawableNow > 0 ? String(Math.min(withdrawableNow, settings.maxWithdrawalAmount)) : '');
    setWithdrawIdempotencyKey(generateWithdrawalIdempotencyKey(sellerUid));
    setWithdrawModalOpen(true);
  };

  const handleSubmitWithdrawal = async (e: FormEvent) => {
    e.preventDefault();
    if (isPreLaunchMode) {
      onNotify('Withdrawals are disabled during Pre-Launch Mode.', 'err');
      return;
    }
    if (!isKycVerified) {
      onNotify(kycStatusMessage, 'err');
      return;
    }
    if (!wallet) return;
    const numericAmount = roundPeso(Number(withdrawAmount));
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      onNotify('Please enter a valid withdrawal amount.', 'err');
      return;
    }

    setSubmittingWithdraw(true);
    try {
      const requestId = await submitSellerWithdrawalRequest({
        sellerUid,
        store,
        wallet,
        payoutAccount,
        settings,
        requestedAmount: numericAmount,
        withdrawalMethod: withdrawMethod,
        existingPendingRequests: withdrawals,
        idempotencyKey: withdrawIdempotencyKey || generateWithdrawalIdempotencyKey(sellerUid),
      });
      setWithdrawModalOpen(false);
      setWithdrawAmount('');
      setWithdrawIdempotencyKey('');
      setSubTab('withdrawals');
      onNotify(
        `Withdrawal request ${requestId} for ${formatPesoAmount(numericAmount)} submitted for Admin approval.`,
        'ok'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'err');
    } finally {
      setSubmittingWithdraw(false);
    }
  };

  const handleUploadKycDoc = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingKyc(true);
    try {
      const url = await uploadMarketplaceImage(file, 'kyc');
      setKycDocumentUrl(url);
      onNotify('KYC ID document uploaded. Click Save Payout & KYC Details to submit for verification.', 'ok');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'err');
    } finally {
      setUploadingKyc(false);
    }
  };

  const handleSavePayoutAccount = async (e: FormEvent) => {
    e.preventDefault();
    setSavingPayout(true);
    try {
      await saveSellerPayoutAccount({
        sellerUid,
        store,
        existing: payoutAccount,
        defaultMethod,
        gcashNumber,
        gcashAccountName,
        bankName,
        bankAccountNumber,
        bankAccountName,
        kycDocumentType,
        kycDocumentUrl,
      });
      onNotify(
        isKycVerified
          ? 'Payout account saved securely.'
          : 'Payout account and KYC details saved securely.',
        'ok'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'err');
    } finally {
      setSavingPayout(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="font-serif text-xl sm:text-2xl font-bold text-white flex items-center gap-2.5">
              <Wallet className="w-6 h-6 text-amber-400" />
              <span>Seller Wallet &amp; Withdrawals</span>
            </h2>
            {isKycVerified && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold tracking-wide">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>✓ FULLY VERIFIED</span>
              </span>
            )}
          </div>
          <p className="text-xs text-zinc-400 mt-1">
            Linked to {store.name} · Net earnings (
            {effectiveCommission.commissionEnabled
              ? `${effectiveCommission.effectiveRatePercent}% platform commission deducted`
              : '0% platform commission — waived'}
            ) move automatically from Pending COD Balance to Available Balance once the rider
            confirms COD Collected.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSubTab('payout_settings')}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-xs font-semibold text-zinc-200 flex items-center gap-1.5 whitespace-nowrap"
          >
            <CreditCard className="w-4 h-4 text-amber-400" />
            <span>{isKycVerified ? 'Payout Accounts' : 'Payout Account & KYC'}</span>
          </button>
          <button
            type="button"
            disabled={!canCashIn || isPreLaunchMode}
            onClick={() => handleOpenCashInModal('gcash')}
            title={isPreLaunchMode ? 'Cash-In is paused during Pre-Launch Mode' : undefined}
            className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-xs font-bold text-zinc-950 flex items-center gap-1.5 whitespace-nowrap"
          >
            <PlusCircle className="w-4 h-4" />
            <span>{isPreLaunchMode ? 'Cash In (Jan 2027)' : 'Cash In'}</span>
          </button>
        </div>
      </div>

      {isPreLaunchMode && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-950/25 p-4 flex items-start gap-3">
          <Lock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-amber-200">
              Pre-Launch Mode — Financial Transactions Paused Until January 2027
            </p>
            <p className="text-zinc-300">
              GCash Cash-Ins, Earning-to-Top-Up transfers, and Withdrawals are disabled while Bailen Food Hub is in Pre-Launch Mode. You can still submit your Payout Account &amp; KYC verification ahead of Official Launch.
            </p>
          </div>
        </div>
      )}

      {/* Wallet Suspension / Initialization Notices */}
      {wallet && wallet.walletStatus !== 'active' && (
        <div className="rounded-2xl border border-red-500/40 bg-red-950/30 p-4 flex items-start gap-3">
          <ShieldAlert className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-red-200 uppercase tracking-wider">
              Wallet {wallet.walletStatus === 'suspended' ? 'Temporarily Suspended' : 'Inactive'}
            </p>
            <p className="text-red-200/90">
              Withdrawals and transfers are currently paused.{' '}
              {wallet.suspensionReason || 'Please contact Bailen Food Hub Admin for review.'}
            </p>
          </div>
        </div>
      )}

      {!loading && !wallet && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-4 flex items-start gap-3">
          <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs space-y-1">
            <p className="font-bold text-amber-200">Wallet Ready — Zero Balance Initialized</p>
            <p className="text-zinc-300">
              Your seller wallet activates automatically on your first delivered COD order or your
              first Admin-verified Manual GCash Cash-In.{' '}
              {isKycVerified
                ? 'You can review or update your GCash / Bank payout account anytime.'
                : 'You can register your GCash / Bank payout account and KYC ID now.'}
            </p>
          </div>
        </div>
      )}

      {/* Primary Separate Wallet Balances (4 Core Balances) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* 1. EARNING BALANCE (Withdrawable & Transferable) */}
        <div className="rounded-2xl border border-emerald-500/35 bg-[#141416] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-bold text-emerald-300 uppercase tracking-wider text-[11px]">
                Earning Balance
              </span>
              <Wallet className="w-4 h-4 text-emerald-400" />
            </div>
            <p className="mt-2.5 text-2xl font-bold text-emerald-300 tabular-nums font-mono">
              {formatPesoAmount(availableBalance)}
            </p>
            <p className="mt-1.5 text-[11px] text-zinc-400 tabular-nums">
              {unreservedPendingSum > 0
                ? `Withdrawable now: ${formatPesoAmount(withdrawableNow)}`
                : `Withdrawable · Limits ${formatPesoAmount(settings.minWithdrawalAmount)}–${formatPesoAmount(settings.maxWithdrawalAmount)}`}
            </p>
          </div>
          <div className="mt-3 space-y-2">
            <button
              type="button"
              disabled={
                isPreLaunchMode ||
                !isKycVerified ||
                !walletIsActive ||
                withdrawableNow < settings.minWithdrawalAmount
              }
              onClick={handleOpenWithdrawModal}
              title={
                isPreLaunchMode
                  ? 'Withdrawals are disabled during Pre-Launch Mode'
                  : !isKycVerified
                  ? kycStatusMessage
                  : !walletIsActive
                  ? 'Wallet must be active to withdraw'
                  : withdrawableNow < settings.minWithdrawalAmount
                  ? `Minimum withdrawable balance is ${formatPesoAmount(settings.minWithdrawalAmount)}`
                  : 'Withdraw from your available Earning Balance'
              }
              className="w-full min-h-[38px] py-2 px-3 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-50 disabled:cursor-not-allowed text-xs font-bold text-white flex items-center justify-center gap-1.5 transition-colors"
            >
              {isKycVerified && !isPreLaunchMode ? (
                <ArrowUpRight className="w-4 h-4" />
              ) : (
                <Lock className="w-3.5 h-3.5" />
              )}
              <span>{isPreLaunchMode ? 'Withdrawals Paused' : 'Withdraw Funds'}</span>
            </button>

            <div
              className={`rounded-lg border px-2.5 py-2 text-[11px] leading-snug space-y-1.5 ${
                kycStatus === 'verified'
                  ? 'border-emerald-500/30 bg-emerald-950/25 text-emerald-200'
                  : kycStatus === 'pending'
                  ? 'border-amber-500/35 bg-amber-950/25 text-amber-200'
                  : kycStatus === 'rejected'
                  ? 'border-red-500/40 bg-red-950/30 text-red-200'
                  : 'border-zinc-700/80 bg-zinc-900/70 text-zinc-300'
              }`}
            >
              <div className="flex items-start gap-1.5">
                {kycStatus === 'verified' ? (
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                ) : kycStatus === 'pending' ? (
                  <Clock className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                ) : (
                  <ShieldAlert
                    className={`w-3.5 h-3.5 shrink-0 mt-0.5 ${
                      kycStatus === 'rejected' ? 'text-red-400' : 'text-amber-400'
                    }`}
                  />
                )}
                <span>{kycStatusMessage}</span>
              </div>
              {kycStatus === 'rejected' && payoutAccount?.kycRejectionReason && (
                <p className="text-[10px] text-red-300/90 pl-5">
                  Admin remarks: {payoutAccount.kycRejectionReason}
                </p>
              )}
              {(kycStatus === 'not_submitted' || kycStatus === 'rejected') && (
                <button
                  type="button"
                  onClick={() => setSubTab('payout_settings')}
                  className="ml-5 text-[11px] font-bold text-amber-300 hover:text-amber-200 underline underline-offset-2"
                >
                  {kycStatus === 'rejected' ? 'Resubmit KYC Documents' : 'Complete KYC Verification'}
                </button>
              )}
            </div>

            {withdrawableNow > 0 && canCashIn && !isPreLaunchMode && (
              <button
                type="button"
                onClick={() => handleOpenCashInModal('earning_transfer')}
                className="w-full py-1.5 px-2.5 rounded-lg bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/30 text-[11px] font-semibold text-emerald-300 flex items-center justify-center gap-1.5 transition-colors"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>Transfer to Top-Up Balance</span>
              </button>
            )}
          </div>
        </div>

        {/* 2. TOP-UP BALANCE (Non-withdrawable · Featured Menu Promotions Only) */}
        <div className="rounded-2xl border border-amber-500/40 bg-[#141416] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-bold text-amber-300 uppercase tracking-wider text-[11px]">
                Top-Up Balance
              </span>
              <Sparkles className="w-4 h-4 text-amber-400" />
            </div>
            <p className="mt-2.5 text-2xl font-bold text-amber-300 tabular-nums font-mono">
              {formatPesoAmount(topUpBalance)}
            </p>
            <p className="mt-1.5 text-[11px] text-zinc-400">
              Non-withdrawable · For Featured Menu promotions only
            </p>
          </div>
          <button
            type="button"
            disabled={!canCashIn || isPreLaunchMode}
            onClick={() => handleOpenCashInModal('gcash')}
            className="mt-3 w-full py-1.5 px-2.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 disabled:opacity-50 disabled:cursor-not-allowed border border-amber-500/40 text-[11px] font-bold text-amber-300 flex items-center justify-center gap-1.5 transition-colors"
          >
            <PlusCircle className="w-3.5 h-3.5" />
            <span>{isPreLaunchMode ? 'Cash In Paused' : 'Cash In / Top Up'}</span>
          </button>
        </div>

        {/* 3. PENDING COD COLLECTION */}
        <button
          type="button"
          onClick={() => setSubTab('pending_cod')}
          className={`text-left rounded-2xl border p-5 flex flex-col justify-between transition-colors ${
            pendingCodSummary.pendingCodBalance > 0
              ? 'border-amber-500/40 bg-amber-950/15 hover:border-amber-400/60'
              : 'border-zinc-800 bg-[#141416] hover:border-zinc-700'
          }`}
        >
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-bold text-zinc-200 uppercase tracking-wider text-[11px]">
                Pending COD Collection
              </span>
              <Clock className="w-4 h-4 text-amber-400" />
            </div>
            <p className="mt-2.5 text-2xl font-bold text-white tabular-nums font-mono">
              {formatPesoAmount(pendingCodSummary.pendingCodBalance)}
            </p>
          </div>
          <p className="mt-2 text-[11px] text-zinc-400 tabular-nums">
            {pendingCodSummary.orders.length > 0
              ? `${pendingCodSummary.orders.length} delivered order(s) awaiting rider COD confirmation`
              : 'No delivered orders awaiting COD confirmation'}
          </p>
        </button>

        {/* 4. RESERVED PAYOUT BALANCE */}
        <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-zinc-400">
              <span className="font-bold text-sky-300 uppercase tracking-wider text-[11px]">
                Reserved Payout Balance
              </span>
              <Lock className="w-4 h-4 text-sky-400" />
            </div>
            <p className="mt-2.5 text-2xl font-bold text-sky-300 tabular-nums font-mono">
              {formatPesoAmount(pendingBalance)}
            </p>
          </div>
          <p className="mt-2 text-[11px] text-zinc-500">
            Reserved for approved withdrawal payouts in progress
          </p>
        </div>
      </div>

      {/* Lifetime Totals & KYC Status Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-xl border border-zinc-800 bg-[#141416] px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] text-zinc-400">Total Net Earnings</p>
            <p className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
              {formatPesoAmount(totalEarnings)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] text-zinc-500">Platform Fees</p>
            <p className="text-xs font-mono text-zinc-300 tabular-nums">
              {formatPesoAmount(wallet?.totalCommissionPaid ?? 0)}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-[#141416] px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] text-zinc-400">Total Top-Ups &amp; Promo Spend</p>
            <p className="text-base font-bold text-amber-300 font-mono tabular-nums mt-0.5">
              {formatPesoAmount(wallet?.totalTopUps ?? 0)}
            </p>
          </div>
          <div className="text-right">
            <p className="text-[10px] text-zinc-500">Featured Promos</p>
            <p className="text-xs font-mono text-zinc-300 tabular-nums">
              {formatPesoAmount(wallet?.totalPromoSpent ?? 0)}
            </p>
            <p className="text-[10px] text-zinc-500 mt-1">Free Ship Reserved / Spent</p>
            <p className="text-[11px] font-mono text-amber-300 tabular-nums">
              {formatPesoAmount(wallet?.reservedPromoBalance ?? 0)} /{' '}
              {formatPesoAmount(wallet?.totalPromoShippingSpent ?? 0)}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-[#141416] px-4 py-3 flex items-center justify-between gap-2">
          <div>
            <p className="text-[11px] text-zinc-400">Total Withdrawals Paid</p>
            <p className="text-base font-bold text-white font-mono tabular-nums mt-0.5">
              {formatPesoAmount(totalWithdrawals)}
            </p>
          </div>
          <div className="text-right">
            {isKycVerified ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 font-bold tracking-wide text-[10px]">
                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                <span>✓ FULLY VERIFIED</span>
              </span>
            ) : (
              <div>
                <p className="text-[10px] text-zinc-500">KYC Status</p>
                <p className={`text-[11px] font-semibold ${kycMeta.colorClass}`}>{kycMeta.label}</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated Live Pending COD Balance Callout Banner (when delivered orders await COD confirmation) */}
      {pendingCodSummary.orders.length > 0 && subTab !== 'pending_cod' && (
        <div className="rounded-2xl border border-amber-500/35 bg-amber-950/20 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <Clock className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div className="text-xs space-y-1">
              <p className="font-bold text-amber-200">
                Pending COD Collection: {formatPesoAmount(pendingCodSummary.pendingCodBalance)} (
                {pendingCodSummary.orders.length} delivered order
                {pendingCodSummary.orders.length === 1 ? '' : 's'})
              </p>
              <p className="text-zinc-300">
                These orders are marked Delivered and waiting for the rider to confirm{' '}
                <strong className="text-white">COD Collected</strong>. Once confirmed, their net
                earnings automatically move to your Earning Balance.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setSubTab('pending_cod')}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-zinc-950 text-xs font-bold whitespace-nowrap shrink-0"
          >
            View Pending COD Orders
          </button>
        </div>
      )}

      {/* Sub-Tabs */}
      <div className="flex items-center gap-2 border-b border-zinc-800 pb-3 overflow-x-auto">
        {(
          [
            ['transactions', `Transaction History (${transactions.length})`],
            ['cash_in_history', `Cash-In Requests (${cashInRequests.length})`],
            ['pending_cod', `Pending COD (${pendingCodSummary.orders.length})`],
            ['withdrawals', `Withdrawal History (${withdrawals.length})`],
            ['payout_settings', isKycVerified ? 'Payout Accounts' : 'Payout Accounts & KYC'],
          ] as [WalletSubTab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs font-semibold whitespace-nowrap flex items-center gap-1.5 transition-colors ${
              subTab === key
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-900 text-zinc-300 border border-zinc-800 hover:text-white'
            }`}
          >
            <span>{label}</span>
            {key === 'cash_in_history' && pendingCashInCount > 0 && subTab !== 'cash_in_history' && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono text-[10px] font-bold flex items-center justify-center">
                {pendingCashInCount}
              </span>
            )}
            {key === 'pending_cod' && pendingCodSummary.orders.length > 0 && subTab !== 'pending_cod' && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-zinc-950 font-mono text-[10px] font-bold flex items-center justify-center">
                {pendingCodSummary.orders.length}
              </span>
            )}
            {key === 'withdrawals' && activePendingCount > 0 && (
              <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#991B1B] text-white font-mono text-[10px] font-bold flex items-center justify-center">
                {activePendingCount}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* ==================== 0. PENDING COD BALANCE SECTION ==================== */}
      {subTab === 'pending_cod' && (
        <div className="space-y-4">
          <div className="rounded-2xl border border-amber-500/30 bg-[#141416] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="space-y-1">
              <p className="text-xs font-semibold uppercase tracking-wider text-amber-300">
                Pending COD Balance (Delivered · Awaiting Rider COD Confirmation)
              </p>
              <p className="font-mono text-3xl font-bold text-amber-300 tabular-nums">
                {formatPesoAmount(pendingCodSummary.pendingCodBalance)}
              </p>
              <p className="text-xs text-zinc-400">
                Gross food sales {formatPesoAmount(pendingCodSummary.pendingCodGross)} − Estimated{' '}
                {settings.commissionRatePercent}% commission (
                {formatPesoAmount(pendingCodSummary.pendingCodCommission)}). Moves automatically to
                Available Balance the moment the rider confirms COD Collected.
              </p>
            </div>
            <div className="rounded-xl bg-zinc-950 border border-zinc-800 px-4 py-3 text-right shrink-0">
              <p className="text-[10px] uppercase tracking-wider text-zinc-500 font-semibold">
                Pending COD Orders
              </p>
              <p className="font-mono text-2xl font-bold text-white tabular-nums">
                {pendingCodSummary.orders.length}
              </p>
            </div>
          </div>

          {pendingCodSummary.orders.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-12 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-emerald-500/70 mx-auto" />
              <p className="text-sm font-medium text-zinc-300">No pending COD balances right now.</p>
              <p className="text-xs text-zinc-500">
                When a rider marks an order Delivered before confirming cash collection, its
                expected net seller earnings will appear here until COD collection is confirmed.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-4">Order &amp; Delivered Time</th>
                      <th className="py-3 px-4">Customer &amp; Rider</th>
                      <th className="py-3 px-4 text-right">Food Subtotal</th>
                      <th className="py-3 px-4 text-right">Commission</th>
                      <th className="py-3 px-4 text-right">Expected Net Earnings</th>
                      <th className="py-3 px-4">COD Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {pendingCodSummary.orders.map((entry) => (
                      <tr key={entry.orderId} className="hover:bg-zinc-900/40">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="font-mono font-bold text-amber-300">#{entry.orderNumber}</p>
                          <p className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                            Delivered {formatDateTime(entry.deliveredAtMs)}
                          </p>
                        </td>
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-white">{entry.customerName}</p>
                          <p className="text-[11px] text-zinc-400 mt-0.5">
                            Rider: {entry.riderName}
                          </p>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-zinc-200 tabular-nums whitespace-nowrap">
                          {formatPesoAmount(entry.grossSubtotal)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono text-zinc-400 tabular-nums whitespace-nowrap">
                          −{formatPesoAmount(entry.commissionAmount)} ({entry.commissionRatePercent}%)
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono font-bold text-amber-300 tabular-nums whitespace-nowrap">
                          {formatPesoAmount(entry.expectedNetEarnings)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <p className="text-[11px] font-semibold text-amber-300">
                            Awaiting Rider COD Confirmation
                          </p>
                          <p className="text-[10px] text-zinc-500 mt-0.5">
                            Auto-credits Available Balance on confirmation
                          </p>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 1. TRANSACTION HISTORY ==================== */}
      {subTab === 'transactions' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-zinc-400">
              Immutable financial ledger tracking Earning Balance &amp; Top-Up Balance movements.
            </p>
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(
                [
                  ['all', 'All'],
                  ['order_earnings', 'Earnings'],
                  ['cash_in_credit', 'Cash-In Credits'],
                  ['transfers', 'Earning → Top-Up'],
                  ['featured_menu_fee', 'Featured Menu'],
                  ['commission_deduction', 'Commission'],
                  ['withdrawal_reservation', 'Reserved'],
                  ['withdrawal_payment', 'Paid'],
                  ['withdrawal_refund', 'Refunded'],
                  ['admin_adjustment', 'Adjustments'],
                ] as [TxTypeFilter, string][]
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTxFilter(key)}
                  className={`px-3 py-1.5 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                    txFilter === key
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'bg-zinc-900 text-zinc-400 border border-zinc-800 hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {filteredTransactions.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-12 text-center space-y-2">
              <Receipt className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-medium text-zinc-300">No wallet transactions in this filter.</p>
              <p className="text-xs text-zinc-500">
                Completed order earnings, verified GCash cash-ins, transfers, withdrawals, and
                Featured Menu promotion payments appear here automatically.
              </p>
            </div>
          ) : (
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-zinc-950/60 text-zinc-400 uppercase tracking-wider text-[10px]">
                      <th className="py-3 px-4">Transaction ID / Date</th>
                      <th className="py-3 px-4">Type &amp; Details</th>
                      <th className="py-3 px-4 text-right">Amount</th>
                      <th className="py-3 px-4 text-right">Balance (Prev → New)</th>
                      <th className="py-3 px-4">Status &amp; Source</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80">
                    {filteredTransactions.map((tx) => {
                      const isPositive = tx.amount > 0;
                      const isTopUpBucket = tx.walletBucket === 'topup';
                      const displayId =
                        displayTransactionIdMap.get(tx.transactionId) || 'TXN-000001';
                      return (
                        <tr key={tx.transactionId} className="hover:bg-zinc-900/40">
                          <td className="py-3.5 px-4 align-top whitespace-nowrap">
                            <p className="font-mono text-[11px] font-semibold text-zinc-200 tabular-nums">
                              {displayId}
                            </p>
                            <p className="text-[11px] text-zinc-500 mt-0.5 tabular-nums">
                              {formatDateTime(tx.createdAtMs || tx.createdAt)}
                            </p>
                            <span
                              className={`inline-block mt-1 px-1.5 py-0.5 rounded text-[9px] font-bold uppercase tracking-wider ${
                                isTopUpBucket
                                  ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30'
                                  : 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              }`}
                            >
                              {isTopUpBucket ? 'Top-Up Wallet' : 'Earning Wallet'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 align-top max-w-xs">
                            <p className="font-semibold text-white">
                              {TX_TYPE_LABELS[tx.type] || tx.type}
                              {tx.orderNumber && (
                                <span className="ml-1.5 font-mono text-amber-300">
                                  #{tx.orderNumber}
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] text-zinc-400 mt-0.5 leading-relaxed">
                              {tx.description}
                            </p>
                            {(tx.promoCode || (tx.originalDeliveryFee ?? 0) > 0) && (
                              <p className="text-[10px] font-mono text-amber-300 mt-0.5">
                                {tx.promoCode ? `Promo: ${tx.promoCode}` : ''}
                                {tx.promoCode && (tx.originalDeliveryFee ?? 0) > 0 ? ' · ' : ''}
                                {(tx.originalDeliveryFee ?? 0) > 0
                                  ? `Orig. Delivery Fee: ${formatPesoAmount(tx.originalDeliveryFee || 0)}`
                                  : ''}
                              </p>
                            )}
                            {tx.payoutReference && (
                              <p className="text-[11px] font-mono text-emerald-300 mt-0.5">
                                Ref: {tx.payoutReference}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 align-top text-right whitespace-nowrap">
                            <p
                              className={`font-mono font-bold text-sm tabular-nums ${
                                isPositive ? 'text-emerald-300' : 'text-red-300'
                              }`}
                            >
                              {isPositive ? '+' : ''}
                              {formatPesoAmount(tx.amount)}
                            </p>
                            {tx.commissionDeduction > 0 && tx.type === 'order_earnings' && (
                              <p className="text-[10px] text-zinc-500 tabular-nums mt-0.5">
                                Gross {formatPesoAmount(tx.grossAmount)} · Fee{' '}
                                {formatPesoAmount(tx.commissionDeduction)}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 align-top text-right whitespace-nowrap font-mono tabular-nums text-[11px] text-zinc-300">
                            {formatPesoAmount(tx.previousBalance)} →{' '}
                            <span className="text-white font-semibold">
                              {formatPesoAmount(tx.newBalance)}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 align-top whitespace-nowrap">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-zinc-200">
                              {tx.status}
                            </p>
                            <p className="text-[10px] text-zinc-500 mt-0.5">
                              {SOURCE_LABELS[tx.authorizedSource] || tx.authorizedSource}
                            </p>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 1B. CASH-IN REQUESTS HISTORY ==================== */}
      {subTab === 'cash_in_history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-zinc-400">
              Manual GCash Top-Up submissions require Admin verification before crediting your Top-Up Balance.
            </p>
            <button
              type="button"
              disabled={!canCashIn}
              onClick={() => handleOpenCashInModal('gcash')}
              className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 text-xs font-bold flex items-center gap-1.5"
            >
              <PlusCircle className="w-3.5 h-3.5" />
              <span>New Cash-In Request</span>
            </button>
          </div>

          {cashInRequests.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-12 text-center space-y-2">
              <Smartphone className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-medium text-zinc-300">No Cash-In requests yet.</p>
              <p className="text-xs text-zinc-500">
                Top up your Top-Up Balance via manual GCash deposit to promote Featured Menu dishes.
              </p>
            </div>
          ) : (
            <div className="grid gap-3">
              {cashInRequests.map((req) => {
                const statusMeta = CASHIN_STATUS_META[req.status];
                return (
                  <div
                    key={req.requestId}
                    className="rounded-2xl border border-zinc-800 bg-[#141416] p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="flex items-start gap-3.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => setPreviewProofUrl(req.proofImageUrl)}
                        className="w-16 h-16 rounded-xl overflow-hidden border border-zinc-700 bg-zinc-950 shrink-0 relative group"
                        title="View GCash payment proof"
                      >
                        <FoodImage
                          src={req.proofImageUrl}
                          alt={`Proof ${req.referenceNumber}`}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute inset-0 bg-black/50 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                          <Eye className="w-4 h-4 text-white" />
                        </span>
                      </button>

                      <div className="space-y-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className="font-mono font-bold text-white">
                            {req.referenceNumber}
                          </span>
                          <span
                            className={`px-2 py-0.5 rounded-md border text-[10px] font-bold uppercase tracking-wider ${statusMeta.badgeClass}`}
                          >
                            {statusMeta.label}
                          </span>
                        </div>
                        <p className="text-xs text-zinc-300">
                          GCash Ref:{' '}
                          <span className="font-mono font-semibold text-amber-300">
                            {req.gcashReferenceNumber}
                          </span>{' '}
                          · Payment Date: <span className="text-zinc-200">{req.paymentDate}</span>
                        </p>
                        <p className="text-[11px] text-zinc-500">
                          Submitted {formatDateTime(req.submittedAtMs || req.createdAt)}
                          {req.verifiedAtMs
                            ? ` · Reviewed ${formatDateTime(req.verifiedAtMs)}`
                            : ''}
                        </p>
                        {req.status === 'rejected' && req.rejectionReason && (
                          <p className="text-xs text-red-300 bg-red-950/30 border border-red-500/30 rounded-lg px-2.5 py-1.5 mt-1">
                            Rejection Reason: {req.rejectionReason}
                          </p>
                        )}
                        {req.status === 'approved' && (
                          <p className="text-xs text-emerald-300">
                            Verified by Admin — credited to your Top-Up Balance.
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <div className="sm:text-right">
                        <p className="text-[11px] text-zinc-400">Cash-In Amount</p>
                        <p className="text-xl font-bold font-mono tabular-nums text-amber-300">
                          {formatPesoAmount(req.requestedAmount)}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPreviewProofUrl(req.proofImageUrl)}
                        className="px-3 py-1.5 rounded-lg border border-zinc-700 bg-zinc-900 hover:bg-zinc-800 text-[11px] font-semibold text-zinc-200 flex items-center gap-1"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View Proof</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== 2. WITHDRAWAL HISTORY ==================== */}
      {subTab === 'withdrawals' && (
        <div className="space-y-4">
          {withdrawals.length === 0 ? (
            <div className="rounded-2xl border border-zinc-800 bg-[#141416] p-12 text-center space-y-2">
              <ArrowUpRight className="w-8 h-8 text-zinc-600 mx-auto" />
              <p className="text-sm font-medium text-zinc-300">No withdrawal requests yet.</p>
              <p className="text-xs text-zinc-500">
                When you withdraw your available balance, track its Admin review, payout reference
                number, and status right here.
              </p>
            </div>
          ) : (
            <div className="grid gap-3">
              {withdrawals.map((req) => {
                const statusMeta = WITHDRAWAL_STATUS_META[req.status];
                return (
                  <div
                    key={req.requestId}
                    className="rounded-2xl border border-zinc-800 bg-[#141416] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-mono font-bold text-white">{req.requestId}</span>
                        <span className="text-zinc-600">·</span>
                        <span className={`font-bold uppercase tracking-wider text-[11px] ${statusMeta.colorClass}`}>
                          {statusMeta.label}
                        </span>
                        <span className="text-zinc-600">·</span>
                        <span className="text-zinc-400 tabular-nums">
                          {formatDateTime(req.requestedAtMs || req.createdAt)}
                        </span>
                      </div>
                      <p className="text-xs text-zinc-300">
                        {req.withdrawalMethod === 'gcash' ? 'GCash' : req.bankName || 'Bank Transfer'}{' '}
                        · <span className="font-mono text-zinc-200">{req.accountNumber}</span> ·{' '}
                        {req.accountHolderName}
                      </p>
                      {req.status === 'paid' && req.payoutReference && (
                        <p className="text-xs text-emerald-300 font-mono">
                          Payout Reference: {req.payoutReference}
                          {req.paidAt ? ` · Paid ${formatDateTime(req.paidAt)}` : ''}
                        </p>
                      )}
                      {req.status === 'rejected' && req.rejectionReason && (
                        <p className="text-xs text-red-300">
                          Rejection Reason: {req.rejectionReason}
                        </p>
                      )}
                      {req.status === 'processing' && (
                        <p className="text-xs text-sky-300">
                          Approved by Admin — funds reserved and queued for payout transfer.
                        </p>
                      )}
                    </div>

                    <div className="sm:text-right shrink-0">
                      <p className="text-[11px] text-zinc-400">Requested Amount</p>
                      <p className="text-xl font-bold font-mono tabular-nums text-white">
                        {formatPesoAmount(req.requestedAmount)}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* ==================== 3. PAYOUT ACCOUNTS & CONDITIONAL KYC ==================== */}
      {subTab === 'payout_settings' && (
        <form onSubmit={handleSavePayoutAccount} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Payout Accounts Card */}
          <div
            className={`${
              isKycVerified ? 'lg:col-span-12' : 'lg:col-span-7'
            } rounded-2xl border border-zinc-800 bg-[#141416] p-5 sm:p-6 space-y-5`}
          >
            <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">Registered Payout Accounts</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Protected payout details visible only to you and verified Bailen Food Hub Admins.
                </p>
              </div>
              {isKycVerified && (
                <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 text-xs font-bold tracking-wide shrink-0 self-start">
                  <ShieldCheck className="w-4 h-4 text-emerald-400" />
                  <span>✓ FULLY VERIFIED</span>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="text-xs font-semibold text-zinc-300">Default Payout Method</label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setDefaultMethod('gcash')}
                  className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 ${
                    defaultMethod === 'gcash'
                      ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white'
                  }`}
                >
                  <Smartphone className="w-4 h-4" />
                  <span>GCash</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDefaultMethod('bank_transfer')}
                  className={`min-h-[44px] px-4 py-2.5 rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 ${
                    defaultMethod === 'bank_transfer'
                      ? 'border-amber-400 bg-amber-500/15 text-amber-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-white'
                  }`}
                >
                  <Building2 className="w-4 h-4" />
                  <span>Bank Transfer</span>
                </button>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
              <p className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                GCash Account Details
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">GCash Mobile Number</label>
                  <input
                    type="text"
                    value={gcashNumber}
                    onChange={(e) => setGcashNumber(e.target.value)}
                    placeholder="09XX XXX XXXX"
                    maxLength={24}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">GCash Account Name</label>
                  <input
                    type="text"
                    value={gcashAccountName}
                    onChange={(e) => setGcashAccountName(e.target.value)}
                    placeholder="Registered full name"
                    maxLength={100}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
              <p className="text-xs font-bold text-zinc-200 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-amber-400" />
                Bank Account Details
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[11px] text-zinc-400 mb-1">Bank Name</label>
                  <input
                    type="text"
                    value={bankName}
                    onChange={(e) => setBankName(e.target.value)}
                    placeholder="e.g., BDO, BPI, LandBank, UnionBank, Metrobank"
                    maxLength={80}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Account Number</label>
                  <input
                    type="text"
                    value={bankAccountNumber}
                    onChange={(e) => setBankAccountNumber(e.target.value)}
                    placeholder="Account number"
                    maxLength={40}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-amber-500 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">Account Holder Name</label>
                  <input
                    type="text"
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                    placeholder="Registered bank account name"
                    maxLength={100}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            </div>

            {isKycVerified && (
              <div className="flex justify-end pt-1">
                <button
                  type="submit"
                  disabled={savingPayout}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-60 text-xs font-bold text-white flex items-center justify-center gap-2"
                >
                  {savingPayout ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CreditCard className="w-4 h-4" />
                  )}
                  <span>{savingPayout ? 'Saving...' : 'Save Payout Account'}</span>
                </button>
              </div>
            )}
          </div>

          {/* KYC Identity Verification Card — Shown ONLY when Seller KYC is NOT VERIFIED */}
          {!isKycVerified && (
            <div className="lg:col-span-5 rounded-2xl border border-zinc-800 bg-[#141416] p-5 sm:p-6 space-y-4 flex flex-col justify-between">
              <div className="space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-amber-400" />
                      <span>KYC Verification</span>
                    </h3>
                    <p className="text-xs text-zinc-400 mt-0.5">
                      Upload a valid government-issued ID for Admin payout verification.
                    </p>
                  </div>
                </div>

                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 px-3.5 py-3 text-xs space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="text-zinc-400">Verification Status</span>
                    <span className={`font-bold ${kycMeta.colorClass}`}>{kycMeta.label}</span>
                  </div>
                  {payoutAccount?.kycStatus === 'rejected' && payoutAccount.kycRejectionReason && (
                    <p className="text-red-300 text-[11px] pt-1">
                      Admin Note: {payoutAccount.kycRejectionReason}
                    </p>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] text-zinc-400 mb-1">ID Document Type</label>
                  <select
                    value={kycDocumentType}
                    onChange={(e) => setKycDocumentType(e.target.value)}
                    className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-white focus:outline-none focus:border-amber-500"
                  >
                    {KYC_ID_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-2">
                  <label className="block text-[11px] text-zinc-400">Valid ID Photo</label>
                  {kycDocumentUrl && (
                    <div className="rounded-xl overflow-hidden border border-zinc-800 bg-zinc-950 h-40">
                      <FoodImage
                        src={kycDocumentUrl}
                        alt="KYC verification ID"
                        className="w-full h-full object-contain"
                      />
                    </div>
                  )}
                  <label className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-dashed border-zinc-700 hover:border-amber-400/70 bg-zinc-950 text-xs font-semibold text-zinc-300 flex items-center justify-center gap-2 cursor-pointer">
                    {uploadingKyc ? (
                      <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                    ) : (
                      <Upload className="w-4 h-4 text-amber-400" />
                    )}
                    <span>
                      {uploadingKyc
                        ? 'Uploading ID...'
                        : kycDocumentUrl
                        ? 'Replace ID Photo'
                        : 'Upload Government ID Photo'}
                    </span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="hidden"
                      onChange={(e) => void handleUploadKycDoc(e)}
                      disabled={uploadingKyc}
                    />
                  </label>
                </div>
              </div>

              <button
                type="submit"
                disabled={savingPayout || uploadingKyc}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-60 text-xs font-bold text-white flex items-center justify-center gap-2"
              >
                {savingPayout ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FileCheck2 className="w-4 h-4" />
                )}
                <span>{savingPayout ? 'Saving...' : 'Save Payout Account & KYC Details'}</span>
              </button>
            </div>
          )}
        </form>
      )}

      {/* ==================== WITHDRAW FUNDS MODAL ==================== */}
      {withdrawModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-[#141416] p-5 sm:p-6 space-y-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-serif text-lg font-bold text-white">Withdraw Funds</h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Submitted requests are verified and released by Bailen Food Hub Admin.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setWithdrawModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-zinc-400">Available Wallet Balance</span>
                <span className="font-mono font-bold text-emerald-300 tabular-nums">
                  {formatPesoAmount(availableBalance)}
                </span>
              </div>
              {unreservedPendingSum > 0 && (
                <div className="flex justify-between">
                  <span className="text-zinc-400">Existing Pending Requests</span>
                  <span className="font-mono text-amber-300 tabular-nums">
                    -{formatPesoAmount(unreservedPendingSum)}
                  </span>
                </div>
              )}
              <div className="flex justify-between border-t border-zinc-800 pt-1.5">
                <span className="text-zinc-300 font-semibold">Withdrawable Now</span>
                <span className="font-mono font-bold text-white tabular-nums">
                  {formatPesoAmount(withdrawableNow)}
                </span>
              </div>
              <p className="text-[11px] text-zinc-500 pt-1 tabular-nums">
                Admin Limits: Min {formatPesoAmount(settings.minWithdrawalAmount)} · Max{' '}
                {formatPesoAmount(settings.maxWithdrawalAmount)}
              </p>
            </div>

            {isKycVerified ? (
              <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/25 p-3 text-xs text-emerald-200 flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                <span>{kycStatusMessage}</span>
              </div>
            ) : (
              <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3 text-xs text-amber-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{kycStatusMessage}</span>
              </div>
            )}

            <form onSubmit={handleSubmitWithdrawal} className="space-y-4">
              <div className="space-y-2">
                <label className="text-xs font-semibold text-zinc-300">Payout Destination</label>
                <div className="grid grid-cols-1 gap-2">
                  {hasGcashConfigured && (
                    <button
                      type="button"
                      onClick={() => setWithdrawMethod('gcash')}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        withdrawMethod === 'gcash'
                          ? 'border-amber-400 bg-amber-500/10'
                          : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                      }`}
                    >
                      <p className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Smartphone className="w-3.5 h-3.5 text-amber-400" />
                        GCash · <span className="font-mono">{payoutAccount?.gcashNumber}</span>
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {payoutAccount?.gcashAccountName}
                      </p>
                    </button>
                  )}
                  {hasBankConfigured && (
                    <button
                      type="button"
                      onClick={() => setWithdrawMethod('bank_transfer')}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        withdrawMethod === 'bank_transfer'
                          ? 'border-amber-400 bg-amber-500/10'
                          : 'border-zinc-800 bg-zinc-950 hover:border-zinc-700'
                      }`}
                    >
                      <p className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Building2 className="w-3.5 h-3.5 text-amber-400" />
                        {payoutAccount?.bankName} ·{' '}
                        <span className="font-mono">{payoutAccount?.bankAccountNumber}</span>
                      </p>
                      <p className="text-[11px] text-zinc-400 mt-0.5">
                        {payoutAccount?.bankAccountName}
                      </p>
                    </button>
                  )}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs font-semibold text-zinc-300">
                    Withdrawal Amount (PHP)
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setWithdrawAmount(
                        String(Math.min(withdrawableNow, settings.maxWithdrawalAmount))
                      )
                    }
                    className="text-[11px] font-bold text-amber-400 hover:text-amber-300"
                  >
                    Use Max
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min={settings.minWithdrawalAmount}
                  max={Math.min(withdrawableNow, settings.maxWithdrawalAmount)}
                  required
                  value={withdrawAmount}
                  onChange={(e) => setWithdrawAmount(e.target.value)}
                  placeholder={`Min ${settings.minWithdrawalAmount}`}
                  className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm font-mono font-bold text-white focus:outline-none focus:border-amber-500 tabular-nums"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setWithdrawModalOpen(false)}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingWithdraw || !isKycVerified}
                  className="min-h-[44px] px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-50 text-xs font-bold text-white flex items-center gap-1.5"
                >
                  {submittingWithdraw && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Submit Withdrawal Request</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* ==================== CASH IN / TOP-UP MODAL ==================== */}
      {cashInModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl border border-zinc-800 bg-[#141416] p-5 sm:p-6 space-y-5 shadow-2xl my-auto max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="font-serif text-lg font-bold text-white flex items-center gap-2">
                  <PlusCircle className="w-5 h-5 text-amber-400" />
                  <span>Cash In to Top-Up Balance</span>
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Top-Up Balance is non-withdrawable and used strictly for Featured Menu promotions.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCashInModalOpen(false)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Option Switcher: Manual GCash vs Transfer from Earning Balance */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-zinc-950 border border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setCashInMode('gcash');
                  setTransferConfirmStep(false);
                  setCashInModalError(null);
                }}
                className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  cashInMode === 'gcash'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>Manual GCash</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCashInMode('earning_transfer');
                  setTransferConfirmStep(false);
                  setCashInModalError(null);
                }}
                className={`py-2.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                  cashInMode === 'earning_transfer'
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-white'
                }`}
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>From Earning Balance</span>
              </button>
            </div>

            {/* OPTION 1: MANUAL GCASH CASH IN */}
            {cashInMode === 'gcash' && (
              <div className="space-y-4">
                {!gcashSettings.enabled ? (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-4 text-xs text-amber-200 flex items-start gap-2.5">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div>
                      <p className="font-bold">Manual GCash Cash-In Temporarily Paused</p>
                      <p className="text-amber-200/80 mt-1">
                        Admin has temporarily paused manual GCash top-ups. You can still transfer
                        available funds from your Earning Balance.
                      </p>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSubmitManualCashIn} className="space-y-4">
                    {/* Official Bailen Food Hub GCash Receiving Details */}
                    <div className="rounded-xl border border-sky-500/35 bg-sky-950/20 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-sky-300">
                          Official Bailen Food Hub GCash Account
                        </span>
                        <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-zinc-900 border border-zinc-700 text-amber-300">
                          {cashInRefNumber}
                        </span>
                      </div>

                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-sm font-bold text-white">
                            {gcashSettings.gcashAccountName}
                          </p>
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-base font-bold text-sky-300 tracking-wide">
                              {gcashSettings.gcashNumber}
                            </span>
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopyText(gcashSettings.gcashNumber, 'GCash number')
                              }
                              className="px-2 py-1 rounded-md bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[10px] font-semibold text-zinc-200 flex items-center gap-1"
                            >
                              <Copy className="w-3 h-3" />
                              <span>Copy</span>
                            </button>
                          </div>
                        </div>
                        {gcashSettings.gcashQrImageUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewProofUrl(gcashSettings.gcashQrImageUrl)}
                            className="w-20 h-20 rounded-xl overflow-hidden border border-sky-400/40 bg-white shrink-0"
                            title="Tap to enlarge GCash QR"
                          >
                            <FoodImage
                              src={gcashSettings.gcashQrImageUrl}
                              alt="Official GCash QR Code"
                              className="w-full h-full object-contain"
                            />
                          </button>
                        )}
                      </div>

                      {gcashSettings.paymentInstructions && (
                        <p className="text-[11px] text-zinc-300 leading-relaxed border-t border-sky-500/20 pt-2">
                          {gcashSettings.paymentInstructions}
                        </p>
                      )}
                    </div>

                    {/* Amount Input + Presets */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-zinc-200">
                          Top-Up Amount (PHP)
                        </label>
                        <span className="text-[11px] text-zinc-500 tabular-nums">
                          Limits: {formatPesoAmount(gcashSettings.minCashInAmount)} –{' '}
                          {formatPesoAmount(gcashSettings.maxCashInAmount)}
                        </span>
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min={gcashSettings.minCashInAmount}
                        max={gcashSettings.maxCashInAmount}
                        required
                        value={cashInAmount}
                        onChange={(e) => {
                          setCashInAmount(e.target.value);
                          setCashInModalError(null);
                        }}
                        placeholder={`Enter amount (min ₱${gcashSettings.minCashInAmount})`}
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm font-mono font-bold text-white focus:outline-none focus:border-amber-500 tabular-nums"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[100, 250, 500, 1000]
                          .filter(
                            (v) =>
                              v >= gcashSettings.minCashInAmount &&
                              v <= gcashSettings.maxCashInAmount
                          )
                          .map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setCashInAmount(String(preset));
                                setCashInModalError(null);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-mono font-semibold text-amber-300"
                            >
                              +₱{preset.toLocaleString()}
                            </button>
                          ))}
                      </div>
                    </div>

                    {/* GCash Reference Number & Payment Date */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-zinc-200 mb-1">
                          GCash Reference Number
                        </label>
                        <input
                          type="text"
                          required
                          minLength={4}
                          maxLength={80}
                          value={gcashPaymentRef}
                          onChange={(e) => {
                            setGcashPaymentRef(e.target.value);
                            setCashInModalError(null);
                          }}
                          placeholder="e.g., 9012 3456 7890"
                          className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-xs font-mono text-white focus:outline-none focus:border-amber-500"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-zinc-200 mb-1">
                          Payment Date
                        </label>
                        <input
                          type="date"
                          required
                          value={gcashPaymentDate}
                          onChange={(e) => {
                            setGcashPaymentDate(e.target.value);
                            setCashInModalError(null);
                          }}
                          className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white focus:outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>

                    {/* Upload Payment Receipt Screenshot */}
                    <div className="space-y-2">
                      <label className="block text-xs font-semibold text-zinc-200">
                        Upload GCash Payment Receipt Screenshot
                      </label>
                      {proofImageUrl && (
                        <div className="rounded-xl overflow-hidden border border-zinc-700 bg-zinc-950 h-44 relative">
                          <FoodImage
                            src={proofImageUrl}
                            alt="Uploaded GCash Receipt"
                            className="w-full h-full object-contain"
                          />
                        </div>
                      )}
                      {cashInProofUploadedNote && proofImageUrl && (
                        <p className="text-[11px] text-emerald-300 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                          <span>{cashInProofUploadedNote}</span>
                        </p>
                      )}
                      <label className="min-h-[44px] w-full px-4 py-2.5 rounded-xl border border-dashed border-zinc-700 hover:border-amber-400/70 bg-zinc-950 text-xs font-semibold text-zinc-200 flex items-center justify-center gap-2 cursor-pointer">
                        {uploadingProof ? (
                          <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                        ) : (
                          <Upload className="w-4 h-4 text-amber-400" />
                        )}
                        <span>
                          {uploadingProof
                            ? 'Uploading receipt screenshot...'
                            : proofImageUrl
                              ? 'Replace Receipt Screenshot'
                              : 'Upload GCash Receipt Screenshot (JPG / PNG / WEBP)'}
                        </span>
                        <input
                          type="file"
                          accept="image/*"
                          className="hidden"
                          onChange={(e) => void handleUploadCashInProof(e)}
                          disabled={uploadingProof}
                        />
                      </label>
                    </div>

                    {cashInModalError && (
                      <div className="rounded-xl border border-red-500/45 bg-red-950/45 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <span>{cashInModalError}</span>
                      </div>
                    )}

                    <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-3 text-[11px] text-zinc-400 flex items-start gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>
                        Your Top-Up Balance is credited only after a verified Bailen Food Hub Admin
                        reviews your GCash receipt and approves the request.
                      </span>
                    </div>

                    <div className="flex items-center justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setCashInModalOpen(false)}
                        className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={submittingCashIn || uploadingProof}
                        className="min-h-[44px] px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-xs font-bold text-zinc-950 flex items-center gap-1.5"
                      >
                        {submittingCashIn && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Submit Payment Proof</span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}

            {/* OPTION 2: TRANSFER FROM EARNING BALANCE -> TOP-UP BALANCE */}
            {cashInMode === 'earning_transfer' && (
              <div className="space-y-4">
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/70 p-4 space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span className="text-zinc-400">Earning Balance (Transferable Now)</span>
                    <span className="font-mono font-bold text-emerald-300 tabular-nums">
                      {formatPesoAmount(withdrawableNow)}
                    </span>
                  </div>
                  {unreservedPendingSum > 0 && (
                    <div className="flex justify-between text-[11px]">
                      <span className="text-zinc-500">Excluded Pending Withdrawal Requests</span>
                      <span className="font-mono text-amber-300 tabular-nums">
                        −{formatPesoAmount(unreservedPendingSum)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between border-t border-zinc-800 pt-2">
                    <span className="text-zinc-400">Current Top-Up Balance</span>
                    <span className="font-mono font-bold text-amber-300 tabular-nums">
                      {formatPesoAmount(topUpBalance)}
                    </span>
                  </div>
                </div>

                {withdrawableNow <= 0 ? (
                  <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-4 text-xs text-amber-200 space-y-2">
                    <p className="font-bold">No Transferable Earning Balance Available</p>
                    <p className="text-zinc-300">
                      Complete COD orders to earn funds, or use the{' '}
                      <strong className="text-amber-300">Manual GCash</strong> tab to top up your
                      Top-Up Balance now.
                    </p>
                  </div>
                ) : !transferConfirmStep ? (
                  <div className="space-y-4">
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <label className="text-xs font-semibold text-zinc-200">
                          Amount to Transfer (PHP)
                        </label>
                        <button
                          type="button"
                          onClick={() => {
                            setTransferAmount(String(withdrawableNow));
                            setCashInModalError(null);
                          }}
                          className="text-[11px] font-bold text-emerald-400 hover:underline"
                        >
                          Use Full ({formatPesoAmount(withdrawableNow)})
                        </button>
                      </div>
                      <input
                        type="number"
                        step="0.01"
                        min={1}
                        max={withdrawableNow}
                        value={transferAmount}
                        onChange={(e) => {
                          setTransferAmount(e.target.value);
                          setCashInModalError(null);
                        }}
                        placeholder="Enter amount to transfer"
                        className="w-full min-h-[44px] px-3.5 py-2 rounded-xl bg-zinc-950 border border-zinc-700 text-sm font-mono font-bold text-white focus:outline-none focus:border-emerald-500 tabular-nums"
                      />
                      <div className="flex flex-wrap gap-1.5">
                        {[50, 100, 250, 500]
                          .filter((v) => v <= withdrawableNow)
                          .map((preset) => (
                            <button
                              key={preset}
                              type="button"
                              onClick={() => {
                                setTransferAmount(String(preset));
                                setCashInModalError(null);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-[11px] font-mono font-semibold text-emerald-300"
                            >
                              ₱{preset.toLocaleString()}
                            </button>
                          ))}
                      </div>
                    </div>

                    {numericTransferAmount > withdrawableNow && (
                      <p className="text-xs text-red-400">
                        Amount exceeds your transferable Earning Balance (
                        {formatPesoAmount(withdrawableNow)}).
                      </p>
                    )}

                    {cashInModalError && (
                      <div className="rounded-xl border border-red-500/45 bg-red-950/45 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <span>{cashInModalError}</span>
                      </div>
                    )}

                    <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3 text-[11px] text-amber-200">
                      Note: Funds transferred into your Top-Up Balance are{' '}
                      <strong>non-withdrawable</strong> and can only be used for Featured Menu
                      promotions.
                    </div>

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setCashInModalOpen(false)}
                        className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleReviewEarningTransfer}
                        className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-xs font-bold text-zinc-950 flex items-center gap-1.5"
                      >
                        <ArrowRightLeft className="w-3.5 h-3.5" />
                        <span>Review Transfer</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  /* Explicit Confirmation Step */
                  <div className="space-y-4">
                    <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-4 space-y-2.5 text-xs">
                      <p className="font-bold text-emerald-300 uppercase tracking-wider text-[11px]">
                        Confirm Balance Transfer
                      </p>
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Transfer Amount</span>
                        <span className="font-mono font-bold text-white text-sm">
                          {formatPesoAmount(numericTransferAmount)}
                        </span>
                      </div>
                      <div className="flex justify-between border-t border-zinc-800 pt-2">
                        <span className="text-zinc-400">Earning Balance</span>
                        <span className="font-mono text-zinc-200 tabular-nums">
                          {formatPesoAmount(availableBalance)} →{' '}
                          <strong className="text-emerald-300">
                            {formatPesoAmount(roundPeso(availableBalance - numericTransferAmount))}
                          </strong>
                        </span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-400">Top-Up Balance</span>
                        <span className="font-mono text-zinc-200 tabular-nums">
                          {formatPesoAmount(topUpBalance)} →{' '}
                          <strong className="text-amber-300">
                            {formatPesoAmount(roundPeso(topUpBalance + numericTransferAmount))}
                          </strong>
                        </span>
                      </div>
                      <p className="text-[11px] text-amber-200/90 pt-1">
                        This transfer deducts immediately from Earning Balance, credits Top-Up
                        Balance, and cannot be withdrawn back to cash.
                      </p>
                    </div>

                    {cashInModalError && (
                      <div className="rounded-xl border border-red-500/45 bg-red-950/45 px-3.5 py-2.5 text-xs text-red-200 flex items-start gap-2">
                        <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                        <span>{cashInModalError}</span>
                      </div>
                    )}

                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        disabled={submittingTransfer}
                        onClick={() => {
                          setTransferConfirmStep(false);
                          setCashInModalError(null);
                        }}
                        className="min-h-[44px] px-4 py-2 rounded-xl border border-zinc-700 text-xs font-semibold text-zinc-300 hover:text-white"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        disabled={submittingTransfer}
                        onClick={() => void handleConfirmEarningTransfer()}
                        className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-xs font-bold text-zinc-950 flex items-center gap-1.5"
                      >
                        {submittingTransfer && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>Confirm &amp; Transfer Now</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== PROOF / QR LIGHTBOX ==================== */}
      {previewProofUrl && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPreviewProofUrl(null)}
        >
          <div
            className="relative max-w-2xl w-full rounded-2xl border border-zinc-700 bg-zinc-950 p-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setPreviewProofUrl(null)}
              className="absolute top-3 right-3 z-10 p-2 rounded-xl bg-zinc-900/90 text-zinc-200 hover:text-white border border-zinc-700"
            >
              <X className="w-4 h-4" />
            </button>
            <div className="max-h-[80vh] overflow-auto rounded-xl">
              <FoodImage
                src={previewProofUrl}
                alt="Payment Proof Preview"
                className="w-full h-auto max-h-[78vh] object-contain mx-auto"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
