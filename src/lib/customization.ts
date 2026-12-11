import {
  FIELD_LIMITS,
  type CustomizationGroupCategory,
  type MenuItem,
  type OrderLineItem,
  type ProductCustomizationGroup,
  type ProductCustomizationOption,
  type SelectedCustomizationInput,
  type SelectedCustomizationOptionSnapshot,
} from '../types.ts';

export const CUSTOMIZATION_CATEGORY_META: Record<
  CustomizationGroupCategory,
  { label: string; shortLabel: string; placeholderGroupName: string }
> = {
  rice: {
    label: 'Rice Options',
    shortLabel: 'Rice',
    placeholderGroupName: 'Rice Options',
  },
  drinks: {
    label: 'Drinks',
    shortLabel: 'Drink',
    placeholderGroupName: 'Drinks',
  },
  sauce: {
    label: 'Sauce Options',
    shortLabel: 'Sauce',
    placeholderGroupName: 'Sauce Options',
  },
  utensils: {
    label: 'Utensils',
    shortLabel: 'Utensils',
    placeholderGroupName: 'Utensils',
  },
  addons: {
    label: 'Extra Add-Ons',
    shortLabel: 'Add-Ons',
    placeholderGroupName: 'Extra Add-Ons',
  },
  custom: {
    label: 'Custom Group',
    shortLabel: 'Options',
    placeholderGroupName: 'Additional Choices',
  },
};

export function roundMoney(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Number(value.toFixed(2));
}

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

function safeId(raw: unknown, prefix: string, index: number): string {
  if (typeof raw === 'string') {
    const cleaned = raw
      .trim()
      .replace(/[^a-zA-Z0-9_-]/g, '_')
      .slice(0, 80);
    if (cleaned.length >= 2) return cleaned;
  }
  return `${prefix}_${index + 1}_${Math.random().toString(36).slice(2, 6)}`;
}

export function normalizeCategoryType(raw: unknown): CustomizationGroupCategory {
  if (
    raw === 'rice' ||
    raw === 'drinks' ||
    raw === 'sauce' ||
    raw === 'utensils' ||
    raw === 'addons' ||
    raw === 'custom'
  ) {
    return raw;
  }
  return 'custom';
}

/**
 * Sanitizes and normalizes admin-authored product customization groups so
 * Firestore, Cloud SQL, and frontend components always share an exact, safe structure.
 */
