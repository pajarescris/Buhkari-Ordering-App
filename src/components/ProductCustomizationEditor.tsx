import React, { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { CUSTOMIZATION_CATEGORY_META } from '../lib/customization';
import {
  FIELD_LIMITS,
  type CustomizationGroupCategory,
  type ProductCustomizationGroup,
  type ProductCustomizationOption,
} from '../types';

interface ProductCustomizationEditorProps {
  enabled: boolean;
  groups: ProductCustomizationGroup[];
  onEnabledChange: (enabled: boolean) => void;
  onGroupsChange: (groups: ProductCustomizationGroup[]) => void;
}

const QUICK_CATEGORY_ORDER: CustomizationGroupCategory[] = [
  'rice',
  'drinks',
  'sauce',
  'utensils',
  'addons',
  'custom',
];

function createUid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function reindexGroupSortOrder(groups: ProductCustomizationGroup[]): ProductCustomizationGroup[] {
  return groups.map((g, idx) => ({
    ...g,
    sortOrder: (idx + 1) * 10,
  }));
}

function reindexOptionSortOrder(options: ProductCustomizationOption[]): ProductCustomizationOption[] {
  return options.map((o, idx) => ({
    ...o,
    sortOrder: (idx + 1) * 10,
  }));
}

export const ProductCustomizationEditor: React.FC<ProductCustomizationEditorProps> = ({
  enabled,
  groups,
  onEnabledChange,
  onGroupsChange,
}) => {
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Record<string, boolean>>({});

  const toggleCollapsed = (groupId: string) => {
    setCollapsedGroupIds((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const handleAddGroup = (categoryType: CustomizationGroupCategory) => {
    if (groups.length >= FIELD_LIMITS.maxCustomizationGroups) return;
    const meta = CUSTOMIZATION_CATEGORY_META[categoryType];
    const isSingleByDefault =
      categoryType === 'rice' ||
      categoryType === 'drinks' ||
      categoryType === 'sauce' ||
      categoryType === 'utensils';
    const newGroup: ProductCustomizationGroup = {
      id: createUid('grp'),
      name: meta.placeholderGroupName,
      categoryType,
      selectionType: isSingleByDefault ? 'single' : 'multiple',
      isRequired: false,
      minSelections: 0,
      maxSelections: isSingleByDefault ? 1 : 3,
      isActive: true,
      sortOrder: (groups.length + 1) * 10,
      options: [
        {
          id: createUid('opt'),
          name: '',
          price: 0,
          isPaid: false,
          isActive: true,
          allowQuantity: false,
          maxQuantity: 1,
          sortOrder: 10,
        },
      ],
    };
    onEnabledChange(true);
    onGroupsChange(reindexGroupSortOrder([...groups, newGroup]));
  };

  const updateGroup = (
    groupId: string,
    updater: (group: ProductCustomizationGroup) => ProductCustomizationGroup
  ) => {
    onGroupsChange(groups.map((g) => (g.id === groupId ? updater(g) : g)));
  };

  const removeGroup = (groupId: string) => {
    onGroupsChange(reindexGroupSortOrder(groups.filter((g) => g.id !== groupId)));
  };

  const moveGroup = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= groups.length) return;
    const next = [...groups];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    onGroupsChange(reindexGroupSortOrder(next));
  };

  const handleAddOption = (groupId: string) => {
    updateGroup(groupId, (grp) => {
      if (grp.options.length >= FIELD_LIMITS.maxOptionsPerGroup) return grp;
      const nextOpt: ProductCustomizationOption = {
        id: createUid('opt'),
        name: '',
        price: 0,
        isPaid: false,
        isActive: true,
        allowQuantity: false,
        maxQuantity: 1,
        sortOrder: (grp.options.length + 1) * 10,
      };
      return {
        ...grp,
        options: reindexOptionSortOrder([...grp.options, nextOpt]),
      };
    });
  };

  const updateOption = (
    groupId: string,
    optionId: string,
    updater: (option: ProductCustomizationOption) => ProductCustomizationOption
  ) => {
    updateGroup(groupId, (grp) => ({
      ...grp,
      options: grp.options.map((opt) => (opt.id === optionId ? updater(opt) : opt)),
    }));
  };

  const removeOption = (groupId: string, optionId: string) => {
    updateGroup(groupId, (grp) => ({
      ...grp,
      options: reindexOptionSortOrder(grp.options.filter((opt) => opt.id !== optionId)),
    }));
  };

  const moveOption = (groupId: string, optIndex: number, direction: -1 | 1) => {
    updateGroup(groupId, (grp) => {
      const target = optIndex + direction;
      if (target < 0 || target >= grp.options.length) return grp;
      const next = [...grp.options];
      const [moved] = next.splice(optIndex, 1);
      next.splice(target, 0, moved);
      return {
        ...grp,
        options: reindexOptionSortOrder(next),
      };
    });
  };

  const activeGroupsCount = groups.filter((g) => g.isActive).length;

  return (
    <div className="rounded-2xl border border-zinc-200 bg-zinc-50/70 p-4 space-y-4">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#141416] text-amber-400 flex items-center justify-center shrink-0 mt-0.5">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h3 className="text-xs font-extrabold tracking-wider uppercase text-zinc-900">
              Product Customization / Add-Ons
            </h3>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              Configure rice, drinks, sauces, utensils, or custom add-on groups specifically for this dish.
            </p>
          </div>
        </div>

        <label className="inline-flex items-center gap-2 cursor-pointer shrink-0 pt-0.5">
          <input
            type="checkbox"
            checked={enabled}
            onChange={(e) => onEnabledChange(e.target.checked)}
            className="w-4 h-4 accent-[#991B1B]"
          />
          <span className="text-xs font-bold text-zinc-800">
            {enabled ? 'Enabled' : 'Disabled'}
          </span>
        </label>
      </div>

      {!enabled ? (
        <p className="text-[11px] text-zinc-500 bg-white border border-zinc-200/80 rounded-xl px-3 py-2.5">
          Customization is disabled for this product. Customers can still purchase this dish directly at its base price.
        </p>
      ) : (
        <div className="space-y-3">
          {/* Quick-add group buttons */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-zinc-600">
              Add Customization Group ({groups.length}/{FIELD_LIMITS.maxCustomizationGroups})
            </p>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_CATEGORY_ORDER.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  disabled={groups.length >= FIELD_LIMITS.maxCustomizationGroups}
                  onClick={() => handleAddGroup(cat)}
                  className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white border border-zinc-200 hover:border-[#991B1B] hover:text-[#991B1B] text-[11px] font-semibold text-zinc-700 inline-flex items-center gap-1 transition-colors disabled:opacity-40"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{CUSTOMIZATION_CATEGORY_META[cat].label}</span>
                </button>
              ))}
            </div>
          </div>

          {groups.length === 0 ? (
            <div className="bg-white border border-dashed border-zinc-300 rounded-xl p-4 text-center space-y-1">
              <p className="text-xs font-semibold text-zinc-700">No customization groups added yet</p>
              <p className="text-[11px] text-zinc-500">
                Tap a category above to create Rice Options, Drinks, Sauce Options, Utensils, Extra Add-Ons, or a Custom Group.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {groups.map((group, gIdx) => {
                const isCollapsed = Boolean(collapsedGroupIds[group.id]);
                const activeOpts = group.options.filter((o) => o.isActive && o.name.trim()).length;

                return (
                  <div
                    key={group.id}
                    className={`rounded-xl border transition-colors ${
                      group.isActive
                        ? 'bg-white border-zinc-200'
                        : 'bg-zinc-100/80 border-zinc-200 opacity-80'
                    }`}
                  >
                    {/* Group Header Bar */}
                    <div className="px-3 py-2.5 border-b border-zinc-100 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => toggleCollapsed(group.id)}
                        className="flex items-center gap-2 min-w-0 text-left flex-1"
                      >
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4 text-zinc-500 shrink-0" />
                        ) : (
                          <ChevronUp className="w-4 h-4 text-zinc-500 shrink-0" />
                        )}
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-zinc-900 truncate">
                            {group.name.trim() || 'Untitled Group'}
                          </p>
                          <p className="text-[10px] text-zinc-500">
                            {group.isRequired ? 'Required' : 'Optional'} ·{' '}
                            {group.selectionType === 'single'
                              ? 'Single choice'
                              : `Multi (${group.minSelections}–${group.maxSelections})`}{' '}
                            · {activeOpts} active option{activeOpts === 1 ? '' : 's'}
                          </p>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={gIdx === 0}
                          onClick={() => moveGroup(gIdx, -1)}
                          aria-label="Move group up"
                          className="w-7 h-7 rounded-md border border-zinc-200 flex items-center justify-center text-zinc-600 hover:bg-zinc-50 disabled:opacity-30"
                        >
                          <ArrowUp className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={gIdx === groups.length - 1}
                          onClick={() => moveGroup(gIdx, 1)}
                          aria-label="Move group down"
                          className="w-7 h-7 rounded-md border border-zinc-200 flex items-center justify-center text-zinc-600 hover:bg-zinc-50 disabled:opacity-30"
                        >
                          <ArrowDown className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => removeGroup(group.id)}
                          aria-label="Delete customization group"
                          className="w-7 h-7 rounded-md border border-zinc-200 flex items-center justify-center text-zinc-500 hover:text-[#991B1B] hover:border-red-200"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    {!isCollapsed && (
                      <div className="p-3 space-y-3">
                        {/* Group Name & Category */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                          <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-zinc-600">Group Name *</span>
                            <input
                              type="text"
                              maxLength={FIELD_LIMITS.customizationGroupName}
                              placeholder="e.g., Rice Options, Drinks, Cup Size"
                              value={group.name}
                              onChange={(e) =>
                                updateGroup(group.id, (g) => ({ ...g, name: e.target.value }))
                              }
                              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-zinc-200 text-xs focus:outline-none focus:border-[#991B1B]"
                            />
                          </label>

                          <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-zinc-600">Category</span>
                            <select
                              value={group.categoryType}
                              onChange={(e) =>
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  categoryType: e.target.value as CustomizationGroupCategory,
                                }))
                              }
                              className="w-full min-h-[38px] px-2.5 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs focus:outline-none focus:border-[#991B1B]"
                            >
                              {QUICK_CATEGORY_ORDER.map((cat) => (
                                <option key={cat} value={cat}>
                                  {CUSTOMIZATION_CATEGORY_META[cat].label}
                                </option>
                              ))}
                            </select>
                          </label>
                        </div>

                        {/* Selection Rules Row */}
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 items-end">
                          <label className="block space-y-1">
                            <span className="text-[11px] font-medium text-zinc-600">Selection Type</span>
                            <select
                              value={group.selectionType}
                              onChange={(e) => {
                                const nextType =
                                  e.target.value === 'multiple' ? 'multiple' : 'single';
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  selectionType: nextType,
                                  minSelections: nextType === 'single' ? (g.isRequired ? 1 : 0) : g.minSelections,
                                  maxSelections:
                                    nextType === 'single'
                                      ? 1
                                      : Math.max(2, g.maxSelections || g.options.length || 3),
                                }));
                              }}
                              className="w-full min-h-[36px] px-2 py-1.5 rounded-lg border border-zinc-200 bg-white text-xs focus:outline-none focus:border-[#991B1B]"
                            >
                              <option value="single">Single (Radio)</option>
                              <option value="multiple">Multiple (Checkbox)</option>
                            </select>
                          </label>

                          <label className="flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-zinc-200 bg-zinc-50 cursor-pointer text-xs font-medium text-zinc-700">
                            <input
                              type="checkbox"
                              checked={group.isRequired}
                              onChange={(e) => {
                                const req = e.target.checked;
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  isRequired: req,
                                  minSelections: req
                                    ? Math.max(1, g.minSelections)
                                    : g.selectionType === 'single'
                                      ? 0
                                      : g.minSelections,
                                }));
                              }}
                              className="w-3.5 h-3.5 accent-[#991B1B]"
                            />
                            <span>Required</span>
                          </label>

                          <label className="flex items-center gap-1.5 min-h-[36px] px-2.5 rounded-lg border border-zinc-200 bg-zinc-50 cursor-pointer text-xs font-medium text-zinc-700">
                            <input
                              type="checkbox"
                              checked={group.isActive}
                              onChange={(e) =>
                                updateGroup(group.id, (g) => ({
                                  ...g,
                                  isActive: e.target.checked,
                                }))
                              }
                              className="w-3.5 h-3.5 accent-[#991B1B]"
                            />
                            <span>Active</span>
                          </label>

                          {group.selectionType === 'multiple' && (
                            <div className="flex items-center gap-1.5">
                              <label className="flex-1 space-y-0.5">
                                <span className="text-[10px] font-medium text-zinc-500">Min</span>
                                <input
                                  type="number"
                                  min={group.isRequired ? 1 : 0}
                                  max={FIELD_LIMITS.maxOptionsPerGroup}
                                  value={group.minSelections}
                                  onChange={(e) => {
                                    const val = Math.max(0, Math.floor(Number(e.target.value || 0)));
                                    updateGroup(group.id, (g) => ({
                                      ...g,
                                      minSelections: val,
                                      isRequired: val > 0 ? true : g.isRequired,
                                      maxSelections: Math.max(val || 1, g.maxSelections),
                                    }));
                                  }}
                                  className="w-full min-h-[34px] px-2 py-1 rounded-lg border border-zinc-200 text-xs font-mono-num"
                                />
                              </label>
                              <label className="flex-1 space-y-0.5">
                                <span className="text-[10px] font-medium text-zinc-500">Max</span>
                                <input
                                  type="number"
                                  min={Math.max(1, group.minSelections)}
                                  max={FIELD_LIMITS.maxOptionsPerGroup}
                                  value={group.maxSelections}
                                  onChange={(e) => {
                                    const val = Math.max(
                                      Math.max(1, group.minSelections),
                                      Math.min(
                                        FIELD_LIMITS.maxOptionsPerGroup,
                                        Math.floor(Number(e.target.value || 1))
                                      )
                                    );
                                    updateGroup(group.id, (g) => ({
                                      ...g,
                                      maxSelections: val,
                                    }));
                                  }}
                                  className="w-full min-h-[34px] px-2 py-1 rounded-lg border border-zinc-200 text-xs font-mono-num"
                                />
                              </label>
                            </div>
                          )}
                        </div>

                        {/* Options List */}
                        <div className="space-y-2 pt-2 border-t border-zinc-100">
                          <div className="flex items-center justify-between">
                            <span className="text-[11px] font-bold text-zinc-700">
                              Options ({group.options.length})
                            </span>
                            <button
                              type="button"
                              disabled={group.options.length >= FIELD_LIMITS.maxOptionsPerGroup}
                              onClick={() => handleAddOption(group.id)}
                              className="px-2.5 py-1 rounded-lg bg-[#141416] text-white text-[11px] font-semibold hover:bg-zinc-800 inline-flex items-center gap-1 disabled:opacity-40"
                            >
                              <Plus className="w-3 h-3" />
                              <span>Add Option</span>
                            </button>
                          </div>

                          {group.options.length === 0 ? (
                            <p className="text-[11px] text-zinc-500 italic">
                              Add at least one option so customers can choose from this group.
                            </p>
                          ) : (
                            <div className="space-y-2">
                              {group.options.map((opt, oIdx) => (
                                <div
                                  key={opt.id}
                                  className={`p-2.5 rounded-lg border space-y-2 ${
                                    opt.isActive
                                      ? 'bg-zinc-50/70 border-zinc-200'
                                      : 'bg-zinc-100 border-zinc-200 opacity-65'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="text"
                                      maxLength={FIELD_LIMITS.customizationOptionName}
                                      placeholder="Option name (e.g., Garlic Sauce, Softdrinks)"
                                      value={opt.name}
                                      onChange={(e) =>
                                        updateOption(group.id, opt.id, (o) => ({
                                          ...o,
                                          name: e.target.value,
                                        }))
                                      }
                                      className="flex-1 min-h-[34px] px-2.5 py-1 rounded-lg border border-zinc-200 bg-white text-xs focus:outline-none focus:border-[#991B1B]"
                                    />
                                    <button
                                      type="button"
                                      disabled={oIdx === 0}
                                      onClick={() => moveOption(group.id, oIdx, -1)}
                                      aria-label="Move option up"
                                      className="w-7 h-7 rounded border border-zinc-200 bg-white flex items-center justify-center text-zinc-500 hover:bg-zinc-50 disabled:opacity-30"
                                    >
                                      <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={oIdx === group.options.length - 1}
                                      onClick={() => moveOption(group.id, oIdx, 1)}
                                      aria-label="Move option down"
                                      className="w-7 h-7 rounded border border-zinc-200 bg-white flex items-center justify-center text-zinc-500 hover:bg-zinc-50 disabled:opacity-30"
                                    >
                                      <ArrowDown className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => removeOption(group.id, opt.id)}
                                      aria-label="Delete option"
                                      className="w-7 h-7 rounded border border-zinc-200 bg-white flex items-center justify-center text-zinc-400 hover:text-[#991B1B]"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-[11px]">
                                    {/* Free vs Paid toggle */}
                                    <div className="inline-flex rounded-lg border border-zinc-200 overflow-hidden bg-white">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateOption(group.id, opt.id, (o) => ({
                                            ...o,
                                            isPaid: false,
                                            price: 0,
                                          }))
                                        }
                                        className={`px-2 py-1 font-semibold transition-colors ${
                                          !opt.isPaid
                                            ? 'bg-[#141416] text-white'
                                            : 'text-zinc-600 hover:bg-zinc-50'
                                        }`}
                                      >
                                        Free
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          updateOption(group.id, opt.id, (o) => ({
                                            ...o,
                                            isPaid: true,
                                          }))
                                        }
                                        className={`px-2 py-1 font-semibold transition-colors ${
                                          opt.isPaid
                                            ? 'bg-[#991B1B] text-white'
                                            : 'text-zinc-600 hover:bg-zinc-50'
                                        }`}
                                      >
                                        Paid
                                      </button>
                                    </div>

                                    {opt.isPaid && (
                                      <label className="inline-flex items-center gap-1 bg-white border border-zinc-200 rounded-lg px-2 py-0.5">
                                        <span className="text-zinc-500 font-semibold">+₱</span>
                                        <input
                                          type="number"
                                          min={0}
                                          max={50000}
                                          step="1"
                                          placeholder="0"
                                          value={opt.price === 0 ? '' : opt.price}
                                          onChange={(e) => {
                                            const raw = Number(e.target.value);
                                            const val =
                                              Number.isFinite(raw) && raw >= 0
                                                ? Number(raw.toFixed(2))
                                                : 0;
                                            updateOption(group.id, opt.id, (o) => ({
                                              ...o,
                                              price: val,
                                              isPaid: true,
                                            }));
                                          }}
                                          className="w-16 py-0.5 text-xs font-mono-num text-zinc-900 focus:outline-none"
                                        />
                                      </label>
                                    )}

                                    <label className="inline-flex items-center gap-1 text-zinc-600 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={opt.allowQuantity}
                                        onChange={(e) =>
                                          updateOption(group.id, opt.id, (o) => ({
                                            ...o,
                                            allowQuantity: e.target.checked,
                                            maxQuantity: e.target.checked
                                              ? Math.max(2, o.maxQuantity || 5)
                                              : 1,
                                          }))
                                        }
                                        className="w-3.5 h-3.5 accent-[#991B1B]"
                                      />
                                      <span>Qty</span>
                                    </label>

                                    {opt.allowQuantity && (
                                      <label className="inline-flex items-center gap-1 bg-white border border-zinc-200 rounded-lg px-1.5 py-0.5">
                                        <span className="text-zinc-500">Max</span>
                                        <input
                                          type="number"
                                          min={1}
                                          max={20}
                                          value={opt.maxQuantity}
                                          onChange={(e) => {
                                            const maxQ = Math.max(
                                              1,
                                              Math.min(20, Math.floor(Number(e.target.value || 1)))
                                            );
                                            updateOption(group.id, opt.id, (o) => ({
                                              ...o,
                                              maxQuantity: maxQ,
                                            }));
                                          }}
                                          className="w-10 text-xs font-mono-num text-zinc-900 focus:outline-none"
                                        />
                                      </label>
                                    )}

                                    <label className="inline-flex items-center gap-1 text-zinc-600 cursor-pointer ml-auto">
                                      <input
                                        type="checkbox"
                                        checked={opt.isActive}
                                        onChange={(e) =>
                                          updateOption(group.id, opt.id, (o) => ({
                                            ...o,
                                            isActive: e.target.checked,
                                          }))
                                        }
                                        className="w-3.5 h-3.5 accent-[#991B1B]"
                                      />
                                      <span>Active</span>
                                    </label>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {groups.length > 0 && (
            <p className="text-[11px] text-zinc-500">
              {activeGroupsCount} active group{activeGroupsCount === 1 ? '' : 's'} will appear when customers open this product.
            </p>
          )}
        </div>
      )}
    </div>
  );
};
