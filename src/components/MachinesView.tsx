import React, { useEffect, useMemo, useState } from 'react';
import { Search, Plus, Minus, RotateCcw } from 'lucide-react';
import type {
  AppState,
  MachineConfig,
  MachineSlot,
  MachineType,
  SupplyLogItem,
} from '../types';
import {
  computeInventorySummaries,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getKnownProductNames,
  getTodayStr,
  lookupProductUnitPrice,
  MACHINE_SLOT_CAPACITY,
  MACHINE_TYPE_LABELS,
  MACHINE_TYPE_SHORT,
} from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';
import { MachineQuadPanel } from './MachineQuadPanel';

interface MachinesViewProps {
  state: AppState;
  onUpdateMachine: (machineId: number, updater: (m: MachineConfig) => MachineConfig) => void;
  onChangeMachineType: (machineId: number, newType: MachineType) => void;
  onAdjustMachineCount: (delta: number) => void;
  onUpdateMachineRevenue: (dateStr: string, machineId: number, amount: number) => void;
  onPickSlot: (dateStr: string, machineId: number, slotIndex: number) => void;
  onSetSlotPicked: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    nextTodayPicked: number
  ) => void;
  onSetSlotSupplied: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    nextTodaySupplied: number
  ) => void;
  onQuickReplenishSlot: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    productName: string,
    quantity: number,
    unitPrice: number
  ) => void;
  onExchangeSlotProduct: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    payload: {
      newProductName: string;
      supplyQty: number;
      unitPrice: number;
      salePrice?: number;
      memo?: string;
    }
  ) => void;
  onResetSlot: (machineId: number, slotIndex: number) => void;
  onResetMachineSlots: (machineId: number) => void;
  onDeleteSupplyLog: (dateStr: string, logId: string) => void;
  onUpdateDailyNote: (dateStr: string, note: string) => void;
}

type MachineFilter = 'all' | 'active' | 'inactive' | 'low';

