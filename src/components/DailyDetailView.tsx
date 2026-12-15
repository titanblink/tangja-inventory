import React, { useEffect, useMemo, useState } from 'react';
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
import type { AppState, MachineConfig, MachineSlot, MachineType, SupplyLogItem } from '../types';
import {
  computeDaySummary,
  computeInventorySummaries,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getKnownProductNames,
  getSlotBaselineStatus,
  getSlotLiveMetrics,
  getWeekdayKo,
  isBaselineTargetMachineType,
  lookupProductUnitPrice,
  type SlotBaselineState,
} from '../utils/calculations';
import { ImeTextInput } from './ImeTextInput';

const DAILY_MACHINE_TYPE_LABELS: Record<MachineType, string> = {
  single: '1종',
  quad: '4종',
  rotating: '회전판',
  locker: '관물대',
};

const DAILY_MACHINE_TYPE_OPTIONS: Array<{ value: MachineType; label: string }> = [
  { value: 'single', label: '1종' },
  { value: 'quad', label: '4종' },
  { value: 'rotating', label: '회전판' },
  { value: 'locker', label: '관물대' },
];

interface QuadSlotDraft {
  productName: string;
  unitPrice: string;
  replenishQty: string;
  dispenseQty: string;
  initialQty: string;
}

interface DailyDetailViewProps {
  state: AppState;
  dateStr: string;
  onBackToDiary: () => void;
  onSelectDate: (nextDate: string) => void;
  onUpdateMachineRevenue: (dateStr: string, machineId: number, amount: number) => void;
  onChangeMachineType: (machineId: number, newType: MachineType) => void;
  onUpdateSlotParLevel: (machineId: number, slotIndex: number, nextParLevel: number) => void;
  onAddSupplyLog: (dateStr: string, item: Omit<SupplyLogItem, 'id'>) => void;
  onApplyQuantitySettlement: (
    dateStr: string,
    payload: {
      machineId: number;
      slotIndex: number;
      productName: string;
      replenishQty: number;
      dispenseQty: number;
      unitPrice: number;
    }
  ) => void;
  onApplyBatchQuantitySettlement: (
    dateStr: string,
    machineId: number,
    entries: Array<{
      slotIndex: number;
      productName: string;
      replenishQty: number;
      dispenseQty: number;
      unitPrice: number;
    }>
  ) => void;
  onAddBatchInitialLogs: (
    dateStr: string,
    machineId: number,
    entries: Array<{
      slotIndex: number;
      productName: string;
      quantity: number;
      unitPrice: number;
    }>
  ) => void;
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
  onChangeMachineType,
  onUpdateSlotParLevel,
  onAddSupplyLog,
  onApplyQuantitySettlement,
  onApplyBatchQuantitySettlement,
  onAddBatchInitialLogs,
  onDeleteSupplyLog,
  onResetDayAmounts,
  onUpdateDailyNote,
  onOpenInventoryForDate,
}) => {
  const [showInactive, setShowInactive] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [parDrafts, setParDrafts] = useState<Record<string, string>>({});

  const activeMachines = useMemo(
    () =>
      state.machines
        .filter((m) => (showInactive ? true : m.active))
        .sort((a, b) => a.id - b.id),
    [state.machines, showInactive]
  );

  const firstActiveMachineId = activeMachines[0]?.id ?? state.machines[0]?.id ?? 1;
  const [selectedMachineId, setSelectedMachineId] = useState<number>(firstActiveMachineId);
  const [selectedSlotIndex, setSelectedSlotIndex] = useState<number>(1);
  const [panelTab, setPanelTab] = useState<'settlement' | 'initial'>('settlement');
  const [productName, setProductName] = useState<string>('');
  const [replenishQty, setReplenishQty] = useState<string>('0');
  const [dispenseQty, setDispenseQty] = useState<string>('0');
  const [initialQty, setInitialQty] = useState<string>('10');
  const [manualUnitPrice, setManualUnitPrice] = useState<string>('');
  const [quadDrafts, setQuadDrafts] = useState<Record<number, QuadSlotDraft>>({});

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

  const isSlotFilled = (slot?: MachineSlot): boolean =>
    Boolean(slot && (slot.productName.trim() !== '' || (slot.quantity || 0) > 0));

  const buildQuadDraftsForMachine = (machine?: MachineConfig): Record<number, QuadSlotDraft> => {
    const next: Record<number, QuadSlotDraft> = {};
    if (!machine) return next;
    for (const s of machine.slots) {
      const filled = isSlotFilled(s);
      const matchedPrice = filled ? lookupProductUnitPrice(s.productName, state) : null;
      const priceStr =
        matchedPrice !== null
          ? String(matchedPrice)
          : s.unitPrice > 0
            ? String(s.unitPrice)
            : '';
      next[s.slotIndex] = {
        productName: filled ? s.productName : '',
        unitPrice: priceStr,
        replenishQty: '0',
        dispenseQty: '0',
        initialQty: s.quantity > 0 ? String(s.quantity) : '10',
      };
    }
    return next;
  };

  const syncFormForMachineSlot = (machineId: number, slot?: MachineSlot, machineObj?: MachineConfig) => {
    setSelectedMachineId(machineId);
    setReplenishQty('0');
    setDispenseQty('0');
    if (machineObj) {
      setQuadDrafts(buildQuadDraftsForMachine(machineObj));
    }
    if (!slot) {
      setSelectedSlotIndex(1);
      setProductName('');
      setManualUnitPrice('');
      return;
    }
    setSelectedSlotIndex(slot.slotIndex);
    if (isSlotFilled(slot)) {
      setProductName(slot.productName);
      const price = lookupProductUnitPrice(slot.productName, state);
      setManualUnitPrice(
        price !== null
          ? String(price)
          : slot.unitPrice > 0
            ? String(slot.unitPrice)
            : ''
      );
    } else {
      setProductName('');
      setManualUnitPrice('');
    }
  };

  const handleMachineSelectChange = (nextMachineId: number) => {
    const m = state.machines.find((item) => item.id === nextMachineId) ?? state.machines[0];
    if (!m) {
      syncFormForMachineSlot(1, undefined);
      return;
    }
    const targetSlot =
      m.slots.length > 0 ? m.slots.find((s) => isSlotFilled(s)) ?? m.slots[0] : undefined;
    syncFormForMachineSlot(m.id, targetSlot, m);
  };

  useEffect(() => {
    const exists = state.machines.some((m) => m.id === selectedMachineId);
    const targetId = exists ? selectedMachineId : firstActiveMachineId;
    const m = state.machines.find((item) => item.id === targetId);
    if (!m) return;
    const targetSlot =
      m.slots.length > 0 ? m.slots.find((s) => isSlotFilled(s)) ?? m.slots[0] : undefined;
    syncFormForMachineSlot(m.id, targetSlot, m);
    // Sync form defaults when opening, switching stores, or changing selected machine type
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activeStoreId, selectedMachine?.type]);

  const handleSlotSelectChange = (slotIdx: number) => {
    setSelectedSlotIndex(slotIdx);
    setReplenishQty('0');
    setDispenseQty('0');
    const slot = selectedMachine?.slots.find((s) => s.slotIndex === slotIdx);
    if (slot && isSlotFilled(slot)) {
      setProductName(slot.productName);
      const price = lookupProductUnitPrice(slot.productName, state);
      setManualUnitPrice(
        price !== null ? String(price) : slot.unitPrice > 0 ? String(slot.unitPrice) : ''
      );
    } else {
      setProductName('');
      setManualUnitPrice('');
    }
  };

  const handleProductNameChange = (val: string) => {
    setProductName(val);
    const matchedPrice = lookupProductUnitPrice(val, state);
    if (matchedPrice !== null) {
      setManualUnitPrice(String(matchedPrice));
    }
  };

  const updateQuadSlotDraft = (
    slotIndex: number,
    patch: Partial<QuadSlotDraft>
  ) => {
    setQuadDrafts((prev) => {
      const slot = selectedMachine?.slots.find((s) => s.slotIndex === slotIndex);
      const fallback: QuadSlotDraft = prev[slotIndex] ?? {
        productName: slot?.productName ?? '',
        unitPrice: slot?.unitPrice ? String(slot.unitPrice) : '',
        replenishQty: '0',
        dispenseQty: '0',
        initialQty: slot?.quantity ? String(slot.quantity) : '10',
      };
      return {
        ...prev,
        [slotIndex]: {
          ...fallback,
          ...patch,
        },
      };
    });
  };

  const handleQuadProductNameChange = (slotIndex: number, val: string) => {
    const matchedPrice = lookupProductUnitPrice(val, state);
    updateQuadSlotDraft(slotIndex, {
      productName: val,
      ...(matchedPrice !== null ? { unitPrice: String(matchedPrice) } : {}),
    });
  };

  const isQuadMachine = selectedMachine?.type === 'quad';
  const isBaselineMachine = isBaselineTargetMachineType(selectedMachine?.type);
  const showSlotDropdown =
    selectedMachine?.type === 'rotating' || selectedMachine?.type === 'locker';
  const storeScopeKey = state.activeStoreId || 'primary';
  const getParDraftKey = (machineId: number, slotIndex: number) =>
    `${storeScopeKey}::${machineId}::${slotIndex}`;

  const getBaselineBadgeClasses = (baselineState: SlotBaselineState) => {
    switch (baselineState) {
      case 'dispensed':
        return 'bg-rose-100 text-rose-800 border-rose-300 font-bold';
      case 'same':
        return 'bg-slate-100 text-slate-600 border-slate-200 font-medium';
      case 'excess':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200 font-semibold';
      case 'unset':
        return 'bg-amber-50 text-amber-700 border-amber-200 font-medium';
      default:
        return 'bg-slate-100 text-slate-500 border-slate-200 font-medium';
    }
  };

  const selectedSlot =
    selectedMachine?.slots.find((s) => s.slotIndex === selectedSlotIndex) ??
    selectedMachine?.slots[0];
  const selectedSlotStock = Math.max(0, Math.round(Number(selectedSlot?.quantity) || 0));

  const resolvedAutoPrice = lookupProductUnitPrice(productName, state);
  const effectiveUnitPrice =
    manualUnitPrice !== ''
      ? Math.max(0, Number(manualUnitPrice) || 0)
      : resolvedAutoPrice ?? (selectedSlot?.unitPrice || 0);

  const replenishQtyNum = Math.max(0, Math.round(Number(replenishQty) || 0));
  const dispenseQtyNum = Math.max(0, Math.round(Number(dispenseQty) || 0));
  const initialQtyNum = Math.max(0, Math.round(Number(initialQty) || 0));

  const expectedSettlementRemaining =
    selectedSlotStock + replenishQtyNum - dispenseQtyNum;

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

  const isSettlementTab = panelTab === 'settlement';
  const effectiveProductName =
    productName.trim() || selectedSlot?.productName.trim() || '';

  const isSettlementWarehouseInsufficient =
    !isQuadMachine &&
    isSettlementTab &&
    Boolean(effectiveProductName) &&
    replenishQtyNum > 0 &&
    matchedInventory !== undefined &&
    replenishQtyNum > matchedInventory.warehouseQty;

  const isSettlementDispenseExceeded =
    !isQuadMachine &&
    isSettlementTab &&
    dispenseQtyNum > 0 &&
    dispenseQtyNum > selectedSlotStock + replenishQtyNum;

  const isInitialWarehouseInsufficient =
    !isQuadMachine &&
    !isSettlementTab &&
    Boolean(productName.trim()) &&
    initialQtyNum > 0 &&
    matchedInventory !== undefined &&
    initialQtyNum > matchedInventory.warehouseQty;

  // Compute quad slot metrics & aggregate validations
  const quadSlotsComputed = useMemo(() => {
    if (!isQuadMachine || !selectedMachine) return [];
    return selectedMachine.slots.slice(0, 4).map((slot) => {
      const draft = quadDrafts[slot.slotIndex] ?? {
        productName: slot.productName ?? '',
        unitPrice: slot.unitPrice > 0 ? String(slot.unitPrice) : '',
        replenishQty: '0',
        dispenseQty: '0',
        initialQty: slot.quantity > 0 ? String(slot.quantity) : '10',
      };
      const slotStock = Math.max(0, Math.round(Number(slot.quantity) || 0));
      const rep = Math.max(0, Math.round(Number(draft.replenishQty) || 0));
      const disp = Math.max(0, Math.round(Number(draft.dispenseQty) || 0));
      const initQty = Math.max(0, Math.round(Number(draft.initialQty) || 0));
      const cleanDraftName = draft.productName.trim();
      const resolvedName = cleanDraftName || slot.productName.trim();
      const autoPrice = lookupProductUnitPrice(resolvedName, state);
      const unitPrice =
        draft.unitPrice !== ''
          ? Math.max(0, Number(draft.unitPrice) || 0)
          : autoPrice ?? (slot.unitPrice || 0);
      const matchedInv = resolvedName
        ? inventoryProducts.find(
            (p) => p.productName.toLowerCase() === resolvedName.toLowerCase()
          )
        : undefined;
      const expectedRemaining = slotStock + rep - disp;
      const dispenseExceeded = disp > 0 && disp > slotStock + rep;

      return {
        slot,
        draft,
        slotStock,
        rep,
        disp,
        initQty,
        cleanDraftName,
        resolvedName,
        unitPrice,
        matchedInv,
        expectedRemaining,
        dispenseExceeded,
        replenishAmount: rep * unitPrice,
        dispenseAmount: disp * unitPrice,
        initialAmount: initQty * unitPrice,
      };
    });
  }, [isQuadMachine, selectedMachine, quadDrafts, inventoryProducts, state]);

  const quadWarehouseWarnings = useMemo(() => {
    if (!isQuadMachine) return [];
    const requestedByKey = new Map<string, { name: string; qty: number; available: number }>();
    for (const item of quadSlotsComputed) {
      const qty = isSettlementTab ? item.rep : item.initQty;
      const name = isSettlementTab ? item.resolvedName : item.cleanDraftName;
      if (!name || qty <= 0 || !item.matchedInv) continue;
      const key = name.toLowerCase();
      const prev = requestedByKey.get(key);
      requestedByKey.set(key, {
        name: prev?.name ?? item.matchedInv.productName,
        qty: (prev?.qty ?? 0) + qty,
        available: item.matchedInv.warehouseQty,
      });
    }
    const warnings: string[] = [];
    for (const entry of requestedByKey.values()) {
      if (entry.qty > entry.available) {
        warnings.push(
          `${entry.name} 보관 재고(${formatNumber(entry.available)}개)보다 투입 합계(${formatNumber(entry.qty)}개)가 많습니다.`
        );
      }
    }
    return warnings;
  }, [isQuadMachine, quadSlotsComputed, isSettlementTab]);

  const quadHasDispenseExceeded = quadSlotsComputed.some((c) => c.dispenseExceeded);
  const quadTotals = useMemo(() => {
    return quadSlotsComputed.reduce(
      (acc, item) => ({
        repQty: acc.repQty + item.rep,
        repAmt: acc.repAmt + item.replenishAmount,
        dispQty: acc.dispQty + item.disp,
        dispAmt: acc.dispAmt + item.dispenseAmount,
        initQty: acc.initQty + (item.cleanDraftName ? item.initQty : 0),
        initAmt: acc.initAmt + (item.cleanDraftName ? item.initialAmount : 0),
        initCount: acc.initCount + (item.cleanDraftName && item.initQty > 0 ? 1 : 0),
        hasSettlementAction:
          acc.hasSettlementAction ||
          (Boolean(item.resolvedName) && (item.rep > 0 || item.disp > 0)),
      }),
      {
        repQty: 0,
        repAmt: 0,
        dispQty: 0,
        dispAmt: 0,
        initQty: 0,
        initAmt: 0,
        initCount: 0,
        hasSettlementAction: false,
      }
    );
  }, [quadSlotsComputed]);

  const handlePanelSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMachine) return;

    if (isQuadMachine) {
      if (isSettlementTab) {
        if (
          !quadTotals.hasSettlementAction ||
          quadHasDispenseExceeded ||
          quadWarehouseWarnings.length > 0
        ) {
          return;
        }
        const entries = quadSlotsComputed
          .filter((item) => item.resolvedName && (item.rep > 0 || item.disp > 0))
          .map((item) => ({
            slotIndex: item.slot.slotIndex,
            productName: item.resolvedName,
            replenishQty: item.rep,
            dispenseQty: item.disp,
            unitPrice: item.unitPrice,
          }));
        if (entries.length === 0) return;

        onApplyBatchQuantitySettlement(dateStr, selectedMachine.id, entries);
        setQuadDrafts((prev) => {
          const next = { ...prev };
          for (const item of quadSlotsComputed) {
            next[item.slot.slotIndex] = {
              ...(prev[item.slot.slotIndex] ?? item.draft),
              productName: item.resolvedName,
              unitPrice: item.unitPrice > 0 ? String(item.unitPrice) : item.draft.unitPrice,
              replenishQty: '0',
              dispenseQty: '0',
            };
          }
          return next;
        });
        return;
      }

      if (quadTotals.initCount === 0 || quadWarehouseWarnings.length > 0) return;
      const entries = quadSlotsComputed
        .filter((item) => item.cleanDraftName && item.initQty > 0)
        .map((item) => ({
          slotIndex: item.slot.slotIndex,
          productName: item.cleanDraftName,
          quantity: item.initQty,
          unitPrice: item.unitPrice,
        }));
      if (entries.length === 0) return;

      onAddBatchInitialLogs(dateStr, selectedMachine.id, entries);
      setPanelTab('settlement');
      return;
    }

    if (isSettlementTab) {
      if (!effectiveProductName) return;
      if (replenishQtyNum === 0 && dispenseQtyNum === 0) return;
      if (isSettlementWarehouseInsufficient || isSettlementDispenseExceeded) return;

      onApplyQuantitySettlement(dateStr, {
        machineId: selectedMachine.id,
        slotIndex: selectedSlotIndex,
        productName: effectiveProductName,
        replenishQty: replenishQtyNum,
        dispenseQty: dispenseQtyNum,
        unitPrice: effectiveUnitPrice,
      });

      setReplenishQty('0');
      setDispenseQty('0');
      return;
    }

    const cleanName = productName.trim();
    if (!cleanName || initialQtyNum <= 0) return;
    if (isInitialWarehouseInsufficient) return;

    onAddSupplyLog(dateStr, {
      machineId: selectedMachine.id,
      slotIndex: selectedSlotIndex,
      productName: cleanName,
      quantity: initialQtyNum,
      unitPrice: effectiveUnitPrice,
      totalAmount: initialQtyNum * effectiveUnitPrice,
      type: 'initial',
    });

    setInitialQty('10');
    setPanelTab('settlement');
  };

  const supplyByMachine = useMemo(() => {
    const map = new Map<
      number,
      {
        replenishQty: number;
        replenishAmount: number;
        initialQty: number;
        initialAmount: number;
      }
    >();
    for (const log of supplyLogs) {
      if (log.type === 'dispense') continue;
      const prev = map.get(log.machineId) ?? {
        replenishQty: 0,
        replenishAmount: 0,
        initialQty: 0,
        initialAmount: 0,
      };
      if (log.type === 'initial') {
        map.set(log.machineId, {
          ...prev,
          initialQty: prev.initialQty + (Number(log.quantity) || 0),
          initialAmount: prev.initialAmount + (Number(log.totalAmount) || 0),
        });
      } else {
        const sign = log.type === 'return' ? -1 : 1;
        map.set(log.machineId, {
          ...prev,
          replenishQty: prev.replenishQty + sign * (Number(log.quantity) || 0),
          replenishAmount: prev.replenishAmount + sign * (Number(log.totalAmount) || 0),
        });
      }
    }
    return map;
  }, [supplyLogs]);

  const dispensedByMachine = useMemo(() => {
    const map = new Map<number, number>();
    for (const m of state.machines) {
      let total = 0;
      for (const s of m.slots) {
        total += getSlotLiveMetrics(s, dateStr).todayPicked;
      }
      map.set(m.id, total);
    }
    return map;
  }, [state.machines, dateStr]);

  const replenishLogCount = useMemo(
    () => supplyLogs.filter((l) => !l.type || l.type === 'supply' || l.type === 'return').length,
    [supplyLogs]
  );

  const dispenseLogCount = useMemo(
    () => supplyLogs.filter((l) => l.type === 'dispense').length,
    [supplyLogs]
  );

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
              기계별 매출과 당일 보충 · 배출(판매) 수량을 간편하게 기록합니다 · 상세 원가 · 재고금액은 기계관리와 실시간 연동됩니다.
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
          <p className="text-xs font-medium text-slate-500">당일 보충 · 배출 수량</p>
          <div className="mt-2 flex items-baseline gap-2.5 font-mono-num flex-wrap">
            <span className="text-xl font-bold text-amber-700">
              보충 {formatNumber(summary.supplyCount)}개
            </span>
            <span className="text-slate-300 text-sm">/</span>
            <span className="text-xl font-bold text-rose-700">
              배출 {formatNumber(summary.dispenseCount)}개
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 tabular-nums">
            보충 {replenishLogCount}건 · 배출 {dispenseLogCount}건
            {summary.initialCount > 0
              ? ` · 초기 ${formatNumber(summary.initialCount)}개`
              : ''}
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
            기계관리 정산 원가 연동 · 수익률 {marginPct}%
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
                기계 번호를 클릭하면 우측 투입 대상이 전환됩니다 · 입력값은 별도 저장 없이 즉시 자동 저장됩니다.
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
                aria-label="당일 투입 원가 매출액 초기화"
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
                  <th className="py-2.5 px-3 text-right font-medium">보충수량</th>
                  <th className="py-2.5 px-3 text-right font-medium">배출수량</th>
                  <th className="py-2.5 px-3 text-right font-medium">매출액 입력 (원)</th>
                  <th className="py-2.5 px-4 text-right font-medium">일 수익금</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {activeMachines.map((machine) => {
                  const rev = machineRevenues[machine.id] ?? 0;
                  const sup = supplyByMachine.get(machine.id) ?? {
                    replenishQty: 0,
                    replenishAmount: 0,
                    initialQty: 0,
                    initialAmount: 0,
                  };
                  const machineDispensedQty = dispensedByMachine.get(machine.id) ?? 0;
                  const profit = rev - sup.replenishAmount;
                  const isSelected = selectedMachine?.id === machine.id;
                  const hasActivity =
                    rev !== 0 ||
                    sup.replenishAmount !== 0 ||
                    sup.replenishQty !== 0 ||
                    machineDispensedQty !== 0 ||
                    sup.initialQty !== 0;

                  return (
                    <tr
                      key={machine.id}
                      onClick={() => handleMachineSelectChange(machine.id)}
                      className={`cursor-pointer transition-colors ${
                        isSelected
                          ? 'bg-blue-50/70 hover:bg-blue-50'
                          : 'hover:bg-slate-50/70'
                      } ${!machine.active ? 'opacity-55' : ''}`}
                    >
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleMachineSelectChange(machine.id);
                          }}
                          aria-pressed={isSelected}
                          className={`inline-flex items-center gap-1.5 px-2 py-0.5 -ml-2 rounded-md font-medium text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-blue-600 text-white'
                              : 'text-slate-900 hover:bg-slate-200/70'
                          }`}
                        >
                          <span>{formatMachineLabel(machine)}</span>
                        </button>
                      </td>
                      <td className="py-2 px-3 text-xs text-slate-600 whitespace-nowrap">
                        <div
                          className="inline-flex items-center gap-1.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <select
                            value={machine.type}
                            aria-label={`${formatMachineLabel(machine)} 유형 선택`}
                            onChange={(e) => {
                              const nextType = e.target.value as MachineType;
                              onChangeMachineType(machine.id, nextType);
                              setSelectedMachineId(machine.id);
                            }}
                            className="px-2 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 cursor-pointer"
                          >
                            {DAILY_MACHINE_TYPE_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                          <span className={machine.active ? 'text-slate-500' : 'text-slate-400'}>
                            · {machine.active ? '사용' : '미사용'}
                          </span>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-xs whitespace-nowrap">
                        <span
                          className={
                            sup.replenishQty > 0
                              ? 'text-amber-700 font-semibold'
                              : sup.replenishQty < 0
                                ? 'text-emerald-700 font-semibold'
                                : 'text-slate-400'
                          }
                        >
                          {sup.replenishQty !== 0
                            ? `${sup.replenishQty > 0 ? '+' : ''}${formatNumber(sup.replenishQty)}개`
                            : '-'}
                        </span>
                        {sup.initialQty > 0 && (
                          <span className="block text-[10px] text-blue-600">
                            초기 {formatNumber(sup.initialQty)}개
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono-num text-xs whitespace-nowrap">
                        <span
                          className={
                            machineDispensedQty > 0
                              ? 'text-rose-700 font-semibold'
                              : 'text-slate-400'
                          }
                        >
                          {machineDispensedQty > 0 ? `${formatNumber(machineDispensedQty)}개` : '-'}
                        </span>
                      </td>
                      <td className="py-2 px-3 text-right">
                        <input
                          type="number"
                          min={0}
                          step={1000}
                          value={rev === 0 ? '' : rev}
                          placeholder="0"
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => {
                            const val = Math.max(0, Math.round(Number(e.target.value) || 0));
                            onUpdateMachineRevenue(dateStr, machine.id, val);
                          }}
                          className="w-28 sm:w-32 px-2.5 py-1.5 text-right font-mono-num text-sm bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:border-transparent"
                        />
                      </td>
                      <td
                        className={`py-2.5 px-4 text-right font-mono-num text-xs font-semibold whitespace-nowrap ${
                          !hasActivity
                            ? 'text-slate-300'
                            : profit >= 0
                              ? 'text-emerald-700'
                              : 'text-rose-700'
                        }`}
                      >
                        {!hasActivity ? '-' : formatKRW(profit)}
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
                  <td className="py-3 px-3 text-right font-mono-num text-amber-700 whitespace-nowrap">
                    {summary.supplyCount > 0 ? `+${formatNumber(summary.supplyCount)}개` : `${formatNumber(summary.supplyCount)}개`}
                    {summary.initialCount > 0 && (
                      <span className="block text-[10px] font-normal text-blue-600">
                        초기 {formatNumber(summary.initialCount)}개
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-rose-700 whitespace-nowrap">
                    {formatNumber(summary.dispenseCount)}개
                  </td>
                  <td className="py-3 px-3 text-right font-mono-num text-slate-900 whitespace-nowrap">
                    {formatKRW(summary.revenue)}
                  </td>
                  <td
                    className={`py-3 px-4 text-right font-mono-num whitespace-nowrap ${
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

        {/* Right: Machine Product Input & Dispense + Today's Activity Breakdown */}
        <div className="xl:col-span-5 space-y-6">
          {/* Machine Product Input & Dispense Form */}
          <section className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-slate-900">
                기계 제품 투입 · 배출
              </h2>
              {selectedMachine && (
                <span className="px-2.5 py-1 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-md">
                  {selectedMachine.name === `${selectedMachine.id}번`
                    ? `${selectedMachine.id}번 기계 · ${DAILY_MACHINE_TYPE_LABELS[selectedMachine.type]}`
                    : `${selectedMachine.id}번(${selectedMachine.name}) · ${DAILY_MACHINE_TYPE_LABELS[selectedMachine.type]}`}
                </span>
              )}
            </div>
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
              <span className="text-slate-500">당일 수량 요약</span>
              <div className="flex items-center gap-3 font-mono-num font-semibold">
                <span className="text-amber-700">
                  보충 {summary.supplyCount > 0 ? `+${formatNumber(summary.supplyCount)}` : formatNumber(summary.supplyCount)}개
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-rose-700">
                  배출 -{formatNumber(summary.dispenseCount)}개
                </span>
                {summary.initialCount > 0 && (
                  <>
                    <span className="text-slate-300">|</span>
                    <span className="text-blue-700">
                      초기 +{formatNumber(summary.initialCount)}개
                    </span>
                  </>
                )}
              </div>
            </div>

            <form onSubmit={handlePanelSubmit} className="mt-4 space-y-3.5">
              {/* [수량 정산] -> [초기 세팅] Tab Toggle */}
              <div className="space-y-1.5">
                <div
                  className="grid grid-cols-2 gap-1.5 p-1 bg-slate-100 rounded-lg"
                  role="tablist"
                  aria-label="재고 입력 유형 선택"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={isSettlementTab}
                    onClick={() => setPanelTab('settlement')}
                    className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      isSettlementTab
                        ? 'bg-slate-900 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    수량 정산
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={!isSettlementTab}
                    onClick={() => setPanelTab('initial')}
                    className={`py-2 px-3 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
                      !isSettlementTab
                        ? 'bg-blue-600 text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    초기 세팅
                  </button>
                </div>
                <p className="text-[11px] text-slate-500 px-0.5">
                  {isSettlementTab
                    ? '수량 정산: 보충수량(창고 차감)과 배출수량(기계 차감)을 한 번에 반영합니다.'
                    : '초기 세팅: 슬롯 시작 기준 수량 설정 · 보관 재고 차감 · 일 수익금 원가 미차감'}
                </p>
              </div>

              {/* Slot Selector: Only visible for 회전판 (rotating) and 관물대 (locker) */}
              {showSlotDropdown && selectedMachine && (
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
              )}

              {isQuadMachine ? (
                <>
                  {/* 4종 (quad): 2x2 Grid Layout showing 1번~4번 칸 simultaneously */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {quadSlotsComputed.map((item) => {
                      const {
                        slot,
                        draft,
                        slotStock,
                        rep,
                        disp,
                        initQty,
                        unitPrice,
                        matchedInv,
                        expectedRemaining,
                        dispenseExceeded,
                        replenishAmount,
                        dispenseAmount,
                        initialAmount,
                      } = item;
                      const slotPar = Math.max(0, Math.round(Number(slot.parLevel) || 0));
                      const hasSlotProduct = Boolean(
                        slot.productName.trim() || draft.productName.trim() || slotStock > 0
                      );
                      const baseline = getSlotBaselineStatus(
                        slotStock,
                        slotPar,
                        hasSlotProduct
                      );
                      const expectedBaseline =
                        slotPar > 0 && (rep > 0 || disp > 0)
                          ? getSlotBaselineStatus(expectedRemaining, slotPar, true)
                          : null;
                      const parKey = getParDraftKey(selectedMachine.id, slot.slotIndex);

                      return (
                        <div
                          key={slot.slotIndex}
                          className={`border rounded-xl p-3 space-y-2.5 min-w-0 transition-colors ${
                            baseline.state === 'dispensed'
                              ? 'border-rose-300 bg-rose-50/35'
                              : baseline.state === 'excess'
                                ? 'border-emerald-200 bg-emerald-50/20'
                                : 'border-slate-200 bg-slate-50/50'
                          }`}
                        >
                          {/* Tier 1: Slot Header + Baseline Status Badge + [잔여 / 기준] + Product Name */}
                          <div className="space-y-1.5">
                            <div className="flex items-center justify-between gap-1.5">
                              <span className="text-xs font-bold text-slate-900 whitespace-nowrap">
                                {slot.slotIndex}번 칸
                              </span>
                              <span
                                className={`inline-flex items-center px-1.5 py-0.5 text-[10px] rounded border whitespace-nowrap ${getBaselineBadgeClasses(
                                  baseline.state
                                )}`}
                              >
                                {baseline.badgeText}
                              </span>
                            </div>

                            <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/90 text-[11px] font-mono-num">
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="text-slate-500 shrink-0">잔여</span>
                                <strong
                                  className={`text-xs ${
                                    baseline.state === 'dispensed'
                                      ? 'text-rose-700'
                                      : baseline.state === 'excess'
                                        ? 'text-emerald-700'
                                        : 'text-slate-900'
                                  }`}
                                >
                                  {formatNumber(slotStock)}
                                </strong>
                                <span className="text-slate-300">/</span>
                                <label
                                  htmlFor={`quad-par-${selectedMachine.id}-${slot.slotIndex}`}
                                  className="text-slate-500 shrink-0 cursor-pointer"
                                >
                                  기준
                                </label>
                                <input
                                  id={`quad-par-${selectedMachine.id}-${slot.slotIndex}`}
                                  type="number"
                                  min={0}
                                  value={
                                    parDrafts[parKey] !== undefined
                                      ? parDrafts[parKey]
                                      : String(slotPar)
                                  }
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    setParDrafts((prev) => ({ ...prev, [parKey]: raw }));
                                    if (raw !== '') {
                                      onUpdateSlotParLevel(
                                        selectedMachine.id,
                                        slot.slotIndex,
                                        Math.max(0, Math.round(Number(raw) || 0))
                                      );
                                    }
                                  }}
                                  onBlur={() => {
                                    setParDrafts((prev) => {
                                      const next = { ...prev };
                                      delete next[parKey];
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
                                  className="w-11 px-1 py-0.5 text-center text-xs font-bold text-slate-900 bg-slate-50 hover:bg-blue-50/50 border border-slate-200 hover:border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                                />
                                <span className="text-slate-500">개</span>
                              </div>
                              {matchedInv && (
                                <span className="text-[10px] text-slate-400 shrink-0">
                                  보관 {formatNumber(matchedInv.warehouseQty)}
                                </span>
                              )}
                            </div>

                            <ImeTextInput
                              value={draft.productName}
                              onChangeValue={(val) =>
                                handleQuadProductNameChange(slot.slotIndex, val)
                              }
                              suggestions={knownProducts}
                              placeholder="제품명 입력"
                              ariaLabel={`${slot.slotIndex}번 칸 제품명`}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>

                          {/* Tier 2: Side-by-side compact 3-digit inputs */}
                          {isSettlementTab ? (
                            <div className="space-y-1.5">
                              <div className="grid grid-cols-2 gap-2">
                                <div className="min-w-0">
                                  <label className="block text-[11px] font-medium text-amber-800 mb-1 whitespace-nowrap">
                                    보충수량
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={draft.replenishQty}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) =>
                                      updateQuadSlotDraft(slot.slotIndex, {
                                        replenishQty: e.target.value,
                                      })
                                    }
                                    placeholder="0"
                                    aria-label={`${slot.slotIndex}번 칸 보충수량`}
                                    className="w-[68px] px-2 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <label className="block text-[11px] font-medium text-rose-800 mb-1 whitespace-nowrap">
                                    배출수량
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={draft.dispenseQty}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) =>
                                      updateQuadSlotDraft(slot.slotIndex, {
                                        dispenseQty: e.target.value,
                                      })
                                    }
                                    placeholder="0"
                                    aria-label={`${slot.slotIndex}번 칸 배출수량`}
                                    className="w-[68px] px-2 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                                  />
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1.5 text-[11px] font-mono-num text-slate-500">
                                <span>예상 잔여</span>
                                <div className="text-right">
                                  <strong
                                    className={
                                      expectedRemaining < 0
                                        ? 'text-rose-600'
                                        : 'text-emerald-700'
                                    }
                                  >
                                    {formatNumber(expectedRemaining)}개
                                  </strong>
                                  {expectedBaseline && (
                                    <span
                                      className={`ml-1 text-[10px] ${
                                        expectedBaseline.state === 'dispensed'
                                          ? 'text-rose-600'
                                          : expectedBaseline.state === 'same'
                                            ? 'text-slate-500'
                                            : 'text-emerald-700'
                                      }`}
                                    >
                                      (
                                      {expectedBaseline.state === 'same'
                                        ? '기준 동일'
                                        : expectedBaseline.state === 'dispensed'
                                          ? `출고 ${expectedBaseline.diff}`
                                          : `초과 +${expectedBaseline.diff}`}
                                      )
                                    </span>
                                  )}
                                </div>
                              </div>
                            </div>
                          ) : (
                            <div className="grid grid-cols-2 gap-2">
                              <div className="min-w-0">
                                <label className="block text-[11px] font-medium text-blue-800 mb-1 whitespace-nowrap">
                                  초기 수량
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={draft.initialQty}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) =>
                                    updateQuadSlotDraft(slot.slotIndex, {
                                      initialQty: e.target.value,
                                    })
                                  }
                                  placeholder="0"
                                  aria-label={`${slot.slotIndex}번 칸 초기 수량`}
                                  className="w-[68px] px-2 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                              </div>
                              <div className="min-w-0">
                                <label className="block text-[11px] font-medium text-slate-600 mb-1 whitespace-nowrap">
                                  사입 단가
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={100}
                                  value={draft.unitPrice}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) =>
                                    updateQuadSlotDraft(slot.slotIndex, {
                                      unitPrice: e.target.value,
                                    })
                                  }
                                  placeholder={String(unitPrice || 0)}
                                  aria-label={`${slot.slotIndex}번 칸 사입 단가`}
                                  className="w-full px-2 py-1 text-right text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                              </div>
                            </div>
                          )}

                          {/* Tier 3: Unit Price & Total Strip */}
                          <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] font-mono-num">
                            <span className="text-slate-500 whitespace-nowrap">
                              단가 {formatKRW(unitPrice)}
                            </span>
                            {isSettlementTab ? (
                              <div className="text-right leading-tight whitespace-nowrap">
                                <span className="block text-amber-700 font-semibold">
                                  보충 {formatKRW(replenishAmount)}
                                </span>
                                <span className="block text-rose-700 font-semibold">
                                  배출 {formatKRW(dispenseAmount)}
                                </span>
                              </div>
                            ) : (
                              <span className="text-blue-700 font-semibold whitespace-nowrap">
                                총합 {formatKRW(initialAmount)}
                              </span>
                            )}
                          </div>

                          {isSettlementTab && dispenseExceeded && (
                            <p className="text-[11px] font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                              배출수량이 잔여({formatNumber(slotStock + rep)}개)를 초과했습니다.
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Quad Summary Bar & Warnings */}
                  {quadWarehouseWarnings.map((msg) => (
                    <p
                      key={msg}
                      className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2"
                    >
                      {msg}
                    </p>
                  ))}

                  {isSettlementTab ? (
                    <>
                      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                        <span className="text-amber-800 font-semibold">
                          보충 합계 +{formatNumber(quadTotals.repQty)}개 ({formatKRW(quadTotals.repAmt)})
                        </span>
                        <span className="text-rose-800 font-semibold">
                          배출 합계 -{formatNumber(quadTotals.dispQty)}개 ({formatKRW(quadTotals.dispAmt)})
                        </span>
                      </div>
                      <div className="flex items-center justify-end pt-1">
                        <button
                          type="submit"
                          disabled={
                            !quadTotals.hasSettlementAction ||
                            quadHasDispenseExceeded ||
                            quadWarehouseWarnings.length > 0
                          }
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>재고 반영</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between pt-2 border-t border-slate-100 gap-2">
                      <div className="text-xs text-slate-500 font-mono-num">
                        세팅 대상{' '}
                        <strong className="text-blue-700">
                          {quadTotals.initCount}칸 · {formatNumber(quadTotals.initQty)}개
                        </strong>
                        {' · '}
                        <strong className="text-slate-900">
                          {formatKRW(quadTotals.initAmt)}
                        </strong>
                      </div>
                      <button
                        type="submit"
                        disabled={
                          quadTotals.initCount === 0 || quadWarehouseWarnings.length > 0
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>초기 세팅 등록 · 보관재고 차감</span>
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <>
                  {/* 1종 (single) only: Baseline Quantity & Dispense Status Card */}
                  {isBaselineMachine &&
                    selectedMachine &&
                    selectedSlot &&
                    (() => {
                      const slotPar = Math.max(
                        0,
                        Math.round(Number(selectedSlot.parLevel) || 0)
                      );
                      const hasProduct = Boolean(
                        selectedSlot.productName.trim() ||
                          productName.trim() ||
                          selectedSlotStock > 0
                      );
                      const baseline = getSlotBaselineStatus(
                        selectedSlotStock,
                        slotPar,
                        hasProduct
                      );
                      const parKey = getParDraftKey(
                        selectedMachine.id,
                        selectedSlot.slotIndex
                      );

                      return (
                        <div
                          className={`rounded-xl border px-3.5 py-3 space-y-2 transition-colors ${
                            baseline.state === 'dispensed'
                              ? 'border-rose-300 bg-rose-50/50'
                              : baseline.state === 'excess'
                                ? 'border-emerald-200 bg-emerald-50/30'
                                : 'border-slate-200 bg-slate-50/60'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-slate-700">
                              1종 기준수량 · 출고 상태
                            </span>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-[11px] rounded-md border ${getBaselineBadgeClasses(
                                baseline.state
                              )}`}
                            >
                              {baseline.badgeText}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200/90 rounded-lg px-3 py-2 font-mono-num">
                            <div className="flex items-center gap-1.5 text-xs">
                              <span className="text-slate-500">현재 잔여</span>
                              <strong
                                className={`text-sm ${
                                  baseline.state === 'dispensed'
                                    ? 'text-rose-700'
                                    : baseline.state === 'excess'
                                      ? 'text-emerald-700'
                                      : 'text-slate-900'
                                }`}
                              >
                                {formatNumber(selectedSlotStock)}개
                              </strong>
                              <span className="text-slate-300 mx-0.5">/</span>
                              <label
                                htmlFor={`single-par-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                className="text-slate-500 cursor-pointer"
                              >
                                기준수량
                              </label>
                              <input
                                id={`single-par-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                type="number"
                                min={0}
                                value={
                                  parDrafts[parKey] !== undefined
                                    ? parDrafts[parKey]
                                    : String(slotPar)
                                }
                                onFocus={(e) => e.target.select()}
                                onChange={(e) => {
                                  const raw = e.target.value;
                                  setParDrafts((prev) => ({ ...prev, [parKey]: raw }));
                                  if (raw !== '') {
                                    onUpdateSlotParLevel(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      Math.max(0, Math.round(Number(raw) || 0))
                                    );
                                  }
                                }}
                                onBlur={() => {
                                  setParDrafts((prev) => {
                                    const next = { ...prev };
                                    delete next[parKey];
                                    return next;
                                  });
                                }}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.currentTarget.blur();
                                  }
                                }}
                                aria-label="1종 기준수량"
                                className="w-14 px-1.5 py-0.5 text-center text-sm font-bold text-slate-900 bg-slate-50 hover:bg-blue-50/50 border border-slate-200 hover:border-blue-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                              />
                              <span className="text-slate-600">개</span>
                            </div>
                            <span className="text-[11px] text-slate-400 font-sans">
                              클릭 즉시 수정 · 자동 저장
                            </span>
                          </div>
                        </div>
                      );
                    })()}

                  {/* Single / Rotating / Locker Single-Slot Form */}
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-medium text-slate-700">
                        제품명
                      </label>
                      <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                        {isSettlementTab && (
                          <span>
                            현재 잔여:{' '}
                            <strong className="text-slate-900">
                              {formatNumber(selectedSlotStock)}개
                            </strong>
                          </span>
                        )}
                        {matchedInventory && (
                          <span>
                            {isSettlementTab ? '· ' : ''}보관 재고:{' '}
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
                    </div>
                    <ImeTextInput
                      value={productName}
                      onChangeValue={handleProductNameChange}
                      suggestions={knownProducts}
                      placeholder="예: 산리오 시나모롤 키링"
                      required
                      ariaLabel="제품명"
                      className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>

                  {isSettlementTab ? (
                    <>
                      {/* 보충수량 (Compact 3-digit input + presets + 사입 단가/총합) */}
                      <div className="bg-amber-50/40 border border-amber-200/70 rounded-lg px-3 py-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-semibold text-amber-900 w-14 shrink-0">
                              보충수량
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={replenishQty}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => setReplenishQty(e.target.value)}
                              placeholder="0"
                              aria-label="보충수량"
                              className="w-[68px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600"
                            />
                            <div className="flex items-center gap-1">
                              {[1, 5, 10].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() =>
                                    setReplenishQty((prev) => {
                                      const cur = Math.max(0, Math.round(Number(prev) || 0));
                                      return String(cur + preset);
                                    })
                                  }
                                  className="px-2 py-1 text-[11px] font-semibold font-mono-num text-amber-800 bg-white hover:bg-amber-100 border border-amber-200/80 rounded cursor-pointer"
                                >
                                  +{preset}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="text-right font-mono-num text-xs ml-auto">
                            <span className="text-slate-500">
                              사입 단가 {formatKRW(effectiveUnitPrice)}
                            </span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <strong className="text-amber-800">
                              총합 {formatKRW(replenishQtyNum * effectiveUnitPrice)}
                            </strong>
                          </div>
                        </div>
                      </div>

                      {/* 배출수량 (Compact 3-digit input + presets + 사입 단가/총합) */}
                      <div className="bg-rose-50/40 border border-rose-200/70 rounded-lg px-3 py-2.5 space-y-1.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-semibold text-rose-900 w-14 shrink-0">
                              배출수량
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={dispenseQty}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => setDispenseQty(e.target.value)}
                              placeholder="0"
                              aria-label="배출수량"
                              className="w-[68px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                            />
                            <div className="flex items-center gap-1">
                              {[1, 5, 10].map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() =>
                                    setDispenseQty((prev) => {
                                      const cur = Math.max(0, Math.round(Number(prev) || 0));
                                      return String(cur + preset);
                                    })
                                  }
                                  className="px-2 py-1 text-[11px] font-semibold font-mono-num text-rose-800 bg-white hover:bg-rose-100 border border-rose-200/80 rounded cursor-pointer"
                                >
                                  +{preset}
                                </button>
                              ))}
                            </div>
                          </div>
                          <div className="text-right font-mono-num text-xs ml-auto">
                            <span className="text-slate-500">
                              사입 단가 {formatKRW(effectiveUnitPrice)}
                            </span>
                            <span className="mx-1.5 text-slate-300">·</span>
                            <strong className="text-rose-800">
                              총합 {formatKRW(dispenseQtyNum * effectiveUnitPrice)}
                            </strong>
                          </div>
                        </div>
                      </div>

                      {/* Real-time Remaining Stock Preview */}
                      <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                        <div className="font-mono-num text-slate-600">
                          현재 잔여{' '}
                          <strong className="text-slate-900">
                            {formatNumber(selectedSlotStock)}개
                          </strong>
                        </div>
                        <div className="font-mono-num text-right">
                          <span className="text-slate-500 mr-1.5">반영 후 예상 잔여</span>
                          <strong
                            className={`text-sm ${
                              expectedSettlementRemaining < 0
                                ? 'text-rose-600'
                                : 'text-emerald-700'
                            }`}
                          >
                            {formatNumber(expectedSettlementRemaining)}개
                          </strong>
                          <span className="block text-[10px] text-slate-400">
                            ({formatNumber(selectedSlotStock)} + {formatNumber(replenishQtyNum)} -{' '}
                            {formatNumber(dispenseQtyNum)})
                            {isBaselineMachine &&
                              selectedSlot &&
                              (replenishQtyNum > 0 || dispenseQtyNum > 0) &&
                              Math.round(Number(selectedSlot.parLevel) || 0) > 0 && (() => {
                                const expectedStatus = getSlotBaselineStatus(
                                  expectedSettlementRemaining,
                                  Math.round(Number(selectedSlot.parLevel) || 0),
                                  true
                                );
                                return ` · ${expectedStatus.badgeText}`;
                              })()}
                          </span>
                        </div>
                      </div>

                      {isSettlementWarehouseInsufficient && matchedInventory && (
                        <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                          보관 재고({formatNumber(matchedInventory.warehouseQty)}개)가 부족하여 보충할 수 없습니다.
                        </p>
                      )}

                      {isSettlementDispenseExceeded && (
                        <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                          {replenishQtyNum > 0
                            ? `배출수량(${formatNumber(dispenseQtyNum)}개)이 반영 가능한 잔여 재고(현재 ${formatNumber(selectedSlotStock)} + 보충 ${formatNumber(replenishQtyNum)} = ${formatNumber(selectedSlotStock + replenishQtyNum)}개)보다 많습니다.`
                            : `배출수량(${formatNumber(dispenseQtyNum)}개)이 현재 잔여 재고(${formatNumber(selectedSlotStock)}개)보다 많아 반영할 수 없습니다.`}
                        </p>
                      )}

                      <div className="flex items-center justify-end pt-2 border-t border-slate-100">
                        <button
                          type="submit"
                          disabled={
                            !effectiveProductName ||
                            (replenishQtyNum === 0 && dispenseQtyNum === 0) ||
                            isSettlementWarehouseInsufficient ||
                            isSettlementDispenseExceeded
                          }
                          className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-5 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>재고 반영</span>
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="flex flex-wrap items-end justify-between gap-3 bg-blue-50/40 border border-blue-200/70 rounded-lg px-3 py-2.5">
                        <div className="flex items-end gap-3">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              초기 세팅 수량
                            </label>
                            <input
                              type="number"
                              min={1}
                              value={initialQty}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) => setInitialQty(e.target.value)}
                              required
                              className="w-[68px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>

                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              사입 단가 {resolvedAutoPrice !== null ? '(자동)' : ''}
                            </label>
                            <input
                              type="number"
                              min={0}
                              step={100}
                              value={manualUnitPrice}
                              onChange={(e) => setManualUnitPrice(e.target.value)}
                              placeholder={resolvedAutoPrice !== null ? String(resolvedAutoPrice) : '0'}
                              className="w-28 px-2.5 py-1.5 text-right text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>
                        </div>

                        <div className="text-right font-mono-num text-xs ml-auto pb-1">
                          <span className="text-slate-500 block text-[11px]">초기 세팅 총합</span>
                          <strong className="text-sm text-blue-700">
                            {formatKRW(initialQtyNum * effectiveUnitPrice)}
                          </strong>
                        </div>
                      </div>

                      {isInitialWarehouseInsufficient && matchedInventory && (
                        <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                          보관 재고({formatNumber(matchedInventory.warehouseQty)}개)가 부족하여 투입할 수 없습니다.
                        </p>
                      )}

                      <div className="flex items-center justify-between pt-2 border-t border-slate-100 gap-2">
                        <div className="text-xs text-slate-500 font-mono-num">
                          등록 후 기계 잔여:{' '}
                          <strong className="text-blue-700">
                            {formatNumber(initialQtyNum)}개
                          </strong>
                        </div>
                        <button
                          type="submit"
                          disabled={isInitialWarehouseInsufficient || initialQtyNum <= 0}
                          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:pointer-events-none rounded-lg transition-colors cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>초기 세팅 등록 · 보관재고 차감</span>
                        </button>
                      </div>
                    </>
                  )}
                </>
              )}
            </form>
          </section>

          {/* Today's Input & Dispense List */}
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-slate-900">
                오늘 투입 · 배출 내역 ({supplyLogs.length}건)
              </h3>
              <div className="flex items-center gap-2 text-xs font-semibold font-mono-num">
                <span className="text-amber-700">
                  보충 {summary.supplyCount > 0 ? `+${formatNumber(summary.supplyCount)}` : formatNumber(summary.supplyCount)}개
                </span>
                <span className="text-slate-300">·</span>
                <span className="text-rose-700">
                  배출 -{formatNumber(summary.dispenseCount)}개
                </span>
                {summary.initialCount > 0 && (
                  <>
                    <span className="text-slate-300">·</span>
                    <span className="text-blue-700">
                      초기 +{formatNumber(summary.initialCount)}개
                    </span>
                  </>
                )}
              </div>
            </div>

            {supplyLogs.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                이 날짜에 등록된 제품 투입 · 배출 내역이 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 px-4 text-left font-medium">기계/칸</th>
                      <th className="py-2 px-3 text-left font-medium">제품명</th>
                      <th className="py-2 px-3 text-right font-medium">수량</th>
                      <th className="py-2 px-3 text-right font-medium">관리</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {supplyLogs.map((log) => {
                      const isReturn = log.type === 'return';
                      const isInitial = log.type === 'initial';
                      const isDispense = log.type === 'dispense';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap font-mono-num">
                            <div className="flex items-center gap-1.5">
                              <span>
                                #{log.machineId} · {log.slotIndex}칸
                              </span>
                              {isReturn ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                                  [반납]
                                </span>
                              ) : isInitial ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-50 text-blue-700 border border-blue-200">
                                  [초기]
                                </span>
                              ) : isDispense ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-50 text-rose-700 border border-rose-200">
                                  [배출]
                                </span>
                              ) : (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-amber-50 text-amber-700 border border-amber-200">
                                  [보충]
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-medium text-slate-900">
                            {log.productName}
                            {log.memo && (
                              <span className="block text-[11px] text-slate-400">
                                {log.memo}
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono-num font-semibold whitespace-nowrap ${
                              isReturn
                                ? 'text-emerald-700'
                                : isDispense
                                  ? 'text-rose-700'
                                  : isInitial
                                    ? 'text-blue-700'
                                    : 'text-amber-700'
                            }`}
                          >
                            {isReturn
                              ? `+${formatNumber(log.quantity)}개(보관)`
                              : isDispense
                                ? `-${formatNumber(log.quantity)}개`
                                : `+${formatNumber(log.quantity)}개`}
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
                  당일 투입 · 배출 및 매출액 초기화 확인
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">
                  <strong>{dateStr}</strong> 날짜의 모든 기계 투입 · 배출 내역과 매출액을{' '}
                  <strong>0</strong>으로 초기화하시겠습니까? 관련 기계 수량도 함께 되돌려집니다.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5 bg-slate-50 border border-slate-200 rounded-lg p-3 text-xs">
              <div>
                <span className="text-slate-500 block">보충 · 배출 수량</span>
                <strong className="font-mono-num text-slate-800">
                  보충 {formatNumber(summary.supplyCount)}개 · 배출 {formatNumber(summary.dispenseCount)}개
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
