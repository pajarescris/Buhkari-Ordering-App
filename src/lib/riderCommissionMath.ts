import type {
  Rider,
  RiderCommissionCalculationResult,
  RiderCommissionMethod,
  RiderCommissionSetting,
  RiderDeliveryFeeTransaction,
} from '../types.ts';

export const DEFAULT_RIDER_COMMISSION_METHOD: RiderCommissionMethod = 'percentage';
export const DEFAULT_RIDER_COMMISSION_PERCENT = 80;
export const DEFAULT_PLATFORM_COMMISSION_PERCENT = 20;
export const DEFAULT_FIXED_RIDER_COMMISSION = 40;

export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export interface RiderCommissionCalculationInput {
  deliveryFee: number;
  commissionMethod: RiderCommissionMethod;
  riderCommissionPercent?: number;
  fixedRiderCommission?: number;
  rateSource?: 'default' | 'rider_override';
  calculatedBy?: 'backend' | 'verified_rules';
}

/**
 * Deterministic, 2-decimal-rounded delivery fee commission calculator.
 * Guarantees:
 * - riderEarnings >= 0 and riderEarnings <= deliveryFee
 * - platformCommission >= 0 and platformCommission <= deliveryFee
 * - roundCurrency(riderEarnings + platformCommission) === roundCurrency(deliveryFee)
 * - Fixed amounts exceeding deliveryFee are capped at deliveryFee so platformCommission is never negative.
 */
export function calculateRiderDeliveryFeeCommission(
  input: RiderCommissionCalculationInput
): RiderCommissionCalculationResult {
  const deliveryFee = roundCurrency(clampNumber(Number(input.deliveryFee || 0), 0, 10000));
  const method: RiderCommissionMethod =
    input.commissionMethod === 'fixed' ? 'fixed' : 'percentage';
  const rateSource: 'default' | 'rider_override' =
    input.rateSource === 'rider_override' ? 'rider_override' : 'default';
  const calculatedBy: 'backend' | 'verified_rules' =
    input.calculatedBy === 'backend' ? 'backend' : 'verified_rules';

  if (method === 'fixed') {
    const configuredFixed = roundCurrency(
      clampNumber(Number(input.fixedRiderCommission ?? DEFAULT_FIXED_RIDER_COMMISSION), 0, 10000)
    );
    const riderEarnings = roundCurrency(Math.min(deliveryFee, configuredFixed));
    const platformCommission = roundCurrency(Math.max(0, deliveryFee - riderEarnings));
    const effectiveRiderPercent =
      deliveryFee > 0 ? roundCurrency((riderEarnings / deliveryFee) * 100) : 0;
    const effectivePlatformPercent =
      deliveryFee > 0 ? roundCurrency(Math.max(0, 100 - effectiveRiderPercent)) : 0;
    const cappedNote =
      configuredFixed > deliveryFee ? ` (capped at delivery fee ₱${deliveryFee.toFixed(2)})` : '';
    const calculationDetails = `Fixed ₱${configuredFixed.toFixed(2)}/delivery on ₱${deliveryFee.toFixed(2)} fee${cappedNote} -> Rider ₱${riderEarnings.toFixed(2)} (${effectiveRiderPercent.toFixed(2)}%), Platform ₱${platformCommission.toFixed(2)} (${effectivePlatformPercent.toFixed(2)}%)`;

    return {
      deliveryFee,
      commissionMethod: 'fixed',
      rateSource,
      riderCommissionPercent: effectiveRiderPercent,
      platformCommissionPercent: effectivePlatformPercent,
      fixedRiderCommission: configuredFixed,
      riderEarnings,
      platformCommission,
      netDeliveryFeeAfterCommission: riderEarnings,
      calculationDetails,
      calculatedBy,
    };
  }

  const riderPct = roundCurrency(
    clampNumber(
      Number(input.riderCommissionPercent ?? DEFAULT_RIDER_COMMISSION_PERCENT),
      0,
      100
    )
  );
  const platformPct = roundCurrency(100 - riderPct);
  const riderEarnings = roundCurrency(deliveryFee * (riderPct / 100));
  const platformCommission = roundCurrency(Math.max(0, deliveryFee - riderEarnings));
  const calculationDetails = `${riderPct.toFixed(2)}% Rider / ${platformPct.toFixed(2)}% Platform on ₱${deliveryFee.toFixed(2)} fee -> Rider ₱${riderEarnings.toFixed(2)}, Platform ₱${platformCommission.toFixed(2)}`;

  return {
    deliveryFee,
    commissionMethod: 'percentage',
    rateSource,
    riderCommissionPercent: riderPct,
    platformCommissionPercent: platformPct,
    fixedRiderCommission: 0,
    riderEarnings,
    platformCommission,
    netDeliveryFeeAfterCommission: riderEarnings,
    calculationDetails,
    calculatedBy,
  };
}

