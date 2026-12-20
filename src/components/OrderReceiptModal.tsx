import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  Download,
  FileText,
  Loader2,
  Printer,
  Receipt,
  X,
} from 'lucide-react';
import { BRAND_LOGO_URL, formatDateTime, formatPHP } from '../lib/catalog';
import { downloadReceiptPdf } from '../lib/receiptPdf';
import {
  computeReceiptFinancials,
  extractLineItemDetails,
  formatReceiptPaymentMethod,
  formatReceiptPaymentStatus,
  getReceiptAddressSummary,
  getReceiptCustomerName,
  getReceiptCustomerPhone,
  getReceiptDeliveryLocationText,
  RECEIPT_BUSINESS_INFO,
  recordReceiptPrint,
} from '../lib/receipts';
import type { Order, OrderReceipt, ReceiptPaperSize } from '../types';

declare global {
  interface Window {
    BuhkariAndroidPrint?: {
      printReceipt?: (jobName: string) => void;
    };
  }
}

interface OrderReceiptModalProps {
  order: Order;
  receipt: OrderReceipt;
  initialPaperSize?: ReceiptPaperSize;
  autoPrintOnOpen?: boolean;
  onClose: () => void;
  onNotify: (text: string, tone?: 'success' | 'error') => void;
}

const PAPER_SIZE_OPTIONS: Array<{
  value: ReceiptPaperSize;
  label: string;
  sublabel: string;
}> = [
  { value: 'a4', label: 'A4 Standard', sublabel: '210mm Invoice' },
  { value: '80mm', label: '80mm Thermal', sublabel: 'POS Receipt' },
  { value: '58mm', label: '58mm Thermal', sublabel: 'Compact POS' },
];

function getDynamicPageCss(paperSize: ReceiptPaperSize): string {
  if (paperSize === '58mm') {
    return '@page { size: 58mm auto; margin: 2mm; }';
  }
  if (paperSize === '80mm') {
    return '@page { size: 80mm auto; margin: 3mm; }';
  }
  return '@page { size: A4 portrait; margin: 10mm; }';
}

interface ReceiptDocumentProps {
  order: Order;
  receipt: OrderReceipt;
  paperSize: ReceiptPaperSize;
  blackAndWhite: boolean;
}

