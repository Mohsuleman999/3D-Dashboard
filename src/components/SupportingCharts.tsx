import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  MetricKey,
  MonthlyAggregation,
  StateAggregation,
} from '../types/sales';
import {
  formatMetricAxis,
  formatMetricValue,
  getMetricValue,
  METRIC_DEFINITIONS,
} from '../utils/salesData';

interface SupportingChartsProps {
  monthlyData: MonthlyAggregation[];
  stateAggregations: Map<string, StateAggregation>;
  metric: MetricKey;
  selectedState: string;
  activeMonth: number | null;
  isDark: boolean;
  onSelectState: (state: string) => void;
  onSelectMonth: (monthIndex: number | null) => void;
}

export function SupportingCharts({
  monthlyData,
  stateAggregations,
  metric,
  selectedState,
  activeMonth,
  isDark,
  onSelectState,
  onSelectMonth,
}: SupportingChartsProps) {
  const metricDef = METRIC_DEFINITIONS[metric];

  const monthlyChartData = monthlyData.map((m) => ({
    monthIndex: m.monthIndex,
    monthShort: m.monthShort,
    monthFull: m.monthFull,
    value: getMetricValue(m, metric),
    salesTarget: m.salesTarget,
  }));

  const top10States = Array.from(stateAggregations.values())
    .sort((a, b) => getMetricValue(b, metric) - getMetricValue(a, metric))
    .slice(0, 10)
    .map((s) => ({
      state: s.state,
      abbr: s.abbr,
      value: getMetricValue(s, metric),
      rank: s.rank,
    }));

  const gridStroke = isDark ? '#1e293b' : '#e2e8f0';
  const gridStrokeLight = isDark ? '#1e293b' : '#f1f5f9';
  const axisTickColor = isDark ? '#94a3b8' : '#64748b';
  const yAxisCategoryColor = isDark ? '#cbd5e1' : '#334155';

  return (
    <section
      aria-label="Supporting Performance Charts"
      className="grid grid-cols-1 gap-5 lg:grid-cols-12"
    >
      {/* Monthly Sales Trend */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 transition-colors dark:border-slate-800 dark:bg-slate-900 lg:col-span-7">
        <div className="mb-4 flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              Monthly {metricDef.shortLabel} Trend
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              {selectedState === 'ALL' ? 'All 50 US states' : selectedState} · Jan–Dec 2025
              {metric === 'revenue' ? ' (dashed line indicates sales target)' : ''}
            </p>
          </div>
          {activeMonth !== null && (
            <button
              type="button"
              onClick={() => onSelectMonth(null)}
              className="rounded-md border border-orange-200 bg-orange-50 px-2.5 py-1 text-xs font-medium text-orange-700 transition-colors hover:bg-orange-100 dark:border-orange-800/60 dark:bg-orange-950/40 dark:text-orange-300 dark:hover:bg-orange-950/70"
            >
              Showing {monthlyData[activeMonth]?.monthFull} · Clear
            </button>
          )}
        </div>

        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart
              data={monthlyChartData}
              margin={{ top: 10, right: 12, left: 4, bottom: 0 }}
              onClick={(state) => {
                const idx = state?.activeTooltipIndex;
                if (typeof idx === 'number' && idx >= 0 && idx < 12) {
                  onSelectMonth(activeMonth === idx ? null : idx);
                }
              }}
            >
              <defs>
                <linearGradient id="orangeAreaFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#f97316" stopOpacity={isDark ? 0.34 : 0.26} />
                  <stop offset="95%" stopColor="#f97316" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid
                strokeDasharray="3 3"
                vertical={false}
                stroke={gridStroke}
              />
              <XAxis
                dataKey="monthShort"
                axisLine={false}
                tickLine={false}
                tick={{ fill: axisTickColor, fontSize: 12 }}
                dy={6}
              />
              <YAxis
                axisLine={false}
                tickLine={false}
                width={58}
                tick={{ fill: axisTickColor, fontSize: 11 }}
                tickFormatter={(val: number) => formatMetricAxis(val, metric)}
              />
              <Tooltip
                cursor={{ stroke: '#fb923c', strokeWidth: 1, strokeDasharray: '4 4' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0].payload as (typeof monthlyChartData)[number];
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                      <div className="font-semibold text-slate-900 dark:text-slate-50">
                        {row.monthFull} 2025
                      </div>
                      <div className="mt-1 flex items-center justify-between gap-4">
                        <span className="text-slate-500 dark:text-slate-400">{metricDef.shortLabel}:</span>
                        <span className="font-mono font-semibold text-orange-600 tabular-nums dark:text-orange-400">
                          {formatMetricValue(row.value, metric)}
                        </span>
                      </div>
                      {metric === 'revenue' && row.salesTarget > 0 && (
                        <div className="mt-0.5 flex items-center justify-between gap-4">
                          <span className="text-slate-500 dark:text-slate-400">Target:</span>
                          <span className="font-mono font-medium text-slate-700 tabular-nums dark:text-slate-300">
                            {formatMetricValue(row.salesTarget, 'revenue')}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                }}
              />
              <Area
                type="monotone"
                dataKey="value"
                stroke="#f97316"
                strokeWidth={2.5}
                fill="url(#orangeAreaFill)"
                activeDot={{ r: 6, fill: '#ea580c', stroke: isDark ? '#0f172a' : '#ffffff', strokeWidth: 2 }}
                dot={(dotProps) => {
                  const { cx, cy, index } = dotProps;
                  if (cx == null || cy == null) return <g key={index} />;
                  const isCurrent = activeMonth === index;
                  return (
                    <circle
                      key={index}
                      cx={cx}
                      cy={cy}
                      r={isCurrent ? 5.5 : 3}
                      fill={isCurrent ? '#ea580c' : isDark ? '#0f172a' : '#ffffff'}
                      stroke="#f97316"
                      strokeWidth={isCurrent ? 2.5 : 2}
                    />
                  );
                }}
              />
              {metric === 'revenue' && (
                <Line
                  type="monotone"
                  dataKey="salesTarget"
                  stroke={isDark ? '#64748b' : '#94a3b8'}
                  strokeWidth={1.75}
                  strokeDasharray="5 4"
                  dot={false}
                />
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Top 10 Performing States Horizontal Bar Chart */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 transition-colors dark:border-slate-800 dark:bg-slate-900 lg:col-span-5">
        <div className="mb-4 flex items-start justify-between gap-2">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-900 dark:text-slate-50">
              Top 10 Performing States
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Ranked by {metricDef.shortLabel.toLowerCase()} · Click a bar to filter
            </p>
          </div>
          {selectedState !== 'ALL' && (
            <button
              type="button"
              onClick={() => onSelectState('ALL')}
              className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              All States
            </button>
          )}
        </div>

        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart
              data={top10States}
              layout="vertical"
              margin={{ top: 2, right: 16, left: 6, bottom: 2 }}
            >
              <CartesianGrid
                strokeDasharray="3 3"
                horizontal={false}
                stroke={gridStrokeLight}
              />
              <XAxis
                type="number"
                axisLine={false}
                tickLine={false}
                tick={{ fill: axisTickColor, fontSize: 11 }}
                tickFormatter={(val: number) => formatMetricAxis(val, metric)}
              />
              <YAxis
                type="category"
                dataKey="state"
                width={106}
                axisLine={false}
                tickLine={false}
                tick={{ fill: yAxisCategoryColor, fontSize: 12, fontWeight: 500 }}
              />
              <Tooltip
                cursor={{ fill: isDark ? 'rgba(249, 115, 22, 0.12)' : '#fff7ed' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const row = payload[0].payload as (typeof top10States)[number];
                  return (
                    <div className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg dark:border-slate-700 dark:bg-slate-900">
                      <div className="font-semibold text-slate-900 dark:text-slate-50">
                        #{row.rank} · {row.state} ({row.abbr})
                      </div>
                      <div className="mt-1 font-mono font-semibold text-orange-600 tabular-nums dark:text-orange-400">
                        {formatMetricValue(row.value, metric)}
                      </div>
                    </div>
                  );
                }}
              />
              <Bar
                dataKey="value"
                radius={[0, 5, 5, 0]}
                barSize={18}
                className="cursor-pointer"
                onClick={(barData) => {
                  const st = (barData as unknown as { state?: string })?.state;
                  if (st) {
                    onSelectState(selectedState === st ? 'ALL' : st);
                  }
                }}
              >
                {top10States.map((entry, idx) => {
                  const isSelected = selectedState === entry.state;
                  const fill = isSelected
                    ? '#ea580c'
                    : selectedState === 'ALL'
                      ? idx === 0
                        ? '#ea580c'
                        : idx < 3
                          ? '#f97316'
                          : '#fb923c'
                      : isDark
                        ? '#431407'
                        : '#fed7aa';
                  return <Cell key={entry.state} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </section>
  );
}