export function resolveEffectiveCommissionSetting(
  riderDocId: string,
  settingsById: Record<string, RiderCommissionSetting>
): {
  commissionMethod: RiderCommissionMethod;
  riderCommissionPercent: number;
  platformCommissionPercent: number;
  fixedRiderCommission: number;
  rateSource: 'default' | 'rider_override';
} {
  const override = riderDocId ? settingsById[riderDocId] : undefined;
  if (override && override.scope === 'rider' && !override.useDefault) {
    const riderPct = roundCurrency(clampNumber(override.riderCommissionPercent, 0, 100));
    return {
      commissionMethod: override.commissionMethod === 'fixed' ? 'fixed' : 'percentage',
      riderCommissionPercent: riderPct,
      platformCommissionPercent: roundCurrency(100 - riderPct),
      fixedRiderCommission: roundCurrency(clampNumber(override.fixedRiderCommission, 0, 10000)),
      rateSource: 'rider_override',
    };
  }

  const def = settingsById.default;
  if (def) {
    const riderPct = roundCurrency(clampNumber(def.riderCommissionPercent, 0, 100));
    return {
      commissionMethod: def.commissionMethod === 'fixed' ? 'fixed' : 'percentage',
      riderCommissionPercent: riderPct,
      platformCommissionPercent: roundCurrency(100 - riderPct),
      fixedRiderCommission: roundCurrency(clampNumber(def.fixedRiderCommission, 0, 10000)),
      rateSource: 'default',
    };
  }

  return {
    commissionMethod: DEFAULT_RIDER_COMMISSION_METHOD,
    riderCommissionPercent: DEFAULT_RIDER_COMMISSION_PERCENT,
    platformCommissionPercent: DEFAULT_PLATFORM_COMMISSION_PERCENT,
    fixedRiderCommission: DEFAULT_FIXED_RIDER_COMMISSION,
    rateSource: 'default',
  };
}

export type ReportDatePreset = 'daily' | 'weekly' | 'monthly' | 'custom' | 'all';

export function getStartOfTodayMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function getStartOfWeekMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  const day = d.getDay(); // 0 = Sun, 1 = Mon ... 6 = Sat
  const diffToMonday = day === 0 ? -6 : 1 - day;
  d.setDate(d.getDate() + diffToMonday);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function getStartOfMonthMs(nowMs = Date.now()): number {
  const d = new Date(nowMs);
  d.setDate(1);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function parseLocalDateStartMs(yyyyMmDd: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return null;
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 0, 0, 0, 0);
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}

export function parseLocalDateEndMs(yyyyMmDd: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(yyyyMmDd)) return null;
  const [y, m, d] = yyyyMmDd.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 23, 59, 59, 999);
  return Number.isNaN(dt.getTime()) ? null : dt.getTime();
}

export function isTransactionEligibleCollected(tx: RiderDeliveryFeeTransaction): boolean {
  return tx.orderStatus === 'delivered' && tx.collectionStatus === 'collected';
}

