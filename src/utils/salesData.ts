import type {
  DailyAggregation,
  KpiTotals,
  MetricDefinition,
  MetricKey,
  MonthlyAggregation,
  SalesRecord,
  StateAggregation,
} from '../types/sales';
import { STATE_NAME_TO_ABBR } from './usStatesGeo';

export const METRIC_DEFINITIONS: Record<MetricKey, MetricDefinition> = {
  revenue: {
    key: 'revenue',
    label: 'Total Revenue',
    shortLabel: 'Revenue',
    isCurrency: true,
    description: 'Gross retail sales revenue in USD',
  },
  profit: {
    key: 'profit',
    label: 'Total Profit',
    shortLabel: 'Profit',
    isCurrency: true,
    description: 'Net retail operating profit in USD',
  },
  transactions: {
    key: 'transactions',
    label: 'Total Transactions',
    shortLabel: 'Transactions',
    isCurrency: false,
    description: 'Completed point-of-sale orders',
  },
  customers: {
    key: 'customers',
    label: 'Total Customers',
    shortLabel: 'Customers',
    isCurrency: false,
    description: 'Recorded customer count across periods',
  },
  unitsSold: {
    key: 'unitsSold',
    label: 'Total Units Sold',
    shortLabel: 'Units Sold',
    isCurrency: false,
    description: 'Total merchandise units sold',
  },
};

export const METRIC_ORDER: MetricKey[] = [
  'revenue',
  'profit',
  'transactions',
  'customers',
  'unitsSold',
];

export const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

export const MONTHS_FULL = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

export const DATASET_MIN_DATE = '2025-01-01';
export const DATASET_MAX_DATE = '2025-12-31';

// Compute 0-based day of year for 2025 (non-leap year, 365 days)
const MONTH_CUMULATIVE_DAYS = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];

function getDayOfYear2025(dateStr: string): number {
  const month = Number(dateStr.slice(5, 7)) - 1;
  const day = Number(dateStr.slice(8, 10));
  return MONTH_CUMULATIVE_DAYS[month] + (day - 1);
}

// 2025-01-01 is a Wednesday (getDay() === 3)
export function getWeekAndWeekday2025(dayOfYear: number): {
  weekIndex: number;
  dayOfWeek: number;
} {
  const jan1Weekday = 3; // Wednesday
  const offset = dayOfYear + jan1Weekday;
  return {
    weekIndex: Math.floor(offset / 7),
    dayOfWeek: offset % 7,
  };
}

export async function loadSalesDataset(): Promise<SalesRecord[]> {
  const response = await fetch('/assets/aistudio/usa_retail_sales_2025_f5a5409a.csv');
  if (!response.ok) {
    throw new Error(`Failed to load sales dataset (${response.status})`);
  }
  const text = await response.text();
  const lines = text.trim().split(/\r?\n/);
  const records: SalesRecord[] = new Array(lines.length - 1);
  let writeIdx = 0;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const cols = line.split(',');
    if (cols.length < 10) continue;

    const date = cols[0].trim();
    const monthIndex = Number(date.slice(5, 7)) - 1;
    const dayOfYear = getDayOfYear2025(date);

    records[writeIdx++] = {
      date,
      monthIndex,
      dayOfYear,
      state: cols[2].trim(),
      revenue: Number(cols[4]) || 0,
      profit: Number(cols[5]) || 0,
      transactions: Number(cols[6]) || 0,
      customers: Number(cols[7]) || 0,
      unitsSold: Number(cols[8]) || 0,
      salesTarget: Number(cols[9]) || 0,
    };
  }

  records.length = writeIdx;
  return records;
}

export function getMetricValue(
  item: {
    revenue: number;
    profit: number;
    transactions: number;
    customers: number;
    unitsSold: number;
  },
  metric: MetricKey,
): number {
  return item[metric];
}

