import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDownToLine,
  BadgePercent,
  Calendar,
  CheckCircle2,
  Coins,
  Eye,
  FileSpreadsheet,
  History,
  Info,
  RefreshCw,
  Save,
  Search,
  Settings2,
  ShieldCheck,
  TrendingUp,
  UserCog,
  Wallet,
  X,
} from 'lucide-react';
import { formatDateTime, formatPHP } from '../lib/catalog';
import { formatUserFriendlyError } from '../lib/firebase';
import {
  buildRiderDeliveryFeeCsv,
  buildRiderDeliveryFeeExcelXml,
  buildRiderDeliveryFeeReport,
  calculateRiderDeliveryFeeCommission,
  clampNumber,
  DEFAULT_FIXED_RIDER_COMMISSION,
  DEFAULT_RIDER_COMMISSION_METHOD,
  DEFAULT_RIDER_COMMISSION_PERCENT,
  resolveEffectiveCommissionSetting,
  roundCurrency,
  type ReportDatePreset,
} from '../lib/riderCommissionMath';
import {
  backfillMissingDeliveryFeeTransactions,
  saveDefaultRiderCommissionSetting,
  saveIndividualRiderCommissionSetting,
} from '../lib/riderCommissionService';
import type {
  Order,
  Rider,
  RiderCodCollection,
  RiderCommissionMethod,
  RiderCommissionSetting,
  RiderDeliveryFeeTransaction,
} from '../types';

interface AdminRiderDeliveryFeePanelProps {
  mode: 'reports' | 'settings';
  riders: Rider[];
  orders: Order[];
  codCollections: RiderCodCollection[];
  commissionSettings: Record<string, RiderCommissionSetting>;
  transactions: RiderDeliveryFeeTransaction[];
  adminUid: string;
  onNotify: (msg: string, tone?: 'success' | 'error') => void;
  onOpenSettingsTab?: () => void;
}

