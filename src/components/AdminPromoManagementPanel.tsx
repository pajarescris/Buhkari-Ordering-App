import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  CheckCircle2,
  Edit3,
  PauseCircle,
  PlayCircle,
  Plus,
  Search,
  Tag,
  Trash2,
  Truck,
  Users,
  Store as StoreIcon,
  X,
  AlertCircle,
  History,
  Coins,
} from 'lucide-react';
import {
  broadcastPromoAvailableToCustomerPush,
  buildPromoFinancialReport,
  deleteUnusedPromoCode,
  formatPromoBadgeLabel,
  getPromoLifecycleStatus,
  normalizePromoCode,
  savePromoCode,
  subscribeToAllPromoCodesAdmin,
  subscribeToAllPromoRedemptionsAdmin,
  togglePromoCodeFlags,
  type PromoReportPeriod,
} from '../lib/promoService';
import {
  subscribeToAllMarketplaceProducts,
  subscribeToAllStoresAdmin,
} from '../lib/marketplace';
import { formatPesoAmount } from '../lib/sellerWallet';
import {
  FLAGSHIP_STORE_ID,
  FLAGSHIP_STORE_NAME,
  type MarketplaceStore,
  type MenuItem,
  type PromoCode,
  type PromoDiscountType,
  type PromoFundingSource,
  type PromoRedemption,
  type PromoScope,
  type VendorProduct,
} from '../types';

interface AdminPromoManagementPanelProps {
  adminUid: string;
  stores?: MarketplaceStore[];
  flagshipMenuItems: MenuItem[];
  vendorProducts?: VendorProduct[];
  onNotify?: (title: string, message: string, type?: 'success' | 'error' | 'info') => void;
}

type AdminPromoSubTab = 'manage' | 'history' | 'reports';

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