export function formatMetricValue(
  value: number,
  metric: MetricKey,
  compact = false,
): string {
  const def = METRIC_DEFINITIONS[metric];
  if (compact) {
    const abs = Math.abs(value);
    const prefix = def.isCurrency ? '$' : '';
    if (abs >= 1_000_000_000) {
      return `${prefix}${(value / 1_000_000_000).toFixed(2)}B`;
    }
    if (abs >= 1_000_000) {
      return `${prefix}${(value / 1_000_000).toFixed(2)}M`;
    }
    if (abs >= 1_000) {
      return `${prefix}${(value / 1_000).toFixed(1)}K`;
    }
    return def.isCurrency
      ? `${prefix}${value.toFixed(0)}`
      : Math.round(value).toLocaleString('en-US');
  }

  if (def.isCurrency) {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(value);
  }
  return Math.round(value).toLocaleString('en-US');
}

export function formatMetricAxis(value: number, metric: MetricKey): string {
  const def = METRIC_DEFINITIONS[metric];
  const prefix = def.isCurrency ? '$' : '';
  const abs = Math.abs(value);
  if (abs >= 1_000_000) {
    return `${prefix}${(value / 1_000_000).toFixed(abs >= 10_000_000 ? 0 : 1)}M`;
  }
  if (abs >= 1_000) {
    return `${prefix}${(value / 1_000).toFixed(0)}K`;
  }
  return `${prefix}${value}`;
}

export function computeKpis(
  records: SalesRecord[],
  startDate: string,
  endDate: string,
  selectedState: string,
  activeMonth: number | null,
): KpiTotals {
  let revenue = 0;
  let profit = 0;
  let transactions = 0;
  let customers = 0;
  let unitsSold = 0;
  let salesTarget = 0;

  const filterAllStates = selectedState === 'ALL';

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!filterAllStates && r.state !== selectedState) continue;
    if (activeMonth !== null) {
      if (r.monthIndex !== activeMonth) continue;
    } else {
      if (r.date < startDate || r.date > endDate) continue;
    }

    revenue += r.revenue;
    profit += r.profit;
    transactions += r.transactions;
    customers += r.customers;
    unitsSold += r.unitsSold;
    salesTarget += r.salesTarget;
  }

  return {
    revenue,
    profit,
    transactions,
    customers,
    unitsSold,
    salesTarget,
    profitMargin: revenue > 0 ? (profit / revenue) * 100 : 0,
  };
}

export function computeStateAggregations(
  records: SalesRecord[],
  startDate: string,
  endDate: string,
  activeMonth: number | null,
  sortMetric: MetricKey,
): Map<string, StateAggregation> {
  const map = new Map<string, StateAggregation>();

  for (const state of Object.keys(STATE_NAME_TO_ABBR)) {
    map.set(state, {
      state,
      abbr: STATE_NAME_TO_ABBR[state],
      revenue: 0,
      profit: 0,
      transactions: 0,
      customers: 0,
      unitsSold: 0,
      salesTarget: 0,
      rank: 0,
    });
  }

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (activeMonth !== null) {
      if (r.monthIndex !== activeMonth) continue;
    } else {
      if (r.date < startDate || r.date > endDate) continue;
    }

    const entry = map.get(r.state);
    if (!entry) continue;
    entry.revenue += r.revenue;
    entry.profit += r.profit;
    entry.transactions += r.transactions;
    entry.customers += r.customers;
    entry.unitsSold += r.unitsSold;
    entry.salesTarget += r.salesTarget;
  }

  const sorted = Array.from(map.values()).sort(
    (a, b) => getMetricValue(b, sortMetric) - getMetricValue(a, sortMetric),
  );
  sorted.forEach((item, idx) => {
    item.rank = idx + 1;
  });

  return map;
}

/**
 * Computes the global maximum monthly value across all 50 states and all 12 months
 * for each metric so animated timeline playback maintains a strictly consistent elevation scale.
 */