function triggerFileDownload(content: string, filename: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatDateInputToday(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function AdminRiderDeliveryFeePanel({
  mode,
  riders,
  orders,
  codCollections,
  commissionSettings,
  transactions,
  adminUid,
  onNotify,
  onOpenSettingsTab,
}: AdminRiderDeliveryFeePanelProps) {
  // === Reports Filter State ===
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('monthly');
  const [customStartDate, setCustomStartDate] = useState<string>(formatDateInputToday);
  const [customEndDate, setCustomEndDate] = useState<string>(formatDateInputToday);
  const [selectedRiderFilter, setSelectedRiderFilter] = useState<string>('all');
  const [historySearch, setHistorySearch] = useState('');
  const [inspectTx, setInspectTx] = useState<RiderDeliveryFeeTransaction | null>(null);
  const [syncingLegacy, setSyncingLegacy] = useState(false);

  // === Default Commission Settings Form State ===
  const defaultSetting = commissionSettings.default;
  const [defaultMethod, setDefaultMethod] = useState<RiderCommissionMethod>(
    defaultSetting?.commissionMethod || DEFAULT_RIDER_COMMISSION_METHOD
  );
  const [defaultRiderPercent, setDefaultRiderPercent] = useState<string>(
    String(defaultSetting?.riderCommissionPercent ?? DEFAULT_RIDER_COMMISSION_PERCENT)
  );
  const [defaultFixedAmount, setDefaultFixedAmount] = useState<string>(
    String(defaultSetting?.fixedRiderCommission ?? DEFAULT_FIXED_RIDER_COMMISSION)
  );
  const [previewSampleFee, setPreviewSampleFee] = useState<string>('50');
  const [savingDefault, setSavingDefault] = useState(false);

  // Sync default form when Firestore doc loads or updates
  useEffect(() => {
    if (!defaultSetting) return;
    setDefaultMethod(defaultSetting.commissionMethod);
    setDefaultRiderPercent(String(defaultSetting.riderCommissionPercent));
    setDefaultFixedAmount(String(defaultSetting.fixedRiderCommission));
  }, [
    defaultSetting?.commissionMethod,
    defaultSetting?.riderCommissionPercent,
    defaultSetting?.fixedRiderCommission,
  ]);

  // === Individual Rider Override Modal State ===
  const [editingRider, setEditingRider] = useState<Rider | null>(null);
  const [riderUseDefault, setRiderUseDefault] = useState<boolean>(true);
  const [riderMethod, setRiderMethod] = useState<RiderCommissionMethod>('percentage');
  const [riderPercentInput, setRiderPercentInput] = useState<string>('80');
  const [riderFixedInput, setRiderFixedInput] = useState<string>('40');
  const [savingRiderRate, setSavingRiderRate] = useState(false);

  const openEditRiderRate = (rider: Rider) => {
    const existingOverride = commissionSettings[rider.id];
    const effective = resolveEffectiveCommissionSetting(rider.id, commissionSettings);
    setEditingRider(rider);
    setRiderUseDefault(!existingOverride || existingOverride.useDefault);
    setRiderMethod(effective.commissionMethod);
    setRiderPercentInput(String(effective.riderCommissionPercent));
    setRiderFixedInput(String(effective.fixedRiderCommission));
  };

  // Count any pre-existing delivered+collected orders not yet in rider_delivery_fee_transactions
  const missingLegacyCount = useMemo(() => {
    const existingIds = new Set(transactions.map((t) => t.orderId));
    const codByOrder = new Map(codCollections.map((c) => [c.orderId, c]));
    let count = 0;
    for (const o of orders) {
      if (o.status !== 'delivered' || o.paymentStatus !== 'collected') continue;
      if (existingIds.has(o.id)) continue;
      const riderDocId = codByOrder.get(o.id)?.riderDocId || o.riderId || '';
      if (riderDocId) count += 1;
    }
    return count;
  }, [orders, codCollections, transactions]);

  const report = useMemo(
    () =>
      buildRiderDeliveryFeeReport({
        riders,
        transactions,
        preset: datePreset,
        customStartDate: datePreset === 'custom' ? customStartDate : undefined,
        customEndDate: datePreset === 'custom' ? customEndDate : undefined,
        riderDocIdFilter: selectedRiderFilter,
      }),
    [riders, transactions, datePreset, customStartDate, customEndDate, selectedRiderFilter]
  );

  const visibleHistoryTransactions = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    if (!q) return report.filteredTransactions;
    return report.filteredTransactions.filter(
      (tx) =>
        tx.orderNumber.toLowerCase().includes(q) ||
        tx.orderId.toLowerCase().includes(q) ||
        tx.riderName.toLowerCase().includes(q) ||
        tx.riderId.toLowerCase().includes(q) ||
        tx.customerName.toLowerCase().includes(q) ||
        tx.barangay.toLowerCase().includes(q)
    );
  }, [report.filteredTransactions, historySearch]);

  const activeRangeLabel = useMemo(() => {
    if (datePreset === 'daily') return 'Daily (Today)';
    if (datePreset === 'weekly') return 'Weekly (This Week)';
    if (datePreset === 'monthly') return 'Monthly (This Month)';
    if (datePreset === 'custom') return `Custom (${customStartDate || 'Start'} to ${customEndDate || 'End'})`;
    return 'All Time';
  }, [datePreset, customStartDate, customEndDate]);

  const handleSyncLegacyOrders = async () => {
    setSyncingLegacy(true);
    try {
      const res = await backfillMissingDeliveryFeeTransactions({
        orders,
        codCollections,
        riders,
        existingTransactions: transactions,
      });
      onNotify(
        res.createdCount > 0
          ? `Recorded ${res.createdCount} historical delivered & collected delivery fee transaction(s).`
          : 'All delivered & collected orders are already up to date.'
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSyncingLegacy(false);
    }
  };

  const handleExportCsv = () => {
    const csv = buildRiderDeliveryFeeCsv({
      reportLabel: activeRangeLabel,
      perRider: report.perRider,
      transactions: visibleHistoryTransactions,
    });
    const stamp = formatDateInputToday();
    triggerFileDownload(
      csv,
      `bailen-food-hub-rider-delivery-fees-${datePreset}-${stamp}.csv`,
      'text/csv;charset=utf-8;'
    );
    onNotify('Rider delivery fee report exported to CSV.');
  };

  const handleExportExcel = () => {
    const xml = buildRiderDeliveryFeeExcelXml({
      reportLabel: activeRangeLabel,
      perRider: report.perRider,
      transactions: visibleHistoryTransactions,
    });
    const stamp = formatDateInputToday();
    triggerFileDownload(
      xml,
      `bailen-food-hub-rider-delivery-fees-${datePreset}-${stamp}.xls`,
      'application/vnd.ms-excel;charset=utf-8;'
    );
    onNotify('Rider delivery fee report exported to Excel (.xls).');
  };

  const handleSaveDefaultSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPct = Number(defaultRiderPercent);
    const parsedFixed = Number(defaultFixedAmount);

    if (
      defaultMethod === 'percentage' &&
      (!Number.isFinite(parsedPct) || parsedPct < 0 || parsedPct > 100)
    ) {
      onNotify('Rider commission percentage must be between 0% and 100%.', 'error');
      return;
    }
    if (
      defaultMethod === 'fixed' &&
      (!Number.isFinite(parsedFixed) || parsedFixed < 0 || parsedFixed > 10000)
    ) {
      onNotify('Fixed rider commission amount must be between ₱0 and ₱10,000.', 'error');
      return;
    }

    setSavingDefault(true);
    try {
      await saveDefaultRiderCommissionSetting({
        commissionMethod: defaultMethod,
        riderCommissionPercent: Number.isFinite(parsedPct)
          ? parsedPct
          : DEFAULT_RIDER_COMMISSION_PERCENT,
        fixedRiderCommission: Number.isFinite(parsedFixed)
          ? parsedFixed
          : DEFAULT_FIXED_RIDER_COMMISSION,
        adminUid,
      });
      onNotify(
        defaultMethod === 'percentage'
          ? `Default rider commission saved: ${roundCurrency(parsedPct)}% Rider / ${roundCurrency(100 - parsedPct)}% Platform.`
          : `Default rider commission saved: Fixed ${formatPHP(parsedFixed)} per delivery.`
      );
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingDefault(false);
    }
  };

  const handleSaveRiderRate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRider) return;
    const parsedPct = Number(riderPercentInput);
    const parsedFixed = Number(riderFixedInput);

    if (
      !riderUseDefault &&
      riderMethod === 'percentage' &&
      (!Number.isFinite(parsedPct) || parsedPct < 0 || parsedPct > 100)
    ) {
      onNotify('Individual rider percentage must be between 0% and 100%.', 'error');
      return;
    }
    if (
      !riderUseDefault &&
      riderMethod === 'fixed' &&
      (!Number.isFinite(parsedFixed) || parsedFixed < 0 || parsedFixed > 10000)
    ) {
      onNotify('Individual fixed commission must be between ₱0 and ₱10,000.', 'error');
      return;
    }

    setSavingRiderRate(true);
    try {
      await saveIndividualRiderCommissionSetting({
        rider: editingRider,
        useDefault: riderUseDefault,
        commissionMethod: riderMethod,
        riderCommissionPercent: Number.isFinite(parsedPct)
          ? parsedPct
          : DEFAULT_RIDER_COMMISSION_PERCENT,
        fixedRiderCommission: Number.isFinite(parsedFixed)
          ? parsedFixed
          : DEFAULT_FIXED_RIDER_COMMISSION,
        adminUid,
      });
      onNotify(
        riderUseDefault
          ? `${editingRider.fullName} now uses the platform default commission rate.`
          : riderMethod === 'percentage'
          ? `Updated ${editingRider.fullName} to ${roundCurrency(parsedPct)}% Rider / ${roundCurrency(100 - parsedPct)}% Platform.`
          : `Updated ${editingRider.fullName} to Fixed ${formatPHP(parsedFixed)} per delivery.`
      );
      setEditingRider(null);
    } catch (err) {
      onNotify(formatUserFriendlyError(err), 'error');
    } finally {
      setSavingRiderRate(false);
    }
  };

  const defaultPreview = useMemo(() => {
    const sampleFee = clampNumber(Number(previewSampleFee) || 0, 0, 10000);
    return calculateRiderDeliveryFeeCommission({
      deliveryFee: sampleFee,
      commissionMethod: defaultMethod,
      riderCommissionPercent: clampNumber(Number(defaultRiderPercent) || 0, 0, 100),
      fixedRiderCommission: clampNumber(Number(defaultFixedAmount) || 0, 0, 10000),
      rateSource: 'default',
    });
  }, [previewSampleFee, defaultMethod, defaultRiderPercent, defaultFixedAmount]);

  const modalRiderPreview = useMemo(() => {
    const def = resolveEffectiveCommissionSetting('', commissionSettings);
    return calculateRiderDeliveryFeeCommission({
      deliveryFee: 50,
      commissionMethod: riderUseDefault ? def.commissionMethod : riderMethod,
      riderCommissionPercent: riderUseDefault
        ? def.riderCommissionPercent
        : clampNumber(Number(riderPercentInput) || 0, 0, 100),
      fixedRiderCommission: riderUseDefault
        ? def.fixedRiderCommission
        : clampNumber(Number(riderFixedInput) || 0, 0, 10000),
      rateSource: riderUseDefault ? 'default' : 'rider_override',
    });
  }, [commissionSettings, riderUseDefault, riderMethod, riderPercentInput, riderFixedInput]);

  const renderRateLabel = (riderDocId: string) => {
    const eff = resolveEffectiveCommissionSetting(riderDocId, commissionSettings);
    const label =
      eff.commissionMethod === 'fixed'
        ? `Fixed ${formatPHP(eff.fixedRiderCommission)}/del`
        : `${eff.riderCommissionPercent}% Rider / ${eff.platformCommissionPercent}% Plat`;
    return {
      label,
      isCustom: eff.rateSource === 'rider_override',
    };
  };

  if (mode === 'settings') {
    const parsedDefPct = clampNumber(Number(defaultRiderPercent) || 0, 0, 100);
    const computedPlatformPct = roundCurrency(100 - parsedDefPct);

    return (
      <div className="space-y-6">
        {/* Default Commission Rate Configuration */}
        <section className="bg-white rounded-2xl border border-zinc-200 p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-zinc-900 flex items-center gap-2">
                <Settings2 className="w-5 h-5 text-[#991B1B]" />
                <span>Default Rider Commission Settings</span>
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Applied automatically to all newly approved riders and riders without a custom override.
              </p>
            </div>
            <div className="text-xs text-zinc-500 flex items-center gap-1.5 bg-zinc-50 border border-zinc-200 rounded-lg px-3 py-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
              <span>Previous transactions stay locked at their historical rate</span>
            </div>
          </div>

          <form onSubmit={handleSaveDefaultSettings} className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-7 space-y-4">
              {/* Commission Method Selector */}
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-zinc-700 block">Commission Structure</span>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setDefaultMethod('percentage')}
                    className={`min-h-[46px] px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                      defaultMethod === 'percentage'
                        ? 'bg-[#141416] text-white border-[#141416]'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    <BadgePercent className="w-4 h-4" />
                    <span>Percentage (%) per Delivery</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDefaultMethod('fixed')}
                    className={`min-h-[46px] px-3.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-2 transition-colors ${
                      defaultMethod === 'fixed'
                        ? 'bg-[#141416] text-white border-[#141416]'
                        : 'bg-white text-zinc-700 border-zinc-200 hover:bg-zinc-50'
                    }`}
                  >
                    <Coins className="w-4 h-4" />
                    <span>Fixed Amount (₱) per Delivery</span>
                  </button>
                </div>
              </div>

              {defaultMethod === 'percentage' ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-zinc-700">
                      Rider Commission (%) *
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="0.5"
                      required
                      value={defaultRiderPercent}
                      onChange={(e) => setDefaultRiderPercent(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-zinc-200 text-sm font-bold tabular-nums focus:outline-none focus:border-[#991B1B]"
                    />
                    <span className="text-[11px] text-zinc-500">
                      Percentage of customer delivery fee earned by rider
                    </span>
                  </label>
                  <div className="space-y-1">
                    <span className="text-xs font-semibold text-zinc-700 block">
                      Platform Commission (%)
                    </span>
                    <div className="h-11 px-3.5 rounded-xl border border-zinc-200 bg-zinc-50 flex items-center justify-between text-sm font-bold text-zinc-800 tabular-nums">
                      <span>{computedPlatformPct}%</span>
                      <span className="text-[11px] font-medium text-zinc-500">Auto-balanced</span>
                    </div>
                    <span className="text-[11px] text-zinc-500">
                      Automatically equals 100% minus Rider Commission
                    </span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="block space-y-1">
                    <span className="text-xs font-semibold text-zinc-700">
                      Fixed Rider Commission per Delivery (₱) *
                    </span>
                    <input
                      type="number"
                      min="0"
                      max="10000"
                      step="1"
                      required
                      value={defaultFixedAmount}
                      onChange={(e) => setDefaultFixedAmount(e.target.value)}
                      className="w-full h-11 px-3.5 rounded-xl border border-zinc-200 text-sm font-bold tabular-nums focus:outline-none focus:border-[#991B1B]"
                    />
                  </label>
                  <p className="text-[11px] text-zinc-500">
                    Platform receives the remaining delivery fee balance. If a delivery fee is lower than the fixed amount, rider earning is capped at the delivery fee so platform commission never goes negative.
                  </p>
                </div>
              )}

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={savingDefault}
                  className="min-h-[44px] px-5 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50 inline-flex items-center gap-2 transition-colors"
                >
                  <Save className="w-4 h-4" />
                  <span>{savingDefault ? 'Saving...' : 'Save Default Commission Settings'}</span>
                </button>
              </div>
            </div>

            {/* Live Calculation Preview Card */}
            <div className="lg:col-span-5 rounded-2xl bg-zinc-50 border border-zinc-200 p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-zinc-900 uppercase tracking-wider">
                  Live Calculation Preview
                </p>
                <label className="flex items-center gap-1.5 text-xs text-zinc-600">
                  <span>Test Fee: ₱</span>
                  <input
                    type="number"
                    min="0"
                    max="10000"
                    step="5"
                    value={previewSampleFee}
                    onChange={(e) => setPreviewSampleFee(e.target.value)}
                    className="w-20 h-8 px-2 rounded-lg border border-zinc-200 bg-white text-xs font-bold text-zinc-900 tabular-nums"
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="rounded-xl bg-white border border-zinc-200 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-zinc-500">
                    Delivery Fee
                  </p>
                  <p className="text-sm font-extrabold text-zinc-900 tabular-nums mt-0.5">
                    {formatPHP(defaultPreview.deliveryFee)}
                  </p>
                </div>
                <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">
                    Rider Earnings
                  </p>
                  <p className="text-sm font-extrabold text-emerald-800 tabular-nums mt-0.5">
                    {formatPHP(defaultPreview.riderEarnings)}
                  </p>
                  <p className="text-[10px] text-emerald-700 tabular-nums">
                    {defaultPreview.riderCommissionPercent}%
                  </p>
                </div>
                <div className="rounded-xl bg-amber-50 border border-amber-200 p-2.5">
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-amber-800">
                    Platform
                  </p>
                  <p className="text-sm font-extrabold text-amber-900 tabular-nums mt-0.5">
                    {formatPHP(defaultPreview.platformCommission)}
                  </p>
                  <p className="text-[10px] text-amber-800 tabular-nums">
                    {defaultPreview.platformCommissionPercent}%
                  </p>
                </div>
              </div>

              <p className="text-[11px] text-zinc-600 leading-relaxed">
                {defaultPreview.calculationDetails}
              </p>
            </div>
          </form>
        </section>

        {/* Individual Rider Commission Rates */}
        <section className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
          <div className="p-5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold text-zinc-900 flex items-center gap-2">
                <UserCog className="w-5 h-5 text-[#991B1B]" />
                <span>Individual Rider Commission Rates ({riders.length})</span>
              </h2>
              <p className="text-xs text-zinc-500 mt-0.5">
                Assign custom percentage or fixed commission rates to specific riders, or keep them on the platform default.
              </p>
            </div>
          </div>

          {riders.length === 0 ? (
            <div className="p-10 text-center text-sm text-zinc-500">
              No registered riders found yet.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                    <th className="px-4 py-3">Rider</th>
                    <th className="px-4 py-3">Account</th>
                    <th className="px-4 py-3">Rate Source</th>
                    <th className="px-4 py-3">Effective Rate</th>
                    <th className="px-4 py-3 text-right">₱50 Fee Split</th>
                    <th className="px-4 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-100 text-xs">
                  {riders.map((rider) => {
                    const eff = resolveEffectiveCommissionSetting(rider.id, commissionSettings);
                    const preview50 = calculateRiderDeliveryFeeCommission({
                      deliveryFee: 50,
                      commissionMethod: eff.commissionMethod,
                      riderCommissionPercent: eff.riderCommissionPercent,
                      fixedRiderCommission: eff.fixedRiderCommission,
                      rateSource: eff.rateSource,
                    });
                    const rateInfo = renderRateLabel(rider.id);

                    return (
                      <tr key={rider.id} className="hover:bg-zinc-50/70">
                        <td className="px-4 py-3">
                          <p className="font-bold text-zinc-900">{rider.fullName}</p>
                          <p className="text-[11px] text-zinc-500">
                            {rider.riderId} · {rider.email}
                          </p>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`text-[11px] font-bold ${
                              rider.isActive ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {rider.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-bold ${
                              rateInfo.isCustom
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-zinc-100 text-zinc-700'
                            }`}
                          >
                            {rateInfo.isCustom ? 'Custom Override' : 'Platform Default'}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-semibold text-zinc-900 tabular-nums">
                          {rateInfo.label}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums text-zinc-700">
                          <span className="font-bold text-emerald-700">
                            {formatPHP(preview50.riderEarnings)}
                          </span>
                          <span className="text-zinc-400"> / </span>
                          <span className="font-semibold text-amber-800">
                            {formatPHP(preview50.platformCommission)}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => openEditRiderRate(rider)}
                            className="h-8 px-3 rounded-lg border border-zinc-200 bg-white text-xs font-bold text-zinc-800 hover:bg-zinc-100 transition-colors"
                          >
                            Edit Rate
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Individual Rider Rate Modal */}
        {editingRider && (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
            <form
              onSubmit={handleSaveRiderRate}
              className="w-full max-w-md bg-white rounded-2xl p-6 space-y-4 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-bold uppercase tracking-wider text-[#991B1B]">
                    Individual Rider Commission
                  </p>
                  <h3 className="font-display text-lg font-bold text-zinc-900">
                    {editingRider.fullName} ({editingRider.riderId})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingRider(null)}
                  className="p-1 text-zinc-500 hover:text-zinc-900"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRiderUseDefault(true)}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold transition-colors ${
                    riderUseDefault
                      ? 'bg-[#141416] text-white border-[#141416]'
                      : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  Use Default Rate
                </button>
                <button
                  type="button"
                  onClick={() => setRiderUseDefault(false)}
                  className={`min-h-[42px] rounded-xl border text-xs font-bold transition-colors ${
                    !riderUseDefault
                      ? 'bg-[#991B1B] text-white border-[#991B1B]'
                      : 'border-zinc-200 text-zinc-700 hover:bg-zinc-50'
                  }`}
                >
                  Custom Rider Rate
                </button>
              </div>

              {!riderUseDefault && (
                <div className="space-y-3 pt-1">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setRiderMethod('percentage')}
                      className={`h-10 rounded-xl border text-xs font-bold ${
                        riderMethod === 'percentage'
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'border-zinc-200 text-zinc-700'
                      }`}
                    >
                      Percentage (%)
                    </button>
                    <button
                      type="button"
                      onClick={() => setRiderMethod('fixed')}
                      className={`h-10 rounded-xl border text-xs font-bold ${
                        riderMethod === 'fixed'
                          ? 'bg-zinc-900 text-white border-zinc-900'
                          : 'border-zinc-200 text-zinc-700'
                      }`}
                    >
                      Fixed Amount (₱)
                    </button>
                  </div>

                  {riderMethod === 'percentage' ? (
                    <div className="grid grid-cols-2 gap-3">
                      <label className="block space-y-1">
                        <span className="text-xs font-semibold text-zinc-700">Rider % *</span>
                        <input
                          type="number"
                          min="0"
                          max="100"
                          step="0.5"
                          required
                          value={riderPercentInput}
                          onChange={(e) => setRiderPercentInput(e.target.value)}
                          className="w-full h-11 px-3 rounded-xl border border-zinc-200 text-sm font-bold tabular-nums focus:outline-none focus:border-[#991B1B]"
                        />
                      </label>
                      <div className="space-y-1">
                        <span className="text-xs font-semibold text-zinc-700 block">Platform %</span>
                        <div className="h-11 px-3 rounded-xl border border-zinc-200 bg-zinc-50 flex items-center text-sm font-bold text-zinc-800 tabular-nums">
                          {roundCurrency(100 - clampNumber(Number(riderPercentInput) || 0, 0, 100))}%
                        </div>
                      </div>
                    </div>
                  ) : (
                    <label className="block space-y-1">
                      <span className="text-xs font-semibold text-zinc-700">
                        Fixed Rider Commission (₱ per delivery) *
                      </span>
                      <input
                        type="number"
                        min="0"
                        max="10000"
                        step="1"
                        required
                        value={riderFixedInput}
                        onChange={(e) => setRiderFixedInput(e.target.value)}
                        className="w-full h-11 px-3 rounded-xl border border-zinc-200 text-sm font-bold tabular-nums focus:outline-none focus:border-[#991B1B]"
                      />
                    </label>
                  )}
                </div>
              )}

              <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3 text-xs space-y-1">
                <p className="font-bold text-zinc-800">Preview on ₱50.00 Delivery Fee</p>
                <p className="text-zinc-600 tabular-nums">
                  Rider Earnings:{' '}
                  <strong className="text-emerald-700">
                    {formatPHP(modalRiderPreview.riderEarnings)}
                  </strong>{' '}
                  · Platform:{' '}
                  <strong className="text-amber-800">
                    {formatPHP(modalRiderPreview.platformCommission)}
                  </strong>
                </p>
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingRider(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingRiderRate}
                  className="flex-1 min-h-[44px] rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50"
                >
                  {savingRiderRate ? 'Saving...' : 'Save Rider Rate'}
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  // === REPORTS & FINANCIAL HISTORY VIEW ===
  return (
    <div className="space-y-6">
      {/* 5 Top KPI Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            Today&apos;s Delivery Fees
          </p>
          <p className="text-2xl font-extrabold text-zinc-900 mt-1 tabular-nums">
            {formatPHP(report.overall.todayDeliveryFees)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Collected today (all riders)</p>
        </div>

        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            This Week&apos;s Fees
          </p>
          <p className="text-2xl font-extrabold text-zinc-900 mt-1 tabular-nums">
            {formatPHP(report.overall.weekDeliveryFees)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Mon–Sun collected fees</p>
        </div>

        <div className="bg-white rounded-2xl border border-zinc-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-zinc-500">
            This Month&apos;s Fees
          </p>
          <p className="text-2xl font-extrabold text-zinc-900 mt-1 tabular-nums">
            {formatPHP(report.overall.monthDeliveryFees)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1">Current calendar month</p>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 flex items-center gap-1">
            <Wallet className="w-3.5 h-3.5" />
            <span>Total Rider Earnings</span>
          </p>
          <p className="text-2xl font-extrabold text-emerald-800 mt-1 tabular-nums">
            {formatPHP(report.overall.filteredRiderCommission)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1 tabular-nums">
            Net after commission · All-time {formatPHP(report.overall.allTimeRiderCommission)}
          </p>
        </div>

        <div className="bg-white rounded-2xl border border-amber-200 p-4">
          <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 flex items-center gap-1">
            <TrendingUp className="w-3.5 h-3.5" />
            <span>Platform Commission</span>
          </p>
          <p className="text-2xl font-extrabold text-amber-900 mt-1 tabular-nums">
            {formatPHP(report.overall.filteredPlatformCommission)}
          </p>
          <p className="text-[11px] text-zinc-500 mt-1 tabular-nums">
            Filtered range · All-time {formatPHP(report.overall.allTimePlatformCommission)}
          </p>
        </div>
      </div>

      {/* Filters, Date Range & Export Bar */}
      <section className="bg-white rounded-2xl border border-zinc-200 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'daily', label: 'Daily' },
                { id: 'weekly', label: 'Weekly' },
                { id: 'monthly', label: 'Monthly' },
                { id: 'custom', label: 'Custom Range' },
                { id: 'all', label: 'All Time' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setDatePreset(opt.id)}
                className={`h-9 px-3.5 rounded-xl text-xs font-bold transition-colors ${
                  datePreset === opt.id
                    ? 'bg-[#141416] text-white'
                    : 'bg-zinc-100 text-zinc-700 hover:bg-zinc-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {missingLegacyCount > 0 && (
              <button
                type="button"
                disabled={syncingLegacy}
                onClick={handleSyncLegacyOrders}
                className="h-9 px-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 text-xs font-bold hover:bg-amber-100 disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingLegacy ? 'animate-spin' : ''}`} />
                <span>Sync {missingLegacyCount} Past Collected</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExportCsv}
              className="h-9 px-3.5 rounded-xl border border-zinc-200 bg-white text-zinc-800 text-xs font-bold hover:bg-zinc-50 inline-flex items-center gap-1.5"
            >
              <ArrowDownToLine className="w-3.5 h-3.5" />
              <span>Export CSV</span>
            </button>
            <button
              type="button"
              onClick={handleExportExcel}
              className="h-9 px-3.5 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] inline-flex items-center gap-1.5"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-3 pt-1 border-t border-zinc-100">
          {datePreset === 'custom' && (
            <>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-zinc-600 flex items-center gap-1">
                  <Calendar className="w-3 h-3" />
                  <span>Start Date</span>
                </span>
                <input
                  type="date"
                  value={customStartDate}
                  onChange={(e) => setCustomStartDate(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#991B1B]"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-zinc-600 flex items-center gap-1">
                  <Calendar className="w-3 h-3" />
                  <span>End Date</span>
                </span>
                <input
                  type="date"
                  value={customEndDate}
                  onChange={(e) => setCustomEndDate(e.target.value)}
                  className="h-9 px-3 rounded-xl border border-zinc-200 text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#991B1B]"
                />
              </label>
            </>
          )}

          <label className="space-y-1 min-w-[200px]">
            <span className="text-[11px] font-semibold text-zinc-600 block">Filter by Rider</span>
            <select
              value={selectedRiderFilter}
              onChange={(e) => setSelectedRiderFilter(e.target.value)}
              className="w-full h-9 px-3 rounded-xl border border-zinc-200 bg-white text-xs font-semibold text-zinc-800 focus:outline-none focus:border-[#991B1B]"
            >
              <option value="all">All Riders ({riders.length})</option>
              {riders.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.fullName} ({r.riderId})
                </option>
              ))}
            </select>
          </label>

          <div className="ml-auto text-xs text-zinc-500 flex items-center gap-1.5">
            <Info className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
            <span>
              Showing <strong className="text-zinc-800">{activeRangeLabel}</strong> ·{' '}
              <strong className="text-zinc-800 tabular-nums">
                {report.overall.filteredDeliveriesCount}
              </strong>{' '}
              delivered &amp; collected orders ({formatPHP(report.overall.filteredDeliveryFees)} total fees)
            </span>
          </div>
        </div>
      </section>

      {/* Per-Rider Breakdown Table */}
      <section className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
        <div className="p-5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-900">
              Per-Rider Delivery Fee &amp; Commission Breakdown
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Daily, weekly, monthly, and filtered totals per rider — only delivered orders with confirmed delivery fee collection are counted.
            </p>
          </div>
          {onOpenSettingsTab && (
            <button
              type="button"
              onClick={onOpenSettingsTab}
              className="h-9 px-3.5 rounded-xl border border-zinc-200 text-xs font-bold text-zinc-700 hover:bg-zinc-50 inline-flex items-center gap-1.5"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>Edit Commission Rates</span>
            </button>
          )}
        </div>

        {report.perRider.length === 0 ? (
          <div className="p-10 text-center text-sm text-zinc-500">
            No riders available for this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-3">Rider</th>
                  <th className="px-4 py-3">Active Rate</th>
                  <th className="px-4 py-3 text-right">Deliveries</th>
                  <th className="px-4 py-3 text-right">Today</th>
                  <th className="px-4 py-3 text-right">This Week</th>
                  <th className="px-4 py-3 text-right">This Month</th>
                  <th className="px-4 py-3 text-right">Filtered Fees</th>
                  <th className="px-4 py-3 text-right">Rider Earnings (Net)</th>
                  <th className="px-4 py-3 text-right">Platform Comm.</th>
                  <th className="px-4 py-3 text-right">History</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-xs">
                {report.perRider.map((row) => {
                  const rateInfo = renderRateLabel(row.riderDocId);
                  return (
                    <tr key={row.riderDocId} className="hover:bg-zinc-50/70">
                      <td className="px-4 py-3">
                        <p className="font-bold text-zinc-900">{row.riderName}</p>
                        <p className="text-[11px] text-zinc-500">{row.riderId}</p>
                      </td>
                      <td className="px-4 py-3">
                        <span className="font-semibold text-zinc-800">{rateInfo.label}</span>
                        {rateInfo.isCustom && (
                          <span className="ml-1.5 text-[10px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                            Custom
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-zinc-900 tabular-nums">
                        {row.totalDeliveriesFiltered}
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-700 tabular-nums">
                        {formatPHP(row.todayDeliveryFees)}
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-700 tabular-nums">
                        {formatPHP(row.weekDeliveryFees)}
                      </td>
                      <td className="px-4 py-3 text-right text-zinc-700 tabular-nums">
                        {formatPHP(row.monthDeliveryFees)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-zinc-900 tabular-nums">
                        {formatPHP(row.filteredDeliveryFees)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-emerald-700 tabular-nums">
                        {formatPHP(row.filteredNetDeliveryFeeEarnings)}
                      </td>
                      <td className="px-4 py-3 text-right font-bold text-amber-800 tabular-nums">
                        {formatPHP(row.filteredPlatformCommission)}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          onClick={() =>
                            setSelectedRiderFilter(
                              selectedRiderFilter === row.riderDocId ? 'all' : row.riderDocId
                            )
                          }
                          className={`h-8 px-2.5 rounded-lg border text-[11px] font-bold transition-colors ${
                            selectedRiderFilter === row.riderDocId
                              ? 'bg-[#141416] text-white border-[#141416]'
                              : 'border-zinc-200 text-zinc-700 hover:bg-zinc-100'
                          }`}
                        >
                          {selectedRiderFilter === row.riderDocId ? 'Showing' : 'Filter'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-zinc-900 text-white text-xs font-bold">
                  <td className="px-4 py-3" colSpan={2}>
                    Overall Summary ({report.perRider.length} rider{report.perRider.length === 1 ? '' : 's'})
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {report.overall.filteredDeliveriesCount}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatPHP(
                      report.perRider.reduce((s, r) => roundCurrency(s + r.todayDeliveryFees), 0)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatPHP(
                      report.perRider.reduce((s, r) => roundCurrency(s + r.weekDeliveryFees), 0)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatPHP(
                      report.perRider.reduce((s, r) => roundCurrency(s + r.monthDeliveryFees), 0)
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatPHP(report.overall.filteredDeliveryFees)}
                  </td>
                  <td className="px-4 py-3 text-right text-emerald-300 tabular-nums">
                    {formatPHP(report.overall.filteredNetDeliveryFeeEarnings)}
                  </td>
                  <td className="px-4 py-3 text-right text-amber-300 tabular-nums">
                    {formatPHP(report.overall.filteredPlatformCommission)}
                  </td>
                  <td className="px-4 py-3" />
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Detailed Rider Financial Transaction History */}
      <section className="bg-white rounded-2xl border border-zinc-200 overflow-hidden">
        <div className="p-5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-bold text-zinc-900 flex items-center gap-2">
              <History className="w-5 h-5 text-[#991B1B]" />
              <span>Rider Financial Transaction History ({visibleHistoryTransactions.length})</span>
            </h2>
            <p className="text-xs text-zinc-500 mt-0.5">
              Immutable commission records locked at delivery completion — pending, cancelled, and uncollected fees are strictly excluded.
            </p>
          </div>
          <div className="relative w-full sm:w-64">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={historySearch}
              onChange={(e) => setHistorySearch(e.target.value)}
              placeholder="Search order, rider, customer..."
              className="w-full h-9 pl-9 pr-3 rounded-xl border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
            />
          </div>
        </div>

        {visibleHistoryTransactions.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Coins className="w-8 h-8 text-zinc-300 mx-auto" />
            <p className="text-sm font-bold text-zinc-800">
              No collected delivery fee transactions in this range
            </p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Delivery fee commissions are calculated automatically whenever a rider completes a delivery and confirms COD collection.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-zinc-50 border-b border-zinc-200 text-[11px] font-bold uppercase tracking-wider text-zinc-500">
                  <th className="px-4 py-3">Order</th>
                  <th className="px-4 py-3">Delivery Date</th>
                  <th className="px-4 py-3">Rider</th>
                  <th className="px-4 py-3 text-right">Delivery Fee</th>
                  <th className="px-4 py-3 text-right">Total Collected</th>
                  <th className="px-4 py-3 text-right">Rider Comm.</th>
                  <th className="px-4 py-3 text-right">Platform Comm.</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Calculation</th>
                  <th className="px-4 py-3 text-right">Details</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100 text-xs">
                {visibleHistoryTransactions.slice(0, 150).map((tx) => (
                  <tr key={tx.transactionId} className="hover:bg-zinc-50/70">
                    <td className="px-4 py-3">
                      <p className="font-bold text-zinc-900">{tx.orderNumber}</p>
                      <p className="text-[11px] text-zinc-500 font-mono truncate max-w-[140px]">
                        {tx.orderId}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-zinc-600 tabular-nums whitespace-nowrap">
                      {formatDateTime(tx.collectedAtMs || tx.deliveredAtMs || tx.createdAt)}
                    </td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-zinc-900">{tx.riderName}</p>
                      <p className="text-[11px] text-zinc-500">
                        {tx.customerName} · Brgy. {tx.barangay || 'Bailen'}
                      </p>
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-zinc-900 tabular-nums">
                      {formatPHP(tx.deliveryFee)}
                    </td>
                    <td className="px-4 py-3 text-right text-zinc-700 tabular-nums">
                      {formatPHP(tx.totalAmountCollected)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-emerald-700 tabular-nums">
                      {formatPHP(tx.riderEarnings)}
                    </td>
                    <td className="px-4 py-3 text-right font-bold text-amber-800 tabular-nums">
                      {formatPHP(tx.platformCommission)}
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Collected</span>
                      </span>
                    </td>
                    <td className="px-4 py-3 text-[11px] text-zinc-600 max-w-[220px] truncate">
                      {tx.commissionMethod === 'fixed'
                        ? `Fixed ${formatPHP(tx.fixedRiderCommission)} (${tx.rateSource === 'rider_override' ? 'Custom' : 'Default'})`
                        : `${tx.riderCommissionPercent}% / ${tx.platformCommissionPercent}% (${tx.rateSource === 'rider_override' ? 'Custom' : 'Default'})`}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setInspectTx(tx)}
                        className="h-8 px-2.5 rounded-lg border border-zinc-200 text-zinc-700 hover:bg-zinc-100 inline-flex items-center gap-1 text-[11px] font-bold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>View</span>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Commission Calculation Audit Detail Modal */}
      {inspectTx && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl p-6 space-y-4 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-bold uppercase tracking-wider text-emerald-700">
                  Immutable Commission Record
                </p>
                <h3 className="font-display text-lg font-bold text-zinc-900">
                  {inspectTx.orderNumber} · {inspectTx.riderName}
                </h3>
                <p className="text-[11px] text-zinc-500 font-mono">Order ID: {inspectTx.orderId}</p>
              </div>
              <button
                type="button"
                onClick={() => setInspectTx(null)}
                className="p-1 text-zinc-500 hover:text-zinc-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="rounded-xl bg-zinc-50 border border-zinc-200 p-3">
                <p className="text-[11px] text-zinc-500">Delivery Fee</p>
                <p className="text-base font-extrabold text-zinc-900 tabular-nums">
                  {formatPHP(inspectTx.deliveryFee)}
                </p>
              </div>
              <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3">
                <p className="text-[11px] text-emerald-700">Rider Earnings</p>
                <p className="text-base font-extrabold text-emerald-900 tabular-nums">
                  {formatPHP(inspectTx.riderEarnings)}
                </p>
              </div>
              <div className="rounded-xl bg-amber-50 border border-amber-200 p-3">
                <p className="text-[11px] text-amber-800">Platform Comm.</p>
                <p className="text-base font-extrabold text-amber-900 tabular-nums">
                  {formatPHP(inspectTx.platformCommission)}
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-zinc-200 divide-y divide-zinc-100 text-xs">
              <div className="px-3.5 py-2.5 flex justify-between gap-3">
                <span className="text-zinc-500">Delivery Date</span>
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {formatDateTime(inspectTx.collectedAtMs || inspectTx.deliveredAtMs)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between gap-3">
                <span className="text-zinc-500">Customer &amp; Barangay</span>
                <span className="font-semibold text-zinc-900">
                  {inspectTx.customerName} · Brgy. {inspectTx.barangay || 'Bailen'}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between gap-3">
                <span className="text-zinc-500">Total COD Collected</span>
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {formatPHP(inspectTx.totalAmountCollected)}
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between gap-3">
                <span className="text-zinc-500">Commission Method</span>
                <span className="font-semibold text-zinc-900 capitalize">
                  {inspectTx.commissionMethod} (
                  {inspectTx.rateSource === 'rider_override' ? 'Individual Rate' : 'Default Rate'})
                </span>
              </div>
              <div className="px-3.5 py-2.5 flex justify-between gap-3">
                <span className="text-zinc-500">Rate Snapshot</span>
                <span className="font-semibold text-zinc-900 tabular-nums">
                  {inspectTx.commissionMethod === 'fixed'
                    ? `Fixed ${formatPHP(inspectTx.fixedRiderCommission)} (${inspectTx.riderCommissionPercent}% effective)`
                    : `${inspectTx.riderCommissionPercent}% Rider / ${inspectTx.platformCommissionPercent}% Platform`}
                </span>
              </div>
              <div className="px-3.5 py-2.5 space-y-1">
                <span className="text-zinc-500 block">Calculation Formula</span>
                <p className="font-medium text-zinc-800 leading-relaxed">
                  {inspectTx.calculationDetails}
                </p>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setInspectTx(null)}
                className="min-h-[42px] px-5 rounded-xl bg-[#141416] text-white text-xs font-bold hover:bg-zinc-800"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
