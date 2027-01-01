import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  PackagePlus,
  Search,
  Trophy,
} from 'lucide-react';
import type { AppState, MachineProfitabilityItem } from '../types';
import {
  computeAllTimeCashflow,
  computeMonthSummary,
  computeMachineProfitability,
  computeReplenishmentAlerts,
  exportMonthlyCSV,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getTodayStr,
  MACHINE_TYPE_SHORT,
} from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';
import { MonthlyTrendChart, type MonthlyTrendDatum } from './MonthlyTrendChart';

interface AnalyticsViewProps {
  state: AppState;
  yearMonth: string;
  onChangeMonth: (nextYearMonth: string) => void;
  onQuickReplenishSlot: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    productName: string,
    quantity: number,
    unitPrice: number
  ) => void;
}

type PeriodScope = 'all' | 'compare' | 'month';
type SortKey = 'profit' | 'revenue' | 'margin' | 'lowCostRatio' | 'id';

interface MonthlyComparisonRow extends MonthlyTrendDatum {
  costRatioPct: number;
  marginPct: number;
  topMachine: MachineProfitabilityItem | null;
}

function getPrevYearMonth(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const dt = new Date(y, m - 2, 1);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
}

function formatYearMonthLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${y}년 ${m}월`;
}

function formatYearMonthShort(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  return `${y}.${String(m).padStart(2, '0')}`;
}

function enumerateMonthRange(startYm: string, endYm: string): string[] {
  const [sy, sm] = startYm.split('-').map(Number);
  const [ey, em] = endYm.split('-').map(Number);
  const result: string[] = [];
  let y = sy;
  let m = sm;
  let safety = 0;
  while ((y < ey || (y === ey && m <= em)) && safety < 240) {
    result.push(`${y}-${String(m).padStart(2, '0')}`);
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
    safety += 1;
  }
  return result;
}

interface MomDelta {
  text: string;
  tone: 'positive' | 'negative' | 'neutral';
}

function computeMomDelta(
  currentVal: number,
  prevVal: number,
  mode: 'higher-is-better' | 'lower-is-better'
): MomDelta {
  const diff = currentVal - prevVal;
  if (diff === 0) {
    return { text: '전월 대비 0.0%', tone: 'neutral' };
  }
  if (prevVal === 0) {
    const sign = diff > 0 ? '+' : '-';
    const isGood = mode === 'higher-is-better' ? diff > 0 : diff < 0;
    return {
      text: `전월 대비 ${sign}${formatKRW(Math.abs(diff))}`,
      tone: isGood ? 'positive' : 'negative',
    };
  }
  if (mode === 'higher-is-better' && prevVal < 0 && currentVal >= 0) {
    return {
      text: `전월 대비 흑자 전환 (+${formatKRW(diff)})`,
      tone: 'positive',
    };
  }
  if (mode === 'higher-is-better' && prevVal >= 0 && currentVal < 0) {
    return {
      text: `전월 대비 적자 전환 (${formatKRW(diff)})`,
      tone: 'negative',
    };
  }
  const pct = (diff / Math.abs(prevVal)) * 100;
  const sign = pct > 0 ? '+' : '';
  const isGood = mode === 'higher-is-better' ? diff > 0 : diff < 0;
  return {
    text: `전월 대비 ${sign}${pct.toFixed(1)}%`,
    tone: isGood ? 'positive' : 'negative',
  };
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  state,
  yearMonth,
  onChangeMonth,
  onQuickReplenishSlot,
}) => {
  const [periodScope, setPeriodScope] = useState<PeriodScope>('all');
  const [sortBy, setSortBy] = useState<SortKey>('profit');
  const [showInactive, setShowInactive] = useState<boolean>(false);
  const [machineQuery, setMachineQuery] = useState<string>('');
  const todayStr = getTodayStr();
  const todayYearMonth = todayStr.slice(0, 7);

  const [year, month] = yearMonth.split('-').map(Number);

  // Collect all months that actually contain ledger or non-opening purchase data
  const dataMonthsAsc = useMemo(() => {
    const monthSet = new Set<string>();
    for (const [dateStr, rec] of Object.entries(state.dailyRecords || {})) {
      if (!rec || dateStr.length < 7) continue;
      const hasRev = Object.values(rec.machineRevenues || {}).some((v) => (Number(v) || 0) !== 0);
      const hasLogs = (rec.supplyLogs || []).some((l) => (Number(l.quantity) || 0) > 0);
      if (hasRev || hasLogs) {
        monthSet.add(dateStr.slice(0, 7));
      }
    }
    for (const p of state.purchases || []) {
      if (!p.date || p.date.length < 7) continue;
      if (p.isOpeningStock === true) continue;
      monthSet.add(p.date.slice(0, 7));
    }
    return Array.from(monthSet).sort((a, b) => a.localeCompare(b));
  }, [state.dailyRecords, state.purchases]);

  // Continuous navigable range: oldest data month ~ max(todayYearMonth, newest data month)
  const navigableMonths = useMemo(() => {
    const oldest = dataMonthsAsc[0] ?? todayYearMonth;
    const newestCandidate = dataMonthsAsc[dataMonthsAsc.length - 1] ?? todayYearMonth;
    const maxYm = newestCandidate > todayYearMonth ? newestCandidate : todayYearMonth;
    const minYm = oldest < todayYearMonth ? oldest : todayYearMonth;
    const range = enumerateMonthRange(minYm, maxYm);
    if (!range.includes(yearMonth)) {
      return [...range, yearMonth].sort((a, b) => a.localeCompare(b));
    }
    return range;
  }, [dataMonthsAsc, todayYearMonth, yearMonth]);

  const currentNavIndex = navigableMonths.indexOf(yearMonth);
  const canShiftPrev = currentNavIndex > 0;
  const canShiftNext = currentNavIndex >= 0 && currentNavIndex < navigableMonths.length - 1;

  const shiftMonth = (delta: number) => {
    if (currentNavIndex >= 0) {
      const targetIdx = currentNavIndex + delta;
      if (targetIdx >= 0 && targetIdx < navigableMonths.length) {
        onChangeMonth(navigableMonths[targetIdx]);
      }
      return;
    }
    const dt = new Date(year, month - 1 + delta, 1);
    onChangeMonth(`${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`);
  };

  const handleOpenMonthDetail = (targetYm: string) => {
    onChangeMonth(targetYm);
    setPeriodScope('month');
  };

  // Compute profitability ranking (either cumulative total or selected month)
  const profitabilityAll = useMemo(
    () => computeMachineProfitability(state, periodScope === 'month' ? yearMonth : undefined),
    [state, periodScope, yearMonth]
  );

  // Previous month profitability & summary for MoM deltas in `월별 상세`
  const prevYearMonth = useMemo(() => getPrevYearMonth(yearMonth), [yearMonth]);
  const prevMonthDeltas = useMemo(() => {
    if (periodScope !== 'month') return null;
    const prevProfitList = computeMachineProfitability(state, prevYearMonth).filter((m) =>
      showInactive ? true : m.active
    );
    let prevRev = 0;
    let prevCost = 0;
    for (const m of prevProfitList) {
      prevRev += m.totalRevenue;
      prevCost += m.totalSupplyCost;
    }
    const prevSummary = computeMonthSummary(prevYearMonth, state);
    const hasPrevData =
      prevRev > 0 || prevCost > 0 || prevSummary.totalRevenue > 0 || prevSummary.totalPurchase > 0;
    if (!hasPrevData) return null;
    return {
      prevRevenue: prevRev,
      prevSupplyCost: prevCost,
      prevNetProfit: prevRev - prevCost,
    };
  }, [state, periodScope, prevYearMonth, showInactive]);

  const replenishmentAlerts = useMemo(
    () => computeReplenishmentAlerts(state),
    [state]
  );

  const cashflowSummary = useMemo(() => {
    if (periodScope !== 'month') {
      return computeAllTimeCashflow(state);
    }
    const ms = computeMonthSummary(yearMonth, state);
    return {
      totalRevenue: ms.totalRevenue,
      totalReplenishCost: ms.totalSupply,
      totalInitialAmount: ms.totalInitial,
      totalOperatingProfit: ms.totalProfit,
      totalPurchase: ms.totalPurchase,
      cashflowProfit: ms.cashflowProfit,
    };
  }, [state, periodScope, yearMonth]);

  // Scoped active/inactive filtered list (before search query) for aggregate KPIs & leaderboard
  const scopedMachines = useMemo(() => {
    const base = profitabilityAll.filter((m) => (showInactive ? true : m.active));
    return base.map((item, idx) => ({ ...item, rank: idx + 1 }));
  }, [profitabilityAll, showInactive]);

  const dashboardSummary = useMemo(() => {
    let totalRevenue = 0;
    let totalSupplyCost = 0;
    let totalSupplyQty = 0;
    let profitableCount = 0;

    for (const m of scopedMachines) {
      totalRevenue += m.totalRevenue;
      totalSupplyCost += m.totalSupplyCost;
      totalSupplyQty += m.totalSupplyQty;
      if (m.netProfit > 0) profitableCount += 1;
    }

    const totalNetProfit = totalRevenue - totalSupplyCost;
    const avgCostRatioPct = totalRevenue > 0 ? (totalSupplyCost / totalRevenue) * 100 : 0;
    const avgMarginPct = totalRevenue > 0 ? (totalNetProfit / totalRevenue) * 100 : 0;
    const topMachine = scopedMachines[0] ?? null;

    return {
      totalRevenue,
      totalSupplyCost,
      totalSupplyQty,
      totalNetProfit,
      avgCostRatioPct,
      avgMarginPct,
      profitableCount,
      topMachine,
    };
  }, [scopedMachines]);

  // Monthly comparison rows (for `월별 추이(비교)`)
  const monthlyComparisonAsc = useMemo<MonthlyComparisonRow[]>(() => {
    if (periodScope !== 'compare') return [];
    return dataMonthsAsc.map((ym) => {
      const ms = computeMonthSummary(ym, state);
      const ranked = computeMachineProfitability(state, ym).filter((m) =>
        showInactive ? true : m.active
      );
      const topCandidate = ranked[0] ?? null;
      const topMachine =
        topCandidate && (topCandidate.totalRevenue > 0 || topCandidate.totalSupplyCost > 0)
          ? topCandidate
          : null;
      const costRatioPct = ms.totalRevenue > 0 ? (ms.totalSupply / ms.totalRevenue) * 100 : 0;
      const marginPct = ms.totalRevenue > 0 ? (ms.totalProfit / ms.totalRevenue) * 100 : 0;

      return {
        yearMonth: ym,
        label: formatYearMonthShort(ym),
        fullLabel: formatYearMonthLabel(ym),
        activeDays: ms.activeDays,
        totalRevenue: ms.totalRevenue,
        totalSupply: ms.totalSupply,
        totalProfit: ms.totalProfit,
        totalPurchase: ms.totalPurchase,
        cashflowProfit: ms.cashflowProfit,
        costRatioPct,
        marginPct,
        topMachine,
      };
    });
  }, [periodScope, dataMonthsAsc, state, showInactive]);

  const monthlyComparisonDesc = useMemo(
    () => [...monthlyComparisonAsc].reverse(),
    [monthlyComparisonAsc]
  );

  const comparisonTotalRow = useMemo(() => {
    const cf = computeAllTimeCashflow(state);
    const activeDays = monthlyComparisonAsc.reduce((sum, r) => sum + r.activeDays, 0);
    const costRatioPct =
      cf.totalRevenue > 0 ? (cf.totalReplenishCost / cf.totalRevenue) * 100 : 0;
    const marginPct =
      cf.totalRevenue > 0 ? (cf.totalOperatingProfit / cf.totalRevenue) * 100 : 0;
    const topMachine =
      dashboardSummary.topMachine &&
      (dashboardSummary.topMachine.totalRevenue > 0 ||
        dashboardSummary.topMachine.totalSupplyCost > 0)
        ? dashboardSummary.topMachine
        : null;
    return {
      activeDays,
      totalRevenue: cf.totalRevenue,
      totalSupply: cf.totalReplenishCost,
      totalProfit: cf.totalOperatingProfit,
      totalPurchase: cf.totalPurchase,
      cashflowProfit: cf.cashflowProfit,
      costRatioPct,
      marginPct,
      topMachine,
    };
  }, [state, monthlyComparisonAsc, dashboardSummary.topMachine]);

  const topFiveLeaderboard = useMemo(() => {
    const withData = scopedMachines.filter(
      (m) => m.totalRevenue > 0 || m.totalSupplyCost > 0
    );
    return (withData.length > 0 ? withData : scopedMachines).slice(0, 5);
  }, [scopedMachines]);

  const maxBarScale = useMemo(() => {
    return Math.max(
      1,
      ...scopedMachines.map((m) => Math.max(m.totalRevenue, m.totalSupplyCost))
    );
  }, [scopedMachines]);

  const filteredSorted = useMemo(() => {
    const q = machineQuery.trim().toLowerCase();
    const searched = scopedMachines.filter((m) => {
      if (!q) return true;
      const label = formatMachineLabel({ id: m.machineId, name: m.name }).toLowerCase();
      return (
        label.includes(q) ||
        String(m.machineId).includes(q) ||
        m.name.toLowerCase().includes(q)
      );
    });

    return [...searched].sort((a, b) => {
      if (sortBy === 'profit') return b.netProfit - a.netProfit || a.machineId - b.machineId;
      if (sortBy === 'revenue') return b.totalRevenue - a.totalRevenue || a.machineId - b.machineId;
      if (sortBy === 'margin') return b.profitMarginPct - a.profitMarginPct || b.netProfit - a.netProfit;
      if (sortBy === 'lowCostRatio') {
        const aScore = a.totalRevenue > 0 ? a.costRatioPct : Number.POSITIVE_INFINITY;
        const bScore = b.totalRevenue > 0 ? b.costRatioPct : Number.POSITIVE_INFINITY;
        return aScore - bScore || b.netProfit - a.netProfit;
      }
      return a.machineId - b.machineId;
    });
  }, [scopedMachines, machineQuery, sortBy]);

  const periodLabel = periodScope === 'month' ? `${year}년 ${month}월` : '전체 누적';

  const revenueDelta = prevMonthDeltas
    ? computeMomDelta(dashboardSummary.totalRevenue, prevMonthDeltas.prevRevenue, 'higher-is-better')
    : null;
  const costDelta = prevMonthDeltas
    ? computeMomDelta(dashboardSummary.totalSupplyCost, prevMonthDeltas.prevSupplyCost, 'lower-is-better')
    : null;
  const profitDelta = prevMonthDeltas
    ? computeMomDelta(dashboardSummary.totalNetProfit, prevMonthDeltas.prevNetProfit, 'higher-is-better')
    : null;

  const deltaToneClass = (tone: MomDelta['tone']) =>
    tone === 'positive'
      ? 'text-emerald-700'
      : tone === 'negative'
        ? 'text-rose-700'
        : 'text-slate-500';

  return (
    <div className="space-y-6">
      {/* Page Header & Period Scope Controls */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            기계별 총 매출 · 사입 원가 비교 · 월별 추이 · 수익성 순위 · 보충 일정
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900">
              수익성 분석 대시보드
            </h1>

            <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              <button
                type="button"
                onClick={() => setPeriodScope('all')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  periodScope === 'all'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                전체 누적
              </button>
              <button
                type="button"
                onClick={() => setPeriodScope('compare')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  periodScope === 'compare'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                월별 추이(비교)
              </button>
              <button
                type="button"
                onClick={() => setPeriodScope('month')}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  periodScope === 'month'
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                월별 상세
              </button>
            </div>

            {periodScope === 'month' && (
              <div className="inline-flex items-center border border-slate-200 bg-white rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => shiftMonth(-1)}
                  disabled={!canShiftPrev}
                  aria-label="이전 달"
                  className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <select
                  value={yearMonth}
                  onChange={(e) => onChangeMonth(e.target.value)}
                  aria-label="조회 연·월 선택"
                  className="px-1.5 py-1 text-xs font-semibold text-slate-800 font-mono-num bg-transparent focus:outline-none focus:ring-2 focus:ring-blue-600 rounded cursor-pointer"
                >
                  {navigableMonths.map((ym) => (
                    <option key={ym} value={ym}>
                      {formatYearMonthLabel(ym)}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => shiftMonth(1)}
                  disabled={!canShiftNext}
                  aria-label="다음 달"
                  className="p-1.5 text-slate-600 hover:bg-slate-100 rounded-md cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => exportMonthlyCSV(yearMonth, state)}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 self-start lg:self-auto cursor-pointer"
        >
          <Download className="w-3.5 h-3.5" />
          <span>{year}년 {month}월 장부 CSV 저장</span>
        </button>
      </div>

      {/* NEW VIEW: 월별 추이(비교) */}
      {periodScope === 'compare' ? (
        <div className="space-y-6">
          {/* 4-Column Cumulative Trend Summary */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">전체 누적 총 매출</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-num">
                {formatKRW(comparisonTotalRow.totalRevenue)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 font-mono-num">
                집계 기간 {monthlyComparisonAsc.length}개월 · 가동 {comparisonTotalRow.activeDays}일
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">전체 누적 추가 보충 원가</p>
              <p className="mt-2 text-2xl font-bold text-amber-700 font-mono-num">
                {formatKRW(comparisonTotalRow.totalSupply)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 font-mono-num">
                매출 대비 원가율 {comparisonTotalRow.costRatioPct.toFixed(1)}%
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">전체 누적 총 순수익</p>
              <p
                className={`mt-2 text-2xl font-bold font-mono-num ${
                  comparisonTotalRow.totalProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatKRW(comparisonTotalRow.totalProfit)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 font-mono-num">
                평균 순수익률 {comparisonTotalRow.marginPct.toFixed(1)}%
              </p>
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 text-white">
              <p className="text-xs text-slate-400">전체 누적 현금흐름 손익</p>
              <p
                className={`mt-2 text-2xl font-bold font-mono-num ${
                  comparisonTotalRow.cashflowProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {formatKRW(comparisonTotalRow.cashflowProfit)}
              </p>
              <p className="mt-1.5 text-xs text-slate-400 font-mono-num">
                실지출 사입액 {formatKRW(comparisonTotalRow.totalPurchase)}
              </p>
            </div>
          </div>

          {/* Interactive Monthly Combo Chart */}
          <MonthlyTrendChart
            rows={monthlyComparisonAsc}
            activeYearMonth={yearMonth}
            onSelectMonth={handleOpenMonthDetail}
          />

          {/* Monthly Performance Comparison Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  월별 실적 비교표 ({monthlyComparisonDesc.length}개월)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  최신 월 순으로 표시됩니다. 총 사입액(실지출)은 기초 재고를 제외한 금액이며, 행을 클릭하면 월별 상세로 이동합니다.
                </p>
              </div>
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600"
                />
                <span>미사용 기계 포함</span>
              </label>
            </div>

            {monthlyComparisonDesc.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                집계된 월별 실적 데이터가 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4 text-left font-medium whitespace-nowrap">연·월</th>
                      <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">가동 일수</th>
                      <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">총 매출</th>
                      <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">추가 보충 원가 (원가율)</th>
                      <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">총 순수익 (수익률)</th>
                      <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">총 사입액 (실지출)</th>
                      <th className="py-2.5 px-3 text-right font-medium whitespace-nowrap">현금흐름 손익</th>
                      <th className="py-2.5 px-4 text-left font-medium whitespace-nowrap">1위 기계</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthlyComparisonDesc.map((row) => (
                      <tr
                        key={row.yearMonth}
                        onClick={() => handleOpenMonthDetail(row.yearMonth)}
                        className="hover:bg-slate-50 transition-colors cursor-pointer group"
                      >
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap font-mono-num">
                          <span className="inline-flex items-center gap-1.5">
                            <span>{row.fullLabel}</span>
                            <ChevronRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-600 transition-colors" />
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num text-slate-600 whitespace-nowrap">
                          {formatNumber(row.activeDays)}일
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num font-semibold text-slate-900 whitespace-nowrap">
                          {formatKRW(row.totalRevenue)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num text-amber-700 whitespace-nowrap">
                          {formatKRW(row.totalSupply)}
                          <span className="ml-1 text-[11px] text-slate-500">
                            ({row.totalRevenue > 0 ? `${row.costRatioPct.toFixed(1)}%` : '-'})
                          </span>
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono-num font-semibold whitespace-nowrap ${
                            row.totalProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatKRW(row.totalProfit)}
                          <span className="ml-1 text-[11px] font-medium text-slate-500">
                            ({row.totalRevenue > 0 ? `${row.marginPct.toFixed(1)}%` : '-'})
                          </span>
                        </td>
                        <td className="py-3 px-3 text-right font-mono-num text-amber-700 whitespace-nowrap">
                          {formatKRW(row.totalPurchase)}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono-num font-semibold whitespace-nowrap ${
                            row.cashflowProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          {formatKRW(row.cashflowProfit)}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          {row.topMachine ? (
                            <div className="flex items-center gap-2">
                              <span className="font-semibold text-slate-900">
                                {formatMachineLabel({
                                  id: row.topMachine.machineId,
                                  name: row.topMachine.name,
                                })}
                              </span>
                              <span className="text-[11px] font-mono-num text-emerald-700">
                                {formatKRW(row.topMachine.netProfit)}
                              </span>
                            </div>
                          ) : (
                            <span className="text-slate-400">-</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t-2 border-slate-300 font-semibold">
                    <tr>
                      <td className="py-3 px-4 text-slate-900 whitespace-nowrap">
                        전체 누적 합계
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num text-slate-700 whitespace-nowrap">
                        {formatNumber(comparisonTotalRow.activeDays)}일
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num text-slate-900 whitespace-nowrap">
                        {formatKRW(comparisonTotalRow.totalRevenue)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num text-amber-700 whitespace-nowrap">
                        {formatKRW(comparisonTotalRow.totalSupply)}
                        <span className="ml-1 text-[11px] font-medium text-slate-500">
                          (
                          {comparisonTotalRow.totalRevenue > 0
                            ? `${comparisonTotalRow.costRatioPct.toFixed(1)}%`
                            : '-'}
                          )
                        </span>
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono-num whitespace-nowrap ${
                          comparisonTotalRow.totalProfit >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {formatKRW(comparisonTotalRow.totalProfit)}
                        <span className="ml-1 text-[11px] font-medium text-slate-500">
                          (
                          {comparisonTotalRow.totalRevenue > 0
                            ? `${comparisonTotalRow.marginPct.toFixed(1)}%`
                            : '-'}
                          )
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono-num text-amber-700 whitespace-nowrap">
                        {formatKRW(comparisonTotalRow.totalPurchase)}
                      </td>
                      <td
                        className={`py-3 px-3 text-right font-mono-num whitespace-nowrap ${
                          comparisonTotalRow.cashflowProfit >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                        }`}
                      >
                        {formatKRW(comparisonTotalRow.cashflowProfit)}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        {comparisonTotalRow.topMachine ? (
                          <div className="flex items-center gap-2">
                            <span className="text-slate-900">
                              {formatMachineLabel({
                                id: comparisonTotalRow.topMachine.machineId,
                                name: comparisonTotalRow.topMachine.name,
                              })}
                            </span>
                            <span className="text-[11px] font-mono-num text-emerald-700">
                              {formatKRW(comparisonTotalRow.topMachine.netProfit)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">-</span>
                        )}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        </div>
      ) : (
        <>
          {/* 4-Column Profitability Summary KPI Strip */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">{periodLabel} 총 매출</p>
              <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-num">
                {formatKRW(dashboardSummary.totalRevenue)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 font-mono-num">
                분석 대상 {scopedMachines.length}대 · 흑자 기계 {dashboardSummary.profitableCount}대
              </p>
              {revenueDelta && (
                <p
                  className={`mt-1 text-[11px] font-medium font-mono-num ${deltaToneClass(
                    revenueDelta.tone
                  )}`}
                >
                  {revenueDelta.text}
                </p>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">{periodLabel} 추가 보충 원가</p>
              <p className="mt-2 text-2xl font-bold text-amber-700 font-mono-num">
                {formatKRW(dashboardSummary.totalSupplyCost)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 font-mono-num">
                매출 대비 원가율 {dashboardSummary.avgCostRatioPct.toFixed(1)}% · 보충{' '}
                {formatNumber(dashboardSummary.totalSupplyQty)}개
              </p>
              {costDelta && (
                <p
                  className={`mt-1 text-[11px] font-medium font-mono-num ${deltaToneClass(
                    costDelta.tone
                  )}`}
                >
                  {costDelta.text}
                </p>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <p className="text-xs font-medium text-slate-500">{periodLabel} 총 순수익</p>
              <p
                className={`mt-2 text-2xl font-bold font-mono-num ${
                  dashboardSummary.totalNetProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {formatKRW(dashboardSummary.totalNetProfit)}
              </p>
              <p className="mt-1.5 text-xs text-slate-500 font-mono-num">
                평균 순수익률 {dashboardSummary.avgMarginPct.toFixed(1)}% · 저재고{' '}
                {replenishmentAlerts.length}곳
              </p>
              {profitDelta && (
                <p
                  className={`mt-1 text-[11px] font-medium font-mono-num ${deltaToneClass(
                    profitDelta.tone
                  )}`}
                >
                  {profitDelta.text}
                </p>
              )}
            </div>

            <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 text-white">
              <div className="flex items-center justify-between text-xs text-slate-400">
                <span>수익성 1위 기계</span>
                <Trophy className="w-4 h-4 text-amber-400" />
              </div>
              {dashboardSummary.topMachine &&
              (dashboardSummary.topMachine.totalRevenue > 0 ||
                dashboardSummary.topMachine.totalSupplyCost > 0) ? (
                <>
                  <p className="mt-2 text-xl font-bold text-white truncate">
                    {formatMachineLabel({
                      id: dashboardSummary.topMachine.machineId,
                      name: dashboardSummary.topMachine.name,
                    })}
                  </p>
                  <p className="mt-1.5 text-xs font-mono-num text-emerald-400 font-semibold">
                    순수익 {formatKRW(dashboardSummary.topMachine.netProfit)} · 원가율{' '}
                    {dashboardSummary.topMachine.costRatioPct.toFixed(1)}%
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-slate-400">집계된 매출/원가 데이터 없음</p>
              )}
            </div>
          </div>

          {/* Cashflow Summary Strip (Total Purchases vs Total Revenue) */}
          <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
            <span className="font-semibold text-slate-700">
              {periodLabel} 현금흐름 손익 (총 사입액 대비 총 매출액 기준)
            </span>
            <div className="flex flex-wrap items-center gap-5 font-mono-num">
              <span className="text-slate-600">
                총 매출액{' '}
                <strong className="text-slate-900">{formatKRW(cashflowSummary.totalRevenue)}</strong>
              </span>
              <span className="text-slate-600">
                총 사입액{' '}
                <strong className="text-rose-700">{formatKRW(cashflowSummary.totalPurchase)}</strong>
              </span>
              <span className="text-slate-600">
                현금흐름 손익{' '}
                <strong
                  className={
                    cashflowSummary.cashflowProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                  }
                >
                  {formatKRW(cashflowSummary.cashflowProfit)}
                </strong>
              </span>
            </div>
          </div>

          {/* Top 5 Machine Profitability Leaderboard (Revenue vs Cost Visual Comparison) */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  기계별 수익성 TOP 5 순위 ({periodLabel})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  각 기계의 총 매출 대비 추가 보충 원가와 순수익 비중을 비교합니다.
                </p>
              </div>

              <div className="flex items-center gap-4 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
                  사입 원가
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
                  순수익
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-xs bg-rose-600 inline-block" />
                  원가 초과(적자)
                </span>
              </div>
            </div>

            {topFiveLeaderboard.length === 0 ||
            topFiveLeaderboard.every((m) => m.totalRevenue === 0 && m.totalSupplyCost === 0) ? (
              <div className="p-8 text-center text-xs text-slate-500">
                선택된 기간에 매출 또는 공급 원가 기록이 없습니다. 일별 장부나 기계관리에서 매출·공급을 입력하면 수익성 순위가 자동 산출됩니다.
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {topFiveLeaderboard.map((m) => {
                  const totalScaleWidth = Math.min(
                    100,
                    Math.round((Math.max(m.totalRevenue, m.totalSupplyCost) / maxBarScale) * 100)
                  );
                  const costShareOfBar =
                    m.totalRevenue > 0
                      ? Math.min(
                          100,
                          Math.round(
                            (m.totalSupplyCost / Math.max(m.totalRevenue, m.totalSupplyCost)) * 100
                          )
                        )
                      : m.totalSupplyCost > 0
                        ? 100
                        : 0;
                  const profitShareOfBar = m.netProfit > 0 ? Math.max(0, 100 - costShareOfBar) : 0;

                  return (
                    <div
                      key={m.machineId}
                      className="px-5 py-4 grid grid-cols-1 lg:grid-cols-12 gap-4 items-center hover:bg-slate-50/70 transition-colors"
                    >
                      {/* Rank & Machine Name */}
                      <div className="lg:col-span-3 flex items-center gap-3 min-w-0">
                        <span
                          className={`w-7 h-7 rounded-lg inline-flex items-center justify-center text-xs font-bold font-mono-num shrink-0 ${
                            m.rank === 1
                              ? 'bg-slate-900 text-amber-400'
                              : m.rank <= 3
                                ? 'bg-slate-800 text-white'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {String(m.rank).padStart(2, '0')}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">
                            {formatMachineLabel({ id: m.machineId, name: m.name })}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {MACHINE_TYPE_SHORT[m.type]} · {m.active ? '사용' : '미사용'} · 가동{' '}
                            {m.activeDaysCount}일
                          </p>
                        </div>
                      </div>

                      {/* Revenue vs Cost Stacked Comparison Bar */}
                      <div className="lg:col-span-5">
                        <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1.5 font-mono-num">
                          <span>총 매출 {formatKRW(m.totalRevenue)}</span>
                          <span>
                            원가율 {m.totalRevenue > 0 ? `${m.costRatioPct.toFixed(1)}%` : '-'}
                          </span>
                        </div>
                        <div className="w-full h-3 bg-slate-100 rounded-md overflow-hidden">
                          <div
                            className="h-full flex overflow-hidden rounded-md"
                            style={{
                              width: `${Math.max(
                                totalScaleWidth,
                                m.totalRevenue > 0 || m.totalSupplyCost > 0 ? 3 : 0
                              )}%`,
                            }}
                          >
                            {m.netProfit >= 0 ? (
                              <>
                                <div
                                  className="h-full bg-amber-500"
                                  style={{ width: `${costShareOfBar}%` }}
                                  title={`사입 원가 ${formatKRW(m.totalSupplyCost)}`}
                                />
                                <div
                                  className="h-full bg-emerald-600"
                                  style={{ width: `${profitShareOfBar}%` }}
                                  title={`순수익 ${formatKRW(m.netProfit)}`}
                                />
                              </>
                            ) : (
                              <div
                                className="h-full bg-rose-600 w-full"
                                title={`원가 초과 적자 ${formatKRW(m.netProfit)}`}
                              />
                            )}
                          </div>
                        </div>
                      </div>

                      {/* Tabular Metrics */}
                      <div className="lg:col-span-4 grid grid-cols-3 gap-2 text-right font-mono-num">
                        <div>
                          <p className="text-[11px] text-slate-400">사입 원가</p>
                          <p className="text-xs font-semibold text-amber-700">
                            {formatKRW(m.totalSupplyCost)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">순수익</p>
                          <p
                            className={`text-xs font-bold ${
                              m.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatKRW(m.netProfit)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[11px] text-slate-400">수익률</p>
                          <p className="text-xs font-bold text-slate-900">
                            {m.totalRevenue > 0 ? `${m.profitMarginPct.toFixed(1)}%` : '-'}
                          </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Full Machine Profitability Ranking Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  전체 기계 수익성 순위표 ({filteredSorted.length}대)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {periodLabel} 기준 총 매출, 사입 원가(공급 원가), 원가율, 순수익 및 기계 잔여 재고금액을 비교합니다.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="relative w-44">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
                  <ImeTextInput
                    value={machineQuery}
                    onChangeValue={setMachineQuery}
                    placeholder="기계 번호·이름 검색..."
                    ariaLabel="기계 검색"
                    className="w-full pl-8 pr-3 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer whitespace-nowrap">
                  <input
                    type="checkbox"
                    checked={showInactive}
                    onChange={(e) => setShowInactive(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>미사용 기계 포함</span>
                </label>

                <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                  {(
                    [
                      { id: 'profit', label: '순수익순' },
                      { id: 'margin', label: '수익률순' },
                      { id: 'lowCostRatio', label: '저원가율순' },
                      { id: 'revenue', label: '매출순' },
                      { id: 'id', label: '번호순' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSortBy(opt.id)}
                      className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        sortBy === opt.id
                          ? 'bg-white text-slate-900 shadow-xs font-semibold'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredSorted.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <p className="text-xs text-slate-500">
                  검색 조건에 맞는 기계가 없습니다.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setMachineQuery('');
                    setShowInactive(true);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-blue-600 bg-blue-50 hover:bg-blue-100 rounded-md cursor-pointer"
                >
                  검색 필터 초기화
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4 text-center font-medium w-14">순위</th>
                      <th className="py-2.5 px-3 text-left font-medium">기계</th>
                      <th className="py-2.5 px-3 text-left font-medium">유형 · 상태</th>
                      <th className="py-2.5 px-3 text-right font-medium">총 매출</th>
                      <th className="py-2.5 px-3 text-right font-medium">사입 원가</th>
                      <th className="py-2.5 px-3 text-right font-medium">원가율</th>
                      <th className="py-2.5 px-3 text-right font-medium">순수익</th>
                      <th className="py-2.5 px-3 text-left font-medium w-32">원가/수익 비중</th>
                      <th className="py-2.5 px-3 text-right font-medium">수익률</th>
                      <th className="py-2.5 px-4 text-right font-medium">기계 내 재고금액</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSorted.map((m) => {
                      const hasRev = m.totalRevenue > 0;
                      const barScale = Math.min(
                        100,
                        Math.round(
                          (Math.max(m.totalRevenue, m.totalSupplyCost) / maxBarScale) * 100
                        )
                      );
                      const costShare = hasRev
                        ? Math.min(
                            100,
                            Math.round(
                              (m.totalSupplyCost /
                                Math.max(m.totalRevenue, m.totalSupplyCost)) *
                                100
                            )
                          )
                        : 100;

                      return (
                        <tr key={m.machineId} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-4 text-center font-mono-num font-bold text-slate-700">
                            {m.rank}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900">
                            {formatMachineLabel({ id: m.machineId, name: m.name })}
                          </td>
                          <td className="py-2.5 px-3 text-slate-500 whitespace-nowrap">
                            {MACHINE_TYPE_SHORT[m.type]} · {m.active ? '사용' : '미사용'}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num text-slate-900">
                            {formatKRW(m.totalRevenue)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num text-amber-700">
                            {formatKRW(m.totalSupplyCost)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num text-slate-600">
                            {hasRev ? `${m.costRatioPct.toFixed(1)}%` : '-'}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono-num font-semibold ${
                              m.netProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                            }`}
                          >
                            {formatKRW(m.netProfit)}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full flex rounded-full overflow-hidden"
                                style={{ width: `${barScale}%` }}
                              >
                                {m.netProfit >= 0 ? (
                                  <>
                                    <div
                                      className="h-full bg-amber-500"
                                      style={{ width: `${costShare}%` }}
                                    />
                                    <div
                                      className="h-full bg-emerald-600"
                                      style={{ width: `${100 - costShare}%` }}
                                    />
                                  </>
                                ) : (
                                  <div className="h-full bg-rose-600 w-full" />
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono-num font-medium text-slate-800">
                            {hasRev ? `${m.profitMarginPct.toFixed(1)}%` : '-'}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono-num text-slate-700">
                            {formatKRW(m.currentStockAmount)}
                            <span className="block text-[11px] text-slate-400">
                              {formatNumber(m.currentStockQty)}개
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Replenishment Schedule Table */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  보충 일정 및 저재고 알림 ({replenishmentAlerts.length}건)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  각 기계 슬롯의 적정 재고 수량보다 부족한 제품을 확인하고 원클릭으로 오늘({todayStr}) 보충 처리합니다.
                </p>
              </div>
            </div>

            {replenishmentAlerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                모든 활성 기계의 제품 재고가 적정 수준 이상으로 유지되고 있습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2.5 px-4 text-left font-medium">기계 / 칸</th>
                      <th className="py-2.5 px-3 text-left font-medium">제품명</th>
                      <th className="py-2.5 px-3 text-right font-medium">현재 / 적정</th>
                      <th className="py-2.5 px-3 text-right font-medium">필요 보충</th>
                      <th className="py-2.5 px-3 text-right font-medium">공용 창고 재고</th>
                      <th className="py-2.5 px-4 text-right font-medium">원클릭 보충</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {replenishmentAlerts.map((alert) => (
                      <tr key={`${alert.machineId}-${alert.slotIndex}`} className="hover:bg-slate-50/70">
                        <td className="py-2.5 px-4 font-medium text-slate-900">
                          {formatMachineLabel({ id: alert.machineId, name: alert.machineName })} ·{' '}
                          {alert.slotIndex}칸
                        </td>
                        <td className="py-2.5 px-3 font-medium text-slate-800">
                          {alert.productName}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num">
                          <span className="text-amber-700 font-semibold">{alert.currentQty}</span>
                          <span className="text-slate-400"> / {alert.parLevel}개</span>
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num font-semibold text-rose-700">
                          +{alert.deficit}개
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono-num text-slate-700">
                          {formatNumber(alert.warehouseAvailable)}개
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            type="button"
                            onClick={() =>
                              onQuickReplenishSlot(
                                todayStr,
                                alert.machineId,
                                alert.slotIndex,
                                alert.productName,
                                alert.deficit,
                                alert.unitPrice
                              )
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-blue-600 hover:bg-blue-50 border border-blue-200 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <PackagePlus className="w-3.5 h-3.5" />
                            <span>+{alert.deficit}개 오늘 보충</span>
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