export function isTimestampInReportRange(
  timestampMs: number,
  preset: ReportDatePreset,
  customStartDate?: string,
  customEndDate?: string,
  nowMs = Date.now()
): boolean {
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return false;
  if (preset === 'all') return true;
  if (preset === 'daily') return timestampMs >= getStartOfTodayMs(nowMs);
  if (preset === 'weekly') return timestampMs >= getStartOfWeekMs(nowMs);
  if (preset === 'monthly') return timestampMs >= getStartOfMonthMs(nowMs);
  if (preset === 'custom') {
    const start = customStartDate ? parseLocalDateStartMs(customStartDate) : null;
    const end = customEndDate ? parseLocalDateEndMs(customEndDate) : null;
    if (start !== null && timestampMs < start) return false;
    if (end !== null && timestampMs > end) return false;
    return true;
  }
  return true;
}

export interface RiderFeeSummaryRow {
  riderDocId: string;
  riderId: string;
  riderName: string;
  isActive: boolean;
  totalDeliveriesFiltered: number;
  todayDeliveryFees: number;
  weekDeliveryFees: number;
  monthDeliveryFees: number;
  filteredDeliveryFees: number;
  filteredRiderCommission: number;
  filteredPlatformCommission: number;
  filteredNetDeliveryFeeEarnings: number;
  allTimeDeliveryFees: number;
  allTimeRiderCommission: number;
  allTimePlatformCommission: number;
}

export interface OverallDeliveryFeeSummary {
  todayDeliveryFees: number;
  weekDeliveryFees: number;
  monthDeliveryFees: number;
  filteredDeliveryFees: number;
  filteredRiderCommission: number;
  filteredPlatformCommission: number;
  filteredNetDeliveryFeeEarnings: number;
  filteredDeliveriesCount: number;
  allTimeDeliveryFees: number;
  allTimeRiderCommission: number;
  allTimePlatformCommission: number;
  allTimeDeliveriesCount: number;
}

