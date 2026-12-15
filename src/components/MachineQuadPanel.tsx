import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Minus,
  PackagePlus,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { MachineConfig, MachineSlot, SupplyLogItem } from '../types';
import {
  formatKRW,
  formatNumber,
  getSlotBaselineStatus,
  getSlotLiveMetrics,
  isBaselineTargetMachineType,
  normalizeProductName,
  type SlotBaselineState,
} from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';

interface ExchangePayload {
  newProductName: string;
  supplyQty: number;
  unitPrice: number;
  salePrice?: number;
  memo?: string;
}

interface MachineQuadPanelProps {
  machine: MachineConfig;
  slots: MachineSlot[];
  activeDate: string;
  knownProducts: string[];
  warehouseMap: Map<string, number>;
  unitPriceMap: Map<string, number>;
  todayMachineSupplyAmount: number;
  todayMachineReturnAmount: number;
  todaySlotSupplyMap: Map<number, { qty: number; amount: number }>;
  todayMachineLogs: SupplyLogItem[];
  machineRevenue: number;
  dailyNote: string;
  onChangeMachineRevenue: (amount: number) => void;
  onChangeDailyNote: (note: string) => void;
  onUpdateSlot: (slotIndex: number, patch: Partial<MachineSlot>) => void;
  onProductInput: (slotIndex: number, nextName: string) => void;
  onPickSlot: (slot: MachineSlot) => void;
  onSetSlotPicked: (slot: MachineSlot, nextTodayPicked: number) => void;
  onSetSlotSupplied: (slot: MachineSlot, nextTodaySupplied: number) => void;
  onSupplySlot: (slot: MachineSlot, supplyQty: number) => void;
  onExchangeSlotProduct: (slot: MachineSlot, payload: ExchangePayload) => void;
  onResetSlot: (slot: MachineSlot) => void;
  onDeleteSupplyLog: (logId: string) => void;
}

