import React from 'react';
import { ChevronLeft, ChevronRight, Download, Calendar } from 'lucide-react';
import type { AppState } from '../types';
import {
  computeAllTimeCashflow,
  computeMonthSummary,
  exportMonthlyCSV,
  formatCompactKRW,
  formatKRW,
  getTodayStr,
} from '../utils/calculations';

interface MonthlyDiaryViewProps {
  state: AppState;
  yearMonth: string; // 'YYYY-MM'
  onChangeMonth: (nextYearMonth: string) => void;
  onSelectDate: (dateStr: string) => void;
  onOpenInventoryForDate: (dateStr: string) => void;
}

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

export const MonthlyDiaryView: React.FC<MonthlyDiaryViewProps> = ({
  state,
  yearMonth,
  onChangeMonth,
  onSelectDate,
  onOpenInventoryForDate,
}) => {
  const [year, month] = yearMonth.split('-').map(Number);
  const todayStr = getTodayStr();
  const monthSummary = computeMonthSummary(yearMonth, state);
  const allTimeCashflow = computeAllTimeCashflow(state);

  const firstDayOfWeek = new Date(year, month - 1, 1).getDay();
  const daysInMonth = monthSummary.daysInMonth;

  const shiftMonth = (delta: number) => {
    const dt = new Date(year, month - 1 + delta, 1);
    const nextY = dt.getFullYear();
    const nextM = String(dt.getMonth() + 1).padStart(2, '0');
    onChangeMonth(`${nextY}-${nextM}`);
  };

  const jumpToCurrentMonth = () => {
    onChangeMonth(todayStr.slice(0, 7));
  };

  const calendarCells: (string | null)[] = [];
  for (let i = 0; i < firstDayOfWeek; i++) {
    calendarCells.push(null);
  }
  for (let d = 1; d <= daysInMonth; d++) {
    calendarCells.push(`${yearMonth}-${String(d).padStart(2, '0')}`);
  }
  while (calendarCells.length % 7 !== 0) {
    calendarCells.push(null);
  }

  return (
    <div className="space-y-6">
      {/* Header & Month Controls */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-slate-500">
            {state.storeName} · 월별 운영 다이어리
          </p>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 tabular-nums">
              {year}년 {month}월 장부
            </h1>
            <div className="inline-flex items-center border border-slate-200 bg-white rounded-lg p-0.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label="이전 달"
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={jumpToCurrentMonth}
                className="px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                이번 달
              </button>
              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label="다음 달"
                className="p-1.5 text-slate-600 hover:text-slate-900 hover:bg-slate-100 rounded-md transition-colors cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => onSelectDate(todayStr.startsWith(yearMonth) ? todayStr : `${yearMonth}-01`)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>오늘 일일 정산</span>
          </button>
          <button
            type="button"
            onClick={() => exportMonthlyCSV(yearMonth, state)}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>월 장부 CSV 내보내기</span>
          </button>
        </div>
      </div>

      {/* Monthly KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">월 총 매출액</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-num">
            {formatKRW(monthSummary.totalRevenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            정산 기록 {monthSummary.activeDays}일 · 활성 기계 매출 합계
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">월 총 원가(보충)</p>
          <p className="mt-2 text-2xl font-bold text-amber-700 font-mono-num">
            {formatKRW(monthSummary.totalSupply)}
          </p>
          <p className="mt-1 text-xs text-slate-500">
            추가 보충 원가 (초기 세팅 {formatKRW(monthSummary.totalInitial)} 미차감)
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">월 총 수익금 (매출 - 보충원가)</p>
          <p
            className={`mt-2 text-2xl font-bold font-mono-num ${
              monthSummary.totalProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatKRW(monthSummary.totalProfit)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            평균 마진율 {monthSummary.marginPct.toFixed(1)}%
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">월 총 사입액</p>
            <button
              type="button"
              onClick={() => onOpenInventoryForDate('')}
              className="text-xs font-medium text-blue-600 hover:underline cursor-pointer"
            >
              재고관리 →
            </button>
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700 font-mono-num">
            {formatKRW(monthSummary.totalPurchase)}
          </p>
          <p className="mt-1 text-xs text-slate-500 font-mono-num">
            월 현금흐름(매출-사입){' '}
            <strong
              className={
                monthSummary.cashflowProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }
            >
              {formatKRW(monthSummary.cashflowProfit)}
            </strong>
          </p>
        </div>
      </div>

      {/* All-Time Cashflow Summary Strip (Total Revenue vs Total Purchases) */}
      <div className="bg-white border border-slate-200 rounded-xl px-5 py-3 flex flex-wrap items-center justify-between gap-4 text-xs">
        <span className="font-semibold text-slate-700">
          전체 누적 현금흐름 (총 매출 vs 총 사입)
        </span>
        <div className="flex flex-wrap items-center gap-5 font-mono-num">
          <span className="text-slate-600">
            누적 총 매출{' '}
            <strong className="text-slate-900">{formatKRW(allTimeCashflow.totalRevenue)}</strong>
          </span>
          <span className="text-slate-600">
            누적 총 사입액{' '}
            <strong className="text-rose-700">{formatKRW(allTimeCashflow.totalPurchase)}</strong>
          </span>
          <span className="text-slate-600">
            누적 현금흐름 손익{' '}
            <strong
              className={
                allTimeCashflow.cashflowProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
              }
            >
              {formatKRW(allTimeCashflow.cashflowProfit)}
            </strong>
          </span>
        </div>
      </div>

      {/* Diary Instruction Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-slate-500">
        <span>
          날짜 칸을 클릭하면 해당일의 기계별 매출·투입 상세 입력 화면으로 이동합니다.
        </span>
        <span>
          각 칸 순서: 매출액 / 보충원가 / 수익금 / 사입액 (사입액 클릭 시 재고관리 전환)
        </span>
      </div>

      {/* 7-Column Diary Calendar Grid */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {/* Weekday Header */}
        <div className="grid grid-cols-7 border-b border-slate-200 bg-slate-50">
          {WEEKDAYS.map((day, idx) => (
            <div
              key={day}
              className={`py-2.5 px-3 text-xs font-semibold text-center border-r last:border-r-0 border-slate-200 ${
                idx === 0
                  ? 'text-rose-600'
                  : idx === 6
                    ? 'text-blue-600'
                    : 'text-slate-700'
              }`}
            >
              {day}
            </div>
          ))}
        </div>

        {/* Calendar Days */}
        <div className="grid grid-cols-7 divide-x divide-y divide-slate-200">
          {calendarCells.map((dateStr, idx) => {
            if (!dateStr) {
              return (
                <div
                  key={`empty-${idx}`}
                  className="min-h-[132px] bg-slate-50/50"
                />
              );
            }

            const dayNum = Number(dateStr.split('-')[2]);
            const summary = monthSummary.daySummaries[dateStr];
            const isToday = dateStr === todayStr;
            const dayOfWeek = idx % 7;

            return (
              <div
                key={dateStr}
                role="button"
                tabIndex={0}
                onClick={() => onSelectDate(dateStr)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectDate(dateStr);
                  }
                }}
                className={`min-h-[132px] p-2.5 flex flex-col justify-between text-left transition-colors cursor-pointer group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-600 ${
                  isToday
                    ? 'bg-blue-50/40 hover:bg-blue-50/70'
                    : 'bg-white hover:bg-slate-50'
                }`}
              >
                {/* Date Top Row */}
                <div className="flex items-center justify-between mb-2">
                  <span
                    className={`inline-flex items-center justify-center text-xs font-semibold tabular-nums ${
                      isToday
                        ? 'w-6 h-6 rounded-md bg-blue-600 text-white'
                        : dayOfWeek === 0
                          ? 'text-rose-600'
                          : dayOfWeek === 6
                            ? 'text-blue-600'
                            : 'text-slate-800'
                    }`}
                  >
                    {dayNum}
                  </span>
                  {(summary.supplyCount + summary.initialCount) > 0 && (
                    <span className="text-[11px] text-slate-400 tabular-nums">
                      투입 {summary.supplyCount + summary.initialCount}개
                    </span>
                  )}
                </div>

                {/* Strict 4-Line Order: 매출액 -> 보충원가 -> 수익금 -> 사입액 */}
                <div className="space-y-1 text-[11px] leading-tight">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-slate-500 shrink-0">매출액</span>
                    <span
                      className={`font-mono-num font-medium truncate ${
                        summary.revenue > 0 ? 'text-slate-900' : 'text-slate-300'
                      }`}
                    >
                      {summary.revenue > 0 ? formatCompactKRW(summary.revenue) : '-'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    <span className="text-slate-500 shrink-0">보충원가</span>
                    <span
                      className={`font-mono-num font-medium truncate ${
                        summary.supplyAmount > 0 ? 'text-amber-700' : 'text-slate-300'
                      }`}
                    >
                      {summary.supplyAmount > 0 ? formatCompactKRW(summary.supplyAmount) : '-'}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1">
                    <span className="text-slate-500 shrink-0">수익금</span>
                    <span
                      className={`font-mono-num font-semibold truncate ${
                        summary.revenue === 0 && summary.supplyAmount === 0
                          ? 'text-slate-300'
                          : summary.profit >= 0
                            ? 'text-emerald-700'
                            : 'text-rose-700'
                      }`}
                    >
                      {summary.revenue === 0 && summary.supplyAmount === 0
                        ? '-'
                        : formatCompactKRW(summary.profit)}
                    </span>
                  </div>

                  <div className="pt-1 border-t border-slate-100 flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenInventoryForDate(dateStr);
                      }}
                      title={`${dateStr} 사입액 / 재고관리 열기`}
                      className="text-slate-500 hover:text-blue-600 hover:underline shrink-0 cursor-pointer text-left"
                    >
                      사입액
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenInventoryForDate(dateStr);
                      }}
                      title={`${dateStr} 사입 내역 및 재고관리로 이동`}
                      className={`font-mono-num font-medium truncate hover:underline cursor-pointer ${
                        summary.purchaseAmount > 0
                          ? 'text-rose-700'
                          : 'text-slate-300 hover:text-blue-600'
                      }`}
                    >
                      {summary.purchaseAmount > 0
                        ? formatCompactKRW(summary.purchaseAmount)
                        : '입력'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