export const MachinesView: React.FC<MachinesViewProps> = ({
  state,
  onUpdateMachine,
  onChangeMachineType,
  onAdjustMachineCount,
  onUpdateMachineRevenue,
  onPickSlot,
  onSetSlotPicked,
  onSetSlotSupplied,
  onQuickReplenishSlot,
  onExchangeSlotProduct,
  onResetSlot,
  onResetMachineSlots,
  onDeleteSupplyLog,
  onUpdateDailyNote,
}) => {
  const [filter, setFilter] = useState<MachineFilter>('all');
  const [selectedMachineId, setSelectedMachineId] = useState<number>(1);
  const [slotSearch, setSlotSearch] = useState<string>('');
  const [hideEmptyLockerSlots, setHideEmptyLockerSlots] = useState<boolean>(false);
  const [replenishDate, setReplenishDate] = useState<string>(getTodayStr());
  const [confirmResetAll, setConfirmResetAll] = useState<boolean>(false);

  useEffect(() => {
    setConfirmResetAll(false);
  }, [selectedMachineId]);

  const knownProducts = useMemo(() => getKnownProductNames(state), [state]);
  const { products: inventoryProducts } = useMemo(
    () => computeInventorySummaries(state),
    [state]
  );

  const { warehouseMap, unitPriceMap } = useMemo(() => {
    const wMap = new Map<string, number>();
    const pMap = new Map<string, number>();
    for (const p of inventoryProducts) {
      const key = p.productName.toLowerCase();
      wMap.set(key, p.warehouseQty);
      if (p.latestUnitPrice > 0) {
        pMap.set(key, p.latestUnitPrice);
      }
    }
    return { warehouseMap: wMap, unitPriceMap: pMap };
  }, [inventoryProducts]);

  const aggregateStats = useMemo(() => {
    let activeCount = 0;
    let lowCount = 0;

    for (const m of state.machines) {
      if (m.active) {
        activeCount += 1;
        if (m.slots.some((s) => s.productName.trim() && s.quantity < s.parLevel)) {
          lowCount += 1;
        }
      }
    }
    return { activeCount, lowCount };
  }, [state.machines]);

  const filteredMachines = useMemo(() => {
    return state.machines.filter((m) => {
      if (filter === 'active') return m.active;
      if (filter === 'inactive') return !m.active;
      if (filter === 'low') {
        return m.active && m.slots.some((s) => s.productName.trim() && s.quantity < s.parLevel);
      }
      return true;
    });
  }, [state.machines, filter]);

  const selectedMachine =
    state.machines.find((m) => m.id === selectedMachineId) ?? state.machines[0];

  const {
    todayMachineSupplyAmount,
    todayMachineReturnAmount,
    todaySlotSupplyMap,
    todayMachineLogs,
  } = useMemo(() => {
    const logs = state.dailyRecords[replenishDate]?.supplyLogs ?? [];
    let machineNet = 0;
    let machineReturn = 0;
    const machineLogs: SupplyLogItem[] = [];
    const slotMap = new Map<number, { qty: number; amount: number }>();
    for (const l of logs) {
      if (l.machineId !== selectedMachine.id) continue;
      machineLogs.push(l);
      const amt = Number(l.totalAmount) || 0;
      const qty = Number(l.quantity) || 0;
      if (l.type === 'return') {
        machineNet -= amt;
        machineReturn += amt;
      } else if (l.type !== 'initial' && l.type !== 'dispense' && l.type !== 'recall') {
        machineNet += amt;
        const prev = slotMap.get(l.slotIndex) ?? { qty: 0, amount: 0 };
        slotMap.set(l.slotIndex, {
          qty: prev.qty + qty,
          amount: prev.amount + amt,
        });
      }
    }
    return {
      todayMachineSupplyAmount: machineNet,
      todayMachineReturnAmount: machineReturn,
      todaySlotSupplyMap: slotMap,
      todayMachineLogs: machineLogs,
    };
  }, [state.dailyRecords, replenishDate, selectedMachine.id]);

  const machineRevenuesForDate = state.dailyRecords[replenishDate]?.machineRevenues ?? {};
  const selectedMachineRevenue = machineRevenuesForDate[selectedMachine.id] ?? 0;
  const dailyNote = state.dailyRecords[replenishDate]?.note ?? '';

  const visibleSlots = useMemo(() => {
    const q = slotSearch.trim().toLowerCase();
    const sorted = [...selectedMachine.slots].sort((a, b) => a.slotIndex - b.slotIndex);
    return sorted.filter((s) => {
      if (
        selectedMachine.type === 'locker' &&
        hideEmptyLockerSlots &&
        !s.productName.trim() &&
        s.quantity === 0
      ) {
        return false;
      }
      if (q) {
        return (
          s.productName.toLowerCase().includes(q) ||
          String(s.slotIndex).includes(q)
        );
      }
      return true;
    });
  }, [selectedMachine, slotSearch, hideEmptyLockerSlots]);

  const updateSlot = (slotIndex: number, patch: Partial<MachineSlot>) => {
    onUpdateMachine(selectedMachine.id, (m) => ({
      ...m,
      slots: m.slots.map((s) => (s.slotIndex === slotIndex ? { ...s, ...patch } : s)),
    }));
  };

  const handleProductInput = (slotIndex: number, nextName: string) => {
    const fetchedPrice = lookupProductUnitPrice(nextName, state);
    updateSlot(slotIndex, {
      productName: nextName,
      ...(fetchedPrice !== null ? { unitPrice: fetchedPrice } : {}),
    });
  };

  const handleStepMachineCount = (delta: number) => {
    const nextLen = state.machines.length + delta;
    if (nextLen < 1 || nextLen > 100) return;
    if (delta < 0 && selectedMachineId > nextLen) {
      setSelectedMachineId(nextLen);
    }
    onAdjustMachineCount(delta);
  };

  return (
    <div className="space-y-6">
      {/* Header & Machine Count +/- Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            기계관리
          </h1>
          <p className="mt-1 text-xs text-slate-500">
            사용/미사용 설정, 기계 종류(1종류형 · 회전형(혼합) · 4종류형 · 관물대) 및 기계 수량을 관리합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-5 bg-white border border-slate-200 rounded-xl px-5 py-3">
          <div>
            <p className="text-[11px] text-slate-500">가동 기계</p>
            <p className="text-sm font-bold text-slate-900 font-mono-num">
              {aggregateStats.activeCount} / {state.machines.length}대
            </p>
          </div>
          <div className="h-8 w-px bg-slate-200" />
          <div className="flex items-center gap-3">
            <div>
              <p className="text-[11px] text-slate-500">기계 수량 조정</p>
              <p className="text-xs font-medium text-slate-700 font-mono-num">
                총 {state.machines.length}대 (기본 20대)
              </p>
            </div>
            <div className="inline-flex items-center gap-1 border border-slate-200 rounded-lg p-1 bg-slate-50">
              <button
                type="button"
                onClick={() => handleStepMachineCount(-1)}
                disabled={state.machines.length <= 1}
                aria-label="기계 수량 1대 감소"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <Minus className="w-4 h-4" />
              </button>
              <span className="w-10 text-center text-sm font-bold text-slate-900 font-mono-num">
                {state.machines.length}
              </span>
              <button
                type="button"
                onClick={() => handleStepMachineCount(1)}
                disabled={state.machines.length >= 100}
                aria-label="기계 수량 1대 증가"
                className="w-8 h-8 inline-flex items-center justify-center rounded-md bg-white border border-slate-200 text-slate-700 hover:bg-slate-100 disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
          {(
            [
              { id: 'all', label: `전체 (${state.machines.length})` },
              { id: 'active', label: `사용 중 (${aggregateStats.activeCount})` },
              {
                id: 'inactive',
                label: `미사용 (${state.machines.length - aggregateStats.activeCount})`,
              },
              { id: 'low', label: `보충 필요 (${aggregateStats.lowCount})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                filter === tab.id
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs text-slate-600">
          <span>정산 · 매출 기준일:</span>
          <input
            type="date"
            value={replenishDate}
            onChange={(e) => setReplenishDate(e.target.value)}
            className="px-2.5 py-1.5 text-xs font-mono-num bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* 2-Column Layout: Machine Selector Grid + Dark-Mode 4-Quadrant Console */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Machine List (Concise '1번', '2번'...) */}
        <div className="xl:col-span-4 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-2 gap-2.5 max-h-[880px] overflow-y-auto clean-scroll pr-1">
          {filteredMachines.map((m) => {
            const isSelected = m.id === selectedMachine.id;
            const totalQty = m.slots.reduce((acc, s) => acc + Math.max(0, s.quantity || 0), 0);
            const filledSlots = m.slots.filter((s) => s.productName.trim() || s.quantity > 0).length;
            const machineRev = machineRevenuesForDate[m.id] ?? 0;
            const hasLow =
              m.active && m.slots.some((s) => s.productName.trim() && s.quantity < s.parLevel);

            return (
              <div
                key={m.id}
                onClick={() => setSelectedMachineId(m.id)}
                className={`p-3 rounded-xl border transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-slate-900 border-slate-900 text-white'
                    : 'bg-white border-slate-200 hover:border-slate-300 text-slate-900'
                } ${!m.active ? 'opacity-65' : ''}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={`text-sm font-bold truncate ${
                      isSelected ? 'text-white' : 'text-slate-900'
                    }`}
                  >
                    {formatMachineLabel(m)}
                  </span>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onUpdateMachine(m.id, (prev) => ({ ...prev, active: !prev.active }));
                    }}
                    className={`px-2 py-0.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      m.active
                        ? isSelected
                          ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                          : 'bg-emerald-50 text-emerald-700 border border-emerald-200 hover:bg-emerald-100'
                        : isSelected
                          ? 'bg-slate-700 text-slate-300 hover:bg-slate-600'
                          : 'bg-slate-100 text-slate-500 border border-slate-200 hover:bg-slate-200'
                    }`}
                  >
                    {m.active ? '사용' : '미사용'}
                  </button>
                </div>

                <div
                  className={`mt-2 flex items-center justify-between text-[11px] ${
                    isSelected ? 'text-slate-300' : 'text-slate-500'
                  }`}
                >
                  <span>
                    {MACHINE_TYPE_SHORT[m.type]} · {filledSlots}/
                    {MACHINE_SLOT_CAPACITY[m.type]}칸
                  </span>
                  <span
                    className={`font-mono-num font-semibold ${
                      isSelected ? 'text-blue-400' : 'text-slate-800'
                    }`}
                  >
                    잔여 {formatNumber(totalQty)}개
                  </span>
                </div>

                {(machineRev > 0 || hasLow) && (
                  <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                    {machineRev > 0 ? (
                      <span
                        className={`font-mono-num font-medium ${
                          isSelected ? 'text-sky-400' : 'text-blue-700'
                        }`}
                      >
                        매출 {formatKRW(machineRev)}
                      </span>
                    ) : (
                      <span />
                    )}
                    {hasLow && (
                      <span
                        className={`font-medium ${
                          isSelected ? 'text-amber-400' : 'text-amber-700'
                        }`}
                      >
                        보충필요
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Right: Dark-Mode Machine Settings Console */}
        <section className="xl:col-span-8 bg-slate-900 border border-slate-800 text-slate-100 rounded-xl overflow-hidden">
          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex-1 min-w-[200px]">
                <div className="flex items-center gap-2 text-xs text-slate-400">
                  <span className="font-mono-num font-semibold text-blue-400">
                    {selectedMachine.id}번
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {selectedMachine.active ? '현재 가동 중 (사용)' : '현재 중지됨 (미사용)'}
                  </span>
                </div>
                <ImeTextInput
                  value={selectedMachine.name}
                  onChangeValue={(nextName) =>
                    onUpdateMachine(selectedMachine.id, (m) => ({
                      ...m,
                      name: nextName || `${m.id}번`,
                    }))
                  }
                  placeholder={`${selectedMachine.id}번 (별칭 입력 가능)`}
                  ariaLabel="기계 이름"
                  className="mt-1 w-full text-lg font-bold text-white bg-transparent border-b border-slate-700 hover:border-slate-500 focus:border-blue-500 focus:outline-none py-0.5"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {selectedMachine.slots.length > 1 &&
                  (confirmResetAll ? (
                    <div className="inline-flex items-center gap-1.5 bg-slate-950 border border-rose-500/60 rounded-lg px-2.5 py-1">
                      <span className="text-[11px] font-semibold text-rose-300">
                        전체 칸 초기화?
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          onResetMachineSlots(selectedMachine.id);
                          setConfirmResetAll(false);
                        }}
                        className="px-2 py-1 text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-500 rounded cursor-pointer"
                      >
                        확인
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmResetAll(false)}
                        className="px-2 py-1 text-[11px] font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded cursor-pointer"
                      >
                        취소
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={selectedMachine.slots.every(
                        (s) =>
                          !s.productName.trim() &&
                          s.quantity === 0 &&
                          s.unitPrice === 0 &&
                          (s.salePrice ?? 0) === 0
                      )}
                      onClick={() => setConfirmResetAll(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-slate-700 bg-slate-800 text-slate-200 hover:bg-rose-950/70 hover:border-rose-500/60 hover:text-rose-200 disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>전체 칸 초기화</span>
                    </button>
                  ))}

                <button
                  type="button"
                  onClick={() =>
                    onUpdateMachine(selectedMachine.id, (m) => ({ ...m, active: !m.active }))
                  }
                  className={`px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors cursor-pointer ${
                    selectedMachine.active
                      ? 'bg-emerald-600 text-white border-emerald-500 hover:bg-emerald-500'
                      : 'bg-slate-800 text-slate-300 border-slate-700 hover:bg-slate-700'
                  }`}
                >
                  {selectedMachine.active ? '사용 중 (클릭 시 미사용)' : '미사용 (클릭 시 사용)'}
                </button>
              </div>
            </div>

            {/* Machine Type Selector & Locker Search */}
            <div className="flex flex-wrap items-center justify-between gap-4 pt-2 border-t border-slate-800">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-400">기계 종류:</span>
                <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-950 border border-slate-800 rounded-lg">
                  {(['single', 'rotating', 'quad', 'locker'] as MachineType[]).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => onChangeMachineType(selectedMachine.id, t)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        selectedMachine.type === t
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {MACHINE_TYPE_LABELS[t]}
                    </button>
                  ))}
                </div>
              </div>

              {selectedMachine.type === 'locker' && (
                <div className="flex items-center gap-3 flex-1 justify-end min-w-[220px]">
                  <div className="relative flex-1 max-w-xs">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={slotSearch}
                      onChange={(e) => setSlotSearch(e.target.value)}
                      placeholder="칸 번호 또는 제품명 검색..."
                      className="w-full pl-8 pr-3 py-1.5 text-xs text-white bg-slate-950 border border-slate-700 rounded-lg placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-xs text-slate-300 cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={hideEmptyLockerSlots}
                      onChange={(e) => setHideEmptyLockerSlots(e.target.checked)}
                      className="rounded border-slate-600 bg-slate-950 text-blue-600"
                    />
                    <span>등록 칸만</span>
                  </label>
                </div>
              )}
            </div>
          </div>

          <MachineQuadPanel
            key={selectedMachine.id}
            machine={selectedMachine}
            slots={visibleSlots}
            activeDate={replenishDate}
            knownProducts={knownProducts}
            warehouseMap={warehouseMap}
            unitPriceMap={unitPriceMap}
            todayMachineSupplyAmount={todayMachineSupplyAmount}
            todayMachineReturnAmount={todayMachineReturnAmount}
            todaySlotSupplyMap={todaySlotSupplyMap}
            todayMachineLogs={todayMachineLogs}
            machineRevenue={selectedMachineRevenue}
            dailyNote={dailyNote}
            onChangeMachineRevenue={(amount) =>
              onUpdateMachineRevenue(replenishDate, selectedMachine.id, amount)
            }
            onChangeDailyNote={(note) => onUpdateDailyNote(replenishDate, note)}
            onUpdateSlot={updateSlot}
            onProductInput={handleProductInput}
            onPickSlot={(slot) => onPickSlot(replenishDate, selectedMachine.id, slot.slotIndex)}
            onSetSlotPicked={(slot, nextTodayPicked) =>
              onSetSlotPicked(replenishDate, selectedMachine.id, slot.slotIndex, nextTodayPicked)
            }
            onSetSlotSupplied={(slot, nextTodaySupplied) =>
              onSetSlotSupplied(
                replenishDate,
                selectedMachine.id,
                slot.slotIndex,
                nextTodaySupplied
              )
            }
            onSupplySlot={(slot, supplyQty) =>
              onQuickReplenishSlot(
                replenishDate,
                selectedMachine.id,
                slot.slotIndex,
                slot.productName.trim(),
                supplyQty,
                slot.unitPrice
              )
            }
            onExchangeSlotProduct={(slot, payload) =>
              onExchangeSlotProduct(replenishDate, selectedMachine.id, slot.slotIndex, payload)
            }
            onResetSlot={(slot) => onResetSlot(selectedMachine.id, slot.slotIndex)}
            onDeleteSupplyLog={(logId) => onDeleteSupplyLog(replenishDate, logId)}
          />
        </section>
      </div>
    </div>
  );
};