export function normalizeCustomizationGroups(rawGroups: unknown): ProductCustomizationGroup[] {
  if (!Array.isArray(rawGroups)) return [];

  const result: ProductCustomizationGroup[] = [];
  const seenGroupIds = new Set<string>();

  for (let gIdx = 0; gIdx < rawGroups.length && result.length < FIELD_LIMITS.maxCustomizationGroups; gIdx++) {
    const raw = rawGroups[gIdx] as Record<string, unknown> | null;
    if (!raw || typeof raw !== 'object') continue;

    const name = cleanText(raw.name, FIELD_LIMITS.customizationGroupName);
    if (!name) continue;

    let gid = safeId(raw.id, 'grp', gIdx);
    while (seenGroupIds.has(gid)) {
      gid = `${gid}_${gIdx}`;
    }
    seenGroupIds.add(gid);

    const selectionType = raw.selectionType === 'multiple' ? 'multiple' : 'single';
    const isRequired = Boolean(raw.isRequired);
    const isActive = raw.isActive !== false;
    const categoryType = normalizeCategoryType(raw.categoryType);
    const sortOrder = Number.isFinite(Number(raw.sortOrder))
      ? Math.max(0, Math.min(10000, Math.floor(Number(raw.sortOrder))))
      : (gIdx + 1) * 10;

    const rawOptions = Array.isArray(raw.options)
      ? raw.options
      : Array.isArray(raw.customizationOptions)
        ? raw.customizationOptions
        : [];

    const options: ProductCustomizationOption[] = [];
    const seenOptIds = new Set<string>();

    for (let oIdx = 0; oIdx < rawOptions.length && options.length < FIELD_LIMITS.maxOptionsPerGroup; oIdx++) {
      const ro = rawOptions[oIdx] as Record<string, unknown> | null;
      if (!ro || typeof ro !== 'object') continue;

      const optName = cleanText(ro.name, FIELD_LIMITS.customizationOptionName);
      if (!optName) continue;

      let oid = safeId(ro.id, 'opt', oIdx);
      while (seenOptIds.has(oid)) {
        oid = `${oid}_${oIdx}`;
      }
      seenOptIds.add(oid);

      const rawPrice = Number(ro.price ?? 0);
      const isPaidExplicit = ro.isPaid === false ? false : true;
      const safePrice =
        isPaidExplicit && Number.isFinite(rawPrice) && rawPrice > 0
          ? roundMoney(Math.min(50000, rawPrice))
          : 0;
      const isPaid = safePrice > 0;
      const allowQuantity = Boolean(ro.allowQuantity);
      const rawMaxQty = Math.floor(Number(ro.maxQuantity ?? 1));
      const maxQuantity = allowQuantity
        ? Math.max(1, Math.min(20, Number.isFinite(rawMaxQty) ? rawMaxQty : 5))
        : 1;
      const optSortOrder = Number.isFinite(Number(ro.sortOrder))
        ? Math.max(0, Math.min(10000, Math.floor(Number(ro.sortOrder))))
        : (oIdx + 1) * 10;

      options.push({
        id: oid,
        name: optName,
        price: safePrice,
        isPaid,
        isActive: ro.isActive !== false,
        allowQuantity,
        maxQuantity,
        sortOrder: optSortOrder,
      });
    }

    options.sort((a, b) => a.sortOrder - b.sortOrder);

    const activeCount = options.filter((o) => o.isActive).length;
    const rawMin = Math.floor(Number(raw.minSelections ?? (isRequired ? 1 : 0)));
    const rawMax = Math.floor(Number(raw.maxSelections ?? (selectionType === 'single' ? 1 : Math.max(1, options.length))));

    let minSelections = Number.isFinite(rawMin) ? Math.max(0, rawMin) : isRequired ? 1 : 0;
    let maxSelections = Number.isFinite(rawMax) ? Math.max(1, rawMax) : selectionType === 'single' ? 1 : Math.max(1, options.length);

    if (selectionType === 'single') {
      minSelections = isRequired ? 1 : 0;
      maxSelections = 1;
    } else {
      if (isRequired && minSelections < 1) {
        minSelections = 1;
      }
      maxSelections = Math.max(1, Math.min(FIELD_LIMITS.maxOptionsPerGroup, maxSelections));
      if (minSelections > maxSelections) {
        minSelections = maxSelections;
      }
      if (activeCount > 0 && minSelections > activeCount) {
        minSelections = activeCount;
      }
    }

    result.push({
      id: gid,
      name,
      categoryType,
      selectionType,
      isRequired,
      minSelections,
      maxSelections,
      isActive,
      sortOrder,
      options,
    });
  }

  return result.sort((a, b) => a.sortOrder - b.sortOrder);
}

/**
 * Returns active customization groups that have at least one active option.
 */
export function getActiveCustomizationGroups(
  menuItem: Pick<MenuItem, 'customizationEnabled' | 'customizationGroups'> | null | undefined
): ProductCustomizationGroup[] {
  if (!menuItem || !menuItem.customizationEnabled) return [];
  const groups = normalizeCustomizationGroups(menuItem.customizationGroups);
  return groups
    .filter((g) => g.isActive)
    .map((g) => ({
      ...g,
      options: g.options.filter((o) => o.isActive),
    }))
    .filter((g) => g.options.length > 0);
}

export function productHasActiveCustomizations(
  menuItem: Pick<MenuItem, 'customizationEnabled' | 'customizationGroups'> | null | undefined
): boolean {
  return getActiveCustomizationGroups(menuItem).length > 0;
}

/**
 * Normalizes a persisted SelectedCustomizationOptionSnapshot array (from Firestore or Cloud SQL).
 */
export function normalizeSelectedOptionSnapshots(
  raw: unknown
): SelectedCustomizationOptionSnapshot[] {
  if (!Array.isArray(raw)) return [];
  const out: SelectedCustomizationOptionSnapshot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const r = item as Record<string, unknown>;
    const groupId = cleanText(r.groupId, 80);
    const groupName = cleanText(r.groupName, FIELD_LIMITS.customizationGroupName);
    const optionId = cleanText(r.optionId, 80);
    const optionName = cleanText(r.optionName, FIELD_LIMITS.customizationOptionName);
    if (!optionName) continue;
    const unitPrice = roundMoney(Math.max(0, Number(r.unitPrice ?? 0)));
    const quantity = Math.max(1, Math.min(20, Math.floor(Number(r.quantity ?? 1))));
    const totalPrice = roundMoney(
      Number.isFinite(Number(r.totalPrice)) ? Math.max(0, Number(r.totalPrice)) : unitPrice * quantity
    );
    out.push({
      groupId: groupId || 'grp',
      groupName: groupName || 'Option',
      categoryType: normalizeCategoryType(r.categoryType),
      optionId: optionId || 'opt',
      optionName,
      unitPrice,
      quantity,
      totalPrice,
      isPaid: totalPrice > 0 || unitPrice > 0,
    });
  }
  return out;
}

