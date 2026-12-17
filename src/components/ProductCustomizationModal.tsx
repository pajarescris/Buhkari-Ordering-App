import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Minus, Plus, ShoppingBag, X } from 'lucide-react';
import { formatPHP } from '../lib/catalog';
import {
  getActiveCustomizationGroups,
  roundMoney,
  validateAndPriceCustomizedItem,
} from '../lib/customization';
import {
  FIELD_LIMITS,
  type CartItem,
  type MenuItem,
  type OrderLineItem,
  type ProductCustomizationGroup,
  type SelectedCustomizationInput,
} from '../types';
import { FoodImage } from './FoodImage';

interface ProductCustomizationModalProps {
  menuItem: MenuItem;
  editingCartItem?: CartItem | null;
  onClose: () => void;
  onConfirm: (payload: {
    menuItem: MenuItem;
    pricedLineItem: OrderLineItem;
    editingCartItemId?: string;
  }) => void;
}

type SelectionState = Record<string, Record<string, number>>;

function buildInitialSelections(
  groups: ProductCustomizationGroup[],
  editingCartItem?: CartItem | null
): SelectionState {
  const state: SelectionState = {};
  if (!editingCartItem || !Array.isArray(editingCartItem.selectedOptions)) {
    return state;
  }
  const activeGroupIds = new Set(groups.map((g) => g.id));
  const activeOptionMap = new Map<string, Set<string>>();
  for (const grp of groups) {
    activeOptionMap.set(
      grp.id,
      new Set(grp.options.map((o) => o.id))
    );
  }
  for (const snap of editingCartItem.selectedOptions) {
    if (!activeGroupIds.has(snap.groupId)) continue;
    if (!activeOptionMap.get(snap.groupId)?.has(snap.optionId)) continue;
    if (!state[snap.groupId]) state[snap.groupId] = {};
    state[snap.groupId][snap.optionId] = Math.max(1, snap.quantity || 1);
  }
  return state;
}

function flattenSelectionState(state: SelectionState): SelectedCustomizationInput[] {
  const out: SelectedCustomizationInput[] = [];
  for (const [groupId, optionsMap] of Object.entries(state)) {
    for (const [optionId, quantity] of Object.entries(optionsMap)) {
      if (quantity > 0) {
        out.push({ groupId, optionId, quantity });
      }
    }
  }
  return out;
}

function getGroupRuleHint(group: ProductCustomizationGroup): string {
  if (group.selectionType === 'single') {
    return group.isRequired ? 'Choose 1' : 'Optional · Choose up to 1';
  }
  const min = group.isRequired ? Math.max(1, group.minSelections) : group.minSelections;
  const max = Math.max(1, group.maxSelections);
  if (min > 0 && min === max) {
    return `Choose ${min}`;
  }
  if (min > 0) {
    return `Choose ${min}–${max}`;
  }
  return `Optional · Up to ${max}`;
}

