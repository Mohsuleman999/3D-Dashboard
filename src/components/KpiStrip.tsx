import {
  DollarSign,
  Package,
  Receipt,
  TrendingUp,
  Users,
} from 'lucide-react';
import type { KpiTotals, MetricKey } from '../types/sales';
import { formatMetricValue, METRIC_DEFINITIONS } from '../utils/salesData';

interface KpiStripProps {
  kpis: KpiTotals;
  activeMetric: MetricKey;
  onSelectMetric: (metric: MetricKey) => void;
}

const KPI_ICONS: Record<MetricKey, typeof DollarSign> = {
  revenue: DollarSign,
  profit: TrendingUp,
  transactions: Receipt,
  customers: Users,
  unitsSold: Package,
};

export function KpiStrip({ kpis, activeMetric, onSelectMetric }: KpiStripProps) {
  const getSecondaryText = (metric: MetricKey): string => {
    switch (metric) {
      case 'revenue': {
        const attainment =
          kpis.salesTarget > 0 ? (kpis.revenue / kpis.salesTarget) * 100 : 0;
        return `${attainment.toFixed(1)}% of sales target`;
      }
      case 'profit':
        return `${kpis.profitMargin.toFixed(1)}% operating margin`;
      case 'transactions': {
        const avgOrder =
          kpis.transactions > 0 ? kpis.revenue / kpis.transactions : 0;
        return `$${avgOrder.toFixed(2)} avg order value`;
      }
      case 'customers': {
        const txPerCust =
          kpis.customers > 0 ? kpis.transactions / kpis.customers : 0;
        return `${txPerCust.toFixed(2)} orders per customer`;
      }
      case 'unitsSold': {
        const unitsPerTx =
          kpis.transactions > 0 ? kpis.unitsSold / kpis.transactions : 0;
        return `${unitsPerTx.toFixed(2)} units per order`;
      }
    }
  };

  const items: Array<{ key: MetricKey; value: number }> = [
    { key: 'revenue', value: kpis.revenue },
    { key: 'profit', value: kpis.profit },
    { key: 'transactions', value: kpis.transactions },
    { key: 'customers', value: kpis.customers },
    { key: 'unitsSold', value: kpis.unitsSold },
  ];

  return (
    <section
      aria-label="Key Performance Indicators"
      className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5"
    >
      {items.map(({ key, value }) => {
        const def = METRIC_DEFINITIONS[key];
        const Icon = KPI_ICONS[key];
        const isActive = activeMetric === key;

        return (
          <button
            key={key}
            type="button"
            onClick={() => onSelectMetric(key)}
            aria-pressed={isActive}
            className={`group relative flex flex-col justify-between rounded-xl border p-4 text-left transition-all duration-150 ${
              isActive
                ? 'border-orange-500 bg-orange-50/40 ring-1 ring-orange-500/20 dark:border-orange-500 dark:bg-orange-950/25 dark:ring-orange-500/30'
                : 'border-slate-200 bg-white hover:border-orange-300 hover:bg-slate-50/60 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-orange-500/60 dark:hover:bg-slate-800/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span
                className={`text-xs font-semibold tracking-wide uppercase ${
                  isActive
                    ? 'text-orange-700 dark:text-orange-400'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {def.label}
                {def.isCurrency ? ' ($)' : ''}
              </span>
              <span
                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                  isActive
                    ? 'bg-orange-600 text-white'
                    : 'bg-slate-100 text-slate-600 group-hover:bg-orange-100 group-hover:text-orange-700 dark:bg-slate-800 dark:text-slate-300 dark:group-hover:bg-orange-950/60 dark:group-hover:text-orange-400'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
              </span>
            </div>

            <div className="mt-3">
              <div className="font-display text-2xl font-bold tracking-tight text-slate-900 tabular-nums dark:text-slate-50">
                {formatMetricValue(value, key, true)}
              </div>
              <div className="mt-1 flex items-center justify-between gap-2 text-xs text-slate-500 tabular-nums dark:text-slate-400">
                <span>{getSecondaryText(key)}</span>
                <span className="hidden font-mono text-[11px] text-slate-400 dark:text-slate-500 xl:inline">
                  {formatMetricValue(value, key, false)}
                </span>
              </div>
            </div>
          </button>
        );
      })}
    </section>
  );
}