export const MachineQuadPanel: React.FC<MachineQuadPanelProps> = ({
  machine,
  slots,
  activeDate,
  knownProducts,
  warehouseMap,
  unitPriceMap,
  todayMachineSupplyAmount,
  todayMachineReturnAmount,
  todaySlotSupplyMap,
  todayMachineLogs,
  machineRevenue,
  dailyNote,
  onChangeMachineRevenue,
  onChangeDailyNote,
  onUpdateSlot,
  onProductInput,
  onPickSlot,
  onSetSlotPicked,
  onSetSlotSupplied,
  onSupplySlot,
  onExchangeSlotProduct,
  onResetSlot,
  onDeleteSupplyLog,
}) => {
  // Tracks which slot currently has the inline [공급] replenishment input open
  const [supplyingSlotIndex, setSupplyingSlotIndex] = useState<number | null>(null);
  const [supplyInputQty, setSupplyInputQty] = useState<string>('0');
  const [salePriceDrafts, setSalePriceDrafts] = useState<Record<number, string>>({});
  const [qtyDrafts, setQtyDrafts] = useState<Record<number, string>>({});
  const [parDrafts, setParDrafts] = useState<Record<number, string>>({});
  const [pickedDrafts, setPickedDrafts] = useState<Record<number, string>>({});
  const [suppliedDrafts, setSuppliedDrafts] = useState<Record<number, string>>({});
  const [revenueDraft, setRevenueDraft] = useState<string | null>(null);
  const [confirmResetSlotIndex, setConfirmResetSlotIndex] = useState<number | null>(null);

  // 제품교환 Modal State
  const [exchangeTargetSlot, setExchangeTargetSlot] = useState<MachineSlot | null>(null);
  const [exchangeNewName, setExchangeNewName] = useState<string>('');
  const [exchangeSupplyQty, setExchangeSupplyQty] = useState<string>('0');
  const [exchangeUnitPrice, setExchangeUnitPrice] = useState<string>('0');
  const [exchangeSalePrice, setExchangeSalePrice] = useState<string>('0');
  const [exchangeMemo, setExchangeMemo] = useState<string>('');

  useEffect(() => {
    setRevenueDraft(null);
    setPickedDrafts({});
    setSuppliedDrafts({});
    setQtyDrafts({});
    setParDrafts({});
    setSalePriceDrafts({});
    setConfirmResetSlotIndex(null);
    setExchangeTargetSlot(null);
  }, [machine.id, activeDate]);

  // Machine-wide live metrics aggregated across all slots
  const machineSummary = useMemo(() => {
    let totalTodayPicked = 0;
    let totalAllPicked = 0;
    let totalTodaySales = 0;
    let totalTodayCost = 0;
    let totalMachineStock = 0;
    let totalMachineValue = 0;
    let totalTodaySupplied = 0;

    for (const s of machine.slots) {
      const m = getSlotLiveMetrics(s, activeDate);
      totalTodayPicked += m.todayPicked;
      totalAllPicked += m.totalPicked;
      totalTodaySales += m.todaySales;
      totalTodayCost += m.todayCost;
      totalMachineStock += m.machineStock;
      totalMachineValue += m.machineStockValue;
      totalTodaySupplied += todaySlotSupplyMap.get(s.slotIndex)?.qty ?? 0;
    }

    const totalTodayNetProfit = totalTodaySales - totalTodayCost;
    return {
      totalTodayPicked,
      totalAllPicked,
      totalTodaySales,
      totalTodayCost,
      totalTodayNetProfit,
      totalMachineStock,
      totalMachineValue,
      totalTodaySupplied,
    };
  }, [machine.slots, activeDate, todaySlotSupplyMap]);

  const openSupplyEditor = (slot: MachineSlot) => {
    setSupplyInputQty('0');
    setSupplyingSlotIndex(slot.slotIndex);
  };

  const handleConfirmSupply = (slot: MachineSlot, warehouseStock: number) => {
    const qty = Math.max(0, Math.round(Number(supplyInputQty) || 0));
    if (qty <= 0 || qty > warehouseStock) return;
    onSupplySlot(slot, qty);
    setSupplyingSlotIndex(null);
    setSupplyInputQty('0');
  };

  const openExchangeModal = (slot: MachineSlot) => {
    setSupplyingSlotIndex(null);
    setExchangeTargetSlot(slot);
    setExchangeNewName('');
    setExchangeSupplyQty('0');
    setExchangeUnitPrice('0');
    setExchangeSalePrice('0');
    setExchangeMemo('');
  };

  const handleExchangeProductNameChange = (nextName: string) => {
    setExchangeNewName(nextName);
    const cleanKey = normalizeProductName(nextName).toLowerCase();
    if (!cleanKey) return;
    const foundPrice = unitPriceMap.get(cleanKey);
    if (foundPrice !== undefined && foundPrice > 0) {
      setExchangeUnitPrice(String(foundPrice));
      setExchangeSalePrice(String(Math.round((foundPrice * 2) / 500) * 500));
    }
  };

  const showBaselineComparison = isBaselineTargetMachineType(machine.type);

  const getDarkBaselineBadgeClasses = (baselineState: SlotBaselineState) => {
    switch (baselineState) {
      case 'dispensed':
        return 'bg-rose-500/20 text-rose-300 border-rose-500/50 font-bold';
      case 'same':
        return 'bg-slate-900 text-slate-300 border-slate-700 font-medium';
      case 'excess':
        return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40 font-semibold';
      case 'unset':
        return 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-medium';
      default:
        return 'bg-slate-900 text-slate-400 border-slate-700 font-medium';
    }
  };

  const gridClass =
    machine.type === 'quad'
      ? 'grid grid-cols-1 md:grid-cols-2 gap-4'
      : machine.type === 'single' || machine.type === 'rotating'
        ? 'grid grid-cols-1 max-w-xl mx-auto'
        : 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5 max-h-[640px] overflow-y-auto clean-scroll pr-1';

  const directNetProfit = machineRevenue - todayMachineSupplyAmount;

  const revenueDisplayValue =
    revenueDraft !== null ? revenueDraft : machineRevenue === 0 ? '' : String(machineRevenue);

  const commitPickedDraft = (slot: MachineSlot, currentPicked: number, machineStock: number) => {
    const raw = pickedDrafts[slot.slotIndex];
    if (raw === undefined) return;
    setPickedDrafts((prev) => {
      const next = { ...prev };
      delete next[slot.slotIndex];
      return next;
    });
    if (raw.trim() === '') return;
    const maxAllowed = currentPicked + machineStock;
    const parsed = Math.max(0, Math.min(maxAllowed, Math.round(Number(raw) || 0)));
    if (parsed !== currentPicked) {
      onSetSlotPicked(slot, parsed);
    }
  };

  const commitSuppliedDraft = (
    slot: MachineSlot,
    currentSupplied: number,
    warehouseStock: number
  ) => {
    const raw = suppliedDrafts[slot.slotIndex];
    if (raw === undefined) return;
    setSuppliedDrafts((prev) => {
      const next = { ...prev };
      delete next[slot.slotIndex];
      return next;
    });
    if (raw.trim() === '') return;
    const maxAllowed = currentSupplied + Math.max(0, warehouseStock);
    const parsed = Math.max(0, Math.min(maxAllowed, Math.round(Number(raw) || 0)));
    if (parsed !== currentSupplied) {
      onSetSlotSupplied(slot, parsed);
    }
  };

  const handleConfirmSlotReset = (slot: MachineSlot) => {
    setQtyDrafts((prev) => {
      const next = { ...prev };
      delete next[slot.slotIndex];
      return next;
    });
    setSalePriceDrafts((prev) => {
      const next = { ...prev };
      delete next[slot.slotIndex];
      return next;
    });
    setPickedDrafts((prev) => {
      const next = { ...prev };
      delete next[slot.slotIndex];
      return next;
    });
    setSuppliedDrafts((prev) => {
      const next = { ...prev };
      delete next[slot.slotIndex];
      return next;
    });
    if (supplyingSlotIndex === slot.slotIndex) {
      setSupplyingSlotIndex(null);
    }
    setConfirmResetSlotIndex(null);
    onResetSlot(slot);
  };

  // Exchange Modal derived values
  const exchangeOldName = normalizeProductName(exchangeTargetSlot?.productName || '');
  const exchangeOldQty = Math.max(0, Math.round(Number(exchangeTargetSlot?.quantity) || 0));
  const exchangeCleanNew = normalizeProductName(exchangeNewName);
  const exchangeBaseWarehouse = exchangeCleanNew
    ? warehouseMap.get(exchangeCleanNew.toLowerCase()) ?? 0
    : 0;
  const exchangeReturnedSameBonus =
    exchangeOldName &&
    exchangeCleanNew &&
    exchangeOldName.toLowerCase() === exchangeCleanNew.toLowerCase()
      ? exchangeOldQty
      : 0;
  const exchangeAvailableStock = exchangeBaseWarehouse + exchangeReturnedSameBonus;
  const exchangeParsedQty = Math.max(0, Math.round(Number(exchangeSupplyQty) || 0));
  const exchangeParsedUnitPrice = Math.max(0, Math.round(Number(exchangeUnitPrice) || 0));
  const exchangeParsedSalePrice = Math.max(0, Math.round(Number(exchangeSalePrice) || 0));
  const isExchangeStockInsufficient =
    Boolean(exchangeCleanNew) && exchangeParsedQty > exchangeAvailableStock;

  return (
    <div className="bg-slate-900 text-slate-100 rounded-b-xl border-t border-slate-800 p-5 space-y-5">
      {/* Live Machine Revenue / Supply / Net Profit Telemetry Strip (Clear Role Separation) */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl px-4 py-3">
          <p className="text-[11px] font-medium text-slate-400">금일 순공급가 (공급-반납)</p>
          <p className="mt-1 text-lg font-bold text-amber-400 font-mono-num">
            {formatKRW(todayMachineSupplyAmount)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 font-mono-num">
            공급 {formatNumber(machineSummary.totalTodaySupplied)}개
            {todayMachineReturnAmount > 0 ? ` · 반납 -${formatKRW(todayMachineReturnAmount)}` : ''}
            {' · '}잔여 {formatNumber(machineSummary.totalMachineStock)}개
          </p>
        </div>

        <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl px-4 py-3">
          <div className="flex items-center justify-between gap-1">
            <p className="text-[11px] font-medium text-slate-400">뽑힘 출고 (참고·검증용)</p>
            <span className="text-[10px] text-slate-500">출고 기반</span>
          </div>
          <p className="mt-1 text-lg font-bold text-white font-mono-num">
            {formatNumber(machineSummary.totalTodayPicked)}개 ·{' '}
            <span className="text-sky-300">{formatKRW(machineSummary.totalTodaySales)}</span>
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 font-mono-num">
            원가 {formatKRW(machineSummary.totalTodayCost)} · 예상손익{' '}
            <span
              className={
                machineSummary.totalTodayNetProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }
            >
              {formatKRW(machineSummary.totalTodayNetProfit)}
            </span>
          </p>
        </div>

        <div className="bg-slate-800/90 border border-sky-500/50 rounded-xl px-4 py-3">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor={`machine-revenue-input-${machine.id}`}
              className="text-[11px] font-semibold text-sky-300"
            >
              금일 매출액 (실제 정산 기준)
            </label>
            <span className="text-[10px] font-mono-num text-slate-400">{activeDate}</span>
          </div>
          <div className="mt-1 flex items-center gap-1.5">
            <span className="text-sm font-bold text-sky-400 font-mono-num">₩</span>
            <input
              id={`machine-revenue-input-${machine.id}`}
              type="number"
              min={0}
              step={1000}
              value={revenueDisplayValue}
              placeholder="0"
              onChange={(e) => {
                const raw = e.target.value;
                setRevenueDraft(raw);
                if (raw !== '') {
                  onChangeMachineRevenue(Math.max(0, Math.round(Number(raw) || 0)));
                }
              }}
              onBlur={() => {
                if (revenueDraft === '') {
                  onChangeMachineRevenue(0);
                }
                setRevenueDraft(null);
              }}
              aria-label={`${machine.id}번 기계 실제 정산 매출액 입력`}
              className="w-full px-2 py-1 text-base font-bold text-right text-sky-300 font-mono-num bg-slate-950 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-sky-500"
            />
          </div>
          <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-slate-400 font-mono-num">
            <span>다이어리·분석 합산 기준</span>
            {machineSummary.totalTodaySales > 0 &&
              machineRevenue !== machineSummary.totalTodaySales && (
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    setRevenueDraft(null);
                    onChangeMachineRevenue(machineSummary.totalTodaySales);
                  }}
                  className="text-[10px] font-semibold text-sky-400 hover:text-sky-300 underline cursor-pointer"
                >
                  뽑힘산출({formatKRW(machineSummary.totalTodaySales)}) 적용
                </button>
              )}
          </div>
        </div>

        <div className="bg-slate-800/90 border border-slate-700/80 rounded-xl px-4 py-3">
          <p className="text-[11px] font-medium text-slate-400">금일 정산 순수익 (매출-순공급)</p>
          <p
            className={`mt-1 text-lg font-bold font-mono-num ${
              directNetProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}
          >
            {formatKRW(directNetProfit)}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400 font-mono-num">
            기계 투입 재고금액 {formatKRW(machineSummary.totalMachineValue)}
          </p>
        </div>
      </div>

      {/* 2x2 Quadrant Grid (1,2 Top Row | 3,4 Bottom Row) */}
      <div className={gridClass}>
        {slots.map((slot) => {
          const metrics = getSlotLiveMetrics(slot, activeDate);
          const cleanName = normalizeProductName(slot.productName);
          const warehouseStock = cleanName
            ? warehouseMap.get(cleanName.toLowerCase()) ?? 0
            : 0;
          const slotSupplyInfo = todaySlotSupplyMap.get(slot.slotIndex) ?? {
            qty: 0,
            amount: 0,
          };
          const isSupplyOpen = supplyingSlotIndex === slot.slotIndex;
          const parsedSupplyQty = Math.max(0, Math.round(Number(supplyInputQty) || 0));
          const isWarehouseInsufficient =
            !cleanName || warehouseStock <= 0 || parsedSupplyQty > warehouseStock;
          const salePriceValue =
            salePriceDrafts[slot.slotIndex] !== undefined
              ? salePriceDrafts[slot.slotIndex]
              : String(metrics.salePrice);
          const qtyValue =
            qtyDrafts[slot.slotIndex] !== undefined
              ? qtyDrafts[slot.slotIndex]
              : String(metrics.machineStock);
          const slotPar = Math.max(0, Math.round(Number(slot.parLevel) || 0));
          const parValue =
            parDrafts[slot.slotIndex] !== undefined
              ? parDrafts[slot.slotIndex]
              : String(slotPar);
          const hasSlotProduct = Boolean(cleanName || metrics.machineStock > 0);
          const baseline = showBaselineComparison
            ? getSlotBaselineStatus(metrics.machineStock, slotPar, hasSlotProduct)
            : null;

          return (
            <div
              key={slot.slotIndex}
              className={`bg-slate-800 border rounded-xl p-4 flex flex-col justify-between gap-3.5 transition-colors ${
                isSupplyOpen
                  ? 'border-blue-500'
                  : baseline?.state === 'dispensed'
                    ? 'border-rose-500/70'
                    : baseline?.state === 'excess'
                      ? 'border-emerald-500/40'
                      : 'border-slate-700'
              }`}
            >
              {/* Top Row: Slot Index + Top-Right Blue Badge (machineStock) & Linked warehouseStock Sub-text */}
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center justify-center w-6 h-6 rounded-md bg-slate-950 border border-slate-700 text-xs font-bold text-slate-100 font-mono-num">
                      {slot.slotIndex}
                    </span>
                    <span className="text-sm font-bold text-white">
                      {slot.slotIndex}번 칸
                    </span>
                  </div>
                  <p
                    className={`mt-1.5 text-xs font-medium tabular-nums ${
                      !cleanName
                        ? 'text-slate-400'
                        : warehouseStock <= 0
                          ? 'text-rose-400'
                          : warehouseStock < 5
                            ? 'text-amber-400'
                            : 'text-slate-300'
                    }`}
                  >
                    {cleanName
                      ? `보관 재고: ${formatNumber(warehouseStock)}개`
                      : '제품명 입력 또는 제품교환으로 세팅'}
                  </p>
                </div>

                {/* Top-Right Blue Badge: [잔여 n개] + [초기화] Button */}
                <div className="flex items-center gap-1.5 shrink-0">
                  <span className="inline-flex items-center px-2.5 py-1 rounded-md bg-blue-600 text-white text-xs font-bold font-mono-num shrink-0 shadow-xs">
                    잔여 {formatNumber(metrics.machineStock)}개
                  </span>

                  {confirmResetSlotIndex === slot.slotIndex ? (
                    <div className="inline-flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleConfirmSlotReset(slot)}
                        className="px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-white text-[11px] font-bold transition-colors whitespace-nowrap cursor-pointer"
                      >
                        확인
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetSlotIndex(null)}
                        className="px-2 py-1 rounded-md bg-slate-700 hover:bg-slate-600 text-slate-200 text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer"
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={
                        !cleanName &&
                        metrics.machineStock === 0 &&
                        metrics.todayPicked === 0 &&
                        slot.unitPrice === 0 &&
                        (slot.salePrice ?? 0) === 0
                      }
                      onClick={() => setConfirmResetSlotIndex(slot.slotIndex)}
                      title={`${slot.slotIndex}번 칸 제품명 및 수량 초기화`}
                      aria-label={`${slot.slotIndex}번 칸 초기화`}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-slate-900 hover:bg-rose-950/80 border border-slate-600 hover:border-rose-500/70 text-slate-300 hover:text-rose-300 text-xs font-semibold transition-colors disabled:opacity-35 disabled:pointer-events-none whitespace-nowrap cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>초기화</span>
                    </button>
                  )}
                </div>
              </div>

              {/* 1종 / 4종 only: [현재 잔여 / 기준수량] Comparison & Inline Baseline Editor */}
              {baseline && (
                <div
                  className={`rounded-lg border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num ${
                    baseline.state === 'dispensed'
                      ? 'bg-rose-950/35 border-rose-500/40'
                      : baseline.state === 'excess'
                        ? 'bg-emerald-950/25 border-emerald-500/35'
                        : 'bg-slate-950/70 border-slate-700/80'
                  }`}
                >
                  <div className="flex items-center gap-1.5">
                    <span className="text-slate-400">잔여</span>
                    <strong
                      className={
                        baseline.state === 'dispensed'
                          ? 'text-rose-300 text-sm'
                          : baseline.state === 'excess'
                            ? 'text-emerald-300 text-sm'
                            : 'text-white text-sm'
                      }
                    >
                      {formatNumber(metrics.machineStock)}
                    </strong>
                    <span className="text-slate-500">/</span>
                    <label
                      htmlFor={`panel-par-${machine.id}-${slot.slotIndex}`}
                      className="text-slate-400 cursor-pointer"
                    >
                      기준
                    </label>
                    <input
                      id={`panel-par-${machine.id}-${slot.slotIndex}`}
                      type="number"
                      min={0}
                      value={parValue}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setParDrafts((prev) => ({ ...prev, [slot.slotIndex]: raw }));
                        if (raw !== '') {
                          onUpdateSlot(slot.slotIndex, {
                            parLevel: Math.max(0, Math.round(Number(raw) || 0)),
                          });
                        }
                      }}
                      onBlur={() => {
                        setParDrafts((prev) => {
                          const next = { ...prev };
                          delete next[slot.slotIndex];
                          return next;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          e.currentTarget.blur();
                        }
                      }}
                      aria-label={`${slot.slotIndex}번 칸 기준수량`}
                      className="w-12 px-1.5 py-0.5 text-center text-xs font-bold text-white bg-slate-900 border border-slate-600 hover:border-blue-400 rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <span className="text-slate-400">개</span>
                  </div>

                  <span
                    className={`inline-flex items-center px-2 py-0.5 text-[11px] rounded border whitespace-nowrap font-sans ${getDarkBaselineBadgeClasses(
                      baseline.state
                    )}`}
                  >
                    {baseline.badgeText}
                  </span>
                </div>
              )}

              {/* Product Name Input (IME Safe) */}
              <div>
                <label className="block text-[11px] font-medium text-slate-400 mb-1">
                  사입 제품명
                </label>
                <ImeTextInput
                  value={slot.productName}
                  onChangeValue={(nextName) => onProductInput(slot.slotIndex, nextName)}
                  suggestions={knownProducts}
                  placeholder="제품명 한글 입력..."
                  ariaLabel={`${slot.slotIndex}번 칸 사입 제품명`}
                  className="w-full px-3 py-2 text-sm font-medium text-white bg-slate-950 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent"
                />
              </div>

              {/* Unit Cost, Sale Price & Direct Machine Stock Edit */}
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    사입 단가
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={100}
                    value={slot.unitPrice}
                    onChange={(e) =>
                      onUpdateSlot(slot.slotIndex, {
                        unitPrice: Math.max(0, Math.round(Number(e.target.value) || 0)),
                      })
                    }
                    className="w-full px-2 py-1.5 text-xs font-semibold text-right text-slate-100 font-mono-num bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    판매가
                  </label>
                  <input
                    type="number"
                    min={0}
                    step={500}
                    value={salePriceValue}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setSalePriceDrafts((prev) => ({ ...prev, [slot.slotIndex]: raw }));
                      if (raw !== '') {
                        onUpdateSlot(slot.slotIndex, {
                          salePrice: Math.max(0, Math.round(Number(raw) || 0)),
                        });
                      }
                    }}
                    onBlur={() => {
                      setSalePriceDrafts((prev) => {
                        const next = { ...prev };
                        delete next[slot.slotIndex];
                        return next;
                      });
                    }}
                    className="w-full px-2 py-1.5 text-xs font-semibold text-right text-sky-300 font-mono-num bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-medium text-slate-400 mb-1">
                    기계 수량 (조정)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={qtyValue}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setQtyDrafts((prev) => ({ ...prev, [slot.slotIndex]: raw }));
                      if (raw !== '') {
                        onUpdateSlot(slot.slotIndex, {
                          quantity: Math.max(0, Math.round(Number(raw) || 0)),
                        });
                      }
                    }}
                    onBlur={() => {
                      setQtyDrafts((prev) => {
                        const next = { ...prev };
                        delete next[slot.slotIndex];
                        return next;
                      });
                    }}
                    className="w-full px-2 py-1.5 text-xs font-bold text-right text-white font-mono-num bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
              </div>

              {/* Per-Slot Live Supplied & Picked (Both Editable) + Profit Summary */}
              <div className="bg-slate-950/70 border border-slate-700/70 rounded-lg px-3 py-2.5 space-y-2 text-xs">
                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800">
                  <div className="text-slate-300">
                    <span className="font-medium">금일 공급(보충)</span>
                    <span className="text-amber-400/90 ml-1.5 font-mono-num">
                      {formatKRW(slotSupplyInfo.amount)}
                    </span>
                  </div>

                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={slotSupplyInfo.qty <= 0}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSuppliedDrafts((prev) => {
                          const next = { ...prev };
                          delete next[slot.slotIndex];
                          return next;
                        });
                        onSetSlotSupplied(slot, slotSupplyInfo.qty - 1);
                      }}
                      title="공급 수량 -1 되돌리기"
                      aria-label={`${slot.slotIndex}번 칸 공급 수량 1 감소`}
                      className="w-6 h-6 inline-flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={slotSupplyInfo.qty + Math.max(0, warehouseStock)}
                      disabled={!cleanName && slotSupplyInfo.qty === 0}
                      value={
                        suppliedDrafts[slot.slotIndex] !== undefined
                          ? suppliedDrafts[slot.slotIndex]
                          : String(slotSupplyInfo.qty)
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        setSuppliedDrafts((prev) => ({ ...prev, [slot.slotIndex]: raw }));
                      }}
                      onBlur={() =>
                        commitSuppliedDraft(slot, slotSupplyInfo.qty, warehouseStock)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      aria-label={`${slot.slotIndex}번 칸 금일 공급 보충 수량 수정`}
                      className="w-14 px-1.5 py-0.5 text-center text-xs font-bold text-amber-300 font-mono-num bg-slate-900 border border-slate-600 rounded focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-40"
                    />
                    <button
                      type="button"
                      disabled={!cleanName || warehouseStock <= 0}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setSuppliedDrafts((prev) => {
                          const next = { ...prev };
                          delete next[slot.slotIndex];
                          return next;
                        });
                        onSetSlotSupplied(slot, slotSupplyInfo.qty + 1);
                      }}
                      title="보관 재고에서 공급 수량 1 증가"
                      aria-label={`${slot.slotIndex}번 칸 공급 수량 1 증가`}
                      className="w-6 h-6 inline-flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-800">
                  <div className="text-slate-300">
                    <span className="font-medium">금일 출고(뽑힘)</span>
                    <span className="text-slate-500 ml-1.5 font-mono-num">
                      (누적 {formatNumber(metrics.totalPicked)})
                    </span>
                  </div>

                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      disabled={metrics.todayPicked <= 0}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setPickedDrafts((prev) => {
                          const next = { ...prev };
                          delete next[slot.slotIndex];
                          return next;
                        });
                        onSetSlotPicked(slot, metrics.todayPicked - 1);
                      }}
                      title="실수로 뽑힘 클릭 시 -1 되돌리기"
                      aria-label={`${slot.slotIndex}번 칸 뽑힘 수량 1 감소`}
                      className="w-6 h-6 inline-flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={metrics.todayPicked + metrics.machineStock}
                      value={
                        pickedDrafts[slot.slotIndex] !== undefined
                          ? pickedDrafts[slot.slotIndex]
                          : String(metrics.todayPicked)
                      }
                      onChange={(e) => {
                        const raw = e.target.value;
                        setPickedDrafts((prev) => ({ ...prev, [slot.slotIndex]: raw }));
                      }}
                      onBlur={() =>
                        commitPickedDraft(slot, metrics.todayPicked, metrics.machineStock)
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.currentTarget.blur();
                        }
                      }}
                      aria-label={`${slot.slotIndex}번 칸 금일 뽑힘 출고 수량 수정`}
                      className="w-14 px-1.5 py-0.5 text-center text-xs font-bold text-white font-mono-num bg-slate-900 border border-slate-600 rounded focus:outline-none focus:ring-2 focus:ring-rose-500"
                    />
                    <button
                      type="button"
                      disabled={metrics.machineStock <= 0}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setPickedDrafts((prev) => {
                          const next = { ...prev };
                          delete next[slot.slotIndex];
                          return next;
                        });
                        onPickSlot(slot);
                      }}
                      title="뽑힘 수량 1 증가"
                      aria-label={`${slot.slotIndex}번 칸 뽑힘 수량 1 증가`}
                      className="w-6 h-6 inline-flex items-center justify-center rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 disabled:opacity-35 disabled:pointer-events-none cursor-pointer"
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-y-1">
                  <div className="text-slate-400">
                    예상 원가{' '}
                    <strong className="text-slate-200 font-mono-num ml-1">
                      {formatKRW(metrics.todayCost)}
                    </strong>
                  </div>
                  <div className="text-right text-slate-400">
                    뽑힘 매출(참고){' '}
                    <strong className="text-sky-400 font-mono-num ml-1">
                      {formatKRW(metrics.todaySales)}
                    </strong>
                  </div>
                  <div className="text-slate-400">
                    기계 재고금액{' '}
                    <strong className="text-slate-300 font-mono-num ml-1">
                      {formatKRW(metrics.machineStockValue)}
                    </strong>
                  </div>
                  <div className="text-right text-slate-400">
                    뽑힘 손익(참고){' '}
                    <strong
                      className={`font-mono-num ml-1 ${
                        metrics.todayNetProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'
                      }`}
                    >
                      {formatKRW(metrics.todayNetProfit)}
                    </strong>
                  </div>
                </div>
              </div>

              {/* Inline Supply Drawer when [공급] button is clicked */}
              {isSupplyOpen && (
                <div className="bg-slate-950 border border-blue-500/70 rounded-lg p-3 space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-blue-300">
                      보관 재고 → {slot.slotIndex}번 칸 공급
                    </span>
                    <span className="font-mono-num text-slate-300">
                      보관 보유 {formatNumber(warehouseStock)}개
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={0}
                      value={supplyInputQty}
                      onChange={(e) => setSupplyInputQty(e.target.value)}
                      aria-label="보충 수량"
                      className="w-20 px-2.5 py-1.5 text-xs font-bold text-right text-white font-mono-num bg-slate-900 border border-slate-700 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="flex items-center gap-1">
                      {[1, 5].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            setSupplyInputQty((prev) => {
                              const current = Math.max(0, Math.round(Number(prev) || 0));
                              return String(current + preset);
                            })
                          }
                          className="px-2.5 py-1 text-[11px] font-semibold font-mono-num text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded cursor-pointer"
                        >
                          +{preset}
                        </button>
                      ))}
                    </div>
                    <span className="ml-auto text-[11px] font-mono-num text-amber-300">
                      공급가 +{formatKRW(parsedSupplyQty * metrics.unitPrice)}
                    </span>
                  </div>

                  {isWarehouseInsufficient && (
                    <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded bg-rose-950/70 border border-rose-700/70 text-[11px] text-rose-300">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                      <span>
                        {!cleanName
                          ? '먼저 제품명을 입력해 주세요.'
                          : warehouseStock <= 0
                            ? '보관 재고가 0개입니다. 사입·재고관리에서 먼저 입고해 주세요.'
                            : `보관 재고가 부족합니다. (현재 보유: ${formatNumber(warehouseStock)}개)`}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setSupplyingSlotIndex(null)}
                      className="px-3 py-1.5 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-md cursor-pointer"
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      disabled={isWarehouseInsufficient || parsedSupplyQty <= 0}
                      onClick={() => handleConfirmSupply(slot, warehouseStock)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none rounded-md cursor-pointer"
                    >
                      보충 실행
                    </button>
                  </div>
                </div>
              )}

              {/* Primary Action Buttons: [공급], [제품교환], [뽑힘 (-1)] */}
              <div className="grid grid-cols-3 gap-2 pt-0.5">
                <button
                  type="button"
                  onClick={() =>
                    isSupplyOpen
                      ? setSupplyingSlotIndex(null)
                      : openSupplyEditor(slot)
                  }
                  className="inline-flex items-center justify-center gap-1 py-2.5 px-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <PackagePlus className="w-3.5 h-3.5 shrink-0" />
                  <span>공급</span>
                </button>

                <button
                  type="button"
                  onClick={() => openExchangeModal(slot)}
                  className="inline-flex items-center justify-center gap-1 py-2.5 px-2 text-xs font-bold text-slate-100 bg-slate-700 hover:bg-slate-600 border border-slate-600 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-amber-400" />
                  <span>제품교환</span>
                </button>

                <button
                  type="button"
                  disabled={metrics.machineStock <= 0}
                  onClick={() => {
                    setPickedDrafts((prev) => {
                      const next = { ...prev };
                      delete next[slot.slotIndex];
                      return next;
                    });
                    onPickSlot(slot);
                  }}
                  className="inline-flex items-center justify-center gap-1 py-2.5 px-2 text-xs font-bold text-white bg-rose-600 hover:bg-rose-500 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>뽑힘 (-1)</span>
                </button>
              </div>
            </div>
          );
        })}
      </div>

      {/* Daily Note (결산/오차 메모) + Today's Machine Supply & Exchange Logs */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 pt-2 border-t border-slate-800">
        <div className="lg:col-span-5 bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-200">
              {activeDate} 결산 · 재고 오차 메모
            </label>
            <span className="text-[11px] text-slate-500 font-mono-num">
              {dailyNote.length}/300
            </span>
          </div>
          <ImeTextInput
            key={`${activeDate}-${machine.id}`}
            value={dailyNote}
            onChangeValue={onChangeDailyNote}
            placeholder="정산 금액 오차 사유, 재고 수량 보정, 제품교환 메모 입력..."
            ariaLabel="일일 결산 및 재고 오차 메모"
            className="w-full px-3 py-2 text-xs text-slate-100 bg-slate-900 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="lg:col-span-7 bg-slate-950/70 border border-slate-800 rounded-xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold text-slate-200">
              {machine.id}번 기계 금일 투입 · 제품교환 이력 ({todayMachineLogs.length}건)
            </h3>
            <span className="text-[11px] font-mono-num text-amber-400">
              보충 원가 {formatKRW(todayMachineSupplyAmount)}
            </span>
          </div>

          {todayMachineLogs.length === 0 ? (
            <p className="text-[11px] text-slate-500 py-2">
              {activeDate} 날짜에 기록된 투입 또는 제품교환/회수 이력이 없습니다.
            </p>
          ) : (
            <div className="max-h-40 overflow-y-auto clean-scroll divide-y divide-slate-800/80 text-xs">
              {todayMachineLogs.map((log) => {
                const isReturn = log.type === 'return';
                const isInitial = log.type === 'initial';
                const isDispense = log.type === 'dispense';
                return (
                  <div
                    key={log.id}
                    className="py-2 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono-num text-slate-400">
                          {log.slotIndex}번칸
                        </span>
                        <span
                          className={`px-1.5 py-0.5 text-[10px] font-semibold rounded ${
                            isReturn
                              ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/60'
                              : isInitial
                                ? 'bg-blue-950 text-blue-300 border border-blue-700/60'
                                : isDispense
                                  ? 'bg-rose-950 text-rose-300 border border-rose-700/60'
                                  : 'bg-amber-950 text-amber-300 border border-amber-700/60'
                          }`}
                        >
                          {isReturn
                            ? '반납·회수'
                            : isInitial
                              ? '[초기]'
                              : isDispense
                                ? '[배출]'
                                : '[보충]'}
                        </span>
                        <span className="font-medium text-slate-100 truncate">
                          {log.productName}
                        </span>
                      </div>
                      {log.memo && (
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">{log.memo}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0 font-mono-num">
                      <span
                        className={
                          isReturn
                            ? 'text-emerald-300'
                            : isDispense
                              ? 'text-rose-300'
                              : isInitial
                                ? 'text-blue-300'
                                : 'text-amber-300'
                        }
                      >
                        {isReturn
                          ? `+${formatNumber(log.quantity)}개(보관)`
                          : isDispense
                            ? `-${formatNumber(log.quantity)}개`
                            : `+${formatNumber(log.quantity)}개`}
                      </span>
                      <span className="text-slate-400">
                        {isReturn
                          ? `-${formatKRW(log.totalAmount)}`
                          : isDispense
                            ? '출고'
                            : formatKRW(log.totalAmount)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onDeleteSupplyLog(log.id)}
                        title="이력 삭제 및 재고 복원"
                        aria-label="투입, 반납 또는 배출 이력 삭제"
                        className="p-1 text-slate-500 hover:text-rose-400 rounded cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* 제품교환 Modal */}
      {exchangeTargetSlot && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="exchange-modal-title"
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden text-slate-100">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-amber-400" />
                <h2 id="exchange-modal-title" className="text-sm font-bold text-white">
                  {machine.id}번 기계 · {exchangeTargetSlot.slotIndex}번 칸 제품교환
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setExchangeTargetSlot(null)}
                aria-label="제품교환 창 닫기"
                className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs">
              {/* Step 1: Old Product Auto-Return Notice */}
              <div className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 space-y-1">
                <p className="text-[11px] font-semibold text-emerald-400">
                  1단계 · 기존 제품 보관 재고 자동 반납
                </p>
                <p className="text-slate-200">
                  현재 제품:{' '}
                  <strong>{exchangeOldName || '(비어 있음)'}</strong> · 기계 잔여{' '}
                  <strong className="font-mono-num text-blue-400">
                    {formatNumber(exchangeOldQty)}개
                  </strong>
                </p>
                <p className="text-[11px] text-slate-400">
                  교환 실행 시 기존 잔여 수량({formatNumber(exchangeOldQty)}개)은 보관 재고로 자동 반납(0개 처리)되고 회수 이력이 기록됩니다.
                </p>
              </div>

              {/* Step 2: New Product Selection & Supply */}
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11px] font-semibold text-blue-400">
                    2단계 · 새 제품 선택 및 보관 재고 공급
                  </p>
                  {exchangeCleanNew && (
                    <span
                      className={`font-mono-num text-[11px] font-semibold ${
                        exchangeAvailableStock <= 0 ? 'text-rose-400' : 'text-slate-300'
                      }`}
                    >
                      보관 재고: {formatNumber(exchangeAvailableStock)}개
                    </span>
                  )}
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    새 제품명 (한글 입력 · 목록 선택)
                  </label>
                  <ImeTextInput
                    value={exchangeNewName}
                    onChangeValue={handleExchangeProductNameChange}
                    suggestions={knownProducts}
                    placeholder="교체할 새 제품명 입력..."
                    ariaLabel="교체할 새 제품명"
                    className="w-full px-3 py-2 text-sm text-white bg-slate-950 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      공급 수량 (개)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={exchangeSupplyQty}
                      onChange={(e) => setExchangeSupplyQty(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-bold text-right text-white font-mono-num bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                    <div className="mt-1.5 flex items-center gap-1">
                      {[1, 5].map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() =>
                            setExchangeSupplyQty((prev) => {
                              const cur = Math.max(0, Math.round(Number(prev) || 0));
                              return String(cur + preset);
                            })
                          }
                          className="flex-1 py-1 text-[11px] font-semibold font-mono-num text-slate-200 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded cursor-pointer"
                        >
                          +{preset}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      사입 단가 (원)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      value={exchangeUnitPrice}
                      onChange={(e) => setExchangeUnitPrice(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-semibold text-right text-slate-100 font-mono-num bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>

                  <div>
                    <label className="block text-[11px] text-slate-400 mb-1">
                      판매가 (원)
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={exchangeSalePrice}
                      onChange={(e) => setExchangeSalePrice(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs font-semibold text-right text-sky-300 font-mono-num bg-slate-950 border border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">
                    교환 · 회수 메모 (선택)
                  </label>
                  <ImeTextInput
                    value={exchangeMemo}
                    onChangeValue={setExchangeMemo}
                    placeholder="예: 신상품 교체 및 잔여분 창고 회수"
                    ariaLabel="제품교환 메모"
                    className="w-full px-3 py-1.5 text-xs text-slate-100 bg-slate-950 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>

                {isExchangeStockInsufficient && (
                  <div className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-rose-950/70 border border-rose-700/70 text-[11px] text-rose-300">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-rose-400" />
                    <span>
                      새 제품의 보관 재고가 부족합니다. (현재 보관 재고:{' '}
                      {formatNumber(exchangeAvailableStock)}개)
                    </span>
                  </div>
                )}
              </div>

              <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2">
                {(exchangeOldName || exchangeOldQty > 0) ? (
                  <button
                    type="button"
                    onClick={() => {
                      onExchangeSlotProduct(exchangeTargetSlot, {
                        newProductName: '',
                        supplyQty: 0,
                        unitPrice: 0,
                        salePrice: 0,
                        memo: exchangeMemo,
                      });
                      setExchangeTargetSlot(null);
                    }}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-semibold text-emerald-300 bg-emerald-950/60 hover:bg-emerald-900/70 border border-emerald-700/60 rounded-lg cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>기존 제품만 회수 (비우기)</span>
                  </button>
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setExchangeTargetSlot(null)}
                    className="px-3.5 py-2 text-xs font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg cursor-pointer"
                  >
                    취소
                  </button>
                  <button
                    type="button"
                    disabled={!exchangeCleanNew || isExchangeStockInsufficient}
                    onClick={() => {
                      onExchangeSlotProduct(exchangeTargetSlot, {
                        newProductName: exchangeCleanNew,
                        supplyQty: exchangeParsedQty,
                        unitPrice: exchangeParsedUnitPrice,
                        salePrice: exchangeParsedSalePrice,
                        memo: exchangeMemo,
                      });
                      setExchangeTargetSlot(null);
                    }}
                    className="px-4 py-2 text-xs font-bold text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 disabled:pointer-events-none rounded-lg cursor-pointer"
                  >
                    교환 · 공급 실행
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