/**
 * Normalizes an OrderLineItem read from Firestore or Cloud SQL so legacy items and
 * customized items both expose consistent fields.
 */
export function normalizeOrderLineItem(raw: unknown): OrderLineItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const menuItemId = cleanText(r.menuItemId || r.productId, 128);
  const name = cleanText(r.name || r.productName, 120) || 'Dish';
  if (!menuItemId) return null;

  const quantity = Math.max(1, Math.min(FIELD_LIMITS.maxItemQty, Math.floor(Number(r.quantity ?? 1))));
  const selectedOptions = normalizeSelectedOptionSnapshots(r.selectedOptions);
  const computedAddOnTotal = roundMoney(
    selectedOptions.reduce((sum, opt) => sum + opt.totalPrice, 0)
  );
  const addOnTotal =
    typeof r.addOnTotal === 'number' && Number.isFinite(r.addOnTotal) && r.addOnTotal >= 0
      ? roundMoney(r.addOnTotal)
      : computedAddOnTotal;

  const customizedUnitPrice = roundMoney(
    Number(r.customizedUnitPrice ?? r.unitPrice ?? 0)
  );
  const basePrice =
    typeof r.basePrice === 'number' && Number.isFinite(r.basePrice) && r.basePrice > 0
      ? roundMoney(r.basePrice)
      : roundMoney(Math.max(0, customizedUnitPrice - addOnTotal));
  const unitPrice = customizedUnitPrice > 0 ? customizedUnitPrice : roundMoney(basePrice + addOnTotal);
  const lineTotal = roundMoney(unitPrice * quantity);

  const addOns = Array.isArray(r.addOns)
    ? r.addOns.map((a) => cleanText(a, 140)).filter(Boolean)
    : buildAddOnSummaryLines(selectedOptions);

  const addOnPrices: Record<string, number> = {};
  if (r.addOnPrices && typeof r.addOnPrices === 'object' && !Array.isArray(r.addOnPrices)) {
    for (const [k, v] of Object.entries(r.addOnPrices as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) {
        addOnPrices[k] = roundMoney(n);
      }
    }
  } else {
    for (const opt of selectedOptions) {
      addOnPrices[opt.optionId] = opt.totalPrice;
    }
  }

  const specialInstructions = cleanText(r.specialInstructions, FIELD_LIMITS.itemSpecialInstructions);

  return {
    menuItemId,
    productId: menuItemId,
    name,
    productName: name,
    basePrice,
    unitPrice,
    customizedUnitPrice: unitPrice,
    addOnTotal,
    selectedOptions,
    addOns,
    addOnPrices,
    quantity,
    lineTotal,
    ...(specialInstructions ? { specialInstructions } : {}),
  };
}

/**
 * Generates deterministic cart signature so identical dish + identical customizations
 * combine quantities, while different customizations create separate cart items.
 */
export function buildCartItemSignature(
  menuItemId: string,
  selectedOptions: SelectedCustomizationOptionSnapshot[],
  specialInstructions = ''
): string {
  const sortedKey = [...selectedOptions]
    .sort((a, b) => `${a.groupId}:${a.optionId}`.localeCompare(`${b.groupId}:${b.optionId}`))
    .map((opt) => `${opt.groupId}=${opt.optionId}x${opt.quantity}`)
    .join('|');
  const noteKey = cleanText(specialInstructions, FIELD_LIMITS.itemSpecialInstructions).toLowerCase();
  return `${menuItemId}::${sortedKey}::${noteKey}`;
}

export function buildAddOnSummaryLines(
  selectedOptions: SelectedCustomizationOptionSnapshot[]
): string[] {
  return selectedOptions.map((opt) => {
    const qtyPrefix = opt.quantity > 1 ? `${opt.quantity}x ` : '';
    const priceSuffix =
      opt.totalPrice > 0 ? ` (+₱${opt.totalPrice.toFixed(2)})` : '';
    return `${opt.groupName}: ${qtyPrefix}${opt.optionName}${priceSuffix}`;
  });
}

export interface CustomizationValidationResult {
  valid: boolean;
  groupErrors: Record<string, string>;
  firstError: string | null;
  lineItem?: OrderLineItem;
}

/**
 * Authoritative pricing and validation engine shared by backend (`server.ts` / `repository.ts`)
 * and frontend (`ProductCustomizationModal`, `CustomerPortal`).
 * NEVER trusts client-supplied option prices — computes every charge strictly from `menuItem`.
 */
