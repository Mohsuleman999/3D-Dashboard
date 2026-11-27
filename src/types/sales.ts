export type MetricKey =
  | 'revenue'
  | 'profit'
  | 'transactions'
  | 'customers'
  | 'unitsSold';

export interface MetricDefinition {
  key: MetricKey;
  label: string;
  shortLabel: string;
  isCurrency: boolean;
  description: string;
}

export interface SalesRecord {
  date: string; // YYYY-MM-DD
  monthIndex: number; // 0-11
  dayOfYear: number; // 0-364
  state: string;
  revenue: number;
  profit: number;
  transactions: number;
  customers: number;
  unitsSold: number;
  salesTarget: number;
}

export interface KpiTotals {
  revenue: number;
  profit: number;
  transactions: number;
  customers: number;
  unitsSold: number;
  salesTarget: number;
  profitMargin: number;
}

export interface StateAggregation {
  state: string;
  abbr: string;
  revenue: number;
  profit: number;
  transactions: number;
  customers: number;
  unitsSold: number;
  salesTarget: number;
  rank: number;
}

export interface MonthlyAggregation {
  monthIndex: number;
  monthShort: string;
  monthFull: string;
  revenue: number;
  profit: number;
  transactions: number;
  customers: number;
  unitsSold: number;
  salesTarget: number;
}

export interface DailyAggregation {
  date: string;
  monthIndex: number;
  dayOfYear: number;
  weekIndex: number; // 0-52
  dayOfWeek: number; // 0 (Sun) - 6 (Sat)
  revenue: number;
  profit: number;
  transactions: number;
  customers: number;
  unitsSold: number;
  salesTarget: number;
  inActiveRange: boolean;
}