export function buildRiderDeliveryFeeReport(params: {
  riders: Rider[];
  transactions: RiderDeliveryFeeTransaction[];
  preset: ReportDatePreset;
  customStartDate?: string;
  customEndDate?: string;
  riderDocIdFilter?: string;
  nowMs?: number;
}): {
  overall: OverallDeliveryFeeSummary;
  perRider: RiderFeeSummaryRow[];
  filteredTransactions: RiderDeliveryFeeTransaction[];
} {
  const nowMs = params.nowMs ?? Date.now();
  const startToday = getStartOfTodayMs(nowMs);
  const startWeek = getStartOfWeekMs(nowMs);
  const startMonth = getStartOfMonthMs(nowMs);

  // Enforce strict rule: ONLY delivered + collected transactions & deduplicated by orderId
  const seenOrderIds = new Set<string>();
  const eligible: RiderDeliveryFeeTransaction[] = [];
  for (const tx of params.transactions) {
    if (!isTransactionEligibleCollected(tx)) continue;
    if (!tx.orderId || seenOrderIds.has(tx.orderId)) continue;
    seenOrderIds.add(tx.orderId);
    eligible.push(tx);
  }

  // Seed rows for all registered riders + any historical rider found in transactions
  const rowMap = new Map<string, RiderFeeSummaryRow>();
  for (const r of params.riders) {
    rowMap.set(r.id, {
      riderDocId: r.id,
      riderId: r.riderId || r.id,
      riderName: r.fullName || 'Rider',
      isActive: Boolean(r.isActive),
      totalDeliveriesFiltered: 0,
      todayDeliveryFees: 0,
      weekDeliveryFees: 0,
      monthDeliveryFees: 0,
      filteredDeliveryFees: 0,
      filteredRiderCommission: 0,
      filteredPlatformCommission: 0,
      filteredNetDeliveryFeeEarnings: 0,
      allTimeDeliveryFees: 0,
      allTimeRiderCommission: 0,
      allTimePlatformCommission: 0,
    });
  }

  for (const tx of eligible) {
    if (!rowMap.has(tx.riderDocId)) {
      rowMap.set(tx.riderDocId, {
        riderDocId: tx.riderDocId,
        riderId: tx.riderId || tx.riderDocId,
        riderName: tx.riderName || 'Rider',
        isActive: false,
        totalDeliveriesFiltered: 0,
        todayDeliveryFees: 0,
        weekDeliveryFees: 0,
        monthDeliveryFees: 0,
        filteredDeliveryFees: 0,
        filteredRiderCommission: 0,
        filteredPlatformCommission: 0,
        filteredNetDeliveryFeeEarnings: 0,
        allTimeDeliveryFees: 0,
        allTimeRiderCommission: 0,
        allTimePlatformCommission: 0,
      });
    }
  }

  const overall: OverallDeliveryFeeSummary = {
    todayDeliveryFees: 0,
    weekDeliveryFees: 0,
    monthDeliveryFees: 0,
    filteredDeliveryFees: 0,
    filteredRiderCommission: 0,
    filteredPlatformCommission: 0,
    filteredNetDeliveryFeeEarnings: 0,
    filteredDeliveriesCount: 0,
    allTimeDeliveryFees: 0,
    allTimeRiderCommission: 0,
    allTimePlatformCommission: 0,
    allTimeDeliveriesCount: 0,
  };

  const filteredTransactions: RiderDeliveryFeeTransaction[] = [];

  for (const tx of eligible) {
    const row = rowMap.get(tx.riderDocId)!;
    const ts = tx.collectedAtMs || tx.deliveredAtMs || 0;
    const fee = roundCurrency(tx.deliveryFee);
    const riderEarn = roundCurrency(tx.riderEarnings);
    const platComm = roundCurrency(tx.platformCommission);

    row.allTimeDeliveryFees = roundCurrency(row.allTimeDeliveryFees + fee);
    row.allTimeRiderCommission = roundCurrency(row.allTimeRiderCommission + riderEarn);
    row.allTimePlatformCommission = roundCurrency(row.allTimePlatformCommission + platComm);

    overall.allTimeDeliveryFees = roundCurrency(overall.allTimeDeliveryFees + fee);
    overall.allTimeRiderCommission = roundCurrency(overall.allTimeRiderCommission + riderEarn);
    overall.allTimePlatformCommission = roundCurrency(overall.allTimePlatformCommission + platComm);
    overall.allTimeDeliveriesCount += 1;

    if (ts >= startToday) {
      row.todayDeliveryFees = roundCurrency(row.todayDeliveryFees + fee);
      overall.todayDeliveryFees = roundCurrency(overall.todayDeliveryFees + fee);
    }
    if (ts >= startWeek) {
      row.weekDeliveryFees = roundCurrency(row.weekDeliveryFees + fee);
      overall.weekDeliveryFees = roundCurrency(overall.weekDeliveryFees + fee);
    }
    if (ts >= startMonth) {
      row.monthDeliveryFees = roundCurrency(row.monthDeliveryFees + fee);
      overall.monthDeliveryFees = roundCurrency(overall.monthDeliveryFees + fee);
    }

    const inDateRange = isTimestampInReportRange(
      ts,
      params.preset,
      params.customStartDate,
      params.customEndDate,
      nowMs
    );

    if (inDateRange) {
      row.totalDeliveriesFiltered += 1;
      row.filteredDeliveryFees = roundCurrency(row.filteredDeliveryFees + fee);
      row.filteredRiderCommission = roundCurrency(row.filteredRiderCommission + riderEarn);
      row.filteredPlatformCommission = roundCurrency(row.filteredPlatformCommission + platComm);
      row.filteredNetDeliveryFeeEarnings = roundCurrency(
        row.filteredNetDeliveryFeeEarnings + riderEarn
      );

      if (!params.riderDocIdFilter || params.riderDocIdFilter === 'all' || tx.riderDocId === params.riderDocIdFilter) {
        overall.filteredDeliveryFees = roundCurrency(overall.filteredDeliveryFees + fee);
        overall.filteredRiderCommission = roundCurrency(overall.filteredRiderCommission + riderEarn);
        overall.filteredPlatformCommission = roundCurrency(
          overall.filteredPlatformCommission + platComm
        );
        overall.filteredNetDeliveryFeeEarnings = roundCurrency(
          overall.filteredNetDeliveryFeeEarnings + riderEarn
        );
        overall.filteredDeliveriesCount += 1;
        filteredTransactions.push(tx);
      }
    }
  }

  filteredTransactions.sort((a, b) => (b.collectedAtMs || 0) - (a.collectedAtMs || 0));

  const perRider = Array.from(rowMap.values())
    .filter(
      (row) =>
        !params.riderDocIdFilter ||
        params.riderDocIdFilter === 'all' ||
        row.riderDocId === params.riderDocIdFilter
    )
    .sort((a, b) => {
      if (b.filteredDeliveryFees !== a.filteredDeliveryFees) {
        return b.filteredDeliveryFees - a.filteredDeliveryFees;
      }
      return b.allTimeDeliveryFees - a.allTimeDeliveryFees;
    });

  return {
    overall,
    perRider,
    filteredTransactions,
  };
}