export function validateAndPriceCustomizedItem(params: {
  menuItem: Pick<
    MenuItem,
    'id' | 'name' | 'price' | 'isAvailable' | 'customizationEnabled' | 'customizationGroups'
  >;
  quantity: number;
  selections: SelectedCustomizationInput[];
  specialInstructions?: string;
}): CustomizationValidationResult {
  const { menuItem } = params;
  const qty = Math.floor(Number(params.quantity));
  if (!Number.isInteger(qty) || qty < 1 || qty > FIELD_LIMITS.maxItemQty) {
    return {
      valid: false,
      groupErrors: {},
      firstError: `Quantity for "${menuItem.name}" must be between 1 and ${FIELD_LIMITS.maxItemQty}.`,
    };
  }

  if (!menuItem.isAvailable) {
    return {
      valid: false,
      groupErrors: {},
      firstError: `"${menuItem.name}" is currently sold out.`,
    };
  }

  const basePrice = roundMoney(Number(menuItem.price));
  if (!Number.isFinite(basePrice) || basePrice <= 0) {
    return {
      valid: false,
      groupErrors: {},
      firstError: `"${menuItem.name}" has an invalid base price.`,
    };
  }

  const cleanInstructions = cleanText(
    params.specialInstructions || '',
    FIELD_LIMITS.itemSpecialInstructions
  );
  const rawSelections = Array.isArray(params.selections) ? params.selections : [];

  const activeGroups = getActiveCustomizationGroups(menuItem);

  // Product with customization disabled or no active groups
  if (activeGroups.length === 0) {
    if (rawSelections.length > 0) {
      return {
        valid: false,
        groupErrors: {},
        firstError: `Customizations are not currently enabled for "${menuItem.name}".`,
      };
    }
    const lineTotal = roundMoney(basePrice * qty);
    return {
      valid: true,
      groupErrors: {},
      firstError: null,
      lineItem: {
        menuItemId: menuItem.id,
        productId: menuItem.id,
        name: menuItem.name,
        productName: menuItem.name,
        basePrice,
        unitPrice: basePrice,
        customizedUnitPrice: basePrice,
        addOnTotal: 0,
        selectedOptions: [],
        addOns: [],
        addOnPrices: {},
        quantity: qty,
        lineTotal,
        ...(cleanInstructions ? { specialInstructions: cleanInstructions } : {}),
      },
    };
  }

  // Index active groups and their active options
  const groupById = new Map<string, ProductCustomizationGroup>();
  const optionMapByGroup = new Map<string, Map<string, ProductCustomizationOption>>();

  for (const grp of activeGroups) {
    groupById.set(grp.id, grp);
    const optMap = new Map<string, ProductCustomizationOption>();
    for (const opt of grp.options) {
      optMap.set(opt.id, opt);
    }
    optionMapByGroup.set(grp.id, optMap);
  }

  // Group and deduplicate requested selections while rejecting unknown/deactivated options
  const selectionsByGroup = new Map<string, Map<string, number>>();
  const groupErrors: Record<string, string> = {};

  for (const sel of rawSelections) {
    if (!sel || typeof sel !== 'object') continue;
    const gid = cleanText(sel.groupId, 80);
    const oid = cleanText(sel.optionId, 80);
    if (!gid || !oid) continue;

    const grp = groupById.get(gid);
    if (!grp) {
      return {
        valid: false,
        groupErrors: { [gid]: 'Selected customization group is no longer available.' },
        firstError: `A selected customization option for "${menuItem.name}" is no longer available.`,
      };
    }

    const opt = optionMapByGroup.get(gid)?.get(oid);
    if (!opt) {
      return {
        valid: false,
        groupErrors: { [gid]: `Selected option in "${grp.name}" is no longer available.` },
        firstError: `An option you selected in "${grp.name}" for "${menuItem.name}" is no longer available.`,
      };
    }

    const requestedOptQty =
      sel.quantity === undefined ? 1 : Math.floor(Number(sel.quantity));
    if (!Number.isInteger(requestedOptQty) || requestedOptQty < 1) {
      groupErrors[gid] = `Please enter a valid quantity for ${opt.name}.`;
      continue;
    }
    if (!opt.allowQuantity && requestedOptQty > 1) {
      groupErrors[gid] = `${opt.name} does not support quantity above 1.`;
      continue;
    }
    if (requestedOptQty > opt.maxQuantity) {
      groupErrors[gid] = `Maximum quantity for ${opt.name} is ${opt.maxQuantity}.`;
      continue;
    }

    const perGroup = selectionsByGroup.get(gid) || new Map<string, number>();
    perGroup.set(oid, requestedOptQty);
    selectionsByGroup.set(gid, perGroup);
  }

  // Validate required, single/multiple, min, and max rules per active group
  const resolvedSnapshots: SelectedCustomizationOptionSnapshot[] = [];

  for (const grp of activeGroups) {
    const chosenMap = selectionsByGroup.get(grp.id) || new Map<string, number>();
    const chosenCount = chosenMap.size;

    const effectiveMin = grp.isRequired ? Math.max(1, grp.minSelections) : grp.minSelections;
    const effectiveMax = grp.selectionType === 'single' ? 1 : Math.max(1, grp.maxSelections);

    if (grp.selectionType === 'single') {
      if (grp.isRequired && chosenCount === 0) {
        groupErrors[grp.id] = `Please select an option for ${grp.name}.`;
      } else if (chosenCount > 1) {
        groupErrors[grp.id] = `Please choose only 1 option for ${grp.name}.`;
      }
    } else {
      if (effectiveMin > 0 && chosenCount < effectiveMin) {
        groupErrors[grp.id] =
          effectiveMin === 1
            ? `Please select at least 1 option for ${grp.name}.`
            : `Please select at least ${effectiveMin} options for ${grp.name}.`;
      } else if (chosenCount > effectiveMax) {
        groupErrors[grp.id] = `You can select up to ${effectiveMax} option${effectiveMax === 1 ? '' : 's'} for ${grp.name}.`;
      }
    }

    // Build snapshots in the admin's configured option sortOrder
    for (const opt of grp.options) {
      const chosenQty = chosenMap.get(opt.id);
      if (!chosenQty) continue;
      const unitPrice = roundMoney(opt.price);
      const totalPrice = roundMoney(unitPrice * chosenQty);
      resolvedSnapshots.push({
        groupId: grp.id,
        groupName: grp.name,
        categoryType: grp.categoryType,
        optionId: opt.id,
        optionName: opt.name,
        unitPrice,
        quantity: chosenQty,
        totalPrice,
        isPaid: unitPrice > 0,
      });
    }
  }

  const errorMessages = Object.values(groupErrors);
  if (errorMessages.length > 0) {
    return {
      valid: false,
      groupErrors,
      firstError: errorMessages[0],
    };
  }

  const addOnTotal = roundMoney(
    resolvedSnapshots.reduce((sum, s) => sum + s.totalPrice, 0)
  );
  const customizedUnitPrice = roundMoney(basePrice + addOnTotal);
  const lineTotal = roundMoney(customizedUnitPrice * qty);

  const addOnPrices: Record<string, number> = {};
  for (const snap of resolvedSnapshots) {
    addOnPrices[snap.optionId] = snap.totalPrice;
  }

  return {
    valid: true,
    groupErrors: {},
    firstError: null,
    lineItem: {
      menuItemId: menuItem.id,
      productId: menuItem.id,
      name: menuItem.name,
      productName: menuItem.name,
      basePrice,
      unitPrice: customizedUnitPrice,
      customizedUnitPrice,
      addOnTotal,
      selectedOptions: resolvedSnapshots,
      addOns: buildAddOnSummaryLines(resolvedSnapshots),
      addOnPrices,
      quantity: qty,
      lineTotal,
      ...(cleanInstructions ? { specialInstructions: cleanInstructions } : {}),
    },
  };
}

/**
 * Groups selected customization snapshots by groupName for crisp display in
 * Cart, Checkout, Order History, Admin Live Delivery Queue, and Rider Portal.
 */
export function groupSelectedOptionsForDisplay(
  selectedOptions: SelectedCustomizationOptionSnapshot[] | undefined
): Array<{ groupName: string; categoryType: CustomizationGroupCategory; items: SelectedCustomizationOptionSnapshot[] }> {
  if (!Array.isArray(selectedOptions) || selectedOptions.length === 0) return [];
  const map = new Map<
    string,
    { groupName: string; categoryType: CustomizationGroupCategory; items: SelectedCustomizationOptionSnapshot[] }
  >();
  for (const opt of selectedOptions) {
    const key = `${opt.groupId}::${opt.groupName}`;
    const existing = map.get(key);
    if (existing) {
      existing.items.push(opt);
    } else {
      map.set(key, {
        groupName: opt.groupName,
        categoryType: opt.categoryType,
        items: [opt],
      });
    }
  }
  return Array.from(map.values());
}
