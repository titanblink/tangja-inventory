import React, { useMemo, useState } from 'react';
import { formatKRW } from '../utils/calculations';

export interface MonthlyTrendDatum {
  yearMonth: string; // YYYY-MM
  label: string; // e.g. "2027.01"
  fullLabel: string; // e.g. "2027년 1월"
  activeDays: number;
  totalRevenue: number;
  totalSupply: number;
  totalProfit: number;
  totalPurchase: number;
  cashflowProfit: number;
}

interface MonthlyTrendChartProps {
  rows: MonthlyTrendDatum[]; // chronological ascending
  activeYearMonth?: string;
  onSelectMonth: (yearMonth: string) => void;
}

function formatCompactKRW(val: number): string {
  const abs = Math.abs(val);
  const sign = val < 0 ? '-' : '';
  if (abs >= 100_000_000) {
    const num = abs / 100_000_000;
    return `${sign}₩${num >= 10 ? Math.round(num) : num.toFixed(1)}억`;
  }
  if (abs >= 10_000) {
    const num = abs / 10_000;
    return `${sign}₩${num >= 10 ? Math.round(num) : num.toFixed(1)}만`;
  }
  if (abs === 0) return '₩0';
  return `${sign}₩${Math.round(abs).toLocaleString('ko-KR')}`;
}