/** Neutralize spreadsheet formula injection (=, +, -, @, tab, CR) on text cells. */
export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '0';
  const raw = String(value).replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(raw)) {
    return `'${raw}`;
  }
  return raw;
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildRiderDeliveryFeeCsv(params: {
  reportLabel: string;
  perRider: RiderFeeSummaryRow[];
  transactions: RiderDeliveryFeeTransaction[];
}): string {
  const lines: string[] = [];
  lines.push(['BUHKARI FOOD HUB — RIDER DELIVERY FEE & COMMISSION REPORT', params.reportLabel].map(escapeCsvCell).join(','));
  lines.push('');
  lines.push('PER-RIDER SUMMARY');
  lines.push(
    [
      'Rider ID',
      'Rider Name',
      'Deliveries (Filtered)',
      'Today Fees (PHP)',
      'This Week Fees (PHP)',
      'This Month Fees (PHP)',
      'Filtered Total Fees (PHP)',
      'Rider Earnings / Net (PHP)',
      'Platform Commission (PHP)',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const r of params.perRider) {
    lines.push(
      [
        r.riderId,
        r.riderName,
        r.totalDeliveriesFiltered,
        r.todayDeliveryFees.toFixed(2),
        r.weekDeliveryFees.toFixed(2),
        r.monthDeliveryFees.toFixed(2),
        r.filteredDeliveryFees.toFixed(2),
        r.filteredRiderCommission.toFixed(2),
        r.filteredPlatformCommission.toFixed(2),
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  lines.push('');
  lines.push('DELIVERY FEE TRANSACTION HISTORY');
  lines.push(
    [
      'Order ID',
      'Order Number',
      'Delivery Date',
      'Rider ID',
      'Rider Name',
      'Customer',
      'Barangay',
      'Delivery Fee (PHP)',
      'Total COD Collected (PHP)',
      'Method',
      'Rate Source',
      'Rider Commission %',
      'Rider Earnings (PHP)',
      'Platform Commission (PHP)',
      'Collection Status',
      'Calculation Details',
    ]
      .map(escapeCsvCell)
      .join(',')
  );

  for (const tx of params.transactions) {
    lines.push(
      [
        tx.orderId,
        tx.orderNumber,
        tx.collectedAtMs ? new Date(tx.collectedAtMs).toISOString() : '',
        tx.riderId,
        tx.riderName,
        tx.customerName,
        tx.barangay,
        tx.deliveryFee.toFixed(2),
        tx.totalAmountCollected.toFixed(2),
        tx.commissionMethod,
        tx.rateSource,
        tx.riderCommissionPercent.toFixed(2),
        tx.riderEarnings.toFixed(2),
        tx.platformCommission.toFixed(2),
        tx.collectionStatus,
        tx.calculationDetails,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }

  // UTF-8 BOM ensures Excel opens Peso symbols and characters cleanly
  return '\uFEFF' + lines.join('\r\n');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function xmlRow(cells: Array<{ value: string | number; type?: 'String' | 'Number'; style?: string }>): string {
  return (
    '<Row>' +
    cells
      .map((c) => {
        const type = c.type || (typeof c.value === 'number' ? 'Number' : 'String');
        const safe =
          type === 'Number'
            ? String(Number.isFinite(Number(c.value)) ? Number(c.value) : 0)
            : escapeXml(sanitizeSpreadsheetCell(c.value));
        const styleAttr = c.style ? ` ss:StyleID="${c.style}"` : '';
        return `<Cell${styleAttr}><Data ss:Type="${type}">${safe}</Data></Cell>`;
      })
      .join('') +
    '</Row>'
  );
}

/** Generates a real multi-sheet Excel SpreadsheetML (.xls) workbook with Per-Rider Summary & Transaction History tabs. */
export function buildRiderDeliveryFeeExcelXml(params: {
  reportLabel: string;
  perRider: RiderFeeSummaryRow[];
  transactions: RiderDeliveryFeeTransaction[];
}): string {
  const summaryRows = [
    xmlRow([{ value: `BUHKARI FOOD HUB — Rider Delivery Fee Report (${params.reportLabel})`, style: 'Title' }]),
    xmlRow([
      { value: 'Rider ID', style: 'Header' },
      { value: 'Rider Name', style: 'Header' },
      { value: 'Deliveries (Filtered)', style: 'Header' },
      { value: 'Today Fees (PHP)', style: 'Header' },
      { value: 'This Week Fees (PHP)', style: 'Header' },
      { value: 'This Month Fees (PHP)', style: 'Header' },
      { value: 'Filtered Total Fees (PHP)', style: 'Header' },
      { value: 'Rider Earnings / Net (PHP)', style: 'Header' },
      { value: 'Platform Commission (PHP)', style: 'Header' },
    ]),
    ...params.perRider.map((r) =>
      xmlRow([
        { value: r.riderId },
        { value: r.riderName },
        { value: r.totalDeliveriesFiltered, type: 'Number' },
        { value: Number(r.todayDeliveryFees.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(r.weekDeliveryFees.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(r.monthDeliveryFees.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(r.filteredDeliveryFees.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(r.filteredRiderCommission.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(r.filteredPlatformCommission.toFixed(2)), type: 'Number', style: 'Currency' },
      ])
    ),
  ].join('');

  const txRows = [
    xmlRow([
      { value: 'Order ID', style: 'Header' },
      { value: 'Order Number', style: 'Header' },
      { value: 'Delivery Date', style: 'Header' },
      { value: 'Rider ID', style: 'Header' },
      { value: 'Rider Name', style: 'Header' },
      { value: 'Customer', style: 'Header' },
      { value: 'Barangay', style: 'Header' },
      { value: 'Delivery Fee (PHP)', style: 'Header' },
      { value: 'Total Collected (PHP)', style: 'Header' },
      { value: 'Method', style: 'Header' },
      { value: 'Rider Commission %', style: 'Header' },
      { value: 'Rider Earnings (PHP)', style: 'Header' },
      { value: 'Platform Commission (PHP)', style: 'Header' },
      { value: 'Status', style: 'Header' },
      { value: 'Calculation Details', style: 'Header' },
    ]),
    ...params.transactions.map((tx) =>
      xmlRow([
        { value: tx.orderId },
        { value: tx.orderNumber },
        { value: tx.collectedAtMs ? new Date(tx.collectedAtMs).toLocaleString() : '' },
        { value: tx.riderId },
        { value: tx.riderName },
        { value: tx.customerName },
        { value: tx.barangay },
        { value: Number(tx.deliveryFee.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(tx.totalAmountCollected.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: tx.commissionMethod },
        { value: Number(tx.riderCommissionPercent.toFixed(2)), type: 'Number' },
        { value: Number(tx.riderEarnings.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: Number(tx.platformCommission.toFixed(2)), type: 'Number', style: 'Currency' },
        { value: tx.collectionStatus },
        { value: tx.calculationDetails },
      ])
    ),
  ].join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:o="urn:schemas-microsoft-com:office:office"
 xmlns:x="urn:schemas-microsoft-com:office:excel"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="12"/></Style>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#141416" ss:Pattern="Solid"/></Style>
  <Style ss:ID="Currency"><NumberFormat ss:Format="#,##0.00"/></Style>
 </Styles>
 <Worksheet ss:Name="Per-Rider Summary"><Table>${summaryRows}</Table></Worksheet>
 <Worksheet ss:Name="Transaction History"><Table>${txRows}</Table></Worksheet>
</Workbook>`;
}
