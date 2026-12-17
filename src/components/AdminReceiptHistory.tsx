import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Download,
  Eye,
  FileText,
  Loader2,
  Printer,
  Receipt,
  Search,
  X,
} from 'lucide-react';
import { formatDateTime, formatPHP, getTimestampMs, ORDER_STATUS_META } from '../lib/catalog';
import {
  formatReceiptPaymentStatus,
  getReceiptCustomerName,
  getReceiptCustomerPhone,
} from '../lib/receipts';
import type { Order, OrderReceipt } from '../types';

interface AdminReceiptHistoryProps {
  receipts: OrderReceipt[];
  orders: Order[];
  busyOrderId: string | null;
  onPreviewReceipt: (receipt: OrderReceipt) => Promise<void>;
  onReprintReceipt: (receipt: OrderReceipt) => Promise<void>;
  onDownloadReceiptPdf: (receipt: OrderReceipt) => Promise<void>;
  onGenerateReceiptForOrder: (order: Order) => Promise<void>;
}

function getLocalDateKey(ms: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getOrderStatusToneClass(status: string): string {
  switch (status) {
    case 'delivered':
      return 'bg-emerald-50 text-emerald-700';
    case 'cancelled':
      return 'bg-red-50 text-red-700';
    case 'out_for_delivery':
    case 'rider_assigned':
      return 'bg-blue-50 text-blue-700';
    case 'preparing':
    case 'ready_for_delivery':
    case 'confirmed':
      return 'bg-amber-50 text-amber-800';
    default:
      return 'bg-zinc-100 text-zinc-700';
  }
}

export const AdminReceiptHistory: React.FC<AdminReceiptHistoryProps> = ({
  receipts,
  orders,
  busyOrderId,
  onPreviewReceipt,
  onReprintReceipt,
  onDownloadReceiptPdf,
  onGenerateReceiptForOrder,
}) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [viewMode, setViewMode] = useState<'issued' | 'unissued'>('issued');

  const todayKey = useMemo(() => getLocalDateKey(Date.now()), []);

  const ordersById = useMemo(() => {
    const map = new Map<string, Order>();
    for (const o of orders) {
      map.set(o.id, o);
    }
    return map;
  }, [orders]);

  const issuedOrderIds = useMemo(
    () => new Set(receipts.map((r) => r.orderId)),
    [receipts]
  );

  const unissuedOrders = useMemo(
    () =>
      orders
        .filter((o) => !issuedOrderIds.has(o.id))
        .sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt)),
    [orders, issuedOrderIds]
  );

  const filteredReceipts = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return receipts.filter((rec) => {
      const liveOrder = ordersById.get(rec.orderId);
      const effectiveDateMs =
        rec.orderCreatedAtMs ||
        (liveOrder ? getTimestampMs(liveOrder.createdAt) : getTimestampMs(rec.createdAt));

      if (dateFilter) {
        if (getLocalDateKey(effectiveDateMs) !== dateFilter) return false;
      }

      if (q) {
        const haystacks = [
          rec.receiptNumber,
          rec.orderNumber,
          rec.customerName,
          rec.customerPhone,
          rec.customerEmail,
          liveOrder?.customerName || '',
          liveOrder?.deliveryAddress?.fullName || '',
        ]
          .join(' ')
          .toLowerCase();
        if (!haystacks.includes(q)) return false;
      }

      return true;
    });
  }, [receipts, ordersById, searchTerm, dateFilter]);

  const filteredUnissuedOrders = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return unissuedOrders.filter((order) => {
      if (dateFilter) {
        if (getLocalDateKey(getTimestampMs(order.createdAt)) !== dateFilter) return false;
      }
      if (q) {
        const customerName = getReceiptCustomerName(order);
        const customerPhone = getReceiptCustomerPhone(order);
        const haystacks = [order.orderNumber, order.id, customerName, customerPhone, order.customerEmail]
          .join(' ')
          .toLowerCase();
        if (!haystacks.includes(q)) return false;
      }
      return true;
    });
  }, [unissuedOrders, searchTerm, dateFilter]);

  const todayReceiptCount = useMemo(
    () =>
      receipts.filter((r) => {
        const ms = r.orderCreatedAtMs || getTimestampMs(r.createdAt);
        return getLocalDateKey(ms) === todayKey;
      }).length,
    [receipts, todayKey]
  );

  const totalReceiptedAmount = useMemo(
    () =>
      filteredReceipts.reduce(
        (sum, rec) => sum + Number(ordersById.get(rec.orderId)?.totalAmount ?? rec.totalAmount ?? 0),
        0
      ),
    [filteredReceipts, ordersById]
  );

  return (
    <section className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-bold text-zinc-900">
            Receipt History & Reprinting
          </h1>
          <p className="text-xs sm:text-sm text-zinc-500 mt-0.5">
            Search permanent Bailen Food Hub order receipts by receipt number, customer name, order number, or date. View, reprint (A4 / 80mm / 58mm), or download as PDF anytime.
          </p>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Issued Receipts</p>
          <p className="font-mono-num text-xl font-bold text-zinc-900 mt-1">
            {receipts.length}
          </p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Today&apos;s Receipts</p>
          <p className="font-mono-num text-xl font-bold text-[#991B1B] mt-1">
            {todayReceiptCount}
          </p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Orders Without Receipt Yet</p>
          <p className="font-mono-num text-xl font-bold text-amber-700 mt-1">
            {unissuedOrders.length}
          </p>
        </div>
        <div className="bg-white border border-zinc-200 rounded-2xl p-4">
          <p className="text-xs text-zinc-500">Filtered Receipted Total</p>
          <p className="font-mono-num text-xl font-bold text-emerald-700 mt-1">
            {formatPHP(totalReceiptedAmount)}
          </p>
        </div>
      </div>

      {/* Search, Date Filter & Mode Switch */}
      <div className="bg-white border border-zinc-200 rounded-2xl p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-zinc-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search by receipt # (BH-RCP-000001), customer name, or order #..."
              className="w-full min-h-[42px] pl-10 pr-9 py-2 rounded-xl border border-zinc-200 text-sm focus:outline-none focus:border-[#991B1B]"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-zinc-400 hover:text-zinc-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex items-center">
              <Calendar className="w-4 h-4 text-zinc-400 absolute left-3 pointer-events-none" />
              <input
                type="date"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
                aria-label="Filter receipts by date"
                className="min-h-[42px] pl-9 pr-3 py-2 rounded-xl border border-zinc-200 text-xs sm:text-sm text-zinc-700 focus:outline-none focus:border-[#991B1B]"
              />
            </div>

            <button
              type="button"
              onClick={() => setDateFilter(dateFilter === todayKey ? '' : todayKey)}
              className={`min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border transition-colors ${
                dateFilter === todayKey
                  ? 'bg-[#141416] text-white border-[#141416]'
                  : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
              }`}
            >
              Today
            </button>

            {(dateFilter || searchTerm) && (
              <button
                type="button"
                onClick={() => {
                  setSearchTerm('');
                  setDateFilter('');
                }}
                className="min-h-[42px] px-3 py-2 rounded-xl text-xs font-semibold border border-zinc-200 text-zinc-600 hover:bg-zinc-50"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 pt-1">
          <button
            type="button"
            onClick={() => setViewMode('issued')}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
              viewMode === 'issued'
                ? 'bg-[#991B1B] text-white border-[#991B1B]'
                : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
            }`}
          >
            Issued Receipts ({filteredReceipts.length})
          </button>
          <button
            type="button"
            onClick={() => setViewMode('unissued')}
            className={`min-h-[36px] px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
              viewMode === 'unissued'
                ? 'bg-[#141416] text-white border-[#141416]'
                : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
            }`}
          >
            Orders Ready for Receipt ({filteredUnissuedOrders.length})
          </button>
        </div>
      </div>

      {/* Receipt List */}
      {viewMode === 'issued' ? (
        filteredReceipts.length === 0 ? (
          <div className="bg-white border border-dashed border-zinc-200 rounded-2xl p-10 text-center space-y-2">
            <Receipt className="w-10 h-10 text-zinc-300 mx-auto" />
            <p className="text-sm font-bold text-zinc-800">
              {receipts.length === 0
                ? 'No receipts issued yet'
                : 'No receipts match your search or date filter'}
            </p>
            <p className="text-xs text-zinc-500 max-w-md mx-auto">
              Click <strong>VIEW / PRINT RECEIPT</strong> on any order in the Orders tab (or switch to &ldquo;Orders Ready for Receipt&rdquo; above) to generate and permanently store its unique receipt number.
            </p>
          </div>
        ) : (
          <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden">
            <div className="divide-y divide-zinc-100">
              {filteredReceipts.map((rec) => {
                const liveOrder = ordersById.get(rec.orderId);
                const statusKey = liveOrder?.status || rec.orderStatus;
                const statusMeta = ORDER_STATUS_META[statusKey];
                const paymentStatus = liveOrder?.paymentStatus || rec.paymentStatus;
                const totalAmount = liveOrder?.totalAmount ?? rec.totalAmount;
                const isBusy = busyOrderId === rec.orderId;

                return (
                  <div
                    key={rec.receiptId}
                    className="p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 hover:bg-zinc-50/70 transition-colors"
                  >
                    <div className="min-w-0 space-y-1.5 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-mono-num text-sm font-extrabold text-[#991B1B] bg-red-50 border border-red-200 px-2.5 py-0.5 rounded-lg">
                          {rec.receiptNumber}
                        </span>
                        <span className="font-mono-num text-xs font-bold text-zinc-800">
                          Order #{rec.orderNumber}
                        </span>
                        {statusMeta && (
                          <span
                            className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${getOrderStatusToneClass(statusKey)}`}
                          >
                            {statusMeta.label}
                          </span>
                        )}
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${
                            paymentStatus === 'collected'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-amber-50 text-amber-800'
                          }`}
                        >
                          {formatReceiptPaymentStatus(paymentStatus)}
                        </span>
                      </div>

                      <div className="flex items-center gap-x-4 gap-y-1 flex-wrap text-xs text-zinc-600">
                        <span>
                          Customer: <strong className="text-zinc-900">{rec.customerName}</strong>
                        </span>
                        {rec.customerPhone && (
                          <span className="font-mono-num">{rec.customerPhone}</span>
                        )}
                        <span>
                          Order Date: {formatDateTime(rec.orderCreatedAtMs || rec.createdAt)}
                        </span>
                        {rec.printCount > 0 && (
                          <span className="text-zinc-500">
                            Printed {rec.printCount}×
                            {rec.lastPrintedAtMs > 0
                              ? ` (last ${formatDateTime(rec.lastPrintedAtMs)})`
                              : ''}
                          </span>
                        )}
                      </div>

                      {rec.deliveryAddressSummary && (
                        <p className="text-xs text-zinc-500 truncate max-w-2xl">
                          {rec.deliveryAddressSummary}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-center gap-3 shrink-0">
                      <div className="sm:text-right">
                        <p className="text-[11px] text-zinc-400 uppercase font-semibold">
                          Total Amount
                        </p>
                        <p className="font-mono-num text-base font-extrabold text-zinc-900">
                          {formatPHP(totalAmount)}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onPreviewReceipt(rec)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-200 bg-white text-xs font-semibold text-zinc-800 hover:bg-zinc-50 disabled:opacity-50 flex items-center gap-1.5"
                        >
                          {isBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                          <span>View</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onReprintReceipt(rec)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#991B1B] text-white text-xs font-semibold hover:bg-[#7F1D1D] disabled:opacity-50 flex items-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Reprint</span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void onDownloadReceiptPdf(rec)}
                          className="min-h-[38px] px-3 py-1.5 rounded-xl bg-[#141416] text-white text-xs font-semibold hover:bg-zinc-800 disabled:opacity-50 flex items-center gap-1.5"
                        >
                          <Download className="w-3.5 h-3.5 text-amber-300" />
                          <span>PDF</span>
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )
      ) : filteredUnissuedOrders.length === 0 ? (
        <div className="bg-white border border-dashed border-zinc-200 rounded-2xl p-10 text-center space-y-2">
          <FileText className="w-10 h-10 text-emerald-400 mx-auto" />
          <p className="text-sm font-bold text-zinc-800">
            All matching orders already have permanent receipts issued!
          </p>
        </div>
      ) : (
        <div className="bg-white border border-zinc-200 rounded-2xl overflow-hidden divide-y divide-zinc-100">
          {filteredUnissuedOrders.map((order) => {
            const statusMeta = ORDER_STATUS_META[order.status];
            const isBusy = busyOrderId === order.id;
            return (
              <div
                key={order.id}
                className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-50/70"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono-num text-sm font-bold text-zinc-900">
                      Order #{order.orderNumber}
                    </span>
                    {statusMeta && (
                      <span
                        className={`text-[11px] font-semibold px-2 py-0.5 rounded-md ${getOrderStatusToneClass(order.status)}`}
                      >
                        {statusMeta.label}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-zinc-600">
                    {getReceiptCustomerName(order)} · {formatDateTime(order.createdAt)} ·{' '}
                    <strong className="font-mono-num text-zinc-900">
                      {formatPHP(order.totalAmount)}
                    </strong>
                  </p>
                </div>

                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void onGenerateReceiptForOrder(order)}
                  className="min-h-[40px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50 flex items-center gap-1.5 whitespace-nowrap self-start sm:self-auto"
                >
                  {isBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Receipt className="w-4 h-4" />
                  )}
                  <span>VIEW / PRINT RECEIPT</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