export const ProductCustomizationModal: React.FC<ProductCustomizationModalProps> = ({
  menuItem,
  editingCartItem,
  onClose,
  onConfirm,
}) => {
  const activeGroups = useMemo(() => getActiveCustomizationGroups(menuItem), [menuItem]);
  const [selections, setSelections] = useState<SelectionState>(() =>
    buildInitialSelections(activeGroups, editingCartItem)
  );
  const [quantity, setQuantity] = useState<number>(() =>
    editingCartItem ? Math.max(1, Math.min(FIELD_LIMITS.maxItemQty, editingCartItem.quantity)) : 1
  );
  const [specialInstructions, setSpecialInstructions] = useState<string>(
    () => editingCartItem?.specialInstructions || ''
  );
  const [groupErrors, setGroupErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const groupRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  // Live preview of selected add-ons and pricing
  const pricingSummary = useMemo(() => {
    const basePrice = roundMoney(menuItem.price);
    let addOnTotal = 0;
    for (const grp of activeGroups) {
      const chosenMap = selections[grp.id] || {};
      for (const opt of grp.options) {
        const chosenQty = chosenMap[opt.id] || 0;
        if (chosenQty > 0) {
          addOnTotal += opt.price * chosenQty;
        }
      }
    }
    addOnTotal = roundMoney(addOnTotal);
    const customizedUnitPrice = roundMoney(basePrice + addOnTotal);
    const lineTotal = roundMoney(customizedUnitPrice * quantity);
    return { basePrice, addOnTotal, customizedUnitPrice, lineTotal };
  }, [activeGroups, menuItem.price, quantity, selections]);

  const handleToggleOption = (group: ProductCustomizationGroup, optionId: string) => {
    setFormError(null);
    setGroupErrors((prev) => {
      if (!prev[group.id]) return prev;
      const next = { ...prev };
      delete next[group.id];
      return next;
    });

    setSelections((prev) => {
      const currentGroup = { ...(prev[group.id] || {}) };
      const isSelected = Boolean(currentGroup[optionId]);

      if (group.selectionType === 'single') {
        if (isSelected) {
          // Allow deselecting optional single-choice groups
          if (!group.isRequired) {
            return { ...prev, [group.id]: {} };
          }
          return prev;
        }
        return {
          ...prev,
          [group.id]: { [optionId]: 1 },
        };
      }

      // Multiple selection
      if (isSelected) {
        delete currentGroup[optionId];
        return { ...prev, [group.id]: currentGroup };
      }

      const selectedCount = Object.keys(currentGroup).length;
      if (selectedCount >= group.maxSelections) {
        setGroupErrors((errs) => ({
          ...errs,
          [group.id]: `You can select up to ${group.maxSelections} option${group.maxSelections === 1 ? '' : 's'} for ${group.name}.`,
        }));
        return prev;
      }

      currentGroup[optionId] = 1;
      return { ...prev, [group.id]: currentGroup };
    });
  };

  const handleOptionQtyChange = (
    group: ProductCustomizationGroup,
    optionId: string,
    maxQuantity: number,
    delta: number
  ) => {
    setSelections((prev) => {
      const currentGroup = { ...(prev[group.id] || {}) };
      const currentQty = currentGroup[optionId] || 0;
      const nextQty = currentQty + delta;
      if (nextQty <= 0) {
        delete currentGroup[optionId];
      } else {
        currentGroup[optionId] = Math.min(maxQuantity, nextQty);
      }
      return { ...prev, [group.id]: currentGroup };
    });
  };

  const handleSubmit = () => {
    if (!menuItem.isAvailable) return;
    const flatSelections = flattenSelectionState(selections);
    const validation = validateAndPriceCustomizedItem({
      menuItem,
      quantity,
      selections: flatSelections,
      specialInstructions,
    });

    if (!validation.valid || !validation.lineItem) {
      setGroupErrors(validation.groupErrors);
      setFormError(validation.firstError || 'Please complete all required selections.');
      const firstInvalidGroupId = Object.keys(validation.groupErrors)[0];
      if (firstInvalidGroupId && groupRefs.current[firstInvalidGroupId]) {
        groupRefs.current[firstInvalidGroupId]?.scrollIntoView({
          behavior: 'smooth',
          block: 'center',
        });
      }
      return;
    }

    onConfirm({
      menuItem,
      pricedLineItem: validation.lineItem,
      editingCartItemId: editingCartItem?.cartItemId,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-[2px] flex items-end sm:items-center justify-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label={`Customize ${menuItem.name}`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] bg-white sm:rounded-3xl rounded-t-3xl overflow-hidden shadow-2xl flex flex-col border border-zinc-200">
        {/* Top Royal Black Header with Close */}
        <div className="bg-[#141416] text-white px-5 py-3.5 flex items-center justify-between gap-3 shrink-0 border-b border-amber-500/20">
          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-amber-400">
              {editingCartItem ? 'Edit Dish Options' : 'Bailen Food Hub Kitchen'}
            </p>
            <h2 className="font-display text-lg font-bold text-white truncate">
              {menuItem.name}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close customization modal"
            className="w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 text-white flex items-center justify-center shrink-0 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain">
          {/* Dish Photo & Summary */}
          <div className="relative">
            <FoodImage
              src={menuItem.imageUrl}
              alt={menuItem.name}
              aspectClass="aspect-[16/9] sm:aspect-[2/1]"
            />
            {!menuItem.isAvailable && (
              <div className="absolute inset-0 bg-black/55 flex items-center justify-center">
                <span className="px-4 py-1.5 rounded-lg bg-[#991B1B] text-white text-xs font-extrabold uppercase tracking-widest shadow-md border border-white/20">
                  SOLD OUT
                </span>
              </div>
            )}
          </div>

          <div className="p-5 space-y-6">
            {/* Dish Details */}
            <div className="space-y-2 pb-4 border-b border-zinc-100">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <p className="text-xs font-medium text-zinc-500">
                    {menuItem.category} · {menuItem.servingSize}
                  </p>
                  <h3 className="font-display text-2xl font-bold text-zinc-900 leading-tight">
                    {menuItem.name}
                  </h3>
                </div>
                <div className="text-right shrink-0">
                  <span className="text-[11px] uppercase tracking-wider text-zinc-500 block">
                    Base Price
                  </span>
                  <span className="font-mono-num text-xl font-bold text-[#991B1B]">
                    {formatPHP(menuItem.price)}
                  </span>
                </div>
              </div>
              <p className="text-sm text-zinc-600 leading-relaxed">{menuItem.description}</p>
            </div>

            {/* Form-Level Validation Banner */}
            {formError && (
              <div
                role="alert"
                className="rounded-xl bg-red-50 border border-red-200 px-3.5 py-2.5 text-xs text-[#991B1B] font-medium flex items-start gap-2"
              >
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            {/* Dynamic Per-Product Customization Groups */}
            {activeGroups.length > 0 && (
              <div className="space-y-5">
                {activeGroups.map((group) => {
                  const chosenMap = selections[group.id] || {};
                  const selectedCount = Object.keys(chosenMap).length;
                  const errorMsg = groupErrors[group.id];
                  const isSingle = group.selectionType === 'single';

                  return (
                    <div
                      key={group.id}
                      ref={(el) => {
                        groupRefs.current[group.id] = el;
                      }}
                      className={`rounded-2xl border p-4 space-y-3 transition-colors ${
                        errorMsg
                          ? 'border-[#991B1B] bg-red-50/30'
                          : 'border-zinc-200 bg-zinc-50/40'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="space-y-0.5">
                          <h4 className="text-sm font-bold text-zinc-900">{group.name}</h4>
                          <p className="text-xs text-zinc-500">{getGroupRuleHint(group)}</p>
                        </div>
                        <span
                          className={`text-[11px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-md shrink-0 ${
                            group.isRequired
                              ? 'bg-[#991B1B] text-white'
                              : 'bg-zinc-200/80 text-zinc-700'
                          }`}
                        >
                          {group.isRequired ? 'Required' : 'Optional'}
                        </span>
                      </div>

                      {errorMsg && (
                        <p className="text-xs font-semibold text-[#991B1B] flex items-center gap-1.5">
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>{errorMsg}</span>
                        </p>
                      )}

                      <div className="space-y-2">
                        {group.options.map((opt) => {
                          const chosenQty = chosenMap[opt.id] || 0;
                          const isSelected = chosenQty > 0;
                          const maxReached =
                            !isSingle && !isSelected && selectedCount >= group.maxSelections;

                          return (
                            <div
                              key={opt.id}
                              className={`rounded-xl border transition-all ${
                                isSelected
                                  ? 'border-[#991B1B] bg-white shadow-xs ring-1 ring-[#991B1B]/15'
                                  : maxReached
                                    ? 'border-zinc-200/70 bg-zinc-100/60 opacity-55'
                                    : 'border-zinc-200 bg-white hover:border-zinc-300'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-3 px-3.5 py-3 min-h-[50px]">
                                <button
                                  type="button"
                                  disabled={maxReached}
                                  onClick={() => handleToggleOption(group, opt.id)}
                                  className="flex items-center gap-3 flex-1 min-w-0 text-left disabled:cursor-not-allowed"
                                >
                                  {/* Radio or Checkbox Indicator */}
                                  <span
                                    className={`w-5 h-5 shrink-0 flex items-center justify-center border-2 transition-colors ${
                                      isSingle ? 'rounded-full' : 'rounded-md'
                                    } ${
                                      isSelected
                                        ? 'border-[#991B1B] bg-[#991B1B] text-white'
                                        : 'border-zinc-300 bg-white'
                                    }`}
                                  >
                                    {isSelected &&
                                      (isSingle ? (
                                        <span className="w-2 h-2 rounded-full bg-white" />
                                      ) : (
                                        <Check className="w-3.5 h-3.5 stroke-[3]" />
                                      ))}
                                  </span>

                                  <span className="text-sm font-medium text-zinc-900 truncate">
                                    {opt.name}
                                  </span>
                                </button>

                                <div className="flex items-center gap-2.5 shrink-0">
                                  {/* Per-option Quantity Stepper when enabled */}
                                  {isSelected && opt.allowQuantity && opt.maxQuantity > 1 && (
                                    <div className="flex items-center gap-1 bg-zinc-100 rounded-lg p-0.5 border border-zinc-200">
                                      <button
                                        type="button"
                                        aria-label={`Decrease ${opt.name} quantity`}
                                        onClick={() =>
                                          handleOptionQtyChange(
                                            group,
                                            opt.id,
                                            opt.maxQuantity,
                                            -1
                                          )
                                        }
                                        className="w-7 h-7 rounded-md bg-white text-zinc-800 flex items-center justify-center hover:bg-zinc-50"
                                      >
                                        <Minus className="w-3.5 h-3.5" />
                                      </button>
                                      <span className="w-6 text-center font-mono-num text-xs font-bold text-zinc-900">
                                        {chosenQty}
                                      </span>
                                      <button
                                        type="button"
                                        disabled={chosenQty >= opt.maxQuantity}
                                        aria-label={`Increase ${opt.name} quantity`}
                                        onClick={() =>
                                          handleOptionQtyChange(
                                            group,
                                            opt.id,
                                            opt.maxQuantity,
                                            1
                                          )
                                        }
                                        className="w-7 h-7 rounded-md bg-[#141416] text-white flex items-center justify-center hover:bg-[#991B1B] disabled:opacity-40"
                                      >
                                        <Plus className="w-3.5 h-3.5" />
                                      </button>
                                    </div>
                                  )}

                                  <span
                                    className={`font-mono-num text-xs font-semibold ${
                                      opt.price > 0 ? 'text-[#991B1B]' : 'text-emerald-700'
                                    }`}
                                  >
                                    {opt.price > 0
                                      ? `+${formatPHP(opt.price * Math.max(1, chosenQty))}`
                                      : 'Included'}
                                  </span>
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* Special Instructions */}
            <label className="block space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-zinc-700">
                  Special Instructions (Optional)
                </span>
                <span className="text-[11px] text-zinc-400 font-mono-num">
                  {specialInstructions.length}/{FIELD_LIMITS.itemSpecialInstructions}
                </span>
              </div>
              <textarea
                rows={2}
                maxLength={FIELD_LIMITS.itemSpecialInstructions}
                placeholder="e.g., Less spicy, sauce on the side, allergy notes..."
                value={specialInstructions}
                onChange={(e) => setSpecialInstructions(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-zinc-200 text-sm text-zinc-900 focus:outline-none focus:border-[#991B1B]"
              />
            </label>

            {/* Dish Quantity Selector */}
            <div className="flex items-center justify-between bg-zinc-50 border border-zinc-200 rounded-2xl px-4 py-3">
              <div>
                <p className="text-sm font-bold text-zinc-900">Quantity</p>
                <p className="text-xs text-zinc-500">Number of customized orders</p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={quantity <= 1}
                  aria-label="Decrease quantity"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  className="w-10 h-10 rounded-xl border border-zinc-200 bg-white text-zinc-900 flex items-center justify-center hover:bg-zinc-50 disabled:opacity-40"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-9 text-center font-mono-num text-base font-bold text-zinc-900">
                  {quantity}
                </span>
                <button
                  type="button"
                  disabled={quantity >= FIELD_LIMITS.maxItemQty}
                  aria-label="Increase quantity"
                  onClick={() => setQuantity((q) => Math.min(FIELD_LIMITS.maxItemQty, q + 1))}
                  className="w-10 h-10 rounded-xl bg-[#141416] text-white flex items-center justify-center hover:bg-[#991B1B] disabled:opacity-40"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Sticky Footer: Dynamic Price Summary + Add to Cart CTA */}
        <div className="shrink-0 bg-white border-t border-zinc-200 px-5 py-4 space-y-2.5 shadow-[0_-8px_24px_rgba(0,0,0,0.06)]">
          <div className="flex items-center justify-between text-xs text-zinc-600">
            <span>
              Base {formatPHP(pricingSummary.basePrice)}
              {pricingSummary.addOnTotal > 0 && (
                <span className="text-[#991B1B] font-semibold">
                  {' '}
                  + Add-ons {formatPHP(pricingSummary.addOnTotal)}
                </span>
              )}
            </span>
            <span className="font-mono-num font-semibold text-zinc-900">
              {formatPHP(pricingSummary.customizedUnitPrice)} × {quantity}
            </span>
          </div>

          <button
            type="button"
            disabled={!menuItem.isAvailable}
            onClick={handleSubmit}
            className="w-full min-h-[52px] px-5 py-3 rounded-2xl bg-[#991B1B] hover:bg-[#7F1D1D] disabled:bg-zinc-200 disabled:text-zinc-500 disabled:cursor-not-allowed text-white text-sm font-bold flex items-center justify-between gap-3 transition-colors"
          >
            {!menuItem.isAvailable ? (
              <span className="w-full text-center font-extrabold uppercase tracking-wider">
                SOLD OUT · Unavailable for Order
              </span>
            ) : (
              <>
                <span className="inline-flex items-center gap-2">
                  <ShoppingBag className="w-4 h-4" />
                  <span>{editingCartItem ? 'Update Cart Item' : 'Add to Cart'}</span>
                </span>
                <span className="font-mono-num text-base font-extrabold text-amber-300">
                  {formatPHP(pricingSummary.lineTotal)}
                </span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
};
