import {
  Box,
  Calendar,
  Layers,
  MapPin,
  RotateCcw,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarSkyline } from './components/CalendarSkyline';
import { KpiStrip } from './components/KpiStrip';
import { SupportingCharts } from './components/SupportingCharts';
import { USChoroplethMap } from './components/USChoroplethMap';
import type { MetricKey, SalesRecord } from './types/sales';
import {
  computeDailyContributions,
  computeGlobalMonthlyStateMaxima,
  computeKpis,
  computeMonthlyTrend,
  computeStateAggregations,
  DATASET_MAX_DATE,
  DATASET_MIN_DATE,
  loadSalesDataset,
  METRIC_DEFINITIONS,
  METRIC_ORDER,
} from './utils/salesData';
import { ALL_STATE_NAMES } from './utils/usStatesGeo';

export default function App() {
  const [records, setRecords] = useState<SalesRecord[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  // Interactive Controls State
  const [metric, setMetric] = useState<MetricKey>('revenue');
  const [startDate, setStartDate] = useState<string>(DATASET_MIN_DATE);
  const [endDate, setEndDate] = useState<string>(DATASET_MAX_DATE);
  const [selectedState, setSelectedState] = useState<string>('ALL');
  const [isMap3D, setIsMap3D] = useState<boolean>(false);
  const [resetSignal, setResetSignal] = useState<number>(0);

  // Animated Monthly Timeline State (Jan=0 .. Dec=11, null = full date range)
  const [activeMonth, setActiveMonth] = useState<number | null>(null);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);

  // Load CSV dataset directly on mount
  useEffect(() => {
    let cancelled = false;
    loadSalesDataset()
      .then((rows) => {
        if (!cancelled) {
          setRecords(rows);
          setLoading(false);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setError(
            err instanceof Error ? err.message : 'Unable to load sales dataset.',
          );
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Playback timer: advances Jan -> Dec 2025 smoothly and stops cleanly at December (or loops on Replay)
  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setInterval(() => {
      setActiveMonth((prev) => {
        if (prev === null) return 0;
        if (prev >= 11) {
          setIsPlaying(false);
          return 11;
        }
        return prev + 1;
      });
    }, 1050);

    return () => window.clearInterval(timer);
  }, [isPlaying]);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((wasPlaying) => {
      if (!wasPlaying) {
        setActiveMonth((prev) => (prev === null || prev >= 11 ? 0 : prev));
        return true;
      }
      return false;
    });
  }, []);

  const handleResetTimeline = useCallback(() => {
    setIsPlaying(false);
    setActiveMonth(null);
  }, []);

  const handleChangeActiveMonth = useCallback((month: number | null) => {
    setIsPlaying(false);
    setActiveMonth(month);
  }, []);

  const handleStartDateChange = useCallback(
    (nextStart: string) => {
      if (!nextStart) return;
      setIsPlaying(false);
      setActiveMonth(null);
      setStartDate(nextStart > endDate ? endDate : nextStart);
    },
    [endDate],
  );

  const handleEndDateChange = useCallback(
    (nextEnd: string) => {
      if (!nextEnd) return;
      setIsPlaying(false);
      setActiveMonth(null);
      setEndDate(nextEnd < startDate ? startDate : nextEnd);
    },
    [startDate],
  );

  const handleResetView = useCallback(() => {
    setIsPlaying(false);
    setActiveMonth(null);
    setStartDate(DATASET_MIN_DATE);
    setEndDate(DATASET_MAX_DATE);
    setSelectedState('ALL');
    setResetSignal((n) => n + 1);
  }, []);

  // Direct CSV Calculations
  const globalMonthlyMax = useMemo(
    () => computeGlobalMonthlyStateMaxima(records),
    [records],
  );

  const kpis = useMemo(
    () => computeKpis(records, startDate, endDate, selectedState, activeMonth),
    [records, startDate, endDate, selectedState, activeMonth],
  );

  const stateAggregations = useMemo(
    () =>
      computeStateAggregations(
        records,
        startDate,
        endDate,
        activeMonth,
        metric,
      ),
    [records, startDate, endDate, activeMonth, metric],
  );

  const monthlyTrend = useMemo(
    () => computeMonthlyTrend(records, startDate, endDate, selectedState),
    [records, startDate, endDate, selectedState],
  );

  const dailyContributions = useMemo(
    () =>
      computeDailyContributions(
        records,
        startDate,
        endDate,
        selectedState,
        activeMonth,
      ),
    [records, startDate, endDate, selectedState, activeMonth],
  );

  if (loading) {
    return (
      <div className="min-h-screen bg-white px-4 py-8 sm:px-6 lg:px-8">
        <div className="mx-auto max-w-[1440px] space-y-6">
          <div className="h-14 animate-pulse rounded-xl bg-slate-100" />
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-28 animate-pulse rounded-xl border border-slate-200 bg-slate-50"
              />
            ))}
          </div>
          <div className="h-[540px] animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
          <div className="h-[340px] animate-pulse rounded-xl border border-slate-200 bg-slate-50" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white p-6">
        <div className="max-w-md rounded-xl border border-red-200 bg-red-50/50 p-6 text-center">
          <h1 className="font-display text-lg font-semibold text-slate-900">
            Dataset Unavailable
          </h1>
          <p className="mt-2 text-sm text-slate-600">{error}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-slate-900">
      {/* Executive Header */}
      <header className="border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-4 py-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-orange-600 font-display text-sm font-bold text-white">
              US
            </div>
            <div>
              <h1 className="font-display text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                USA Retail Sales Analytics
              </h1>
              <p className="text-xs text-slate-500">
                2025 Executive Performance · 50 States · USD ($)
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleResetView}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:border-orange-300 hover:bg-orange-50 hover:text-orange-700"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset View
          </button>
        </div>
      </header>

      {/* Main Content Workspace */}
      <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 sm:px-6 lg:px-8">
        {/* Interactive Controls Bar */}
        <section
          aria-label="Dashboard Filters and View Controls"
          className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 xl:flex-row xl:items-center xl:justify-between"
        >
          {/* Metric Selector */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1.5 text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Metric
            </span>
            <div
              role="group"
              aria-label="Select dashboard metric"
              className="inline-flex flex-wrap gap-1 rounded-lg border border-slate-200 bg-white p-1"
            >
              {METRIC_ORDER.map((mKey) => {
                const active = metric === mKey;
                return (
                  <button
                    key={mKey}
                    type="button"
                    onClick={() => setMetric(mKey)}
                    aria-pressed={active}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-orange-600 text-white shadow-xs'
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {METRIC_DEFINITIONS[mKey].shortLabel}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Filters: Date Range, State Filter, Map 2D/3D */}
          <div className="flex flex-wrap items-center gap-3">
            {/* Date Range Filter */}
            <div className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
              <Calendar className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              <label htmlFor="start-date-input" className="sr-only">
                Start date
              </label>
              <input
                id="start-date-input"
                type="date"
                min={DATASET_MIN_DATE}
                max={endDate}
                value={startDate}
                onChange={(e) => handleStartDateChange(e.target.value)}
                className="font-mono text-xs text-slate-700 outline-none"
              />
              <span className="text-slate-300">to</span>
              <label htmlFor="end-date-input" className="sr-only">
                End date
              </label>
              <input
                id="end-date-input"
                type="date"
                min={startDate}
                max={DATASET_MAX_DATE}
                value={endDate}
                onChange={(e) => handleEndDateChange(e.target.value)}
                className="font-mono text-xs text-slate-700 outline-none"
              />
            </div>

            {/* State Filter */}
            <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs">
              <MapPin className="h-3.5 w-3.5 shrink-0 text-orange-500" />
              <label htmlFor="state-filter-select" className="sr-only">
                Filter by state
              </label>
              <select
                id="state-filter-select"
                value={selectedState}
                onChange={(e) => setSelectedState(e.target.value)}
                className="bg-transparent pr-1 font-medium text-slate-700 outline-none"
              >
                <option value="ALL">All 50 States</option>
                {ALL_STATE_NAMES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            {/* Global Map 2D/3D Toggle */}
            <div
              role="group"
              aria-label="Geographical map 2D or 3D toggle"
              className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => setIsMap3D(false)}
                aria-pressed={!isMap3D}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold transition-colors ${
                  !isMap3D
                    ? 'bg-slate-900 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Layers className="h-3.5 w-3.5" />
                2D
              </button>
              <button
                type="button"
                onClick={() => setIsMap3D(true)}
                aria-pressed={isMap3D}
                className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 font-semibold transition-colors ${
                  isMap3D
                    ? 'bg-orange-600 text-white'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                3D
              </button>
            </div>
          </div>
        </section>

        {/* Five KPI Cards */}
        <KpiStrip
          kpis={kpis}
          activeMetric={metric}
          onSelectMetric={setMetric}
        />

        {/* Main Geographical Visualization + Animated Monthly Timeline */}
        <USChoroplethMap
          stateAggregations={stateAggregations}
          globalMonthlyMax={globalMonthlyMax}
          metric={metric}
          selectedState={selectedState}
          onSelectState={setSelectedState}
          is3D={isMap3D}
          onToggle3D={setIsMap3D}
          activeMonth={activeMonth}
          onChangeActiveMonth={handleChangeActiveMonth}
          isPlaying={isPlaying}
          onTogglePlay={handleTogglePlay}
          onResetTimeline={handleResetTimeline}
          resetSignal={resetSignal}
        />

        {/* Daily Contribution Heatmap -> 3D Skyline (Three.js) */}
        <CalendarSkyline
          dailyData={dailyContributions}
          metric={metric}
          selectedState={selectedState}
        />

        {/* Supporting Charts: Monthly Trend & Top 10 Performing States */}
        <SupportingCharts
          monthlyData={monthlyTrend}
          stateAggregations={stateAggregations}
          metric={metric}
          selectedState={selectedState}
          activeMonth={activeMonth}
          onSelectState={setSelectedState}
          onSelectMonth={handleChangeActiveMonth}
        />
      </main>
    </div>
  );
}
