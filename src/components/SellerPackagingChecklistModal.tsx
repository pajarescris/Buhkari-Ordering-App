import { useEffect, useState } from 'react';
import { CheckSquare, Loader2, PackageCheck, ShieldAlert, X } from 'lucide-react';
import {
  EMPTY_PACKAGING_CHECKLIST,
  PACKAGING_CHECKLIST_ITEMS,
  isPackagingChecklistComplete,
} from '../lib/sellerLegal';
import type { Order, SellerPackagingChecklistPayload } from '../types';

interface SellerPackagingChecklistModalProps {
  order: Order | null;
  submitting?: boolean;
  onClose: () => void;
  onConfirm: (order: Order, checklist: SellerPackagingChecklistPayload) => Promise<void> | void;
}

export function SellerPackagingChecklistModal({
  order,
  submitting = false,
  onClose,
  onConfirm,
}: SellerPackagingChecklistModalProps) {
  const [checklist, setChecklist] = useState<SellerPackagingChecklistPayload>(
    EMPTY_PACKAGING_CHECKLIST
  );

  useEffect(() => {
    if (order) {
      setChecklist({ ...EMPTY_PACKAGING_CHECKLIST });
    }
  }, [order]);

  if (!order) return null;

  const allChecked = isPackagingChecklistComplete(checklist);
  const checkedCount = PACKAGING_CHECKLIST_ITEMS.filter((i) => checklist[i.key]).length;
  const totalItems = order.items.reduce((sum, item) => sum + Number(item.quantity || 1), 0);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 sm:p-4">
      <div className="w-full max-w-lg rounded-2xl border border-zinc-700 bg-[#141416] text-zinc-100 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-zinc-800 bg-zinc-950">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center shrink-0">
              <PackageCheck className="w-5 h-5 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-bold text-white truncate">
                Ready-for-Pickup Packaging Checklist
              </h3>
              <p className="text-[11px] text-zinc-400 truncate">
                Order <span className="font-mono text-amber-300">{order.orderNumber}</span> ·{' '}
                {totalItems} item{totalItems === 1 ? '' : 's'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Close packaging checklist"
            className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-200/95">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">
              Every partner seller must verify all 5 packaging and quality checks below before
              handing this order to a Bailen Food Hub rider.
            </p>
          </div>

          <div className="space-y-2.5">
            {PACKAGING_CHECKLIST_ITEMS.map((item, idx) => {
              const checked = checklist[item.key];
              return (
                <label
                  key={item.key}
                  className={`flex items-start gap-3 rounded-xl border p-3.5 cursor-pointer transition-colors ${
                    checked
                      ? 'border-emerald-500/50 bg-emerald-950/25 text-white'
                      : 'border-zinc-800 bg-zinc-950/80 text-zinc-300 hover:border-zinc-700'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={submitting}
                    onChange={(e) =>
                      setChecklist((prev) => ({
                        ...prev,
                        [item.key]: e.target.checked,
                      }))
                    }
                    className="mt-0.5 h-4 w-4 rounded border-zinc-600 bg-zinc-900 text-emerald-500 focus:ring-emerald-500 shrink-0"
                  />
                  <span className="text-xs sm:text-sm font-medium leading-snug">
                    <span className="font-mono text-[11px] text-zinc-500 mr-1.5">
                      {idx + 1}/5.
                    </span>
                    {item.label}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex items-center justify-between text-xs text-zinc-400 pt-1">
            <span className="flex items-center gap-1.5">
              <CheckSquare className="w-3.5 h-3.5 text-amber-400" />
              Checklist progress
            </span>
            <span
              className={`font-mono font-bold ${
                allChecked ? 'text-emerald-400' : 'text-amber-300'
              }`}
            >
              {checkedCount} / 5 Confirmed
            </span>
          </div>
        </div>

        <div className="px-5 py-4 border-t border-zinc-800 bg-zinc-950 flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-zinc-700 text-xs sm:text-sm font-medium text-zinc-300 hover:text-white"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!allChecked || submitting}
            onClick={() => void onConfirm(order, checklist)}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs sm:text-sm font-bold transition-colors"
          >
            {submitting ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <PackageCheck className="w-4 h-4" />
            )}
            <span>{submitting ? 'Confirming...' : 'Confirm & Mark Ready for Pickup'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