const ReceiptDocument: React.FC<ReceiptDocumentProps> = ({
  order,
  receipt,
  paperSize,
  blackAndWhite,
}) => {
  const isThermal = paperSize !== 'a4';
  const is58 = paperSize === '58mm';
  const financials = useMemo(() => computeReceiptFinancials(order), [order]);
  const customerName = useMemo(() => getReceiptCustomerName(order), [order]);
  const customerPhone = useMemo(() => getReceiptCustomerPhone(order), [order]);
  const deliveryAddress = useMemo(() => getReceiptAddressSummary(order), [order]);
  const deliveryLocation = useMemo(() => getReceiptDeliveryLocationText(order), [order]);
  const orderDate = useMemo(() => formatDateTime(order.createdAt), [order.createdAt]);
  const items = Array.isArray(order.items) ? order.items : [];

  const containerSizeClass =
    paperSize === '58mm'
      ? 'receipt-paper-58mm w-[224px] max-w-full px-3 py-4 text-[10px]'
      : paperSize === '80mm'
        ? 'receipt-paper-80mm w-[306px] max-w-full px-4 py-5 text-[11px]'
        : 'receipt-paper-a4 w-full max-w-[700px] px-6 sm:px-8 py-7 text-xs sm:text-sm';

  return (
    <div
      className={`mx-auto bg-white text-zinc-900 border border-zinc-200 rounded-xl shadow-sm leading-snug ${containerSizeClass} ${
        blackAndWhite ? 'receipt-bw' : ''
      }`}
    >
      {/* 1. Header: Branding & Logo */}
      <div className="text-center pb-3 border-b-2 border-zinc-900/80 receipt-no-break">
        <img
          src={BRAND_LOGO_URL}
          alt="Bailen Food Hub logo"
          className={`mx-auto rounded-full object-cover border border-zinc-300 ${
            is58 ? 'w-10 h-10 mb-1.5' : isThermal ? 'w-12 h-12 mb-2' : 'w-16 h-16 mb-2.5'
          }`}
        />
        <h2
          className={`font-display font-extrabold tracking-wide uppercase ${
            blackAndWhite ? 'text-black' : 'text-[#991B1B]'
          } ${is58 ? 'text-sm' : isThermal ? 'text-base' : 'text-2xl'}`}
        >
          {RECEIPT_BUSINESS_INFO.name}
        </h2>
        <p
          className={`font-semibold text-zinc-700 receipt-bw-muted ${
            is58 ? 'text-[9.5px]' : isThermal ? 'text-[10.5px]' : 'text-xs'
          }`}
        >
          {RECEIPT_BUSINESS_INFO.tagline}
        </p>
        <p
          className={`text-zinc-500 receipt-bw-muted mt-0.5 ${
            is58 ? 'text-[8.5px]' : isThermal ? 'text-[9.5px]' : 'text-xs'
          }`}
        >
          {RECEIPT_BUSINESS_INFO.location}
        </p>
      </div>

      {/* 2. Receipt & Order Metadata */}
      <div className="py-3 border-b border-dashed border-zinc-300 space-y-1.5 receipt-no-break">
        <p
          className={`text-center font-bold tracking-wider uppercase text-zinc-800 ${
            is58 ? 'text-[9.5px]' : isThermal ? 'text-[10.5px]' : 'text-xs'
          }`}
        >
          Official Customer Receipt
        </p>
        <div
          className={
            isThermal
              ? 'space-y-1 pt-1'
              : 'grid grid-cols-2 gap-x-6 gap-y-1.5 pt-1.5 text-xs'
          }
        >
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-zinc-500 receipt-bw-muted shrink-0">Receipt No:</span>
            <span className="font-mono-num font-bold text-zinc-900 text-right break-all">
              {receipt.receiptNumber}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-zinc-500 receipt-bw-muted shrink-0">Order No:</span>
            <span className="font-mono-num font-semibold text-zinc-900 text-right break-all">
              {order.orderNumber || order.id}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-zinc-500 receipt-bw-muted shrink-0">Order Date:</span>
            <span className="text-zinc-800 text-right">{orderDate}</span>
          </div>
          <div className="flex items-baseline justify-between gap-2">
            <span className="text-zinc-500 receipt-bw-muted shrink-0">Payment:</span>
            <span className="font-medium text-zinc-900 text-right">
              {formatReceiptPaymentMethod(order.paymentMethod)}
            </span>
          </div>
          <div className="flex items-baseline justify-between gap-2 col-span-full">
            <span className="text-zinc-500 receipt-bw-muted shrink-0">Payment Status:</span>
            <span
              className={`font-bold text-right ${
                blackAndWhite
                  ? 'text-black'
                  : order.paymentStatus === 'collected'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
              }`}
            >
              {formatReceiptPaymentStatus(order.paymentStatus)}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Customer & Delivery Information */}
      <div className="py-3 border-b border-dashed border-zinc-300 space-y-1 receipt-no-break">
        <p className="font-bold uppercase tracking-wider text-zinc-700 text-[10px]">
          Customer & Delivery Details
        </p>
        <div className="space-y-0.5 break-words">
          <p>
            <span className="text-zinc-500 receipt-bw-muted">Customer: </span>
            <strong className="font-semibold text-zinc-900">{customerName}</strong>
          </p>
          {customerPhone && (
            <p>
              <span className="text-zinc-500 receipt-bw-muted">Contact: </span>
              <span className="font-mono-num text-zinc-900">{customerPhone}</span>
            </p>
          )}
          {deliveryAddress && (
            <p>
              <span className="text-zinc-500 receipt-bw-muted">Address: </span>
              <span className="text-zinc-800">{deliveryAddress}</span>
            </p>
          )}
          {deliveryLocation && (
            <p>
              <span className="text-zinc-500 receipt-bw-muted">Pinned Location: </span>
              <span className="text-zinc-700 receipt-bw-muted">{deliveryLocation}</span>
            </p>
          )}
          {order.riderName && (
            <p>
              <span className="text-zinc-500 receipt-bw-muted">Assigned Rider: </span>
              <span className="text-zinc-800">{order.riderName}</span>
            </p>
          )}
        </div>
      </div>

      {/* 4. Order Details Table */}
      <div className="py-3 border-b border-dashed border-zinc-300">
        {isThermal ? (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between font-bold uppercase tracking-wider text-[9.5px] text-zinc-700 pb-1 border-b border-zinc-300">
              <span>Item & Options</span>
              <span>Subtotal</span>
            </div>
            {items.map((item, index) => {
              const details = extractLineItemDetails(item);
              return (
                <div
                  key={`${item.menuItemId}_${index}`}
                  className="space-y-1 pb-2 border-b border-dotted border-zinc-200 last:border-b-0 last:pb-0 receipt-no-break"
                >
                  <div className="flex items-start justify-between gap-2">
                    <p className="font-bold text-zinc-900 break-words flex-1">
                      <span className="font-mono-num">{item.quantity}×</span>{' '}
                      {item.productName || item.name}
                    </p>
                    <span className="font-mono-num font-bold text-zinc-900 shrink-0">
                      {formatPHP(details.lineTotal)}
                    </span>
                  </div>

                  <p className="font-mono-num text-[9.5px] text-zinc-500 receipt-bw-muted">
                    Unit: {formatPHP(details.effectiveUnitPrice)}
                    {details.addOnUnitTotal > 0
                      ? ` (Base ${formatPHP(details.baseUnitPrice)} + Add-ons ${formatPHP(details.addOnUnitTotal)})`
                      : ''}
                  </p>

                  {details.groupedAll.length > 0 && (
                    <div className="pl-2 border-l border-zinc-300 space-y-0.5 text-[9.5px] text-zinc-700">
                      {details.groupedAll.map((grp) => (
                        <p key={grp.groupName} className="break-words">
                          <strong className="text-zinc-900">{grp.groupName}:</strong>{' '}
                          {grp.items
                            .map((opt) => {
                              const qtyPrefix = opt.quantity > 1 ? `${opt.quantity}× ` : '';
                              const pricePart =
                                opt.totalPrice > 0
                                  ? ` (+${formatPHP(opt.totalPrice)})`
                                  : ' (Included)';
                              return `${qtyPrefix}${opt.optionName}${pricePart}`;
                            })
                            .join(', ')}
                        </p>
                      ))}
                    </div>
                  )}

                  {details.legacyAddOns.length > 0 && (
                    <p className="pl-2 border-l border-zinc-300 text-[9.5px] text-zinc-700 break-words">
                      <strong className="text-zinc-900">Add-ons:</strong>{' '}
                      {details.legacyAddOns.join(', ')}
                    </p>
                  )}

                  {details.specialInstructions && (
                    <p className="pl-2 border-l border-zinc-400 text-[9.5px] italic text-zinc-700 break-words">
                      <strong className="not-italic text-zinc-900">Note:</strong>{' '}
                      {details.specialInstructions}
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b-2 border-zinc-300 text-[11px] uppercase tracking-wider text-zinc-600">
                <th className="py-2 pr-2 font-bold">Item & Customer Options</th>
                <th className="py-2 px-2 font-bold text-center w-12">Qty</th>
                <th className="py-2 px-2 font-bold text-right whitespace-nowrap">Unit Price</th>
                <th className="py-2 pl-2 font-bold text-right whitespace-nowrap">Subtotal</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {items.map((item, index) => {
                const details = extractLineItemDetails(item);
                return (
                  <tr key={`${item.menuItemId}_${index}`} className="align-top receipt-no-break">
                    <td className="py-2.5 pr-2">
                      <p className="font-bold text-zinc-900">
                        {item.productName || item.name}
                      </p>
                      {details.addOnUnitTotal > 0 && (
                        <p className="text-[11px] font-mono-num text-zinc-500 receipt-bw-muted mt-0.5">
                          Base {formatPHP(details.baseUnitPrice)} + Add-ons{' '}
                          {formatPHP(details.addOnUnitTotal)}
                        </p>
                      )}
                      {details.groupedAll.length > 0 && (
                        <ul className="mt-1 pl-3 border-l-2 border-zinc-200 space-y-0.5 text-xs text-zinc-700">
                          {details.groupedAll.map((grp) => (
                            <li key={grp.groupName}>
                              <span className="font-semibold text-zinc-900">
                                {grp.groupName}:
                              </span>{' '}
                              {grp.items
                                .map((opt) => {
                                  const qtyPrefix = opt.quantity > 1 ? `${opt.quantity}× ` : '';
                                  const pricePart =
                                    opt.totalPrice > 0
                                      ? ` (+${formatPHP(opt.totalPrice)})`
                                      : ' (Included)';
                                  return `${qtyPrefix}${opt.optionName}${pricePart}`;
                                })
                                .join(', ')}
                            </li>
                          ))}
                        </ul>
                      )}
                      {details.legacyAddOns.length > 0 && (
                        <p className="mt-1 pl-3 border-l-2 border-zinc-200 text-xs text-zinc-700">
                          <span className="font-semibold text-zinc-900">Add-ons:</span>{' '}
                          {details.legacyAddOns.join(', ')}
                        </p>
                      )}
                      {details.specialInstructions && (
                        <p className="mt-1 pl-3 border-l-2 border-amber-400 text-xs italic text-zinc-700">
                          <span className="not-italic font-semibold text-zinc-900">
                            Special Instructions:
                          </span>{' '}
                          {details.specialInstructions}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono-num font-bold text-zinc-900">
                      {item.quantity}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-zinc-700 whitespace-nowrap">
                      {formatPHP(details.effectiveUnitPrice)}
                    </td>
                    <td className="py-2.5 pl-2 text-right font-mono-num font-bold text-zinc-900 whitespace-nowrap">
                      {formatPHP(details.lineTotal)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* 5. Payment Summary */}
      <div className="py-3 space-y-1.5 receipt-no-break">
        <p className="font-bold uppercase tracking-wider text-zinc-700 text-[10px]">
          Payment Summary
        </p>

        {financials.addOnCharges > 0 ? (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-600 receipt-bw-muted">Items Base Subtotal</span>
              <span className="font-mono-num text-zinc-900">
                {formatPHP(financials.itemsBaseSubtotal)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-600 receipt-bw-muted">Add-on Charges</span>
              <span className="font-mono-num text-zinc-900">
                {formatPHP(financials.addOnCharges)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2 font-semibold">
              <span className="text-zinc-800">Subtotal</span>
              <span className="font-mono-num text-zinc-900">
                {formatPHP(financials.subtotal)}
              </span>
            </div>
          </>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-600 receipt-bw-muted">Subtotal</span>
              <span className="font-mono-num text-zinc-900">
                {formatPHP(financials.subtotal)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-zinc-500 receipt-bw-muted">Add-on Charges</span>
              <span className="font-mono-num text-zinc-700 receipt-bw-muted">
                {formatPHP(0)}
              </span>
            </div>
          </>
        )}

        <div className="flex items-center justify-between gap-2">
          <span className="text-zinc-600 receipt-bw-muted">
            Delivery Fee
            {typeof order.deliveryDistanceKm === 'number'
              ? ` (${order.deliveryDistanceKm.toFixed(2)} km road)`
              : ''}
          </span>
          <span className="font-mono-num text-zinc-900">
            {formatPHP(financials.deliveryFee)}
          </span>
        </div>

        {financials.discountAmount > 0 && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-600 receipt-bw-muted">Discounts</span>
            <span className="font-mono-num text-emerald-700">
              -{formatPHP(financials.discountAmount)}
            </span>
          </div>
        )}

        {financials.otherCharges > 0 && (
          <div className="flex items-center justify-between gap-2">
            <span className="text-zinc-600 receipt-bw-muted">Other Charges</span>
            <span className="font-mono-num text-zinc-900">
              {formatPHP(financials.otherCharges)}
            </span>
          </div>
        )}

        <div
          className={`mt-2 px-3 py-2.5 rounded-lg flex items-center justify-between gap-2 receipt-bw-highlight ${
            blackAndWhite
              ? 'border-y-2 border-black bg-white'
              : 'bg-zinc-900 text-white'
          }`}
        >
          <span
            className={`font-extrabold uppercase tracking-wider ${
              is58 ? 'text-[10.5px]' : isThermal ? 'text-xs' : 'text-sm'
            }`}
          >
            TOTAL AMOUNT
          </span>
          <span
            className={`font-mono-num font-extrabold whitespace-nowrap ${
              blackAndWhite ? 'text-black' : 'text-amber-300'
            } ${is58 ? 'text-xs' : isThermal ? 'text-sm' : 'text-lg'}`}
          >
            {formatPHP(financials.totalAmount)}
          </span>
        </div>
      </div>

      {/* 6. Receipt Footer */}
      <div className="pt-3 border-t border-dashed border-zinc-300 text-center space-y-1 receipt-no-break">
        <p className={`font-bold text-zinc-900 ${is58 ? 'text-[10px]' : 'text-xs'}`}>
          {RECEIPT_BUSINESS_INFO.footerPrimary}
        </p>
        <p className={`text-zinc-600 receipt-bw-muted ${is58 ? 'text-[9px]' : 'text-[11px]'}`}>
          {RECEIPT_BUSINESS_INFO.footerSecondary}
        </p>
        <p
          className={`text-zinc-500 receipt-bw-muted pt-1 ${
            is58 ? 'text-[8.5px]' : 'text-[10px]'
          }`}
        >
          {RECEIPT_BUSINESS_INFO.facebookPage} · {RECEIPT_BUSINESS_INFO.supportNote}
        </p>
      </div>
    </div>
  );
};

export const OrderReceiptModal: React.FC<OrderReceiptModalProps> = ({
  order,
  receipt,
  initialPaperSize = 'a4',
  autoPrintOnOpen = false,
  onClose,
  onNotify,
}) => {
  const [paperSize, setPaperSize] = useState<ReceiptPaperSize>(initialPaperSize);
  const [blackAndWhite, setBlackAndWhite] = useState<boolean>(initialPaperSize !== 'a4');
  const [printing, setPrinting] = useState(false);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Clean up printing class / style if modal unmounts
  useEffect(() => {
    return () => {
      document.body.classList.remove('buhkari-printing-receipt');
      const existingStyle = document.getElementById('buhkari-receipt-page-style');
      if (existingStyle) existingStyle.remove();
    };
  }, []);

  const handleSelectPaperSize = (nextSize: ReceiptPaperSize) => {
    setPaperSize(nextSize);
    if (nextSize === '80mm' || nextSize === '58mm') {
      setBlackAndWhite(true);
    }
  };

  const handlePrint = useCallback(async () => {
    setPrinting(true);
    try {
      // Inject dynamic @page rule matching selected paper size (A4 / 80mm / 58mm)
      let styleTag = document.getElementById('buhkari-receipt-page-style') as HTMLStyleElement | null;
      if (!styleTag) {
        styleTag = document.createElement('style');
        styleTag.id = 'buhkari-receipt-page-style';
        document.head.appendChild(styleTag);
      }
      styleTag.textContent = getDynamicPageCss(paperSize);

      document.body.classList.add('buhkari-printing-receipt');

      const cleanup = () => {
        document.body.classList.remove('buhkari-printing-receipt');
        window.removeEventListener('afterprint', cleanup);
      };
      window.addEventListener('afterprint', cleanup);

      // Update print count in Firestore (non-blocking)
      void recordReceiptPrint(receipt, order);

      const jobName = `Bailen-Food-Hub-Receipt-${receipt.receiptNumber}`;
      const androidPrinter = window.BuhkariAndroidPrint;

      await new Promise((resolve) => window.setTimeout(resolve, 120));

      if (androidPrinter && typeof androidPrinter.printReceipt === 'function') {
        androidPrinter.printReceipt(jobName);
        window.setTimeout(cleanup, 4000);
        onNotify(`Opened Android print service for ${receipt.receiptNumber} (${paperSize.toUpperCase()}).`);
      } else {
        window.print();
        window.setTimeout(cleanup, 1500);
      }
    } catch (err) {
      document.body.classList.remove('buhkari-printing-receipt');
      onNotify(
        err instanceof Error ? err.message : 'Unable to open print dialog on this device.',
        'error'
      );
    } finally {
      setPrinting(false);
    }
  }, [order, paperSize, receipt, onNotify]);

  // Support direct "Reprint" trigger from Receipt History
  useEffect(() => {
    if (!autoPrintOnOpen) return;
    const timer = window.setTimeout(() => {
      void handlePrint();
    }, 300);
    return () => window.clearTimeout(timer);
  }, [autoPrintOnOpen, handlePrint]);

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      const outcome = await downloadReceiptPdf(order, receipt, {
        paperSize,
        blackAndWhite,
      });
      onNotify(
        outcome === 'shared'
          ? `Prepared PDF receipt ${receipt.receiptNumber} (${paperSize.toUpperCase()}).`
          : `Downloaded Bailen-Food-Hub-Receipt-${receipt.receiptNumber}.pdf (${paperSize.toUpperCase()}).`
      );
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : 'Could not generate PDF receipt.',
        'error'
      );
    } finally {
      setDownloadingPdf(false);
    }
  };

  // Dedicated print-only root portal so printing hides 100% of dashboard navigation/modals
  const printPortalTarget = useMemo(() => {
    if (typeof document === 'undefined') return null;
    let el = document.getElementById('buhkari-receipt-print-portal');
    if (!el) {
      el = document.createElement('div');
      el.id = 'buhkari-receipt-print-portal';
      document.body.appendChild(el);
    }
    return el;
  }, []);

  return (
    <>
      <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5">
        <div className="w-full max-w-4xl max-h-[92vh] bg-zinc-100 rounded-2xl shadow-2xl overflow-hidden flex flex-col">
          {/* Top Bar */}
          <div className="bg-[#141416] text-white px-4 sm:px-6 py-4 flex items-center justify-between gap-3 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <Receipt className="w-5 h-5 text-amber-400 shrink-0" />
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold truncate">
                  Customer Receipt Preview
                </h2>
                <p className="text-[11px] font-mono-num text-zinc-300 truncate">
                  {receipt.receiptNumber} · Order {order.orderNumber}
                  {receipt.printCount > 0 ? ` · Printed ${receipt.printCount}×` : ''}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close receipt preview"
              className="p-2 rounded-xl text-zinc-300 hover:text-white hover:bg-zinc-800 shrink-0"
            >
              <X className="w-5 h-5" />
            </button>
          </div>

          {/* Paper Size, B&W Toggle & Primary Actions Toolbar */}
          <div className="bg-white border-b border-zinc-200 px-4 sm:px-6 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {PAPER_SIZE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => handleSelectPaperSize(opt.value)}
                  className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-semibold border transition-colors text-left ${
                    paperSize === opt.value
                      ? 'bg-[#141416] text-white border-[#141416]'
                      : 'bg-zinc-50 text-zinc-700 border-zinc-200 hover:bg-zinc-100'
                  }`}
                >
                  <span className="block leading-tight">{opt.label}</span>
                  <span
                    className={`block text-[10px] font-normal ${
                      paperSize === opt.value ? 'text-amber-300' : 'text-zinc-500'
                    }`}
                  >
                    {opt.sublabel}
                  </span>
                </button>
              ))}

              <label className="min-h-[38px] px-3 py-1.5 rounded-xl border border-zinc-200 bg-zinc-50 flex items-center gap-2 text-xs font-semibold text-zinc-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={blackAndWhite}
                  onChange={(e) => setBlackAndWhite(e.target.checked)}
                  className="rounded border-zinc-300 text-zinc-900"
                />
                <span>Black & White Print</span>
              </label>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={printing}
                onClick={() => void handlePrint()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#991B1B] text-white text-xs font-bold hover:bg-[#7F1D1D] disabled:opacity-50 flex items-center gap-1.5"
              >
                {printing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Printer className="w-4 h-4" />
                )}
                <span>{printing ? 'Preparing Print...' : 'Print Receipt'}</span>
              </button>

              <button
                type="button"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPdf()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#141416] text-white text-xs font-bold hover:bg-zinc-800 disabled:opacity-50 flex items-center gap-1.5"
              >
                {downloadingPdf ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 text-amber-300" />
                )}
                <span>{downloadingPdf ? 'Building PDF...' : 'Download as PDF'}</span>
              </button>
            </div>
          </div>

          {/* Live Scaled Preview Area */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6">
            <div className="flex items-center justify-center gap-2 text-[11px] text-zinc-500 mb-3">
              <FileText className="w-3.5 h-3.5" />
              <span>
                Live {paperSize.toUpperCase()} preview ({blackAndWhite ? 'Black & White' : 'Branded Color'}) — Permanent Receipt{' '}
                <strong className="font-mono-num text-zinc-800">{receipt.receiptNumber}</strong>
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            </div>

            <ReceiptDocument
              order={order}
              receipt={receipt}
              paperSize={paperSize}
              blackAndWhite={blackAndWhite}
            />
          </div>
        </div>
      </div>

      {/* Dedicated Print-Only Portal (rendered outside modal so @media print prints ONLY the receipt) */}
      {printPortalTarget &&
        createPortal(
          <ReceiptDocument
            order={order}
            receipt={receipt}
            paperSize={paperSize}
            blackAndWhite={blackAndWhite}
          />,
          printPortalTarget
        )}
    </>
  );
};