export const MonthlyTrendChart: React.FC<MonthlyTrendChartProps> = ({
  rows,
  activeYearMonth,
  onSelectMonth,
}) => {
  const [hoveredYm, setHoveredYm] = useState<string | null>(null);

  const metrics = useMemo(() => {
    let maxPos = 0;
    let minNeg = 0;
    for (const r of rows) {
      maxPos = Math.max(maxPos, r.totalRevenue, r.totalPurchase, r.totalProfit);
      minNeg = Math.min(minNeg, r.totalProfit);
    }
    const safeMaxPos = maxPos > 0 ? maxPos * 1.12 : 100_000;
    const safeMinNeg = minNeg < 0 ? minNeg * 1.18 : 0;
    const totalRange = safeMaxPos - safeMinNeg;

    const plotTop = 18;
    const plotBottom = 216;
    const plotHeight = plotBottom - plotTop;
    const zeroY = plotTop + (safeMaxPos / totalRange) * plotHeight;
    const yOf = (val: number) => plotTop + ((safeMaxPos - val) / totalRange) * plotHeight;

    const ticks: number[] = [0];
    const step = safeMaxPos / 3;
    for (let i = 1; i <= 3; i++) {
      ticks.push(Math.round(step * i));
    }
    if (safeMinNeg < 0) {
      ticks.unshift(Math.round(safeMinNeg));
    }

    return { safeMaxPos, safeMinNeg, plotTop, plotBottom, zeroY, yOf, ticks };
  }, [rows]);

  const hoveredRow = hoveredYm ? rows.find((r) => r.yearMonth === hoveredYm) ?? null : null;
  const hoveredIdx = hoveredRow ? rows.findIndex((r) => r.yearMonth === hoveredRow.yearMonth) : -1;

  if (rows.length === 0) {
    return (
      <section className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
        월별 추이를 표시할 데이터가 없습니다. 일별 장부나 사입 내역을 입력하면 자동으로 차트가 생성됩니다.
      </section>
    );
  }

  const slotWidth = rows.length <= 6 ? 120 : rows.length <= 10 ? 96 : 84;
  const leftAxisWidth = 64;
  const rightPad = 24;
  const chartInnerWidth = Math.max(540, rows.length * slotWidth);
  const svgWidth = leftAxisWidth + chartInnerWidth + rightPad;
  const svgHeight = 252;
  const stepX = chartInnerWidth / rows.length;
  const barWidth = Math.min(22, Math.max(10, Math.floor((stepX - 24) / 3)));
  const groupWidth = barWidth * 3 + 8;

  const profitLinePoints = rows
    .map((r, i) => {
      const cx = leftAxisWidth + stepX * i + stepX / 2;
      const cy = metrics.yOf(r.totalProfit);
      return `${cx},${cy}`;
    })
    .join(' ');

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            월별 추이 차트 ({rows.length}개월)
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            총 매출 · 총 사입액(실지출) · 순수익 흐름을 비교합니다. 막대를 클릭하면 해당 월 상세 화면으로 이동합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3.5 text-xs text-slate-600">
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-xs bg-slate-800 inline-block" />
            총 매출
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-xs bg-amber-500 inline-block" />
            사입액(실지출)
          </span>
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
            <span className="w-2.5 h-2.5 rounded-xs bg-emerald-600 inline-block" />
            순수익
          </span>
          {metrics.safeMinNeg < 0 && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-xs bg-rose-600 inline-block" />
              적자
            </span>
          )}
          {rows.length >= 2 && (
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-4 h-0.5 bg-emerald-700 inline-block rounded-full" />
              순수익 추이
            </span>
          )}
        </div>
      </div>

      <div className="p-4 overflow-x-auto">
        <div
          className="relative mx-auto"
          style={{ width: '100%', minWidth: `${Math.max(580, svgWidth)}px` }}
        >
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-auto block select-none"
            role="img"
            aria-label="월별 총 매출, 총 사입액, 순수익 비교 차트"
          >
            {/* Horizontal grid lines & Y-axis labels */}
            {metrics.ticks.map((tick) => {
              const y = metrics.yOf(tick);
              const isZero = tick === 0;
              return (
                <g key={tick}>
                  <line
                    x1={leftAxisWidth}
                    y1={y}
                    x2={svgWidth - rightPad}
                    y2={y}
                    stroke={isZero ? '#94a3b8' : '#e2e8f0'}
                    strokeWidth={isZero ? 1.25 : 1}
                    strokeDasharray={isZero ? undefined : '4 4'}
                  />
                  <text
                    x={leftAxisWidth - 8}
                    y={y + 3.5}
                    textAnchor="end"
                    fontSize={10}
                    fill={isZero ? '#475569' : '#94a3b8'}
                    className="font-mono-num"
                  >
                    {formatCompactKRW(tick)}
                  </text>
                </g>
              );
            })}

            {/* Month column hover targets + grouped bars */}
            {rows.map((r, i) => {
              const colX = leftAxisWidth + stepX * i;
              const cx = colX + stepX / 2;
              const groupStartX = cx - groupWidth / 2;
              const isHovered = hoveredYm === r.yearMonth;
              const isSelected = activeYearMonth === r.yearMonth;

              const revY = metrics.yOf(Math.max(0, r.totalRevenue));
              const revH = Math.max(r.totalRevenue > 0 ? 2 : 0, metrics.zeroY - revY);

              const purY = metrics.yOf(Math.max(0, r.totalPurchase));
              const purH = Math.max(r.totalPurchase > 0 ? 2 : 0, metrics.zeroY - purY);

              const profIsNeg = r.totalProfit < 0;
              const profY = profIsNeg ? metrics.zeroY : metrics.yOf(r.totalProfit);
              const profH = profIsNeg
                ? Math.max(2, metrics.yOf(r.totalProfit) - metrics.zeroY)
                : Math.max(r.totalProfit > 0 ? 2 : 0, metrics.zeroY - profY);

              return (
                <g
                  key={r.yearMonth}
                  onMouseEnter={() => setHoveredYm(r.yearMonth)}
                  onMouseLeave={() => setHoveredYm(null)}
                  onClick={() => onSelectMonth(r.yearMonth)}
                  className="cursor-pointer"
                >
                  <rect
                    x={colX + 2}
                    y={metrics.plotTop - 6}
                    width={Math.max(20, stepX - 4)}
                    height={svgHeight - metrics.plotTop + 2}
                    rx={8}
                    fill={
                      isHovered
                        ? '#f1f5f9'
                        : isSelected
                          ? 'rgba(241, 245, 249, 0.55)'
                          : 'transparent'
                    }
                  />

                  {/* 총 매출 막대 */}
                  <rect
                    x={groupStartX}
                    y={revY}
                    width={barWidth}
                    height={revH}
                    rx={3}
                    fill="#1e293b"
                    opacity={hoveredYm && !isHovered ? 0.55 : 1}
                  />

                  {/* 사입액(실지출) 막대 */}
                  <rect
                    x={groupStartX + barWidth + 4}
                    y={purY}
                    width={barWidth}
                    height={purH}
                    rx={3}
                    fill="#f59e0b"
                    opacity={hoveredYm && !isHovered ? 0.55 : 1}
                  />

                  {/* 순수익 막대 */}
                  <rect
                    x={groupStartX + (barWidth + 4) * 2}
                    y={profY}
                    width={barWidth}
                    height={profH}
                    rx={3}
                    fill={profIsNeg ? '#e11d48' : '#059669'}
                    opacity={hoveredYm && !isHovered ? 0.55 : 1}
                  />

                  {/* X-axis label */}
                  <text
                    x={cx}
                    y={svgHeight - 10}
                    textAnchor="middle"
                    fontSize={11}
                    fontWeight={isHovered || isSelected ? 700 : 500}
                    fill={isHovered || isSelected ? '#0f172a' : '#64748b'}
                    className="font-mono-num"
                  >
                    {r.label}
                  </text>
                </g>
              );
            })}

            {/* Net profit trend line overlay */}
            {rows.length >= 2 && (
              <polyline
                points={profitLinePoints}
                fill="none"
                stroke="#047857"
                strokeWidth={2}
                strokeLinecap="round"
                strokeLinejoin="round"
                pointerEvents="none"
              />
            )}
            {rows.map((r, i) => {
              const cx = leftAxisWidth + stepX * i + stepX / 2;
              const cy = metrics.yOf(r.totalProfit);
              const isHovered = hoveredYm === r.yearMonth;
              return (
                <circle
                  key={`dot-${r.yearMonth}`}
                  cx={cx}
                  cy={cy}
                  r={isHovered ? 5 : 3.5}
                  fill={r.totalProfit < 0 ? '#e11d48' : '#059669'}
                  stroke="#ffffff"
                  strokeWidth={1.75}
                  pointerEvents="none"
                />
              );
            })}
          </svg>

          {/* Crisp HTML tooltip */}
          {hoveredRow && hoveredIdx >= 0 && (
            <div
              className="absolute top-2 z-20 w-56 rounded-lg border border-slate-200 bg-white/95 p-3 shadow-md pointer-events-none text-[11px]"
              style={{
                left: `${Math.min(
                  78,
                  Math.max(4, ((leftAxisWidth + stepX * hoveredIdx + stepX / 2) / svgWidth) * 100 - 10)
                )}%`,
              }}
            >
              <div className="flex items-center justify-between pb-1.5 mb-1.5 border-b border-slate-100">
                <strong className="text-slate-900 font-semibold">{hoveredRow.fullLabel}</strong>
                <span className="text-slate-400 font-mono-num">가동 {hoveredRow.activeDays}일</span>
              </div>
              <div className="space-y-1 font-mono-num">
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">총 매출</span>
                  <strong className="text-slate-900">{formatKRW(hoveredRow.totalRevenue)}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">추가 보충 원가</span>
                  <strong className="text-amber-700">{formatKRW(hoveredRow.totalSupply)}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">순수익</span>
                  <strong
                    className={
                      hoveredRow.totalProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }
                  >
                    {formatKRW(hoveredRow.totalProfit)}
                  </strong>
                </div>
                <div className="flex justify-between gap-2 pt-1 border-t border-slate-100">
                  <span className="text-slate-500 font-sans">사입액(실지출)</span>
                  <strong className="text-amber-700">{formatKRW(hoveredRow.totalPurchase)}</strong>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-slate-500 font-sans">현금흐름 손익</span>
                  <strong
                    className={
                      hoveredRow.cashflowProfit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }
                  >
                    {formatKRW(hoveredRow.cashflowProfit)}
                  </strong>
                </div>
              </div>
              <p className="mt-1.5 pt-1 border-t border-slate-100 text-[10px] text-slate-400 text-right">
                클릭하여 월별 상세 보기
              </p>
            </div>
          )}
        </div>
      </div>
    </section>
  );
};
