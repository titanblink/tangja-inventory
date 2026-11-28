import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Plus,
  Trash2,
  ArrowUpRight,
  RotateCcw,
  AlertTriangle,
} from 'lucide-react';
import type { AppState, SupplyLogItem } from '../types';
import {
  computeDaySummary,
  computeInventorySummaries,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getKnownProductNames,
  getWeekdayKo,
  lookupProductUnitPrice,
  MACHINE_TYPE_SHORT,
} from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';

interface DailyDetailViewProps {
  state: AppState;
  dateStr: string;
  onBackToDiary: () => void;
  onSelectDate: (nextDate: string) => void;
  onUpdateMachineRevenue: (dateStr: string, machineId: number, amount: number) => void;
  onAddSupplyLog: (dateStr: string, item: Omit<SupplyLogItem, 'id'>) => void;
  onDeleteSupplyLog: (dateStr: string, logId: string) => void;
  onResetDayAmounts: (dateStr: string) => void;
  onUpdateDailyNote: (dateStr: string, note: string) => void;
  onOpenInventoryForDate: (dateStr: string) => void;
}

export const DailyDetailView: React.FC<DailyDetailViewProps> = ({
  state,
  dateStr,
  onBackToDiary,
  onSelectDate,
  onUpdateMachineRevenue,
  onAddSupplyLog,
  onDeleteSupplyLog,
  onResetDayAmounts,
  onUpdateDailyNote,
  onOpenInventoryForDate,
}) => {
  const [showInactive, setShowInactive] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);

  const activeMachines = useMemo(
    () => state.machines.filter((m) => (showInactive ? true : m.active)),
    [state.machines, showInactive]
  );

  const firstActiveMachineId = activeMachines[0]?.id ?? 1;
  const [selectedMachineId, setSelectedMachineId] = useState<number>(firstActiveMachineId);
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number>(1);
  const [productName, setProductName] = useState<string>('');
  const [quantity, setQuantity] = useState<string>('10');
  const [manualUnitPrice, setManualUnitPrice] = useState<string>('');

  const summary = computeDaySummary(dateStr, state);
  const record = state.dailyRecords[dateStr];
  const supplyLogs = record?.supplyLogs ?? [];
  const machineRevenues = record?.machineRevenues ?? {};
  const knownProducts = useMemo(() => getKnownProductNames(state), [state]);
  const { products: inventoryProducts } = useMemo(
    () => computeInventorySummaries(state),
    [state]
  );

  const selectedMachine =
    state.machines.find((m) => m.id === selectedMachineId) ?? state.machines[0];

  const handleMachineSelectChange = (nextMachineId: number) => {
    setSelectedMachineId(nextMachineId);
    const m = state.machines.find((item) => item.id === nextMachineId);
    if (m && m.slots.length > 0) {
      const firstFilled = m.slots.find((s) => s.productName.trim()) ?? m.slots[0];
      setSelectedSlotIndex(firstFilled.slotIndex);
      if (firstFilled.productName.trim()) {
        setProductName(firstFilled.productName);
        const price = lookupProductUnitPrice(firstFilled.productName, state);
        setManualUnitPrice(price !== null ? String(price) : String(firstFilled.unitPrice || ''));
      }
    } else {
      setSelectedSlotIndex(1);
    }
  };

  const handleSlotSelectChange = (slotIdx: number) => {
    setSelectedSlotIndex(slotIdx);
    const slot = selectedMachine?.slots.find((s) => s.slotIndex === slotIdx);
    if (slot && slot.productName.trim()) {
      setProductName(slot.productName);
      const price = lookupProductUnitPrice(slot.productName, state);
      setManualUnitPrice(price !== null ? String(price) : String(slot.unitPrice || ''));
    }
  };

  const handleProductNameChange = (val: string) => {
    setProductName(val);
    const matchedPrice = lookupProductUnitPrice(val, state);
    if (matchedPrice !== null) {
      setManualUnitPrice(String(matchedPrice));
    }
  };

  const resolvedAutoPrice = lookupProductUnitPrice(productName, state);
  const effectiveUnitPrice =
    manualUnitPrice !== ''
      ? Math.max(0, Number(manualUnitPrice) || 0)
      : resolvedAutoPrice ?? 0;
  const qtyNum = Math.max(0, Math.round(Number(quantity) || 0));
  const previewSupplyTotal = qtyNum * effectiveUnitPrice;

  const matchedInventory = inventoryProducts.find(
    (p) => p.productName.toLowerCase() === productName.trim().toLowerCase()
  );

  const dayPurchases = useMemo(
    () => state.purchases.filter((p) => p.date === dateStr),
    [state.purchases, dateStr]
  );

  const shiftDay = (delta: number) => {
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d + delta);
    const ny = dt.getFullYear();
    const nm = String(dt.getMonth() + 1).padStart(2, '0');
    const nd = String(dt.getDate()).padStart(2, '0');
    onSelectDate(`${ny}-${nm}-${nd}`);
  };

  const isWarehouseInsufficient =
    Boolean(productName.trim()) &&
    qtyNum > 0 &&
    matchedInventory !== undefined &&
    qtyNum > matchedInventory.warehouseQty;

  const handleSupplySubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = productName.trim();
    if (!cleanName || qtyNum <= 0) return;
    if (matchedInventory && qtyNum > matchedInventory.warehouseQty) return;

    onAddSupplyLog(dateStr, {
      machineId: selectedMachine.id,
      slotIndex: selectedSlotIndex,
      productName: cleanName,
      quantity: qtyNum,
      unitPrice: effectiveUnitPrice,
      totalAmount: previewSupplyTotal,
      type: 'supply',
    });

    setQuantity('10');
  };

  const supplyByMachine = useMemo(() => {
    const map = new Map<number, number>();
    for (const log of supplyLogs) {
      const sign = log.type === 'return' ? -1 : 1;
      map.set(log.machineId, (map.get(log.machineId) ?? 0) + sign * log.totalAmount);
    }
    return map;
  }, [supplyLogs]);

  const marginPct =
    summary.revenue > 0 ? ((summary.profit / summary.revenue) * 100).toFixed(1) : '0.0';

  return (
    <div className="space-y-6">
      {/* Header Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBackToDiary}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>다이어리</span>
          </button>
          <div>
            <h1 className="text-xl font-bold text-slate-900 tabular-nums">
              {dateStr} ({getWeekdayKo(dateStr)}) 일일 상세 정산
            </h1>
            <p className="text-xs text-slate-500">
              기계별 매출을 직접 입력하고 투입된 제품 공급 내역을 관리합니다.
            </p>
          </div>
        </div>

        <div className="inline-flex items-center border border-slate-200 bg-white rounded-lg p-0.5 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => shiftDay(-1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>이전 날</span>
          </button>
          <button
            type="button"
            onClick={() => shiftDay(1)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 rounded-md cursor-pointer"
          >
            <span>다음 날</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* 4-Column Daily KPI Summary */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">해당일 매출액</p>
          <p className="mt-2 text-2xl font-bold text-slate-900 font-mono-num">
            {formatKRW(summary.revenue)}
          </p>
          <p className="mt-1 text-xs text-slate-500">모든 기계 매출 자동 합산</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">해당일 공급액</p>
          <p className="mt-2 text-2xl font-bold text-amber-700 font-mono-num">
            {formatKRW(summary.supplyAmount)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            공급 {supplyLogs.length}건 · 총 {formatNumber(summary.supplyCount)}개 투입
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">해당일 수익금</p>
          <p
            className={`mt-2 text-2xl font-bold font-mono-num ${
              summary.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
            }`}
          >
            {formatKRW(summary.profit)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            매출 - 공급액 · 수익률 {marginPct}%
          </p>
        </div>

        <button
          type="button"
          onClick={() => onOpenInventoryForDate(dateStr)}
          className="bg-white border border-slate-200 hover:border-blue-300 rounded-xl p-5 text-left transition-colors cursor-pointer group"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-slate-500">해당일 사입액</p>
            <span className="inline-flex items-center gap-0.5 text-xs font-medium text-blue-600 group-hover:underline">
              <span>재고관리</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
          <p className="mt-2 text-2xl font-bold text-rose-700 font-mono-num">
            {formatKRW(summary.purchaseAmount)}
          </p>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            사입 {dayPurchases.length}건 · 클릭하여 입력/분석
          </p>
        </button>
      </div>

      {/* Main 2-Column Split */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Machine-by-Machine Revenue Direct Input */}
        <section className="xl:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                기계별 매출 직접 입력
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                각 기계의 일 매출액을 입력하면 매장 총 매출액과 수익금이 실시간 계산됩니다.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showInactive}
                  onChange={(e) => setShowInactive(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                />
                <span>미사용 기계 포함</span>
              </label>

              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                aria-label="공급액 매출액 초기화"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 rounded-lg transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>리셋</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-slate-50 border-b border-slate-200 text-xs text-slate-500">
                <tr>
                  <th className="py-2.5 px-4 text-left font-medium">기계</th>
                  <th className="py-2.5 px-3 text-left font-medium">유형</th>
                  <th className="py-2.5 px-3 text-right font-medium">오늘 공급액</th>
                  <th className="py-2.5 px-3 text-right font-medium">매출액 입력 (원)</th>
                  <th className="py-2.5 px-4 text-right font-medium">일 수익금</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeMachines.map((machine) => {
                  const rev = machineRevenues[machine.id] ?? 0;
                  const sup = supplyByMachine.get(machine.id) ?? 0;
                  const profit = rev - sup;
                  return (
                    <tr
                      key={machine.id}
                      className={`hover:bg-slate-50/70 transition-colors ${
                        !machine.active ? 'opacity-55' : ''
                      }`}
                    >
                      <td className="py-2.5 px-4">
                        <span className="font-medium text-slate-900">
                          {formatMachineLabel(machine)}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-xs text-slate-500 whitespace-nowrap">
                        {MACHINE_TYPE_SHORT[machine.type]} · {machine.active ? '사용' : '미사용'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-xs text-amber-700">
                        {sup > 0 ? formatKRW(sup) : '-'}
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          value={rev === 0 ? '' : rev}
                          placeholder="0"
                          onChange={(e) => {
                            const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                            onUpdateMachineRevenue(dateStr, machine.id, val);
                          }}
                          className="w-32 px-2.5 py-1.5 text-right font-mono-num text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                        />
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono-num text-xs font-semibold ${
                          rev === 0 && sup === 0
                            ? 'text-slate-300'
                            : profit >= 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {rev === 0 && sup === 0 ? '-' : formatKRW(profit)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="bg-slate-50 border-t border-slate-200 text-xs font-semibold">
                <tr>
                  <td colSpan={2} className="py-3 px-4 text-slate-700">
                    합계 ({activeMachines.length}대)
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-amber-700">
                    {formatKRW(summary.supplyAmount)}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-slate-900">
                    {formatKRW(summary.revenue)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono-num ${
                      summary.profit >= 0 ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {formatKRW(summary.profit)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        {/* Right: Supply Products to Machine & Today's Supply/Purchase Breakdown */}
        <div className="xl:col-span-5 space-y-6">
          {/* Supply Product Form */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-base font-semibold text-slate-900">
              기계 제품 공급 (투입)
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              제품명을 입력하면 사입 재고에서 단가를 자동으로 불러와 공급액과 창고 재고를 즉시 계산합니다.
            </p>

            <form onSubmit={handleSupplySubmit} className="mt-4 space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    대상 기계
                  </label>
                  <select
                    value={selectedMachineId}
                    onChange={(e) => handleMachineSelectChange(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {state.machines.map((m) => (
                      <option key={m.id} value={m.id}>
                        {formatMachineLabel(m)} ({MACHINE_TYPE_SHORT[m.type]})
                        {!m.active ? ' [미사용]' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    기계 칸 (슬롯)
                  </label>
                  <select
                    value={selectedSlotIndex}
                    onChange={(e) => handleSlotSelectChange(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    {selectedMachine.slots.map((s) => (
                      <option key={s.slotIndex} value={s.slotIndex}>
                        {s.slotIndex}번 칸
                        {s.productName ? ` · ${s.productName} (${s.quantity}개)` : ' · 비어있음'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-medium text-slate-700">
                    공급 제품명
                  </label>
                  {matchedInventory && (
                    <span className="text-xs text-slate-500 tabular-nums">
                      보관 재고:{' '}
                      <strong
                        className={
                          matchedInventory.warehouseQty <= 0
                            ? 'text-rose-600'
                            : 'text-slate-800'
                        }
                      >
                        {formatNumber(matchedInventory.warehouseQty)}개
                      </strong>
                    </span>
                  )}
                </div>
                <ImeTextInput
                  value={productName}
                  onChangeValue={handleProductNameChange}
                  suggestions={knownProducts}
                  placeholder="예: 산리오 시나모롤 키링"
                  required
                  ariaLabel="공급 제품명"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    투입 수량 (개)
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    사입 단가 (원) {resolvedAutoPrice !== null ? '· 자동조회' : ''}
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={manualUnitPrice}
                    onChange={(e) => setManualUnitPrice(e.target.value)}
                    placeholder={resolvedAutoPrice !== null ? String(resolvedAutoPrice) : '0'}
                    className="w-full px-3 py-2 text-sm font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              {isWarehouseInsufficient && matchedInventory && (
                <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                  보관 재고({formatNumber(matchedInventory.warehouseQty)}개)가 부족하여 공급할 수 없습니다.
                </p>
              )}

              <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                <div className="text-xs text-slate-500">
                  공급 합계:{' '}
                  <span className="text-sm font-bold text-amber-700 font-mono-num">
                    {formatKRW(previewSupplyTotal)}
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={isWarehouseInsufficient}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>공급 등록 · 보관재고 차감</span>
                </button>
              </div>
            </form>
          </section>

          {/* Today's Supplied Products List */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                오늘 공급된 제품 내역 ({supplyLogs.length}건)
              </h3>
              <span className="text-xs font-semibold text-amber-700 font-mono-num">
                총 {formatKRW(summary.supplyAmount)}
              </span>
            </div>

            {supplyLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                이 날짜에 등록된 제품 공급 내역이 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-4 text-left font-medium">기계/칸</th>
                      <th className="py-2 px-3 text-left font-medium">제품명</th>
                      <th className="py-2 px-2 text-right font-medium">수량</th>
                      <th className="py-2 px-3 text-right font-medium">금액</th>
                      <th className="py-2 px-3 text-right font-medium">관리</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {supplyLogs.map((log) => {
                      const isReturn = log.type === 'return';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap font-mono-num">
                            #{log.machineId} · {log.slotIndex}칸
                            {isReturn && (
                              <span className="block text-[10px] font-semibold text-emerald-700">
                                교환 반납
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {log.productName}
                            <span className="block text-[11px] text-slate-400 font-mono-num">
                              단가 {formatKRW(log.unitPrice)}
                              {log.memo ? ` · ${log.memo}` : ''}
                            </span>
                          </td>
                          <td
                            className={`py-2.5 px-2 text-right font-mono-num ${
                              isReturn ? 'text-emerald-700 font-semibold' : 'text-slate-700'
                            }`}
                          >
                            {isReturn ? `+${formatNumber(log.quantity)}개(보관)` : `${formatNumber(log.quantity)}개`}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono-num font-semibold ${
                              isReturn ? 'text-emerald-700' : 'text-amber-700'
                            }`}
                          >
                            {isReturn ? `-${formatKRW(log.totalAmount)}` : formatKRW(log.totalAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => onDeleteSupplyLog(dateStr, log.id)}
                              aria-label="내역 삭제"
                              className="p-1 text-slate-400 hover:text-rose-600 rounded transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Daily Settlement & Stock Discrepancy Note */}
          <section className="bg-white border border-slate-200 rounded-xl p-5 space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                일일 결산 · 재고 오차 메모
              </h3>
              <span className="text-[11px] text-slate-400 font-mono-num">
                {(record?.note || '').length}/300
              </span>
            </div>
            <ImeTextInput
              key={`${dateStr}-${state.activeStoreId || 'primary'}`}
              value={record?.note ?? ''}
              onChangeValue={(val) => onUpdateDailyNote(dateStr, val)}
              placeholder="정산 금액 오차 사유, 재고 조정 또는 특이사항 메모..."
              ariaLabel="일일 결산 및 재고 오차 메모"
              className="w-full px-3 py-2 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </section>

          {/* Today's Purchases Summary */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  오늘 사입 내역 ({dayPurchases.length}건)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  총 사입액 <strong className="font-mono-num text-rose-700">{formatKRW(summary.purchaseAmount)}</strong>
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenInventoryForDate(dateStr)}
                className="px-3 py-1.5 text-xs font-medium text-blue-600 hover:bg-blue-50 border border-blue-200 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
              >
                사입 입력 / 명세서 스캔
              </button>
            </div>

            {dayPurchases.length > 0 && (
              <ul className="mt-3 divide-y divide-slate-100 text-xs">
                {dayPurchases.map((p) => (
                  <li key={p.id} className="py-2 flex items-center justify-between gap-2">
                    <span className="text-slate-800 font-medium truncate">
                      {p.productName}
                      {p.supplier ? ` · ${p.supplier}` : ''}
                    </span>
                    <span className="font-mono-num text-slate-600 shrink-0">
                      {formatNumber(p.quantity)}개 · {formatKRW(p.totalAmount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>

      {/* Reset Confirmation Modal */}
      {confirmResetOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reset-day-modal-title"
        >
          <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-rose-50 border border-rose-200 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4 text-rose-600" />
              </div>
              <div className="space-y-1">
                <h3 id="reset-day-modal-title" className="text-sm font-bold text-slate-900">
                  공급액 · 매출액 초기화 확인
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  <strong>{dateStr}</strong> 날짜의 모든 기계 공급액과 매출액을{' '}
                  <strong>0원</strong>으로 초기화하시겠습니까? 오늘 공급된 제품 내역도 함께 정리됩니다.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
              <div>
                <span className="text-slate-500 block">현재 공급액</span>
                <strong className="font-mono-num text-amber-700">
                  {formatKRW(summary.supplyAmount)}
                </strong>
              </div>
              <div>
                <span className="text-slate-500 block">현재 매출액</span>
                <strong className="font-mono-num text-slate-900">
                  {formatKRW(summary.revenue)}
                </strong>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setConfirmResetOpen(false)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
              >
                이전단계
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetDayAmounts(dateStr);
                  setConfirmResetOpen(false);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-lg transition-colors cursor-pointer"
              >
                초기화 실행
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