export const AdminPromoManagementPanel: React.FC<AdminPromoManagementPanelProps> = ({
  adminUid,
  stores: storesProp,
  flagshipMenuItems,
  vendorProducts: vendorProductsProp,
  onNotify,
}) => {
  const [liveStores, setLiveStores] = useState<MarketplaceStore[]>([]);
  const [liveProducts, setLiveProducts] = useState<VendorProduct[]>([]);
  const stores = storesProp ?? liveStores;
  const vendorProducts = vendorProductsProp ?? liveProducts;
  const [subTab, setSubTab] = useState<AdminPromoSubTab>('manage');
  const [promos, setPromos] = useState<PromoCode[]>([]);
  const [redemptions, setRedemptions] = useState<PromoRedemption[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [filterFunding, setFilterFunding] = useState<'all' | 'platform' | 'seller'>('all');
  const [reportPeriod, setReportPeriod] = useState<PromoReportPeriod>('monthly');

  // Form modal state
  const [showForm, setShowForm] = useState(false);
  const [editingCode, setEditingCode] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const [code, setCode] = useState('');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [discountType, setDiscountType] = useState<PromoDiscountType>('fixed');
  const [discountValue, setDiscountValue] = useState('50');
  const [fundingSource, setFundingSource] = useState<PromoFundingSource>('platform');
  const [scope, setScope] = useState<PromoScope>('platform');
  const [selectedStoreIds, setSelectedStoreIds] = useState<string[]>([]);
  const [selectedDishIds, setSelectedDishIds] = useState<string[]>([]);
  const [minOrderAmount, setMinOrderAmount] = useState('0');
  const [maxDiscountAmount, setMaxDiscountAmount] = useState('0');
  const [maxTotalRedemptions, setMaxTotalRedemptions] = useState('0');
  const [maxRedemptionsPerCustomer, setMaxRedemptionsPerCustomer] = useState('1');
  const [startDate, setStartDate] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [allowStacking, setAllowStacking] = useState(false);
  const [isActive, setIsActive] = useState(true);
  const [notifyCustomers, setNotifyCustomers] = useState(false);

  const [historyFilterCode, setHistoryFilterCode] = useState('');
  const [dishSearch, setDishSearch] = useState('');

  useEffect(() => {
    const unsubPromos = subscribeToAllPromoCodesAdmin(
      (list) => {
        setPromos(list);
        setLoading(false);
      },
      () => setLoading(false)
    );
    const unsubRedemptions = subscribeToAllPromoRedemptionsAdmin((list) => {
      setRedemptions(list);
    });
    const unsubStores = storesProp
      ? () => {}
      : subscribeToAllStoresAdmin((list) => setLiveStores(list));
    const unsubProducts = vendorProductsProp
      ? () => {}
      : subscribeToAllMarketplaceProducts((list) => setLiveProducts(list));
    return () => {
      unsubPromos();
      unsubRedemptions();
      unsubStores();
      unsubProducts();
    };
  }, [storesProp, vendorProductsProp]);

  const allStoreOptions = useMemo(() => {
    const list = [
      { id: FLAGSHIP_STORE_ID, name: FLAGSHIP_STORE_NAME },
      ...stores.map((s) => ({ id: s.storeId, name: s.name })),
    ];
    const seen = new Set<string>();
    return list.filter((item) => {
      if (!item.id || seen.has(item.id)) return false;
      seen.add(item.id);
      return true;
    });
  }, [stores]);

  const allDishOptions = useMemo(() => {
    const out: Array<{ id: string; name: string; storeId: string; storeName: string; price: number }> = [];
    for (const m of flagshipMenuItems) {
      out.push({
        id: m.id,
        name: m.name,
        storeId: FLAGSHIP_STORE_ID,
        storeName: FLAGSHIP_STORE_NAME,
        price: m.price,
      });
    }
    for (const vp of vendorProducts) {
      out.push({
        id: vp.id,
        name: vp.name,
        storeId: vp.storeId,
        storeName: vp.storeName,
        price: vp.price,
      });
    }
    return out;
  }, [flagshipMenuItems, vendorProducts]);

  const filteredDishOptions = useMemo(() => {
    const q = dishSearch.trim().toLowerCase();
    return allDishOptions.filter((d) => {
      if (selectedStoreIds.length > 0 && !selectedStoreIds.includes(d.storeId)) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.storeName.toLowerCase().includes(q)
      );
    });
  }, [allDishOptions, selectedStoreIds, dishSearch]);

  const resetForm = () => {
    setEditingCode(null);
    setCode('');
    setTitle('');
    setDescription('');
    setDiscountType('fixed');
    setDiscountValue('50');
    setFundingSource('platform');
    setScope('platform');
    setSelectedStoreIds([]);
    setSelectedDishIds([]);
    setMinOrderAmount('0');
    setMaxDiscountAmount('0');
    setMaxTotalRedemptions('0');
    setMaxRedemptionsPerCustomer('1');
    setStartDate('');
    setExpiryDate('');
    setAllowStacking(false);
    setIsActive(true);
    setNotifyCustomers(false);
    setFormError('');
    setDishSearch('');
  };

  const openCreateModal = () => {
    resetForm();
    setShowForm(true);
  };

  const openEditModal = (p: PromoCode) => {
    setEditingCode(p.code);
    setCode(p.code);
    setTitle(p.title);
    setDescription(p.description);
    setDiscountType(p.discountType);
    setDiscountValue(String(p.discountValue));
    setFundingSource(p.fundingSource);
    setScope(p.scope);
    setSelectedStoreIds(p.applicableStoreIds);
    setSelectedDishIds(p.applicableDishIds);
    setMinOrderAmount(String(p.minOrderAmount));
    setMaxDiscountAmount(String(p.maxDiscountAmount));
    setMaxTotalRedemptions(String(p.maxTotalRedemptions));
    setMaxRedemptionsPerCustomer(String(p.maxRedemptionsPerCustomer));
    setStartDate(toLocalDateTimeInput(p.startAtMs));
    setExpiryDate(toLocalDateTimeInput(p.expiresAtMs));
    setAllowStacking(p.allowStacking);
    setIsActive(p.isActive);
    setNotifyCustomers(false);
    setFormError('');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaving(true);
    try {
      const normalizedCode = normalizePromoCode(code);
      const firstStoreId = selectedStoreIds[0] || '';
      const firstStoreName =
        allStoreOptions.find((s) => s.id === firstStoreId)?.name || '';
      const saved = await savePromoCode({
        isEditing: Boolean(editingCode),
        code: normalizedCode,
        title,
        description,
        ownerRole: 'admin',
        fundingSource,
        ownerUid: adminUid,
        storeId: scope === 'platform' ? '' : firstStoreId,
        storeName: scope === 'platform' ? '' : firstStoreName,
        scope,
        applicableStoreIds: scope === 'platform' ? [] : selectedStoreIds,
        applicableDishIds: scope === 'dish' ? selectedDishIds : [],
        discountType,
        discountValue: Number(discountValue || 0),
        minOrderAmount: Number(minOrderAmount || 0),
        maxDiscountAmount: Number(maxDiscountAmount || 0),
        allowStacking,
        startAtMs: fromLocalDateTimeInput(startDate),
        expiresAtMs: fromLocalDateTimeInput(expiryDate),
        maxTotalRedemptions: Number(maxTotalRedemptions || 0),
        maxRedemptionsPerCustomer: Number(maxRedemptionsPerCustomer || 0),
        isActive,
        isPaused: false,
        actorUid: adminUid,
      });

      if (notifyCustomers && saved.isActive && !editingCode) {
        void broadcastPromoAvailableToCustomerPush({
          title: `New Promo: ${saved.code} (${formatPromoBadgeLabel(saved)})`,
          message: saved.description || saved.title,
          promoCode: saved.code,
        });
      }

      onNotify?.(
        editingCode ? 'Promo Updated' : 'Promo Created',
        `Promo code "${saved.code}" has been saved successfully.`,
        'success'
      );
      setShowForm(false);
      resetForm();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save promo code.');
    } finally {
      setSaving(false);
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
        err instanceof Error ? err.message : 'Could not update promo status.',
        'error'
      );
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
        err instanceof Error ? err.message : 'Could not toggle pause state.',
        'error'
      );
    }
  };

  const handleDelete = async (p: PromoCode) => {
    try {
      await deleteUnusedPromoCode(p);
      onNotify?.('Promo Deleted', `Unused promo code "${p.code}" was deleted.`, 'success');
    } catch (err) {
      onNotify?.(
        'Cannot Delete Promo',
        err instanceof Error ? err.message : 'Failed to delete promo code.',
        'error'
      );
    }
  };

  const filteredPromos = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return promos.filter((p) => {
      if (filterFunding !== 'all' && p.fundingSource !== filterFunding) return false;
      const lifecycle = getPromoLifecycleStatus(p);
      if (filterStatus !== 'all' && lifecycle !== filterStatus) return false;
      if (!q) return true;
      return (
        p.code.toLowerCase().includes(q) ||
        p.title.toLowerCase().includes(q) ||
        p.storeName.toLowerCase().includes(q)
      );
    });
  }, [promos, searchTerm, filterStatus, filterFunding]);

  const filteredRedemptions = useMemo(() => {
    const q = historyFilterCode.trim().toLowerCase();
    if (!q) return redemptions;
    return redemptions.filter(
      (r) =>
        r.promoCode.toLowerCase().includes(q) ||
        r.customerName.toLowerCase().includes(q) ||
        r.storeName.toLowerCase().includes(q) ||
        r.orderNumber.toLowerCase().includes(q)
    );
  }, [redemptions, historyFilterCode]);

  const report = useMemo(
    () => buildPromoFinancialReport(redemptions, reportPeriod),
    [redemptions, reportPeriod]
  );

  const summaryStats = useMemo(() => {
    let active = 0;
    let totalGranted = 0;
    let totalShipGranted = 0;
    let sellerPromos = 0;
    for (const p of promos) {
      if (getPromoLifecycleStatus(p) === 'active') active += 1;
      if (p.ownerRole === 'seller') sellerPromos += 1;
      totalGranted += p.totalDiscountGranted;
      totalShipGranted += p.totalShippingDiscountGranted;
    }
    return { active, totalGranted, totalShipGranted, sellerPromos };
  }, [promos]);

  const toggleStoreSelection = (storeId: string) => {
    setSelectedStoreIds((prev) =>
      prev.includes(storeId) ? prev.filter((id) => id !== storeId) : [...prev, storeId]
    );
  };

  const toggleDishSelection = (dishId: string) => {
    setSelectedDishIds((prev) =>
      prev.includes(dishId) ? prev.filter((id) => id !== dishId) : [...prev, dishId]
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-rose-600">
            <Tag className="h-3.5 w-3.5" />
            Promotion & Discount Engine
          </div>
          <h2 className="mt-1 text-xl font-bold text-slate-900">
            Promo Code Management
          </h2>
          <p className="mt-0.5 text-sm text-slate-500">
            Manage platform-wide, store-specific, dish-specific, and free shipping promos with full financial separation.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-rose-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-rose-700"
        >
          <Plus className="h-4 w-4" />
          Create Promo Code
        </button>
      </div>

      {/* Top KPI Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Active Promos</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{summaryStats.active}</div>
          <div className="mt-0.5 text-xs text-slate-500">
            {summaryStats.sellerPromos} seller-created
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Total Redemptions</div>
          <div className="mt-1 text-2xl font-bold text-slate-900">{redemptions.length}</div>
          <div className="mt-0.5 text-xs text-emerald-600">
            {report.activeRedemptions} active orders
          </div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Food Discounts Granted</div>
          <div className="mt-1 text-2xl font-bold text-rose-600">
            {formatPesoAmount(summaryStats.totalGranted)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Platform & seller combined</div>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-4">
          <div className="text-xs font-medium text-slate-500">Free Shipping Granted</div>
          <div className="mt-1 text-2xl font-bold text-amber-600">
            {formatPesoAmount(summaryStats.totalShipGranted)}
          </div>
          <div className="mt-0.5 text-xs text-slate-500">Rider fees preserved</div>
        </div>
      </div>

      {/* Sub Tabs */}
      <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-2">
        {[
          { id: 'manage' as const, label: 'Manage Promo Codes', icon: Tag },
          { id: 'history' as const, label: 'Usage History', icon: History },
          { id: 'reports' as const, label: 'Financial Reports', icon: BarChart3 },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`inline-flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-semibold transition ${
                active
                  ? 'bg-slate-900 text-white'
                  : 'bg-white text-slate-600 hover:bg-slate-100'
              }`}
            >
              <Icon className="h-4 w-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* === SUBTAB: MANAGE PROMO CODES === */}
      {subTab === 'manage' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search by promo code, title, or store..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
              />
            </div>
            <select
              value={filterFunding}
              onChange={(e) => setFilterFunding(e.target.value as 'all' | 'platform' | 'seller')}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 [color-scheme:light]"
            >
              <option value="all" className="bg-white text-slate-900">All Funding</option>
              <option value="platform" className="bg-white text-slate-900">Platform-Funded</option>
              <option value="seller" className="bg-white text-slate-900">Seller-Funded</option>
            </select>
            <select
              value={filterStatus}
              onChange={(e) => setFilterStatus(e.target.value)}
              className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 [color-scheme:light]"
            >
              <option value="all" className="bg-white text-slate-900">All Status</option>
              <option value="active" className="bg-white text-slate-900">Active</option>
              <option value="paused" className="bg-white text-slate-900">Paused</option>
              <option value="scheduled" className="bg-white text-slate-900">Scheduled</option>
              <option value="expired" className="bg-white text-slate-900">Expired</option>
              <option value="exhausted" className="bg-white text-slate-900">Limit Reached</option>
              <option value="inactive" className="bg-white text-slate-900">Inactive</option>
            </select>
          </div>

          {loading ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
              Loading promo codes...
            </div>
          ) : filteredPromos.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
              <Tag className="mx-auto h-8 w-8 text-slate-300" />
              <p className="mt-2 text-sm font-medium text-slate-700">No promo codes found</p>
              <p className="mt-1 text-xs text-slate-500">
                Create your first promo code or adjust your filters.
              </p>
            </div>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {filteredPromos.map((p) => {
                const lifecycle = getPromoLifecycleStatus(p);
                const statusStyles: Record<string, string> = {
                  active: 'bg-emerald-50 text-emerald-700 border-emerald-200',
                  paused: 'bg-amber-50 text-amber-700 border-amber-200',
                  scheduled: 'bg-sky-50 text-sky-700 border-sky-200',
                  expired: 'bg-slate-100 text-slate-600 border-slate-200',
                  exhausted: 'bg-orange-50 text-orange-700 border-orange-200',
                  inactive: 'bg-rose-50 text-rose-700 border-rose-200',
                };
                return (
                  <div
                    key={p.code}
                    className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"
                  >
                    <div>
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-sm font-bold tracking-wide text-white">
                              {p.code}
                            </span>
                            <span className="rounded-lg bg-rose-50 px-2 py-0.5 text-xs font-bold text-rose-700">
                              {formatPromoBadgeLabel(p)}
                            </span>
                            <span
                              className={`rounded-lg border px-2 py-0.5 text-xs font-semibold capitalize ${statusStyles[lifecycle]}`}
                            >
                              {lifecycle}
                            </span>
                          </div>
                          <h3 className="mt-2 text-sm font-bold text-slate-900">{p.title}</h3>
                          {p.description && (
                            <p className="mt-0.5 text-xs text-slate-500">{p.description}</p>
                          )}
                        </div>
                        <span
                          className={`rounded-lg px-2 py-1 text-[11px] font-semibold ${
                            p.fundingSource === 'seller'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-indigo-50 text-indigo-700'
                          }`}
                        >
                          {p.fundingSource === 'seller' ? 'Seller-Funded' : 'Platform-Funded'}
                        </span>
                      </div>

                      <div className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                        <div>
                          <span className="text-slate-400">Scope:</span>{' '}
                          <span className="font-semibold capitalize text-slate-800">
                            {p.scope === 'platform'
                              ? 'Entire Platform'
                              : p.scope === 'store'
                                ? `${p.applicableStoreIds.length || 1} Store(s)`
                                : `${p.applicableDishIds.length} Dish(es)`}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Min Order:</span>{' '}
                          <span className="font-semibold text-slate-800">
                            {p.minOrderAmount > 0 ? formatPesoAmount(p.minOrderAmount) : 'None'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Usage:</span>{' '}
                          <span className="font-semibold text-slate-800">
                            {p.usedCount} / {p.maxTotalRedemptions > 0 ? p.maxTotalRedemptions : '∞'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Per Customer:</span>{' '}
                          <span className="font-semibold text-slate-800">
                            {p.maxRedemptionsPerCustomer > 0 ? p.maxRedemptionsPerCustomer : '∞'}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Discount Granted:</span>{' '}
                          <span className="font-semibold text-rose-600">
                            {formatPesoAmount(p.totalDiscountGranted + p.totalShippingDiscountGranted)}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-400">Expires:</span>{' '}
                          <span className="font-semibold text-slate-800">
                            {p.expiresAtMs > 0
                              ? new Date(p.expiresAtMs).toLocaleDateString('en-PH')
                              : 'No expiry'}
                          </span>
                        </div>
                      </div>
                      {p.storeName && (
                        <div className="mt-2 text-xs text-slate-500">
                          Store: <span className="font-medium text-slate-700">{p.storeName}</span>
                          {p.ownerRole === 'seller' ? ' (Seller Managed)' : ''}
                        </div>
                      )}
                    </div>

                    <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                      <button
                        type="button"
                        onClick={() => openEditModal(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleTogglePaused(p)}
                        className="inline-flex items-center gap-1 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-xs font-semibold text-amber-700 hover:bg-amber-100"
                      >
                        {p.isPaused ? (
                          <>
                            <PlayCircle className="h-3.5 w-3.5" /> Resume
                          </>
                        ) : (
                          <>
                            <PauseCircle className="h-3.5 w-3.5" /> Pause
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleActive(p)}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                          p.isActive
                            ? 'border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                        }`}
                      >
                        {p.isActive ? 'Deactivate' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setHistoryFilterCode(p.code);
                          setSubTab('history');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        <History className="h-3.5 w-3.5" />
                        Usage
                      </button>
                      {p.usedCount === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleDelete(p)}
                          className="ml-auto inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-semibold text-red-600 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* === SUBTAB: USAGE HISTORY === */}
      {subTab === 'history' && (
        <div className="space-y-4">
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={historyFilterCode}
                onChange={(e) => setHistoryFilterCode(e.target.value)}
                placeholder="Filter by promo code, order #, customer, or store..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
              />
            </div>
            {historyFilterCode && (
              <button
                type="button"
                onClick={() => setHistoryFilterCode('')}
                className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              >
                Clear Filter
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-4 py-3">Date</th>
                  <th className="px-4 py-3">Code</th>
                  <th className="px-4 py-3">Order #</th>
                  <th className="px-4 py-3">Customer</th>
                  <th className="px-4 py-3">Store</th>
                  <th className="px-4 py-3">Funding</th>
                  <th className="px-4 py-3 text-right">Food Disc.</th>
                  <th className="px-4 py-3 text-right">Ship Disc.</th>
                  <th className="px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredRedemptions.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-4 py-8 text-center text-slate-500">
                      No promo redemptions recorded yet.
                    </td>
                  </tr>
                ) : (
                  filteredRedemptions.map((r) => (
                    <tr key={r.redemptionId} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-3 text-xs text-slate-600">
                        {r.createdAtMs ? new Date(r.createdAtMs).toLocaleString('en-PH') : '—'}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-xs font-bold text-slate-900">
                        {r.promoCode}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs font-medium text-slate-700">
                        {r.orderNumber}
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">
                        <div className="font-medium">{r.customerName}</div>
                        <div className="text-slate-400">{r.customerEmail}</div>
                      </td>
                      <td className="px-4 py-3 text-xs text-slate-700">{r.storeName}</td>
                      <td className="px-4 py-3">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            r.fundingSource === 'seller'
                              ? 'bg-amber-50 text-amber-700'
                              : 'bg-indigo-50 text-indigo-700'
                          }`}
                        >
                          {r.fundingSource === 'seller' ? 'Seller' : 'Platform'}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs font-semibold text-rose-600">
                        {formatPesoAmount(r.foodDiscountAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right text-xs font-semibold text-amber-600">
                        {formatPesoAmount(r.shippingDiscountAmount)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-xs">
                        <span
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold capitalize ${
                            r.status === 'active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {r.status}
                        </span>
                        {r.walletDeductionStatus !== 'not_applicable' && (
                          <div className="mt-0.5 text-[10px] text-slate-400">
                            Wallet: {r.walletDeductionStatus.replace(/_/g, ' ')}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* === SUBTAB: FINANCIAL REPORTS === */}
      {subTab === 'reports' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-4">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Promotional Expense Breakdown
              </h3>
              <p className="text-xs text-slate-500">
                Platform-funded and seller-funded discounts are strictly separated. Rider delivery compensation is preserved in full.
              </p>
            </div>
            <div className="flex gap-1.5">
              {(['daily', 'weekly', 'monthly', 'all'] as PromoReportPeriod[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setReportPeriod(p)}
                  className={`rounded-xl px-3 py-1.5 text-xs font-semibold capitalize ${
                    reportPeriod === p
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {p === 'all' ? 'All Time' : p}
                </button>
              ))}
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-indigo-200 bg-indigo-50/50 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-indigo-700">
                <Coins className="h-3.5 w-3.5" />
                Platform-Funded Discounts
              </div>
              <div className="mt-1 text-2xl font-bold text-indigo-900">
                {formatPesoAmount(report.totalPlatformFundedDiscounts)}
              </div>
              <div className="mt-0.5 text-xs text-indigo-700/80">
                Includes {formatPesoAmount(report.totalPlatformFreeShipping)} free shipping
              </div>
            </div>
            <div className="rounded-2xl border border-amber-200 bg-amber-50/50 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-800">
                <StoreIcon className="h-3.5 w-3.5" />
                Seller-Funded Discounts
              </div>
              <div className="mt-1 text-2xl font-bold text-amber-900">
                {formatPesoAmount(report.totalSellerFundedDiscounts)}
              </div>
              <div className="mt-0.5 text-xs text-amber-700">
                Total deducted/covered by partner stores
              </div>
            </div>
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-4">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-800">
                <Truck className="h-3.5 w-3.5" />
                Seller-Funded Free Shipping
              </div>
              <div className="mt-1 text-2xl font-bold text-emerald-900">
                {formatPesoAmount(report.totalSellerFundedFreeShipping)}
              </div>
              <div className="mt-0.5 text-xs text-emerald-700">
                Funded from Earning Balance only
              </div>
            </div>
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <div className="text-xs font-semibold text-slate-500">Total Promo Expenses</div>
              <div className="mt-1 text-2xl font-bold text-slate-900">
                {formatPesoAmount(report.totalPromotionalExpenses)}
              </div>
              <div className="mt-0.5 text-xs text-slate-500">
                {report.ordersGeneratedCount} orders ({report.cancelledRedemptions} cancelled)
              </div>
            </div>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            {/* Most Frequently Used Codes */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h4 className="mb-3 text-sm font-bold text-slate-900">Most Used Promo Codes</h4>
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="border-b border-slate-200 text-left text-slate-500">
                    <tr>
                      <th className="py-2 pr-2">Code</th>
                      <th className="py-2 pr-2">Funding</th>
                      <th className="py-2 pr-2 text-right">Uses</th>
                      <th className="py-2 text-right">Granted</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.topCodes.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-400">
                          No data in selected period.
                        </td>
                      </tr>
                    ) : (
                      report.topCodes.map((c) => (
                        <tr key={c.promoCode}>
                          <td className="py-2 pr-2 font-mono font-bold text-slate-900">
                            {c.promoCode}
                          </td>
                          <td className="py-2 pr-2 capitalize text-slate-600">
                            {c.fundingSource}
                          </td>
                          <td className="py-2 pr-2 text-right font-semibold">
                            {c.redemptionCount}
                          </td>
                          <td className="py-2 text-right font-semibold text-rose-600">
                            {formatPesoAmount(c.totalDiscountGranted)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Per-Seller Breakdown */}
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <h4 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-900">
                <StoreIcon className="h-4 w-4 text-slate-500" />
                Per-Seller Promo Breakdown
              </h4>
              <div className="overflow-x-auto">
                <table className="min-w-full text-xs">
                  <thead className="border-b border-slate-200 text-left text-slate-500">
                    <tr>
                      <th className="py-2 pr-2">Store</th>
                      <th className="py-2 pr-2 text-right">Uses</th>
                      <th className="py-2 pr-2 text-right">Seller-Funded</th>
                      <th className="py-2 text-right">Platform-Funded</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.perSeller.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-slate-400">
                          No store redemptions yet.
                        </td>
                      </tr>
                    ) : (
                      report.perSeller.map((s) => (
                        <tr key={s.storeId || s.storeName}>
                          <td className="py-2 pr-2 font-medium text-slate-900">{s.storeName}</td>
                          <td className="py-2 pr-2 text-right">{s.redemptionCount}</td>
                          <td className="py-2 pr-2 text-right font-semibold text-amber-700">
                            {formatPesoAmount(s.sellerFundedTotal)}
                          </td>
                          <td className="py-2 text-right font-semibold text-indigo-700">
                            {formatPesoAmount(s.platformFundedTotal)}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Per-Customer Breakdown */}
          <div className="rounded-2xl border border-slate-200 bg-white p-4">
            <h4 className="mb-3 flex items-center gap-1.5 text-sm font-bold text-slate-900">
              <Users className="h-4 w-4 text-slate-500" />
              Per-Customer Usage Summary
            </h4>
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs">
                <thead className="border-b border-slate-200 text-left text-slate-500">
                  <tr>
                    <th className="py-2 pr-2">Customer</th>
                    <th className="py-2 pr-2">Email</th>
                    <th className="py-2 pr-2 text-right">Redemptions</th>
                    <th className="py-2 text-right">Total Saved</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {report.perCustomer.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-400">
                        No customer usage yet.
                      </td>
                    </tr>
                  ) : (
                    report.perCustomer.slice(0, 25).map((c) => (
                      <tr key={c.customerId || c.customerEmail}>
                        <td className="py-2 pr-2 font-medium text-slate-900">{c.customerName}</td>
                        <td className="py-2 pr-2 text-slate-500">{c.customerEmail || '—'}</td>
                        <td className="py-2 pr-2 text-right font-semibold">{c.redemptionCount}</td>
                        <td className="py-2 text-right font-semibold text-emerald-700">
                          {formatPesoAmount(c.totalSaved)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* === CREATE / EDIT MODAL === */}
      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-6 text-slate-900 shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-lg font-bold text-slate-900">
                {editingCode ? `Edit Promo Code: ${editingCode}` : 'Create Promo Code'}
              </h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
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
                    placeholder="e.g. WELCOME50"
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-sm uppercase text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Promotion Title *
                  </label>
                  <input
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="e.g. Weekend Treat ₱50 OFF"
                    required
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Description
                </label>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  placeholder="Short note shown to customers..."
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Discount Type
                  </label>
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as PromoDiscountType)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 [color-scheme:light] focus:border-rose-500 focus:outline-none"
                  >
                    <option value="fixed" className="bg-white text-slate-900">Fixed (₱ OFF)</option>
                    <option value="percentage" className="bg-white text-slate-900">Percentage (% OFF)</option>
                    <option value="free_shipping" className="bg-white text-slate-900">Free Shipping</option>
                  </select>
                </div>
                {discountType !== 'free_shipping' && (
                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      {discountType === 'percentage' ? 'Discount (%)' : 'Discount Amount (₱)'}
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
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Funding Source
                  </label>
                  <select
                    value={fundingSource}
                    onChange={(e) => setFundingSource(e.target.value as PromoFundingSource)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-medium text-slate-900 [color-scheme:light] focus:border-rose-500 focus:outline-none"
                  >
                    <option value="platform" className="bg-white text-slate-900">Platform-Funded</option>
                    <option value="seller" className="bg-white text-slate-900">Seller-Funded</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Promotion Scope
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'platform' as const, label: 'Entire Platform' },
                    { id: 'store' as const, label: 'Selected Stores' },
                    { id: 'dish' as const, label: 'Selected Dishes' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setScope(opt.id)}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                        scope === opt.id
                          ? 'border-rose-600 bg-rose-50 text-rose-700'
                          : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {(scope === 'store' || scope === 'dish') && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Select Stores {scope === 'store' ? '*' : '(optional filter)'}
                  </label>
                  <div className="max-h-36 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                    {allStoreOptions.map((s) => (
                      <label
                        key={s.id}
                        className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1 text-xs hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={selectedStoreIds.includes(s.id)}
                          onChange={() => toggleStoreSelection(s.id)}
                        />
                        <span className="font-medium text-slate-800">{s.name}</span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              {scope === 'dish' && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Select Dishes * ({selectedDishIds.length} selected)
                  </label>
                  <input
                    type="text"
                    value={dishSearch}
                    onChange={(e) => setDishSearch(e.target.value)}
                    placeholder="Search dishes..."
                    className="mb-2 w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-rose-500 focus:outline-none"
                  />
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2">
                    {filteredDishOptions.map((d) => (
                      <label
                        key={`${d.storeId}_${d.id}`}
                        className="flex cursor-pointer items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs hover:bg-slate-50"
                      >
                        <span className="flex items-center gap-2">
                          <input
                            type="checkbox"
                            checked={selectedDishIds.includes(d.id)}
                            onChange={() => toggleDishSelection(d.id)}
                          />
                          <span className="font-medium text-slate-800">{d.name}</span>
                          <span className="text-slate-400">({d.storeName})</span>
                        </span>
                        <span className="font-semibold text-slate-600">
                          {formatPesoAmount(d.price)}
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Min Order Amount (₱)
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
                    Max Discount Cap (₱, 0 = none)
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
                    Max Total Redemptions (0 = unlimited)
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
                    Max Per Customer (0 = unlimited)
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
                    Start Date & Time (optional)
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
                    Expiration Date & Time (optional)
                  </label>
                  <input
                    type="datetime-local"
                    value={expiryDate}
                    onChange={(e) => setExpiryDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 [color-scheme:light] focus:border-rose-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-4 pt-1 text-xs">
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={isActive}
                    onChange={(e) => setIsActive(e.target.checked)}
                  />
                  <span className="font-medium text-slate-700">Active immediately</span>
                </label>
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={allowStacking}
                    onChange={(e) => setAllowStacking(e.target.checked)}
                  />
                  <span className="font-medium text-slate-700">Allow stacking</span>
                </label>
                {!editingCode && (
                  <label className="flex cursor-pointer items-center gap-2">
                    <input
                      type="checkbox"
                      checked={notifyCustomers}
                      onChange={(e) => setNotifyCustomers(e.target.checked)}
                    />
                    <span className="font-medium text-slate-700">Send push alert to customers</span>
                  </label>
                )}
              </div>

              <div className="flex justify-end gap-2 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-50"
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