export function computeGlobalMonthlyStateMaxima(
  records: SalesRecord[],
): Record<MetricKey, number> {
  // 50 states * 12 months accumulator keyed by `${state}|${month}`
  const buckets = new Map<
    string,
    {
      revenue: number;
      profit: number;
      transactions: number;
      customers: number;
      unitsSold: number;
    }
  >();

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    const key = `${r.state}|${r.monthIndex}`;
    let b = buckets.get(key);
    if (!b) {
      b = { revenue: 0, profit: 0, transactions: 0, customers: 0, unitsSold: 0 };
      buckets.set(key, b);
    }
    b.revenue += r.revenue;
    b.profit += r.profit;
    b.transactions += r.transactions;
    b.customers += r.customers;
    b.unitsSold += r.unitsSold;
  }

  const max: Record<MetricKey, number> = {
    revenue: 1,
    profit: 1,
    transactions: 1,
    customers: 1,
    unitsSold: 1,
  };

  for (const b of buckets.values()) {
    if (b.revenue > max.revenue) max.revenue = b.revenue;
    if (b.profit > max.profit) max.profit = b.profit;
    if (b.transactions > max.transactions) max.transactions = b.transactions;
    if (b.customers > max.customers) max.customers = b.customers;
    if (b.unitsSold > max.unitsSold) max.unitsSold = b.unitsSold;
  }

  return max;
}

export function computeMonthlyTrend(
  records: SalesRecord[],
  startDate: string,
  endDate: string,
  selectedState: string,
): MonthlyAggregation[] {
  const months: MonthlyAggregation[] = MONTHS_SHORT.map((monthShort, idx) => ({
    monthIndex: idx,
    monthShort,
    monthFull: MONTHS_FULL[idx],
    revenue: 0,
    profit: 0,
    transactions: 0,
    customers: 0,
    unitsSold: 0,
    salesTarget: 0,
  }));

  const filterAllStates = selectedState === 'ALL';

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!filterAllStates && r.state !== selectedState) continue;
    if (r.date < startDate || r.date > endDate) continue;

    const m = months[r.monthIndex];
    m.revenue += r.revenue;
    m.profit += r.profit;
    m.transactions += r.transactions;
    m.customers += r.customers;
    m.unitsSold += r.unitsSold;
    m.salesTarget += r.salesTarget;
  }

  return months;
}

export function computeDailyContributions(
  records: SalesRecord[],
  startDate: string,
  endDate: string,
  selectedState: string,
  activeMonth: number | null,
): DailyAggregation[] {
  // Initialize all 365 days of 2025 in exact chronological order
  const days: DailyAggregation[] = new Array(365);
  const baseDate = new Date(Date.UTC(2025, 0, 1));

  for (let d = 0; d < 365; d++) {
    const dt = new Date(baseDate.getTime() + d * 86_400_000);
    const yyyy = dt.getUTCFullYear();
    const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const dd = String(dt.getUTCDate()).padStart(2, '0');
    const dateStr = `${yyyy}-${mm}-${dd}`;
    const monthIndex = dt.getUTCMonth();
    const { weekIndex, dayOfWeek } = getWeekAndWeekday2025(d);

    const inRange =
      activeMonth !== null
        ? monthIndex === activeMonth
        : dateStr >= startDate && dateStr <= endDate;

    days[d] = {
      date: dateStr,
      monthIndex,
      dayOfYear: d,
      weekIndex,
      dayOfWeek,
      revenue: 0,
      profit: 0,
      transactions: 0,
      customers: 0,
      unitsSold: 0,
      salesTarget: 0,
      inActiveRange: inRange,
    };
  }

  const filterAllStates = selectedState === 'ALL';

  for (let i = 0; i < records.length; i++) {
    const r = records[i];
    if (!filterAllStates && r.state !== selectedState) continue;
    const entry = days[r.dayOfYear];
    if (!entry) continue;
    entry.revenue += r.revenue;
    entry.profit += r.profit;
    entry.transactions += r.transactions;
    entry.customers += r.customers;
    entry.unitsSold += r.unitsSold;
    entry.salesTarget += r.salesTarget;
  }

  return days;
}
