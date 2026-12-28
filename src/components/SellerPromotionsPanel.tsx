import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  PauseCircle,
  PlayCircle,
  Plus,
  Tag,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import {
  buildPromoFinancialReport,
  deleteUnusedPromoCode,
  formatPromoBadgeLabel,
  getPromoLifecycleStatus,
  normalizePromoCode,
  savePromoCode,
  subscribeToSellerPromoCodes,
  subscribeToSellerPromoRedemptions,
  togglePromoCodeFlags,
} from '../lib/promoService';
import { formatPesoAmount, subscribeToSellerWallet } from '../lib/sellerWallet';
import type {
  MarketplaceStore,
  PromoCode,
  PromoDiscountType,
  PromoRedemption,
  PromoScope,
  SellerWallet,
  VendorProduct,
} from '../types';

interface SellerPromotionsPanelProps {
  sellerUid: string;
  store: MarketplaceStore;
  products: VendorProduct[];
  onNotify?: (title: string, message: string, type?: 'success' | 'error' | 'info') => void;
}

function toLocalDateTimeInput(ms: number): string {
  if (!ms || ms <= 0) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function fromLocalDateTimeInput(value: string): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export const SellerPromotionsPanel: React.FC<SellerPromotionsPanelProps> = ({
  sellerUid,
  store,
  products,
  onNotify,
}) => {
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [redemptions, setRedemptions] = useState<PromoRedemption[]>([]);
  const [wallet, setWallet] = useState<SellerWallet | null>(null);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'promos' | 'reports'>('promos');

  const [showForm, setShowForm] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [discountType, setDiscountType] = useState<PromoDiscountType>('fixed');
  const [discountValue, setDiscountValue] = useState('30');
  const [scope, setScope] = useState<PromoScope>('store');
  const [selectedDishIds, setSelectedDishIds] = useState<string[]>([]);
  const [minOrderAmount, setMinOrderAmount] = useState('0');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState('0');
  const [maxTotalRedemptions, setMaxTotalRedemptions] = useState('0');
  const [maxRedemptionsPerCustomer, setMaxRedemptionsPerCustomer] = useState('1');
  const [startDate, setStartDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [isActive, setIsActive] = useState(true);

  useEffect(() => {
    const unsubPromos = subscribeToSellerPromoCodes(
      sellerUid,
      (list) => {
        setPromos(list.filter((p) => p.storeId === store.storeId || p.ownerUid === sellerUid));
        setLoading(false);
      },
      () => setLoading(false)
    );
    const unsubRedemptions = subscribeToSellerPromoRedemptions(sellerUid, (rows) => {
      setRedemptions(rows);
    });
    const unsubWallet = subscribeToSellerWallet(sellerUid, (w) => {
      setWallet(w);
    });
    return () => {
      unsubPromos();
      unsubRedemptions();
      unsubWallet();
    };
  }, [sellerUid, store.storeId]);

  const earningBalance = wallet?.availableBalance ?? 0;
  const reservedPromo = wallet?.reservedPromoBalance ?? 0;
  const totalPromoShipSpent = wallet?.totalPromoShippingSpent ?? 0;

  const stats = useMemo(() => {
    let active = 0;
    let expired = 0;
    let remainingTotal = 0;
    let hasUnlimited = false;
    for (const p of promos) {
      const st = getPromoLifecycleStatus(p);
      if (st === 'active') active += 1;
      if (st === 'expired') expired += 1;
      if (p.maxTotalRedemptions > 0) {
        remainingTotal += Math.max(0, p.maxTotalRedemptions - p.usedCount);
      } else {
        hasUnlimited = true;
      }
    }
    const report = buildPromoFinancialReport(redemptions, 'all');
    return {
      active,
      expired,
      remainingLabel: hasUnlimited ? `${remainingTotal}+ (∞)` : String(remainingTotal),
      totalRedemptions: report.activeRedemptions,
      totalDiscountsGranted: report.totalSellerFundedDiscounts,
      totalFreeShippingExpenses: report.totalSellerFundedFreeShipping,
      ordersGenerated: report.ordersGeneratedCount,
      report,
    };
  }, [promos, redemptions]);

  const resetForm = () => {
    setEditingCode(null);
    setCode('');
    setTitle('');
    setDescription('');
    setDiscountType('fixed');
    setDiscountValue('30');
    setScope('store');
    setSelectedDishIds([]);
    setMinOrderAmount('0');
    setMaxDiscountAmount('0');
    setMaxTotalRedemptions('0');
    setMaxRedemptionsPerCustomer('1');
    setStartDate('');
    setExpiryDate('');
    setIsActive(true);
    setFormError('');
  };

  const openEdit = (p: PromoCode) => {
    setEditingCode(p.code);
    setCode(p.code);
    setTitle(p.title);
    setDescription(p.description);
    setDiscountType(p.discountType);
    setDiscountValue(String(p.discountValue));
    setScope(p.scope === 'dish' ? 'dish' : 'store');
    setSelectedDishIds(p.applicableDishIds);
    setMinOrderAmount(String(p.minOrderAmount));
    setMaxDiscountAmount(String(p.maxDiscountAmount));
    setMaxTotalRedemptions(String(p.maxTotalRedemptions));
    setMaxRedemptionsPerCustomer(String(p.maxRedemptionsPerCustomer));
    setStartDate(toLocalDateTimeInput(p.startAtMs));
    setExpiryDate(toLocalDateTimeInput(p.expiresAtMs));
    setIsActive(p.isActive);
    setFormError('');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const normalized = normalizePromoCode(code);
      await savePromoCode({
        isEditing: Boolean(editingCode),
        code: normalized,
        title,
        description,
        ownerRole: 'seller',
        fundingSource: 'seller',
        ownerUid: sellerUid,
        storeId: store.storeId,
        storeName: store.name,
        scope: scope === 'dish' ? 'dish' : 'store',
        applicableStoreIds: [store.storeId],
        applicableDishIds: scope === 'dish' ? selectedDishIds : [],
        discountType,
        discountValue: Number(discountValue || 0),
        minOrderAmount: Number(minOrderAmount || 0),
        maxDiscountAmount: Number(maxDiscountAmount || 0),
        allowStacking: false,
        startAtMs: fromLocalDateTimeInput(startDate),
        expiresAtMs: fromLocalDateTimeInput(expiryDate),
        maxTotalRedemptions: Number(maxTotalRedemptions || 0),
        maxRedemptionsPerCustomer: Number(maxRedemptionsPerCustomer || 0),
        isActive,
        isPaused: false,
        actorUid: sellerUid,
      });
      onNotify?.(
        editingCode ? 'Promotion Updated' : 'Promotion Created',
        `Promo "${normalized}" is ready for your store.`,
        'success'
      );
      setShowForm(false);
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save promotion.');
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePaused = async (p: PromoCode) => {
    try {
      await togglePromoCodeFlags(p.code, { isPaused: !p.isPaused });
      onNotify?.(
        p.isPaused ? 'Promo Resumed' : 'Promo Paused',
        `"${p.code}" is now ${p.isPaused ? 'active' : 'paused'}.`,
        'success'
      );
    } catch (err) {
      onNotify?.(
        'Update Failed',
        err instanceof Error ? err.message : 'Could not update promo.',
        'error'
      );
    }
  };

  const handleToggleActive = async (p: PromoCode) => {
    try {
      await togglePromoCodeFlags(p.code, { isActive: !p.isActive });
      onNotify?.(
        p.isActive ? 'Promo Deactivated' : 'Promo Activated',
        `"${p.code}" is now ${p.isActive ? 'inactive' : 'active'}.`,
        'success'
      );
    } catch (err) {
      onNotify?.(
        'Update Failed',
        err instanceof Error ? err.message : 'Could not update promo.',
        'error'
      );
    }
  };

  const handleDelete = async (p: PromoCode) => {
    try {
      await deleteUnusedPromoCode(p);
      onNotify?.('Promo Deleted', `Deleted unused promo "${p.code}".`, 'success');
    } catch (err) {
      onNotify?.(
        'Cannot Delete Promo',
        err instanceof Error ? err.message : 'Failed to delete promo.',
        'error'
      );
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-rose-600">
            <Tag className="h-3.5 w-3.5" />
            Promotions & Discounts
          </div>
          <h2 className="mt-1 text-lg font-bold text-slate-900">{store.name} Promotions</h2>
          <p className="text-xs text-slate-500">
            Create fixed, percentage, or seller-funded Free Shipping promos for your store or selected dishes.
          </p>
        </div>
        <button
          type="button"
          disabled={store.approvalStatus !== 'APPROVED' || !store.isActive}
          onClick={() => {
            resetForm();
            setShowForm(true);
          }}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-45 disabled:cursor-not-allowed"
        >
          <Plus className="h-4 w-4" />
          {store.approvalStatus === 'SUSPENDED' ? 'Suspended (Blocked)' : 'New Store Promo'}
        </button>
      </div>

      {(store.approvalStatus !== 'APPROVED' || !store.isActive) && (
        <div className="flex items-start gap-2.5 rounded-2xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-600 mt-0.5" />
          <span>
            Promotions and new marketing campaigns are paused while your store status is{' '}
            <strong>{store.approvalStatus}</strong>. Your existing promo history remains preserved.
          </span>
        </div>
      )}

      {/* Earning Balance Free Shipping Banner */}
      <div className="flex flex-col gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <div className="rounded-xl bg-amber-100 p-2 text-amber-700">
            <Wallet className="h-5 w-5" />
          </div>
          <div>
            <div className="text-sm font-bold text-amber-900">
              Free Shipping Funding Balance: {formatPesoAmount(earningBalance)}
            </div>
            <p className="mt-0.5 text-xs text-amber-800">
              Seller-funded Free Shipping is strictly reserved from your <strong>Earning Balance</strong> when you accept an order. Your Top-Up Balance cannot be used for free shipping, and rider compensation stays fully intact.
            </p>
          </div>
        </div>
        <div className="flex shrink-0 gap-3 text-right text-xs">
          <div>
            <div className="text-amber-700">Reserved</div>
            <div className="font-bold text-amber-900">{formatPesoAmount(reservedPromo)}</div>
          </div>
          <div>
            <div className="text-amber-700">Total Spent</div>
            <div className="font-bold text-amber-900">{formatPesoAmount(totalPromoShipSpent)}</div>
          </div>
        </div>
      </div>

      {/* KPIs */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Active / Expired</div>
          <div className="mt-1 text-xl font-bold text-slate-900">
            {stats.active} <span className="text-sm font-medium text-slate-400">/ {stats.expired}</span>
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            Remaining uses: {stats.remainingLabel}
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Orders Generated</div>
          <div className="mt-1 text-xl font-bold text-emerald-700">{stats.ordersGenerated}</div>
          <div className="mt-0.5 text-[11px] text-slate-500">
            {stats.totalRedemptions} redemptions
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Free Shipping Expense</div>
          <div className="mt-1 text-xl font-bold text-amber-700">
            {formatPesoAmount(stats.totalFreeShippingExpenses)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Seller-funded shipping</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Total Promo Expense</div>
          <div className="mt-1 text-xl font-bold text-rose-600">
            {formatPesoAmount(stats.totalDiscountsGranted)}
          </div>
          <div className="mt-0.5 text-[11px] text-slate-500">Discounts + free shipping</div>
        </div>
      </div>

      {/* View Switch */}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setView('promos')}
          className={`rounded-xl px-4 py-2 text-xs font-semibold ${
            view === 'promos' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          My Promo Codes ({promos.length})
        </button>
        <button
          type="button"
          onClick={() => setView('reports')}
          className={`rounded-xl px-4 py-2 text-xs font-semibold ${
            view === 'reports' ? 'bg-slate-900 text-white' : 'bg-white text-slate-600 border border-slate-200'
          }`}
        >
          Usage & Performance Report ({redemptions.length})
        </button>
      </div>

      {view === 'promos' ? (
        loading ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
            Loading promotions...
          </div>
        ) : promos.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
            <Truck className="mx-auto h-8 w-8 text-slate-300" />
            <p className="mt-2 text-sm font-medium text-slate-700">No store promotions yet</p>
            <p className="mt-1 text-xs text-slate-500">
              Create your first promo code or seller-funded Free Shipping offer to attract more orders.
            </p>
          </div>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            {promos.map((p) => {
              const lifecycle = getPromoLifecycleStatus(p);
              return (
                <div
                  key={p.code}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-sm font-bold text-white">
                          {p.code}
                        </span>
                        <span className="rounded-lg bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700">
                          {formatPromoBadgeLabel(p)}
                        </span>
                        <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-semibold capitalize text-slate-700">
                          {lifecycle}
                        </span>
                      </div>
                      <h3 className="mt-2 text-sm font-bold text-slate-900">{p.title}</h3>
                      {p.description && <p className="text-xs text-slate-500">{p.description}</p>}
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                    <div>
                      Applies to:{' '}
                      <span className="font-semibold text-slate-800">
                        {p.scope === 'dish' ? `${p.applicableDishIds.length} dish(es)` : 'Entire Store'}
                      </span>
                    </div>
                    <div>
                      Min order:{' '}
                      <span className="font-semibold text-slate-800">
                        {p.minOrderAmount > 0 ? formatPesoAmount(p.minOrderAmount) : 'None'}
                      </span>
                    </div>
                    <div>
                      Used:{' '}
                      <span className="font-semibold text-slate-800">
                        {p.usedCount} / {p.maxTotalRedemptions > 0 ? p.maxTotalRedemptions : '∞'}
                      </span>
                    </div>
                    <div>
                      Granted:{' '}
                      <span className="font-semibold text-rose-600">
                        {formatPesoAmount(p.totalDiscountGranted + p.totalShippingDiscountGranted)}
                      </span>
                    </div>
                  </div>

                  <div className="mt-3 flex flex-wrap gap-2 border-t border-slate-100 pt-3">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" /> Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTogglePaused(p)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-700"
                    >
                      {p.isPaused ? <PlayCircle className="h-3.5 w-3.5" /> : <PauseCircle className="h-3.5 w-3.5" />}
                      {p.isPaused ? 'Resume' : 'Pause'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(p)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700"
                    >
                      {p.isActive ? 'Deactivate' : 'Activate'}
                    </button>
                    {p.usedCount === 0 && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(p)}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
          <table className="min-w-full divide-y divide-slate-200 text-xs">
            <thead className="bg-slate-50 text-left font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Code</th>
                <th className="px-4 py-3">Order #</th>
                <th className="px-4 py-3 text-right">Food Disc.</th>
                <th className="px-4 py-3 text-right">Free Ship</th>
                <th className="px-4 py-3">Wallet Deduction</th>
                <th className="px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {redemptions.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                    No redemptions yet.
                  </td>
                </tr>
              ) : (
                redemptions.map((r) => (
                  <tr key={r.redemptionId}>
                    <td className="px-4 py-3 text-slate-600">
                      {r.createdAtMs ? new Date(r.createdAtMs).toLocaleString('en-PH') : '—'}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-slate-900">{r.promoCode}</td>
                    <td className="px-4 py-3 font-medium text-slate-700">{r.orderNumber}</td>
                    <td className="px-4 py-3 text-right font-semibold text-rose-600">
                      {formatPesoAmount(r.foodDiscountAmount)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold text-amber-700">
                      {formatPesoAmount(r.shippingDiscountAmount)}
                    </td>
                    <td className="px-4 py-3 capitalize text-slate-600">
                      {r.walletDeductionStatus.replace(/_/g, ' ')}
                    </td>
                    <td className="px-4 py-3 capitalize">
                      <span
                        className={`rounded-md px-2 py-0.5 font-semibold ${
                          r.status === 'active'
                            ? 'bg-emerald-50 text-emerald-700'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {/* Modal */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-bold text-slate-900">
                {editingCode ? `Edit ${editingCode}` : 'Create Store Promotion'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="mt-4 space-y-4">
              {formError && (
                <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Promo Code *
                  </label>
                  <input
                    type="text"
                    value={code}
                    onChange={(e) => setCode(normalizePromoCode(e.target.value))}
                    disabled={Boolean(editingCode)}
                    placeholder="e.g. MYSTOREFREESHIP"
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Free Delivery Treat"
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Description
                </label>
                <input
                  type="text"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Optional details shown to customers"
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Discount Type
                  </label>
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as PromoDiscountType)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 [color-scheme:light] focus:border-rose-500 focus:outline-none"
                  >
                    <option value="fixed" className="bg-white text-slate-900">
                      Fixed Discount (₱)
                    </option>
                    <option value="percentage" className="bg-white text-slate-900">
                      Percentage Discount (%)
                    </option>
                    <option value="free_shipping" className="bg-white text-slate-900">
                      Free Shipping (Seller-Funded)
                    </option>
                  </select>
                </div>
                {discountType !== 'free_shipping' && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      {discountType === 'percentage' ? 'Discount (%)' : 'Discount (₱)'}
                    </label>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      max={discountType === 'percentage' ? '100' : undefined}
                      value={discountValue}
                      onChange={(e) => setDiscountValue(e.target.value)}
                      required
                      className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                    />
                  </div>
                )}
              </div>

              {discountType === 'free_shipping' && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  Free shipping fees will be deducted strictly from your Earning Balance (currently{' '}
                  <strong>{formatPesoAmount(earningBalance)}</strong>) when you accept eligible orders.
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Applies To
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setScope('store')}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                      scope === 'store'
                        ? 'border-rose-600 bg-rose-50 text-rose-700'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    Entire Store
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('dish')}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                      scope === 'dish'
                        ? 'border-rose-600 bg-rose-50 text-rose-700'
                        : 'border-slate-200 text-slate-600'
                    }`}
                  >
                    Selected Dishes Only
                  </button>
                </div>
              </div>

              {scope === 'dish' && (
                <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                  {products.length === 0 ? (
                    <div className="p-2 text-xs text-slate-400">No dishes available in your store yet.</div>
                  ) : (
                    products.map((d) => (
                      <label
                        key={d.id}
                        className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1 text-xs hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedDishIds.includes(d.id)}
                            onChange={() =>
                              setSelectedDishIds((prev) =>
                                prev.includes(d.id)
                                  ? prev.filter((id) => id !== d.id)
                                  : [...prev, d.id]
                              )
                            }
                          />
                          <span className="font-medium text-slate-800">{d.name}</span>
                        </span>
                        <span className="text-slate-500">{formatPesoAmount(d.price)}</span>
                      </label>
                    ))
                  )}
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Min Purchase (₱)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={minOrderAmount}
                    onChange={(e) => setMinOrderAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Max Discount Cap (₱)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={maxDiscountAmount}
                    onChange={(e) => setMaxDiscountAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Max Total Uses (0 = ∞)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={maxTotalRedemptions}
                    onChange={(e) => setMaxTotalRedemptions(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Max Per Customer (0 = ∞)
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    value={maxRedemptionsPerCustomer}
                    onChange={(e) => setMaxRedemptionsPerCustomer(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Start Date (optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 [color-scheme:light] focus:border-rose-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Expiry Date (optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 [color-scheme:light] focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                />
                <span className="font-medium text-slate-700">Activate immediately</span>
              </label>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-2 rounded-xl bg-rose-600 px-5 py-2 text-sm font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  {saving ? 'Saving...' : editingCode ? 'Save Changes' : 'Create Promo'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
