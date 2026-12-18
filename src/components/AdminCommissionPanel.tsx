import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  History,
  Info,
  Loader2,
  Percent,
  Power,
  RotateCcw,
  Save,
  Search,
  Store,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  DEFAULT_WALLET_SETTINGS,
  adminReverseOrderCommission,
  adminSaveSellerCommissionConfig,
  adminUpdateDefaultCommissionRate,
  computeOrderSellerAllocations,
  computePlatformPendingCodMap,
  formatPesoAmount,
  getWalletTimestampMs,
  makeSafeWalletId,
  resolveSellerEffectiveCommissionRate,
  roundPeso,
  subscribeToAllCommissionTransactionsAdmin,
  subscribeToAllSellerCommissionConfigsAdmin,
  subscribeToAllWalletTransactionsAdmin,
  subscribeToWalletSettings,
} from '../lib/sellerWallet';
import { subscribeToAllStoresAdmin } from '../lib/marketplace';
import { useAuth } from '../context/AuthContext';
import { formatDateTime } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  FLAGSHIP_STORE_ID,
  type CommissionTransaction,
  type CommissionTransactionStatus,
  type MarketplaceStore,
  type Order,
  type SellerCommissionConfig,
  type WalletSettings,
  type WalletTransaction,
} from '../types';

type CommissionSubTab = 'settings' | 'breakdown' | 'history';

interface AdminCommissionPanelProps {
  adminUid: string;
  orders: Order[];
  onNotify: (text: string, tone?: 'success' | 'error') => void;
}

interface UnifiedCommissionRow {
  rowKey: string;
  commissionId: string;
  orderId: string;
  orderNumber: string;
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  entryType: 'deduction' | 'reversal' | 'pending';
  grossFoodSubtotal: number;
  deliveryFeeExcluded: number;
  commissionRatePercent: number;
  commissionAmount: number;
  sellerNetEarnings: number;
  status: CommissionTransactionStatus;
  reason: string;
  createdAtMs: number;
  isAlreadyReversed: boolean;
  isOrderCancelled: boolean;
}

interface SellerBreakdownRow {
  sellerUid: string;
  storeId: string;
  storeName: string;
  sellerName: string;
  approvalStatus: MarketplaceStore['approvalStatus'];
  isActive: boolean;
  commissionEnabled: boolean;
  useDefaultRate: boolean;
  effectiveRatePercent: number;
  rateLabel: string;
  completedOrderCount: number;
  pendingOrderCount: number;
  totalSales: number;
  paidCommission: number;
  reversedCommission: number;
  netCommission: number;
  pendingCommission: number;
  sellerNetEarnings: number;
}

