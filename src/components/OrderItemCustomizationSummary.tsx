import React from 'react';
import { StickyNote } from 'lucide-react';
import { formatPHP } from '../lib/catalog';
import { groupSelectedOptionsForDisplay } from '../lib/customization';
import type { OrderLineItem, SelectedCustomizationOptionSnapshot } from '../types';

interface OrderItemCustomizationSummaryProps {
  selectedOptions?: SelectedCustomizationOptionSnapshot[];
  specialInstructions?: string;
  basePrice?: number;
  addOnTotal?: number;
  customizedUnitPrice?: number;
  variant?: 'cart' | 'order' | 'kitchen';
  showPriceBreakdown?: boolean;
}

export const OrderItemCustomizationSummary: React.FC<OrderItemCustomizationSummaryProps> = ({
  selectedOptions,
  specialInstructions,
  basePrice,
  addOnTotal,
  customizedUnitPrice,
  variant = 'order',
  showPriceBreakdown = false,
}) => {
  const grouped = groupSelectedOptionsForDisplay(selectedOptions);
  const cleanNote = (specialInstructions || '').trim();
  const hasAnyDetails = grouped.length > 0 || cleanNote.length > 0;

  if (!hasAnyDetails && !showPriceBreakdown) {
    return null;
  }

  if (variant === 'kitchen') {
    return (
      <div className="mt-1.5 pl-3 border-l-2 border-amber-400/80 space-y-1 text-xs">
        {grouped.map((group) => (
          <div key={group.groupName} className="flex flex-wrap items-baseline gap-x-1.5 text-zinc-700">
            <span className="font-semibold text-zinc-900">{group.groupName}:</span>
            <span>
              {group.items
                .map((opt) => {
                  const qtyPrefix = opt.quantity > 1 ? `${opt.quantity}× ` : '';
                  const pricePart =
                    opt.totalPrice > 0 ? ` (+${formatPHP(opt.totalPrice)})` : '';
                  return `${qtyPrefix}${opt.optionName}${pricePart}`;
                })
                .join(', ')}
            </span>
          </div>
        ))}
        {cleanNote && (
          <div className="flex items-start gap-1.5 text-amber-900 bg-amber-50/90 border border-amber-200/80 rounded-lg px-2 py-1 mt-1">
            <StickyNote className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
            <span>
              <strong className="font-semibold">Note:</strong> {cleanNote}
            </span>
          </div>
        )}
        {showPriceBreakdown &&
          typeof basePrice === 'number' &&
          typeof addOnTotal === 'number' &&
          addOnTotal > 0 && (
            <p className="text-[11px] text-zinc-500 font-mono-num">
              Base {formatPHP(basePrice)} + Add-ons {formatPHP(addOnTotal)} ={' '}
              {formatPHP(customizedUnitPrice ?? basePrice + addOnTotal)} / item
            </p>
          )}
      </div>
    );
  }

  return (
    <div className="mt-1.5 space-y-1 text-xs">
      {grouped.length > 0 && (
        <ul className="space-y-0.5 text-zinc-600">
          {grouped.map((group) => (
            <li key={group.groupName} className="leading-snug">
              <span className="font-semibold text-zinc-800">{group.groupName}:</span>{' '}
              {group.items.map((opt, idx) => (
                <React.Fragment key={`${opt.optionId}_${idx}`}>
                  {idx > 0 && ', '}
                  <span>
                    {opt.quantity > 1 ? `${opt.quantity}× ` : ''}
                    {opt.optionName}
                  </span>
                  {opt.totalPrice > 0 ? (
                    <span className="font-mono-num text-[#991B1B] font-semibold">
                      {' '}
                      (+{formatPHP(opt.totalPrice)})
                    </span>
                  ) : (
                    <span className="text-zinc-400"> (Included)</span>
                  )}
                </React.Fragment>
              ))}
            </li>
          ))}
        </ul>
      )}

      {cleanNote && (
        <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200/70 rounded-lg px-2 py-1 inline-flex items-start gap-1.5">
          <StickyNote className="w-3 h-3 text-amber-700 shrink-0 mt-0.5" />
          <span>
            <strong className="font-semibold">Special instructions:</strong> {cleanNote}
          </span>
        </p>
      )}

      {showPriceBreakdown && typeof basePrice === 'number' && (
        <div className="text-[11px] text-zinc-500 font-mono-num pt-0.5">
          <span>Base {formatPHP(basePrice)}</span>
          {typeof addOnTotal === 'number' && addOnTotal > 0 && (
            <>
              <span> + Add-ons {formatPHP(addOnTotal)}</span>
              <span className="font-semibold text-zinc-800">
                {' '}
                = {formatPHP(customizedUnitPrice ?? basePrice + addOnTotal)} each
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export const OrderLineItemRow: React.FC<{
  item: OrderLineItem;
  variant?: 'order' | 'kitchen';
  showPriceBreakdown?: boolean;
}> = ({ item, variant = 'kitchen', showPriceBreakdown = true }) => {
  const unitPrice = item.customizedUnitPrice ?? item.unitPrice;
  const basePrice = item.basePrice ?? unitPrice;
  const addOnTotal = item.addOnTotal ?? Math.max(0, Number((unitPrice - basePrice).toFixed(2)));
  const hasCustomizations =
    (Array.isArray(item.selectedOptions) && item.selectedOptions.length > 0) ||
    Boolean(item.specialInstructions);

  return (
    <div className="py-2 first:pt-0 last:pb-0">
      <div className="flex items-start justify-between gap-3 text-xs">
        <div className="min-w-0">
          <p className="font-semibold text-zinc-900">
            <span className="font-mono-num text-[#991B1B] mr-1">{item.quantity}×</span>
            {item.productName || item.name}
          </p>
        </div>
        <div className="text-right shrink-0 font-mono-num">
          <p className="font-bold text-zinc-900">{formatPHP(item.lineTotal)}</p>
          {item.quantity > 1 && (
            <p className="text-[11px] text-zinc-500">{formatPHP(unitPrice)} ea</p>
          )}
        </div>
      </div>
      {hasCustomizations && (
        <OrderItemCustomizationSummary
          selectedOptions={item.selectedOptions}
          specialInstructions={item.specialInstructions}
          basePrice={basePrice}
          addOnTotal={addOnTotal}
          customizedUnitPrice={unitPrice}
          variant={variant}
          showPriceBreakdown={showPriceBreakdown}
        />
      )}
    </div>
  );
};