function escapeCsvCell(value: unknown): string {
  const raw = String(value ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}

function formatCommissionDate(ms: number): string {
  if (!ms) return 'Just now';
  return formatDateTime(new Date(ms).toISOString());
}

function formatCleanCommissionCode(index: number): string {
  return `COM-${String(index).padStart(6, '0')}`;
}

export function AdminCommissionPanel({
  adminUid,
  orders,
  onNotify,
}: AdminCommissionPanelProps) {
  const { isPreLaunchMode } = useAuth();
  const [subTab, setSubTab] = useState<CommissionSubTab>('settings');
  const [settings, setSettings] = useState<WalletSettings>(DEFAULT_WALLET_SETTINGS);
  const [stores, setStores] = useState<MarketplaceStore[]>([]);
  const [sellerConfigs, setSellerConfigs] = useState<SellerCommissionConfig[]>([]);
  const [commissionTxs, setCommissionTxs] = useState<CommissionTransaction[]>([]);
  const [walletTxs, setWalletTxs] = useState<WalletTransaction[]>([]);
  const [loading, setLoading] = useState(true);

  // Global Default Rate Form
  const [defaultRateInput, setDefaultRateInput] = useState(
    String(DEFAULT_WALLET_SETTINGS.commissionRatePercent)
  );
  const [savingDefault, setSavingDefault] = useState(false);

  // Per-Seller Table Search & Filter
  const [sellerSearch, setSellerSearch] = useState('');
  const [rateFilter, setRateFilter] = useState<'all' | 'default' | 'custom' | 'disabled'>('all');
  const [busySellerUid, setBusySellerUid] = useState<string | null>(null);

  // Edit Seller Commission Modal
  const [editStore, setEditStore] = useState<MarketplaceStore | null>(null);
  const [modalEnabled, setModalEnabled] = useState(true);
  const [modalUseDefault, setModalUseDefault] = useState(true);
  const [modalCustomRate, setModalCustomRate] = useState('10');
  const [modalNotes, setModalNotes] = useState('');
  const [savingModal, setSavingModal] = useState(false);

  // Breakdown Search
  const [breakdownSearch, setBreakdownSearch] = useState('');

  // History Filters
  const [historySearch, setHistorySearch] = useState('');
  const [historySellerUid, setHistorySellerUid] = useState('all');
  const [historyStatus, setHistoryStatus] = useState<'all' | CommissionTransactionStatus>('all');
  const [historyDateFrom, setHistoryDateFrom] = useState('');
  const [historyDateTo, setHistoryDateTo] = useState('');

  // Reverse Commission Modal
  const [reverseTarget, setReverseTarget] = useState<UnifiedCommissionRow | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [reversing, setReversing] = useState(false);

  useEffect(() => {
    let mounted = true;
    const unsubs = [
      subscribeToWalletSettings((cfg) => {
        if (!mounted) return;
        setSettings(cfg);
        setDefaultRateInput(String(cfg.commissionRatePercent));
      }),
      subscribeToAllStoresAdmin((list) => {
        if (!mounted) return;
        setStores(list);
        setLoading(false);
      }),
      subscribeToAllSellerCommissionConfigsAdmin((list) => {
        if (mounted) setSellerConfigs(list);
      }),
      subscribeToAllCommissionTransactionsAdmin((list) => {
        if (mounted) setCommissionTxs(list);
      }),
      subscribeToAllWalletTransactionsAdmin((list) => {
        if (mounted) setWalletTxs(list);
      }),
    ];
    return () => {
      mounted = false;
      for (const unsub of unsubs) unsub();
    };
  }, []);

  const configBySeller = useMemo(() => {
    const map = new Map<string, SellerCommissionConfig>();
    for (const cfg of sellerConfigs) map.set(cfg.sellerUid, cfg);
    return map;
  }, [sellerConfigs]);

  const orderById = useMemo(() => {
    const map = new Map<string, Order>();
    for (const o of orders) map.set(o.id, o);
    return map;
  }, [orders]);

  // All approved partner stores (excluding Buhkari House flagship)
  const approvedPartnerStores = useMemo(() => {
    return stores
      .filter(
        (s) =>
          s.storeId !== FLAGSHIP_STORE_ID &&
          Boolean(s.ownerUid) &&
          s.approvalStatus === 'APPROVED'
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [stores]);

  const storeBySellerUid = useMemo(() => {
    const map = new Map<string, MarketplaceStore>();
    for (const s of stores) {
      if (s.ownerUid && s.storeId !== FLAGSHIP_STORE_ID) {
        map.set(s.ownerUid, s);
      }
    }
    return map;
  }, [stores]);

  // Live Pending COD & Pending Commission map using each seller's effective rate
  const platformPending = useMemo(
    () => computePlatformPendingCodMap(orders, settings.commissionRatePercent, configBySeller),
    [orders, settings.commissionRatePercent, configBySeller]
  );

  // Merge `commissionTransactions` with historical `walletTransactions` (deduplicated by commissionId)
  // AND delivered-uncollected orders (Pending Commissions) into a unified chronological ledger
  const unifiedRows = useMemo<UnifiedCommissionRow[]>(() => {
    const ledgerById = new Map<string, UnifiedCommissionRow>();
    const reversedOrderSellerKeys = new Set<string>();

    // 1. Primary commissionTransactions ledger
    for (const c of commissionTxs) {
      const orderObj = orderById.get(c.orderId);
      if (c.entryType === 'reversal' || c.status === 'reversed') {
        reversedOrderSellerKeys.add(`${c.orderId}__${c.sellerUid}`);
      }
      ledgerById.set(c.commissionId, {
        rowKey: c.commissionId,
        commissionId: c.commissionId,
        orderId: c.orderId,
        orderNumber: c.orderNumber || orderObj?.orderNumber || c.orderId,
        sellerUid: c.sellerUid,
        storeId: c.storeId,
        storeName: c.storeName || storeBySellerUid.get(c.sellerUid)?.name || 'Partner Store',
        sellerName: c.sellerName || storeBySellerUid.get(c.sellerUid)?.ownerName || 'Partner Seller',
        entryType: c.entryType,
        grossFoodSubtotal: c.grossFoodSubtotal,
        deliveryFeeExcluded: c.deliveryFeeExcluded,
        commissionRatePercent: c.commissionRatePercent,
        commissionAmount: c.commissionAmount,
        sellerNetEarnings: c.sellerNetEarnings,
        status: c.status,
        reason: c.reason,
        createdAtMs: c.createdAtMs || getWalletTimestampMs(c.createdAt),
        isAlreadyReversed: false,
        isOrderCancelled: orderObj?.status === 'cancelled',
      });
    }

    // 2. Backfill historical commission_deduction / commission_refund walletTransactions not yet in commissionTransactions
    for (const w of walletTxs) {
      if (w.type !== 'commission_deduction' && w.type !== 'commission_refund') continue;
      if (ledgerById.has(w.transactionId)) continue;

      const orderObj = orderById.get(w.orderId);
      const store = storeBySellerUid.get(w.sellerUid);
      const isReversal = w.type === 'commission_refund' || w.status === 'reversed';
      if (isReversal && w.orderId) {
        reversedOrderSellerKeys.add(`${w.orderId}__${w.sellerUid}`);
      }

      const absComm = roundPeso(Math.abs(w.commissionDeduction || w.amount || 0));
      const grossFood = roundPeso(Number(w.grossAmount || orderObj?.subtotal || 0));
      const ratePct =
        grossFood > 0 ? roundPeso(Math.min(50, (absComm / grossFood) * 100)) : 0;
      const sellerNet = roundPeso(Math.max(0, grossFood - absComm));

      ledgerById.set(w.transactionId, {
        rowKey: w.transactionId,
        commissionId: w.transactionId,
        orderId: w.orderId,
        orderNumber: w.orderNumber || orderObj?.orderNumber || w.orderId || 'Order',
        sellerUid: w.sellerUid,
        storeId: w.storeId,
        storeName: w.storeName || store?.name || 'Partner Store',
        sellerName: store?.ownerName || 'Partner Seller',
        entryType: isReversal ? 'reversal' : 'deduction',
        grossFoodSubtotal: grossFood,
        deliveryFeeExcluded: Math.max(0, roundPeso(Number(orderObj?.deliveryFee || 0))),
        commissionRatePercent: ratePct,
        commissionAmount: isReversal ? -absComm : absComm,
        sellerNetEarnings: sellerNet,
        status: isReversal ? 'reversed' : 'paid',
        reason: w.description || 'Platform commission on order food subtotal',
        createdAtMs: w.createdAtMs || getWalletTimestampMs(w.createdAt),
        isAlreadyReversed: false,
        isOrderCancelled: orderObj?.status === 'cancelled',
      });
    }

    // Mark original deductions that have an associated reversal record
    for (const row of ledgerById.values()) {
      if (row.entryType === 'deduction') {
        const key = `${row.orderId}__${row.sellerUid}`;
        if (reversedOrderSellerKeys.has(key)) {
          row.isAlreadyReversed = true;
        }
      }
    }

    // 3. Pending commission entries from Delivered orders awaiting Rider COD collection confirmation
    const pendingRows: UnifiedCommissionRow[] = [];
    for (const order of orders) {
      if (order.status !== 'delivered' || order.paymentStatus === 'collected') continue;
      const allocs = computeOrderSellerAllocations(
        order,
        settings.commissionRatePercent,
        undefined,
        configBySeller
      );
      for (const alloc of allocs) {
        if (alloc.commissionAmount <= 0) continue;
        const commKey = makeSafeWalletId('comm', `${order.id}_${alloc.sellerUid}`);
        if (ledgerById.has(commKey)) continue;
        const store = storeBySellerUid.get(alloc.sellerUid);
        pendingRows.push({
          rowKey: `pending_${order.id}_${alloc.sellerUid}`,
          commissionId: `pending_${order.id}_${alloc.sellerUid}`,
          orderId: order.id,
          orderNumber: order.orderNumber || order.id,
          sellerUid: alloc.sellerUid,
          storeId: alloc.storeId,
          storeName: alloc.storeName || store?.name || 'Partner Store',
          sellerName: store?.ownerName || 'Partner Seller',
          entryType: 'pending',
          grossFoodSubtotal: alloc.grossSubtotal,
          deliveryFeeExcluded: Math.max(0, roundPeso(Number(order.deliveryFee || 0))),
          commissionRatePercent: alloc.commissionRatePercent,
          commissionAmount: alloc.commissionAmount,
          sellerNetEarnings: alloc.netEarnings,
          status: 'pending',
          reason: `Delivered order awaiting Rider COD collection confirmation (${alloc.commissionRatePercent}% rate).`,
          createdAtMs:
            getWalletTimestampMs(order.deliveredAt) || getWalletTimestampMs(order.updatedAt),
          isAlreadyReversed: false,
          isOrderCancelled: false,
        });
      }
    }

    return [...Array.from(ledgerById.values()), ...pendingRows].sort(
      (a, b) => b.createdAtMs - a.createdAtMs
    );
  }, [commissionTxs, walletTxs, orders, orderById, storeBySellerUid, settings.commissionRatePercent, configBySeller]);

  // Clean sequential display IDs (COM-000001 oldest -> newest)
  const displayCodeByRowKey = useMemo(() => {
    const chrono = [...unifiedRows].sort((a, b) => a.createdAtMs - b.createdAtMs);
    const map = new Map<string, string>();
    chrono.forEach((row, idx) => {
      map.set(row.rowKey, formatCleanCommissionCode(idx + 1));
    });
    return map;
  }, [unifiedRows]);

  // Executive KPI metrics (Today, This Month, Total Net, Paid, Pending, Reversed)
  const kpis = useMemo(() => {
    const now = new Date();
    const startOfTodayMs = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      0,
      0,
      0,
      0
    ).getTime();
    const startOfMonthMs = new Date(
      now.getFullYear(),
      now.getMonth(),
      1,
      0,
      0,
      0,
      0
    ).getTime();

    let paidGross = 0;
    let reversedTotal = 0;
    let earnedToday = 0;
    let earnedThisMonth = 0;
    let paidCount = 0;
    let reversedCount = 0;

    for (const row of unifiedRows) {
      if (row.entryType === 'pending') continue;
      const signed = row.commissionAmount; // positive for deduction, negative for reversal
      if (row.entryType === 'deduction') {
        paidGross = roundPeso(paidGross + Math.abs(signed));
        paidCount += 1;
      } else if (row.entryType === 'reversal') {
        reversedTotal = roundPeso(reversedTotal + Math.abs(signed));
        reversedCount += 1;
      }
      if (row.createdAtMs >= startOfTodayMs) {
        earnedToday = roundPeso(earnedToday + signed);
      }
      if (row.createdAtMs >= startOfMonthMs) {
        earnedThisMonth = roundPeso(earnedThisMonth + signed);
      }
    }

    const totalNetEarned = roundPeso(Math.max(0, paidGross - reversedTotal));
    return {
      totalNetEarned,
      earnedToday: roundPeso(Math.max(0, earnedToday)),
      earnedThisMonth: roundPeso(Math.max(0, earnedThisMonth)),
      pendingCommissions: platformPending.totalPendingCommission,
      pendingOrdersCount: platformPending.totalPendingCodOrderCount,
      paidCommissions: totalNetEarned,
      paidGross,
      paidCount,
      reversedTotal,
      reversedCount,
    };
  }, [unifiedRows, platformPending]);

  // Per-seller commission breakdown (combines all approved stores + any seller with historical commission activity)
  const sellerBreakdowns = useMemo<SellerBreakdownRow[]>(() => {
    const sellerIds = new Set<string>();
    for (const s of approvedPartnerStores) sellerIds.add(s.ownerUid);
    for (const row of unifiedRows) {
      if (row.sellerUid) sellerIds.add(row.sellerUid);
    }

    const rows: SellerBreakdownRow[] = [];
    for (const sellerUid of sellerIds) {
      const store = storeBySellerUid.get(sellerUid);
      const cfg = configBySeller.get(sellerUid) ?? null;
      const resolved = resolveSellerEffectiveCommissionRate(settings.commissionRatePercent, cfg);

      let completedOrderCount = 0;
      let totalSales = 0;
      let paidCommission = 0;
      let reversedCommission = 0;
      let sellerNetEarnings = 0;

      // Track orders counted from commission ledger so we don't double-count
      const countedOrderIds = new Set<string>();
      for (const row of unifiedRows) {
        if (row.sellerUid !== sellerUid) continue;
        if (row.entryType === 'deduction') {
          paidCommission = roundPeso(paidCommission + Math.abs(row.commissionAmount));
          totalSales = roundPeso(totalSales + row.grossFoodSubtotal);
          sellerNetEarnings = roundPeso(sellerNetEarnings + row.sellerNetEarnings);
          completedOrderCount += 1;
          if (row.orderId) countedOrderIds.add(row.orderId);
        } else if (row.entryType === 'reversal') {
          reversedCommission = roundPeso(reversedCommission + Math.abs(row.commissionAmount));
        }
      }

      // Also include 0%-commission completed & collected orders from `walletTransactions` (`order_earnings`)
      for (const w of walletTxs) {
        if (w.sellerUid !== sellerUid || w.type !== 'order_earnings') continue;
        if (w.orderId && countedOrderIds.has(w.orderId)) continue;
        totalSales = roundPeso(totalSales + Number(w.grossAmount || w.amount || 0));
        sellerNetEarnings = roundPeso(sellerNetEarnings + Number(w.amount || 0));
        completedOrderCount += 1;
        if (w.orderId) countedOrderIds.add(w.orderId);
      }

      const pendingEntry = platformPending.bySellerUid.get(sellerUid);
      const pendingCommission = pendingEntry?.pendingCodCommission || 0;
      const pendingOrderCount = pendingEntry?.orderCount || 0;
      const netCommission = roundPeso(Math.max(0, paidCommission - reversedCommission));

      rows.push({
        sellerUid,
        storeId: store?.storeId || cfg?.storeId || '',
        storeName: store?.name || cfg?.storeName || 'Partner Store',
        sellerName: store?.ownerName || cfg?.sellerName || 'Partner Seller',
        approvalStatus: store?.approvalStatus || 'APPROVED',
        isActive: store?.isActive ?? true,
        commissionEnabled: resolved.commissionEnabled,
        useDefaultRate: resolved.useDefaultRate,
        effectiveRatePercent: resolved.effectiveRatePercent,
        rateLabel: resolved.rateLabel,
        completedOrderCount,
        pendingOrderCount,
        totalSales,
        paidCommission,
        reversedCommission,
        netCommission,
        pendingCommission,
        sellerNetEarnings: roundPeso(sellerNetEarnings + reversedCommission),
      });
    }

    return rows.sort(
      (a, b) => b.netCommission - a.netCommission || b.totalSales - a.totalSales || a.storeName.localeCompare(b.storeName)
    );
  }, [
    approvedPartnerStores,
    unifiedRows,
    walletTxs,
    storeBySellerUid,
    configBySeller,
    settings.commissionRatePercent,
    platformPending,
  ]);

  // Filtered stores for Commission Settings tab
  const filteredSettingStores = useMemo(() => {
    const q = sellerSearch.trim().toLowerCase();
    return approvedPartnerStores.filter((s) => {
      const cfg = configBySeller.get(s.ownerUid) ?? null;
      const resolved = resolveSellerEffectiveCommissionRate(settings.commissionRatePercent, cfg);
      if (rateFilter === 'disabled' && resolved.commissionEnabled) return false;
      if (rateFilter === 'custom' && (!resolved.commissionEnabled || resolved.useDefaultRate))
        return false;
      if (rateFilter === 'default' && (!resolved.commissionEnabled || !resolved.useDefaultRate))
        return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.barangay.toLowerCase().includes(q)
      );
    });
  }, [approvedPartnerStores, configBySeller, settings.commissionRatePercent, sellerSearch, rateFilter]);

  const filteredBreakdowns = useMemo(() => {
    const q = breakdownSearch.trim().toLowerCase();
    if (!q) return sellerBreakdowns;
    return sellerBreakdowns.filter(
      (r) =>
        r.storeName.toLowerCase().includes(q) ||
        r.sellerName.toLowerCase().includes(q)
    );
  }, [sellerBreakdowns, breakdownSearch]);

  const filteredHistoryRows = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const fromMs = historyDateFrom ? new Date(`${historyDateFrom}T00:00:00`).getTime() : 0;
    const toMs = historyDateTo ? new Date(`${historyDateTo}T23:59:59.999`).getTime() : 0;

    return unifiedRows.filter((row) => {
      if (historySellerUid !== 'all' && row.sellerUid !== historySellerUid) return false;
      if (historyStatus !== 'all' && row.status !== historyStatus) return false;
      if (fromMs && row.createdAtMs < fromMs) return false;
      if (toMs && row.createdAtMs > toMs) return false;
      if (!q) return true;
      const code = (displayCodeByRowKey.get(row.rowKey) || '').toLowerCase();
      return (
        code.includes(q) ||
        row.orderNumber.toLowerCase().includes(q) ||
        row.storeName.toLowerCase().includes(q) ||
        row.sellerName.toLowerCase().includes(q)
      );
    });
  }, [
    unifiedRows,
    historySearch,
    historySellerUid,
    historyStatus,
    historyDateFrom,
    historyDateTo,
    displayCodeByRowKey,
  ]);

  // Live preview calculation for ₱1,000 example in Global Default card
  const previewRate = useMemo(() => {
    const parsed = Number(defaultRateInput);
    if (!Number.isFinite(parsed)) return settings.commissionRatePercent;
    return Math.max(0, Math.min(50, roundPeso(parsed)));
  }, [defaultRateInput, settings.commissionRatePercent]);
  const previewAdminEarns = roundPeso((1000 * previewRate) / 100);
  const previewSellerEarns = roundPeso(1000 - previewAdminEarns);

  // Handlers
  const handleSaveDefaultRate = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = Number(defaultRateInput);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 50) {
      onNotify('Default commission percentage must be between 0% and 50%.', 'error');
      return;
    }
    setSavingDefault(true);
    try {
      await adminUpdateDefaultCommissionRate({
        adminUid,
        commissionRatePercent: parsed,
        currentSettings: settings,
      });
      onNotify(`Default seller commission updated to ${roundPeso(parsed)}%.`);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingDefault(false);
    }
  };

  const openEditSellerModal = (store: MarketplaceStore) => {
    const cfg = configBySeller.get(store.ownerUid) ?? null;
    setEditStore(store);
    setModalEnabled(cfg ? cfg.commissionEnabled : true);
    setModalUseDefault(cfg ? cfg.useDefaultRate : true);
    setModalCustomRate(
      String(cfg && !cfg.useDefaultRate ? cfg.customCommissionRatePercent : settings.commissionRatePercent)
    );
    setModalNotes(cfg?.notes || '');
  };

  const handleSaveSellerModal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editStore) return;
    const customParsed = Number(modalCustomRate);
    if (!modalUseDefault && modalEnabled && (!Number.isFinite(customParsed) || customParsed < 0 || customParsed > 50)) {
      onNotify('Custom commission rate must be between 0% and 50%.', 'error');
      return;
    }
    setSavingModal(true);
    try {
      await adminSaveSellerCommissionConfig({
        adminUid,
        store: editStore,
        commissionEnabled: modalEnabled,
        useDefaultRate: modalUseDefault,
        customCommissionRatePercent: Number.isFinite(customParsed)
          ? Math.max(0, Math.min(50, customParsed))
          : settings.commissionRatePercent,
        notes: modalNotes,
      });
      onNotify(`Saved commission rule for ${editStore.name}.`);
      setEditStore(null);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingModal(false);
    }
  };

  const handleQuickToggleSellerCommission = async (store: MarketplaceStore) => {
    const cfg = configBySeller.get(store.ownerUid) ?? null;
    const currentlyEnabled = cfg ? cfg.commissionEnabled : true;
    const nextEnabled = !currentlyEnabled;
    setBusySellerUid(store.ownerUid);
    try {
      await adminSaveSellerCommissionConfig({
        adminUid,
        store,
        commissionEnabled: nextEnabled,
        useDefaultRate: cfg ? cfg.useDefaultRate : true,
        customCommissionRatePercent: cfg
          ? cfg.customCommissionRatePercent
          : settings.commissionRatePercent,
        notes: cfg?.notes || '',
      });
      onNotify(
        nextEnabled
          ? `Commission collection enabled for ${store.name}.`
          : `Commission collection disabled (0%) for ${store.name}.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setBusySellerUid(null);
    }
  };

  const handleConfirmReverseCommission = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget) return;
    if (isPreLaunchMode) {
      onNotify('Commission reversals are disabled during Pre-Launch Mode.', 'error');
      return;
    }
    if (reverseReason.trim().length < 4) {
      onNotify('Please provide a clear reversal reason (at least 4 characters).', 'error');
      return;
    }
    setReversing(true);
    try {
      const res = await adminReverseOrderCommission({
        orderId: reverseTarget.orderId,
        orderNumber: reverseTarget.orderNumber,
        sellerUid: reverseTarget.sellerUid,
        storeId: reverseTarget.storeId,
        storeName: reverseTarget.storeName,
        sellerName: reverseTarget.sellerName,
        deliveryFeeExcluded: reverseTarget.deliveryFeeExcluded,
        adminUid,
        reason: reverseReason.trim(),
      });
      if (res.alreadyReversed) {
        onNotify(`Commission for Order #${reverseTarget.orderNumber} was already reversed.`, 'error');
      } else if (res.reversed) {
        onNotify(
          `Refunded ${formatPesoAmount(res.refundedAmount)} commission back to ${reverseTarget.storeName}'s wallet.`
        );
      } else {
        onNotify('No deductible commission transaction was found for this order.', 'error');
      }
      setReverseTarget(null);
      setReverseReason('');
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setReversing(false);
    }
  };

  const exportBreakdownCsv = () => {
    const headers = [
      'Store Name',
      'Seller Name',
      'Commission Mode',
      'Effective Rate (%)',
      'Completed Orders',
      'Total Food Sales (PHP)',
      'Admin Commission Deducted (PHP)',
      'Reversed Commission (PHP)',
      'Net Admin Commission (PHP)',
      'Pending Commission (PHP)',
      'Seller Net Earnings (PHP)',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filteredBreakdowns.map((r) =>
        [
          r.storeName,
          r.sellerName,
          r.rateLabel,
          r.effectiveRatePercent,
          r.completedOrderCount,
          r.totalSales.toFixed(2),
          r.paidCommission.toFixed(2),
          r.reversedCommission.toFixed(2),
          r.netCommission.toFixed(2),
          r.pendingCommission.toFixed(2),
          r.sellerNetEarnings.toFixed(2),
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bailen-food-hub-seller-commission-breakdown-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportHistoryCsv = () => {
    const headers = [
      'Record ID',
      'Date',
      'Order Number',
      'Store Name',
      'Seller Name',
      'Food Subtotal (PHP)',
      'Excluded Delivery Fee (PHP)',
      'Commission Rate (%)',
      'Admin Commission (PHP)',
      'Seller Net Earnings (PHP)',
      'Status',
      'Notes',
    ];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...filteredHistoryRows.map((r) =>
        [
          displayCodeByRowKey.get(r.rowKey) || r.commissionId,
          formatCommissionDate(r.createdAtMs),
          r.orderNumber,
          r.storeName,
          r.sellerName,
          r.grossFoodSubtotal.toFixed(2),
          r.deliveryFeeExcluded.toFixed(2),
          r.commissionRatePercent,
          r.commissionAmount.toFixed(2),
          r.sellerNetEarnings.toFixed(2),
          r.status.toUpperCase(),
          r.reason,
        ]
          .map(escapeCsvCell)
          .join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bailen-food-hub-commission-history-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const sellerOptionsForHistory = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of approvedPartnerStores) map.set(s.ownerUid, s.name);
    for (const r of unifiedRows) {
      if (r.sellerUid && !map.has(r.sellerUid)) map.set(r.sellerUid, r.storeName);
    }
    return Array.from(map.entries()).sort((a, b) => a[1].localeCompare(b[1]));
  }, [approvedPartnerStores, unifiedRows]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-zinc-800 pb-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-400">
            Platform Revenue &amp; Seller Fee Controls
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-white mt-1">
            Seller Commission Management
          </h2>
          <p className="text-xs sm:text-sm text-zinc-400 mt-1">
            Configure default and per-seller commission rates, monitor real-time platform earnings, and audit every seller deduction.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs">
            <span className="text-zinc-400">Default Rate: </span>
            <span className="font-mono-num font-bold text-amber-300">
              {settings.commissionRatePercent}%
            </span>
          </div>
          <div className="px-3.5 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs">
            <span className="text-zinc-400">Approved Sellers: </span>
            <span className="font-mono-num font-bold text-white">
              {approvedPartnerStores.length}
            </span>
          </div>
        </div>
      </div>

      {/* Executive Commission KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-3.5">
        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Total Commission Earned</span>
            <TrendingUp className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-white mt-2">
            {formatPesoAmount(kpis.totalNetEarned)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">
            Net across {kpis.paidCount} settled order{kpis.paidCount === 1 ? '' : 's'}
          </p>
        </div>

        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Earned Today</span>
            <Calendar className="w-4 h-4 text-amber-400" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-amber-300 mt-2">
            {formatPesoAmount(kpis.earnedToday)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Settled COD commissions today</p>
        </div>

        <div className="rounded-xl bg-zinc-900/90 border border-zinc-800 p-4">
          <div className="flex items-center justify-between text-xs text-zinc-400">
            <span>Earned This Month</span>
            <Percent className="w-4 h-4 text-sky-400" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-sky-300 mt-2">
            {formatPesoAmount(kpis.earnedThisMonth)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Current billing month total</p>
        </div>

        <div className="rounded-xl bg-zinc-900/90 border border-amber-500/25 p-4">
          <div className="flex items-center justify-between text-xs text-amber-300">
            <span>Pending Commissions</span>
            <Clock className="w-4 h-4 text-amber-400" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-amber-200 mt-2">
            {formatPesoAmount(kpis.pendingCommissions)}
          </p>
          <p className="text-[11px] text-zinc-400 mt-1">
            {kpis.pendingOrdersCount} delivered order{kpis.pendingOrdersCount === 1 ? '' : 's'} awaiting COD confirmation
          </p>
        </div>

        <div className="rounded-xl bg-zinc-900/90 border border-emerald-500/25 p-4">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>Paid Commissions</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="font-mono-num text-2xl font-bold text-emerald-300 mt-2">
            {formatPesoAmount(kpis.paidCommissions)}
          </p>
          <p className="text-[11px] text-zinc-400 mt-1">
            {kpis.reversedCount > 0
              ? `Reversed: ${formatPesoAmount(kpis.reversedTotal)} (${kpis.reversedCount})`
              : 'Deducted automatically on COD collection'}
          </p>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-800 pb-3">
        {(
          [
            ['settings', 'Commission Settings & Seller Rates', Percent],
            ['breakdown', 'Commission Breakdown Per Seller', Store],
            ['history', 'Seller Commission History', History],
          ] as const
        ).map(([key, label, Icon]) => (
          <button
            key={key}
            type="button"
            onClick={() => setSubTab(key)}
            className={`min-h-[40px] px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold flex items-center gap-2 transition-colors ${
              subTab === key
                ? 'bg-amber-500 text-zinc-950'
                : 'bg-zinc-900 text-zinc-300 hover:bg-zinc-800 border border-zinc-800'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      {/* ==================== TAB 1: COMMISSION SETTINGS & PER-SELLER RATES ==================== */}
      {subTab === 'settings' && (
        <div className="space-y-6">
          {/* Default Platform Commission Card */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <form
              onSubmit={handleSaveDefaultRate}
              className="lg:col-span-2 rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 space-y-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="text-base font-bold text-white">
                    Global Default Seller Commission Rate
                  </h3>
                  <p className="text-xs text-zinc-400 mt-1">
                    Automatically applied to all approved partner sellers unless a seller has a custom rate or commission collection disabled.
                  </p>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 font-mono-num text-xs font-bold shrink-0">
                  Active: {settings.commissionRatePercent}%
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-end">
                <div>
                  <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                    Default Commission Percentage (0% – 50%)
                  </label>
                  <div className="relative">
                    <input
                      type="number"
                      min={0}
                      max={50}
                      step={0.5}
                      value={defaultRateInput}
                      onChange={(e) => setDefaultRateInput(e.target.value)}
                      className="w-full min-h-[44px] pl-3.5 pr-10 rounded-xl bg-zinc-950 border border-zinc-700 text-white font-mono-num text-sm focus:outline-none focus:border-amber-400"
                      required
                    />
                    <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 font-semibold text-sm">
                      %
                    </span>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={savingDefault}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  {savingDefault ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save Default Commission Rate</span>
                </button>
              </div>

              <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-zinc-400">
                <Info className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <p>
                  Commission is calculated strictly on the <strong className="text-zinc-200">eligible food subtotal only</strong>. Delivery fees, rider tips, and non-seller charges are excluded automatically. Changes apply prospectively and never alter historical ledger entries.
                </p>
              </div>
            </form>

            {/* Live Calculation Example Card */}
            <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 p-5 flex flex-col justify-between">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                  Live Calculation Preview
                </p>
                <h4 className="text-sm font-bold text-white mt-1">
                  Sample Order Breakdown
                </h4>
              </div>
              <div className="space-y-2.5 my-4 text-xs">
                <div className="flex items-center justify-between text-zinc-300">
                  <span>Food Subtotal (Commissionable)</span>
                  <span className="font-mono-num font-semibold text-white">₱1,000.00</span>
                </div>
                <div className="flex items-center justify-between text-zinc-500">
                  <span>Delivery Fee (Excluded)</span>
                  <span className="font-mono-num">₱50.00</span>
                </div>
                <div className="border-t border-zinc-800 pt-2.5 flex items-center justify-between">
                  <span className="text-amber-300">Admin Commission ({previewRate}%)</span>
                  <span className="font-mono-num font-bold text-amber-300">
                    {formatPesoAmount(previewAdminEarns)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-emerald-300">Seller Net Wallet Credit</span>
                  <span className="font-mono-num font-bold text-emerald-300">
                    {formatPesoAmount(previewSellerEarns)}
                  </span>
                </div>
              </div>
              <p className="text-[11px] text-zinc-500">
                Deducted once per order when Rider confirms COD payment collection.
              </p>
            </div>
          </div>

          {/* Per-Seller Commission Rules Table */}
          <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 overflow-hidden">
            <div className="p-4 sm:p-5 border-b border-zinc-800 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Individual Seller Commission Rates
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Override the global default with a custom percentage or disable commission collection for specific partner stores.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={sellerSearch}
                    onChange={(e) => setSellerSearch(e.target.value)}
                    placeholder="Search store or owner..."
                    className="min-h-[38px] pl-9 pr-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400"
                  />
                </div>
                <select
                  value={rateFilter}
                  onChange={(e) => setRateFilter(e.target.value as typeof rateFilter)}
                  className="min-h-[38px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-400"
                >
                  <option value="all">All Approved Sellers</option>
                  <option value="default">Using Default ({settings.commissionRatePercent}%)</option>
                  <option value="custom">Custom Rate</option>
                  <option value="disabled">Commission Disabled (0%)</option>
                </select>
              </div>
            </div>

            {loading ? (
              <div className="p-10 flex items-center justify-center gap-2 text-sm text-zinc-400">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                <span>Loading approved partner stores...</span>
              </div>
            ) : filteredSettingStores.length === 0 ? (
              <div className="p-10 text-center text-sm text-zinc-400">
                No approved partner stores match your filter.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-zinc-800 bg-zinc-950/60 text-[11px] uppercase tracking-wider text-zinc-400">
                      <th className="py-3 px-4">Partner Store</th>
                      <th className="py-3 px-4">Owner</th>
                      <th className="py-3 px-4">Collection Status</th>
                      <th className="py-3 px-4">Rate Rule</th>
                      <th className="py-3 px-4 text-right">Current Rate</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-zinc-800/80 text-xs sm:text-sm">
                    {filteredSettingStores.map((store) => {
                      const cfg = configBySeller.get(store.ownerUid) ?? null;
                      const resolved = resolveSellerEffectiveCommissionRate(
                        settings.commissionRatePercent,
                        cfg
                      );
                      const isBusy = busySellerUid === store.ownerUid;

                      return (
                        <tr key={store.storeId} className="hover:bg-zinc-800/30 transition-colors">
                          <td className="py-3.5 px-4">
                            <div className="font-semibold text-white">{store.name}</div>
                            <div className="text-[11px] text-zinc-500">
                              Brgy. {store.barangay}
                              {!store.isActive && ' · Store Inactive'}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-zinc-300">
                            <div>{store.ownerName}</div>
                            <div className="text-[11px] text-zinc-500">{store.ownerEmail}</div>
                          </td>
                          <td className="py-3.5 px-4">
                            {resolved.commissionEnabled ? (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                                Enabled
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-400 text-xs font-semibold">
                                <span className="w-1.5 h-1.5 rounded-full bg-zinc-500" />
                                Disabled (0%)
                              </span>
                            )}
                          </td>
                          <td className="py-3.5 px-4">
                            {!resolved.commissionEnabled ? (
                              <span className="text-xs text-zinc-400">Exempted by Admin</span>
                            ) : resolved.useDefaultRate ? (
                              <span className="text-xs text-zinc-300">Global Default</span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-semibold">
                                Custom Override
                              </span>
                            )}
                            {cfg?.notes && (
                              <p className="text-[11px] text-zinc-500 mt-0.5 truncate max-w-[200px]">
                                {cfg.notes}
                              </p>
                            )}
                          </td>
                          <td className="py-3.5 px-4 text-right font-mono-num font-bold text-base text-amber-300">
                            {resolved.effectiveRatePercent}%
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleQuickToggleSellerCommission(store)}
                                className={`min-h-[34px] px-2.5 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors disabled:opacity-50 ${
                                  resolved.commissionEnabled
                                    ? 'bg-zinc-900 border-zinc-700 text-zinc-300 hover:border-red-500/50 hover:text-red-300'
                                    : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25'
                                }`}
                                title={
                                  resolved.commissionEnabled
                                    ? 'Disable commission collection for this seller'
                                    : 'Re-enable commission collection for this seller'
                                }
                              >
                                {isBusy ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Power className="w-3.5 h-3.5" />
                                )}
                                <span>{resolved.commissionEnabled ? 'Disable' : 'Enable'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditSellerModal(store)}
                                className="min-h-[34px] px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-semibold flex items-center gap-1.5"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                                <span>Edit Rate</span>
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: COMMISSION BREAKDOWN PER SELLER ==================== */}
      {subTab === 'breakdown' && (
        <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-zinc-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-white">
                Commission Breakdown Per Seller
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Food sales, effective commission percentage, deducted admin commission, pending commission, and seller net earnings.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={breakdownSearch}
                  onChange={(e) => setBreakdownSearch(e.target.value)}
                  placeholder="Search seller or store..."
                  className="min-h-[38px] pl-9 pr-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400"
                />
              </div>
              <button
                type="button"
                onClick={exportBreakdownCsv}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold flex items-center gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            </div>
          </div>

          {filteredBreakdowns.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-400">
              No seller commission records found.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-800 bg-zinc-950/60 text-[11px] uppercase tracking-wider text-zinc-400">
                    <th className="py-3 px-4">Seller / Store</th>
                    <th className="py-3 px-4">Current Rate</th>
                    <th className="py-3 px-4 text-right">Orders</th>
                    <th className="py-3 px-4 text-right">Total Sales (Food)</th>
                    <th className="py-3 px-4 text-right">Admin Commission</th>
                    <th className="py-3 px-4 text-right">Pending Comm.</th>
                    <th className="py-3 px-4 text-right">Seller Net Earnings</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80 text-xs sm:text-sm">
                  {filteredBreakdowns.map((row) => (
                    <tr key={row.sellerUid} className="hover:bg-zinc-800/30 transition-colors">
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-white">{row.storeName}</div>
                        <div className="text-[11px] text-zinc-500">{row.sellerName}</div>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded-md text-xs font-mono-num font-semibold border ${
                            !row.commissionEnabled
                              ? 'bg-zinc-800 text-zinc-400 border-zinc-700'
                              : row.useDefaultRate
                                ? 'bg-zinc-900 text-zinc-200 border-zinc-700'
                                : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          }`}
                        >
                          {row.rateLabel}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-zinc-300">
                        <div>{row.completedOrderCount} settled</div>
                        {row.pendingOrderCount > 0 && (
                          <div className="text-[11px] text-amber-400">
                            +{row.pendingOrderCount} pending
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-semibold text-white">
                        {formatPesoAmount(row.totalSales)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num">
                        <div className="font-bold text-amber-300">
                          {formatPesoAmount(row.netCommission)}
                        </div>
                        {row.reversedCommission > 0 && (
                          <div className="text-[11px] text-red-400">
                            Reversed: -{formatPesoAmount(row.reversedCommission)}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num text-amber-200/80">
                        {formatPesoAmount(row.pendingCommission)}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono-num font-bold text-emerald-300">
                        {formatPesoAmount(row.sellerNetEarnings)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== TAB 3: SELLER COMMISSION HISTORY ==================== */}
      {subTab === 'history' && (
        <div className="rounded-2xl bg-zinc-900/80 border border-zinc-800 overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-zinc-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-white">
                  Seller Commission History
                </h3>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Complete immutable ledger of platform commissions deducted per order, pending COD commissions, and order cancellation reversals.
                </p>
              </div>
              <button
                type="button"
                onClick={exportHistoryCsv}
                className="min-h-[38px] px-3.5 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 text-zinc-100 text-xs font-semibold flex items-center gap-1.5 self-start sm:self-auto"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Export CSV</span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
              <div className="relative">
                <Search className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder="Order #, store, or COM ID..."
                  className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400"
                />
              </div>

              <select
                value={historySellerUid}
                onChange={(e) => setHistorySellerUid(e.target.value)}
                className="min-h-[38px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-400"
              >
                <option value="all">All Partner Sellers</option>
                {sellerOptionsForHistory.map(([uid, name]) => (
                  <option key={uid} value={uid}>
                    {name}
                  </option>
                ))}
              </select>

              <select
                value={historyStatus}
                onChange={(e) => setHistoryStatus(e.target.value as typeof historyStatus)}
                className="min-h-[38px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-400"
              >
                <option value="all">All Statuses</option>
                <option value="paid">Paid / Deducted</option>
                <option value="pending">Pending COD</option>
                <option value="reversed">Reversed / Refunded</option>
              </select>

              <input
                type="date"
                value={historyDateFrom}
                onChange={(e) => setHistoryDateFrom(e.target.value)}
                aria-label="From date"
                className="min-h-[38px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-400"
              />

              <input
                type="date"
                value={historyDateTo}
                onChange={(e) => setHistoryDateTo(e.target.value)}
                aria-label="To date"
                className="min-h-[38px] px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-400"
              />
            </div>
          </div>

          {filteredHistoryRows.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-400">
              No commission transactions match your filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-800 bg-zinc-950/60 text-[11px] uppercase tracking-wider text-zinc-400">
                    <th className="py-3 px-4">Date &amp; ID</th>
                    <th className="py-3 px-4">Related Order</th>
                    <th className="py-3 px-4">Seller / Store</th>
                    <th className="py-3 px-4 text-right">Total Sales</th>
                    <th className="py-3 px-4 text-right">Rate</th>
                    <th className="py-3 px-4 text-right">Admin Commission</th>
                    <th className="py-3 px-4 text-right">Seller Net</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80 text-xs sm:text-sm">
                  {filteredHistoryRows.map((row) => {
                    const cleanCode = displayCodeByRowKey.get(row.rowKey) || 'COM-000001';
                    const canReverse =
                      row.entryType === 'deduction' &&
                      !row.isAlreadyReversed &&
                      Boolean(row.orderId) &&
                      row.commissionAmount > 0;

                    return (
                      <tr key={row.rowKey} className="hover:bg-zinc-800/30 transition-colors">
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-mono-num font-semibold text-zinc-100">
                            {cleanCode}
                          </div>
                          <div className="text-[11px] text-zinc-500">
                            {formatCommissionDate(row.createdAtMs)}
                          </div>
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <div className="font-mono-num font-semibold text-white">
                            #{row.orderNumber}
                          </div>
                          {row.isOrderCancelled && (
                            <span className="text-[10px] font-semibold text-red-400">
                              Order Cancelled
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="font-semibold text-white">{row.storeName}</div>
                          <div className="text-[11px] text-zinc-500">{row.sellerName}</div>
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-num">
                          <div className="text-white font-semibold">
                            {formatPesoAmount(row.grossFoodSubtotal)}
                          </div>
                          {row.deliveryFeeExcluded > 0 && (
                            <div className="text-[10px] text-zinc-500">
                              Excl. {formatPesoAmount(row.deliveryFeeExcluded)} delivery
                            </div>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-num text-zinc-300">
                          {row.commissionRatePercent}%
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-num font-bold">
                          {row.entryType === 'reversal' ? (
                            <span className="text-red-400">
                              -{formatPesoAmount(Math.abs(row.commissionAmount))}
                            </span>
                          ) : row.entryType === 'pending' ? (
                            <span className="text-amber-200">
                              {formatPesoAmount(row.commissionAmount)}
                            </span>
                          ) : (
                            <span className="text-amber-300">
                              +{formatPesoAmount(row.commissionAmount)}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono-num font-semibold text-emerald-300">
                          {formatPesoAmount(row.sellerNetEarnings)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          {row.status === 'paid' && !row.isAlreadyReversed && (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold">
                              Paid
                            </span>
                          )}
                          {row.status === 'paid' && row.isAlreadyReversed && (
                            <span className="px-2.5 py-1 rounded-lg bg-zinc-800 border border-zinc-700 text-zinc-400 text-[11px] font-semibold">
                              Paid · Reversed
                            </span>
                          )}
                          {row.status === 'pending' && (
                            <span className="px-2.5 py-1 rounded-lg bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[11px] font-semibold">
                              Pending COD
                            </span>
                          )}
                          {row.status === 'reversed' && (
                            <span className="px-2.5 py-1 rounded-lg bg-red-500/15 border border-red-500/30 text-red-300 text-[11px] font-semibold">
                              Reversed
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {canReverse ? (
                            <button
                              type="button"
                              disabled={isPreLaunchMode}
                              title={isPreLaunchMode ? 'Disabled during Pre-Launch Mode' : undefined}
                              onClick={() => {
                                setReverseTarget(row);
                                setReverseReason(
                                  row.isOrderCancelled
                                    ? `Order #${row.orderNumber} cancelled — refunding platform commission.`
                                    : ''
                                );
                              }}
                              className="min-h-[32px] px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-red-950/60 border border-zinc-700 hover:border-red-500/40 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-300 hover:text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                            >
                              <RotateCcw className="w-3.5 h-3.5" />
                              <span>Reverse</span>
                            </button>
                          ) : (
                            <span className="text-[11px] text-zinc-600">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== MODAL: EDIT INDIVIDUAL SELLER COMMISSION ==================== */}
      {editStore && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveSellerModal}
            className="w-full max-w-md rounded-2xl bg-[#141416] border border-zinc-800 p-6 space-y-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                  Seller Commission Override
                </p>
                <h3 className="text-lg font-bold text-white mt-0.5">{editStore.name}</h3>
                <p className="text-xs text-zinc-400">{editStore.ownerName}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditStore(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Enable / Disable Collection Toggle */}
            <label className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-zinc-900 border border-zinc-800 cursor-pointer">
              <div>
                <div className="text-sm font-semibold text-white">
                  Enable Commission Collection
                </div>
                <div className="text-xs text-zinc-400">
                  Turn off to waive platform commission (0%) for this seller.
                </div>
              </div>
              <input
                type="checkbox"
                checked={modalEnabled}
                onChange={(e) => setModalEnabled(e.target.checked)}
                className="w-5 h-5 accent-amber-500 rounded"
              />
            </label>

            {modalEnabled && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setModalUseDefault(true)}
                    className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                      modalUseDefault
                        ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Use Default ({settings.commissionRatePercent}%)
                  </button>
                  <button
                    type="button"
                    onClick={() => setModalUseDefault(false)}
                    className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                      !modalUseDefault
                        ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Set Custom Rate
                  </button>
                </div>

                {!modalUseDefault && (
                  <div>
                    <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                      Custom Commission Percentage (0% – 50%)
                    </label>
                    <div className="relative">
                      <input
                        type="number"
                        min={0}
                        max={50}
                        step={0.5}
                        value={modalCustomRate}
                        onChange={(e) => setModalCustomRate(e.target.value)}
                        className="w-full min-h-[44px] pl-3.5 pr-10 rounded-xl bg-zinc-950 border border-zinc-700 text-white font-mono-num text-sm focus:outline-none focus:border-amber-400"
                        required
                      />
                      <span className="absolute right-3.5 top-1/2 -translate-y-1/2 text-zinc-400 font-semibold text-sm">
                        %
                      </span>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Admin Note (Optional)
              </label>
              <input
                type="text"
                maxLength={240}
                value={modalNotes}
                onChange={(e) => setModalNotes(e.target.value)}
                placeholder="e.g., Launch promo rate or VIP partner agreement"
                className="w-full min-h-[42px] px-3.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditStore(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-semibold hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingModal}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-[#991B1B] hover:bg-[#B91C1C] disabled:opacity-60 text-white text-xs font-semibold flex items-center gap-2"
              >
                {savingModal && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>Save Seller Commission</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: REVERSE / REFUND COMMISSION ==================== */}
      {reverseTarget && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmReverseCommission}
            className="w-full max-w-md rounded-2xl bg-[#141416] border border-red-500/30 p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
                <div>
                  <h3 className="text-base font-bold text-white">
                    Reverse Commission Deduction
                  </h3>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Refund {formatPesoAmount(reverseTarget.commissionAmount)} back to{' '}
                    <span className="text-zinc-200 font-semibold">{reverseTarget.storeName}</span>{' '}
                    for Order #{reverseTarget.orderNumber}.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-zinc-900 border border-zinc-800 p-3.5 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-zinc-400">Food Subtotal:</span>
                <span className="font-mono-num text-white">
                  {formatPesoAmount(reverseTarget.grossFoodSubtotal)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-400">Deducted Commission ({reverseTarget.commissionRatePercent}%):</span>
                <span className="font-mono-num font-bold text-amber-300">
                  {formatPesoAmount(reverseTarget.commissionAmount)}
                </span>
              </div>
              <div className="flex justify-between pt-1 border-t border-zinc-800">
                <span className="text-zinc-300">Wallet Refund to Seller:</span>
                <span className="font-mono-num font-bold text-emerald-300">
                  +{formatPesoAmount(reverseTarget.commissionAmount)}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                Reversal Reason (Required for Audit Log)
              </label>
              <textarea
                rows={3}
                maxLength={280}
                value={reverseReason}
                onChange={(e) => setReverseReason(e.target.value)}
                placeholder="e.g., Full order refund processed or cancelled after COD settlement."
                className="w-full p-3 rounded-xl bg-zinc-950 border border-zinc-700 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-amber-400"
                required
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setReverseTarget(null)}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-zinc-800 text-zinc-200 text-xs font-semibold hover:bg-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={reversing || isPreLaunchMode}
                className="min-h-[42px] px-5 py-2 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-60 disabled:cursor-not-allowed text-white text-xs font-semibold flex items-center gap-2"
              >
                {reversing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RotateCcw className="w-4 h-4" />
                )}
                <span>Confirm Commission Reversal</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
