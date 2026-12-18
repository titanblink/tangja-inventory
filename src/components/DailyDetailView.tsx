import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Trash2,
  ArrowUpRight,
  RotateCcw,
  AlertTriangle,
  PackagePlus,
} from 'lucide-react';
import type {
  AppState,
  AutoSyncResult,
  MachineSlot,
  MachineType,
  SlotDailyAutoSyncPayload,
} from '../types';
import {
  computeDaySummary,
  computeInventorySummaries,
  formatKRW,
  formatMachineLabel,
  formatNumber,
  getKnownProductNames,
  getSlotLiveMetrics,
  getWeekdayKo,
  isBaselineTargetMachineType,
  lookupProductUnitPrice,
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

interface SlotDraft {
  productName?: string;
  unitPrice?: string;
  replenishQty?: string;
  dispenseQty?: string;
  initialQty?: string;
}

interface DailyDetailViewProps {
  state: AppState;
  dateStr: string;
  onBackToDiary: () => void;
  onSelectDate: (nextDate: string) => void;
  onUpdateMachineRevenue: (dateStr: string, machineId: number, amount: number) => void;
  onChangeMachineType: (machineId: number, newType: MachineType) => void;
  onUpdateSlotParLevel: (machineId: number, slotIndex: number, nextParLevel: number) => void;
  onSyncSlotDailyEntry: (dateStr: string, payload: SlotDailyAutoSyncPayload) => AutoSyncResult;
  onRecallSlotToWarehouse: (
    dateStr: string,
    machineId: number,
    slotIndex: number,
    recallQty: number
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
  onSyncSlotDailyEntry,
  onRecallSlotToWarehouse,
  onDeleteSupplyLog,
  onResetDayAmounts,
  onUpdateDailyNote,
  onOpenInventoryForDate,
}) => {
  const [showInactive, setShowInactive] = useState(false);
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [recallModal, setRecallModal] = useState<{
    machineId: number;
    machineLabel: string;
    slotIndex: number;
    productName: string;
    currentSlotQty: number;
    currentWarehouseQty: number;
  } | null>(null);
  const [recallQtyInput, setRecallQtyInput] = useState<string>('0');
  const [parDrafts, setParDrafts] = useState<Record<string, string>>({});
  const [slotDrafts, setSlotDrafts] = useState<Record<string, SlotDraft>>({});
  const [slotErrors, setSlotErrors] = useState<Record<string, string>>({});
  const [actualCountInputs, setActualCountInputs] = useState<Record<string, string>>({});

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

  const storeScopeKey = state.activeStoreId || 'primary';
  const getParDraftKey = (machineId: number, slotIndex: number) =>
    `${storeScopeKey}::${machineId}::${slotIndex}`;
  const getSlotScopeKey = (machineId: number, slotIndex: number) =>
    `${storeScopeKey}::${dateStr}::${machineId}::${slotIndex}`;

  const dayLogsBySlot = useMemo(() => {
    const map = new Map<
      string,
      { initialQty: number; supplyQty: number; dispenseQty: number }
    >();
    for (const log of supplyLogs) {
      const slotKey = `${log.machineId}::${log.slotIndex}`;
      if (log.type === 'recall' || log.type === 'return') {
        map.set(slotKey, { initialQty: 0, supplyQty: 0, dispenseQty: 0 });
        continue;
      }
      const prev = map.get(slotKey) ?? {
        initialQty: 0,
        supplyQty: 0,
        dispenseQty: 0,
      };
      const qty = Math.max(0, Math.round(Number(log.quantity) || 0));
      if (log.type === 'initial') {
        map.set(slotKey, { ...prev, initialQty: prev.initialQty + qty });
      } else if (log.type === 'dispense') {
        map.set(slotKey, { ...prev, dispenseQty: prev.dispenseQty + qty });
      } else if (!log.type || log.type === 'supply') {
        map.set(slotKey, { ...prev, supplyQty: prev.supplyQty + qty });
      }
    }
    return map;
  }, [supplyLogs]);

  const slotDraftsRef = useRef<Record<string, SlotDraft>>({});
  const parDraftsRef = useRef<Record<string, string>>({});
  const timersRef = useRef<Record<string, number>>({});
  const parTimersRef = useRef<Record<string, number>>({});
  const latestContextRef = useRef({
    dateStr,
    storeScopeKey,
    state,
    dayLogsBySlot,
    onSyncSlotDailyEntry,
    onUpdateSlotParLevel,
  });
  latestContextRef.current = {
    dateStr,
    storeScopeKey,
    state,
    dayLogsBySlot,
    onSyncSlotDailyEntry,
    onUpdateSlotParLevel,
  };

  const clearAllPendingDraftsAndTimers = () => {
    for (const id of Object.values(timersRef.current)) {
      window.clearTimeout(id);
    }
    for (const id of Object.values(parTimersRef.current)) {
      window.clearTimeout(id);
    }
    timersRef.current = {};
    parTimersRef.current = {};
    slotDraftsRef.current = {};
    parDraftsRef.current = {};
    setSlotDrafts({});
    setSlotErrors({});
    setParDrafts({});
    setActualCountInputs({});
    setRecallModal(null);
  };

  useEffect(() => {
    clearAllPendingDraftsAndTimers();
    return () => {
      for (const id of Object.values(timersRef.current)) {
        window.clearTimeout(id);
      }
      for (const id of Object.values(parTimersRef.current)) {
        window.clearTimeout(id);
      }
      timersRef.current = {};
      parTimersRef.current = {};
    };
  }, [dateStr, storeScopeKey]);

  const clearSlotTimersAndDraft = (machineId: number, slotIndex: number) => {
    const key = getSlotScopeKey(machineId, slotIndex);
    if (timersRef.current[key] !== undefined) {
      window.clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }
    if (slotDraftsRef.current[key]) {
      delete slotDraftsRef.current[key];
      setSlotDrafts((prev) => {
        if (!(key in prev)) return prev;
        const next = { ...prev };
        delete next[key];
        return next;
      });
    }
    setSlotErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setActualCountInputs((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const flushParSync = (machineId: number, slotIndex: number) => {
    const ctx = latestContextRef.current;
    const parKey = `${ctx.storeScopeKey}::${machineId}::${slotIndex}`;
    if (parTimersRef.current[parKey] !== undefined) {
      window.clearTimeout(parTimersRef.current[parKey]);
      delete parTimersRef.current[parKey];
    }
    const raw = parDraftsRef.current[parKey];
    if (raw === undefined) return;
    delete parDraftsRef.current[parKey];
    setParDrafts((prev) => {
      if (!(parKey in prev)) return prev;
      const next = { ...prev };
      delete next[parKey];
      return next;
    });
    const nextPar = Math.max(0, Math.round(Number(raw) || 0));
    ctx.onUpdateSlotParLevel(machineId, slotIndex, nextPar);
  };

  const handleParInputChange = (machineId: number, slotIndex: number, raw: string) => {
    const parKey = getParDraftKey(machineId, slotIndex);
    parDraftsRef.current[parKey] = raw;
    setParDrafts((prev) => ({ ...prev, [parKey]: raw }));
    if (parTimersRef.current[parKey] !== undefined) {
      window.clearTimeout(parTimersRef.current[parKey]);
      delete parTimersRef.current[parKey];
    }
    if (raw !== '') {
      parTimersRef.current[parKey] = window.setTimeout(() => {
        flushParSync(machineId, slotIndex);
      }, 500);
    }
  };

  const flushSlotSync = (
    machineId: number,
    slotIndex: number,
    overridePatch?: Partial<SlotDraft>
  ) => {
    const ctx = latestContextRef.current;
    const key = `${ctx.storeScopeKey}::${ctx.dateStr}::${machineId}::${slotIndex}`;
    if (timersRef.current[key] !== undefined) {
      window.clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }

    const pendingDraft = slotDraftsRef.current[key];
    const hasPending = Boolean(pendingDraft && Object.keys(pendingDraft).length > 0);
    const hasOverride = Boolean(overridePatch && Object.keys(overridePatch).length > 0);
    if (!hasPending && !hasOverride) {
      return;
    }

    const machine = ctx.state.machines.find((m) => m.id === machineId);
    const slot = machine?.slots.find((s) => s.slotIndex === slotIndex);
    if (!machine || !slot) return;

    const currentDraft: SlotDraft = {
      ...(pendingDraft ?? {}),
      ...(overridePatch ?? {}),
    };

    // Atomically consume the draft before syncing so re-entrant blur/tab-switch events cannot double-apply
    delete slotDraftsRef.current[key];

    const productName =
      currentDraft.productName !== undefined
        ? currentDraft.productName
        : (slot.productName ?? '');
    const cleanName = productName.trim();
    const autoPrice = cleanName ? lookupProductUnitPrice(cleanName, ctx.state) : null;
    const unitPrice =
      currentDraft.unitPrice !== undefined && currentDraft.unitPrice !== ''
        ? Math.max(0, Math.round(Number(currentDraft.unitPrice) || 0))
        : autoPrice !== null
          ? autoPrice
          : slot.unitPrice || 0;

    const payload: SlotDailyAutoSyncPayload = {
      machineId,
      slotIndex,
      productName,
      unitPrice,
      ...(currentDraft.replenishQty !== undefined
        ? { replenishQty: Math.max(0, Math.round(Number(currentDraft.replenishQty) || 0)) }
        : {}),
      ...(currentDraft.dispenseQty !== undefined
        ? { dispenseQty: Math.max(0, Math.round(Number(currentDraft.dispenseQty) || 0)) }
        : {}),
      ...(currentDraft.initialQty !== undefined
        ? { initialQty: Math.max(0, Math.round(Number(currentDraft.initialQty) || 0)) }
        : {}),
    };

    const result = ctx.onSyncSlotDailyEntry(ctx.dateStr, payload);
    if (!result.ok) {
      slotDraftsRef.current[key] = currentDraft;
      setSlotDrafts((prev) => ({ ...prev, [key]: currentDraft }));
      setSlotErrors((prev) => ({
        ...prev,
        [key]: result.error || '재고 반영에 실패했습니다.',
      }));
      return;
    }

    setSlotDrafts((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setSlotErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const flushAllPendingSlotSyncs = () => {
    const ctx = latestContextRef.current;
    const prefix = `${ctx.storeScopeKey}::${ctx.dateStr}::`;
    const pendingKeys = Object.keys(slotDraftsRef.current).filter((k) =>
      k.startsWith(prefix)
    );
    for (const k of pendingKeys) {
      const parts = k.slice(prefix.length).split('::');
      const mId = Number(parts[0]);
      const sIdx = Number(parts[1]);
      if (Number.isFinite(mId) && Number.isFinite(sIdx)) {
        flushSlotSync(mId, sIdx);
      }
    }
  };

  const scheduleSlotSync = (
    machineId: number,
    slotIndex: number,
    patch: Partial<SlotDraft>,
    options?: { skipDebounce?: boolean; immediate?: boolean }
  ) => {
    const key = getSlotScopeKey(machineId, slotIndex);
    const nextDraft: SlotDraft = {
      ...(slotDraftsRef.current[key] ?? {}),
      ...patch,
    };
    slotDraftsRef.current[key] = nextDraft;
    setSlotDrafts((prev) => ({ ...prev, [key]: nextDraft }));
    setSlotErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

    if (timersRef.current[key] !== undefined) {
      window.clearTimeout(timersRef.current[key]);
      delete timersRef.current[key];
    }

    if (options?.immediate) {
      flushSlotSync(machineId, slotIndex);
      return;
    }

    if (!options?.skipDebounce) {
      timersRef.current[key] = window.setTimeout(() => {
        flushSlotSync(machineId, slotIndex);
      }, 500);
    }
  };

  const clearActualCountInput = (machineId: number, slotIndex: number) => {
    const key = getSlotScopeKey(machineId, slotIndex);
    setActualCountInputs((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const handleActualCountChange = (
    machineId: number,
    slotIndex: number,
    startingStock: number,
    raw: string
  ) => {
    const key = getSlotScopeKey(machineId, slotIndex);
    setActualCountInputs((prev) => ({ ...prev, [key]: raw }));
    if (raw.trim() === '') {
      return;
    }
    const parsedActual = Math.max(0, Math.round(Number(raw) || 0));
    const computedDispense = Math.max(0, startingStock - parsedActual);
    scheduleSlotSync(machineId, slotIndex, {
      dispenseQty: String(computedDispense),
    });
  };

  const isSlotFilled = (slot?: MachineSlot): boolean =>
    Boolean(slot && (slot.productName.trim() !== '' || (slot.quantity || 0) > 0));

  const handleMachineSelectChange = (nextMachineId: number) => {
    flushAllPendingSlotSyncs();
    const m = state.machines.find((item) => item.id === nextMachineId) ?? state.machines[0];
    if (!m) {
      setSelectedMachineId(1);
      setSelectedSlotIndex(1);
      return;
    }
    setSelectedMachineId(m.id);
    const targetSlot =
      m.slots.length > 0 ? m.slots.find((s) => isSlotFilled(s)) ?? m.slots[0] : undefined;
    setSelectedSlotIndex(targetSlot?.slotIndex ?? 1);
  };

  useEffect(() => {
    const exists = state.machines.some((m) => m.id === selectedMachineId);
    const targetId = exists ? selectedMachineId : firstActiveMachineId;
    const m = state.machines.find((item) => item.id === targetId);
    if (!m) return;
    setSelectedMachineId(m.id);
    const targetSlot =
      m.slots.length > 0 ? m.slots.find((s) => isSlotFilled(s)) ?? m.slots[0] : undefined;
    setSelectedSlotIndex(targetSlot?.slotIndex ?? 1);
    // Sync selection when switching stores or machine type
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activeStoreId, selectedMachine?.type]);

  const handleSlotSelectChange = (slotIdx: number) => {
    flushAllPendingSlotSyncs();
    setSelectedSlotIndex(slotIdx);
  };

  const handleSlotProductNameChange = (
    machineId: number,
    slotIndex: number,
    val: string
  ) => {
    const matchedPrice = lookupProductUnitPrice(val, state);
    scheduleSlotSync(machineId, slotIndex, {
      productName: val,
      ...(matchedPrice !== null ? { unitPrice: String(matchedPrice) } : {}),
    });
  };

  const isQuadMachine = selectedMachine?.type === 'quad';
  const isBaselineMachine = isBaselineTargetMachineType(selectedMachine?.type);
  const showSlotDropdown =
    selectedMachine?.type === 'rotating' || selectedMachine?.type === 'locker';

  const resolveSlotValues = (machineId: number, slot: MachineSlot) => {
    const scopeKey = getSlotScopeKey(machineId, slot.slotIndex);
    const draft = slotDrafts[scopeKey] ?? {};
    const isEmptiedSlot = !slot.productName.trim() && (slot.quantity || 0) === 0;
    const saved = isEmptiedSlot
      ? { initialQty: 0, supplyQty: 0, dispenseQty: 0 }
      : (dayLogsBySlot.get(`${machineId}::${slot.slotIndex}`) ?? {
          initialQty: 0,
          supplyQty: 0,
          dispenseQty: 0,
        });
    const productNameVal =
      draft.productName !== undefined ? draft.productName : (slot.productName ?? '');
    const cleanName = productNameVal.trim();
    const autoPrice = cleanName ? lookupProductUnitPrice(cleanName, state) : null;
    const unitPriceStr =
      draft.unitPrice !== undefined
        ? draft.unitPrice
        : autoPrice !== null
          ? String(autoPrice)
          : slot.unitPrice > 0
            ? String(slot.unitPrice)
            : '';
    const unitPriceNum =
      draft.unitPrice !== undefined && draft.unitPrice !== ''
        ? Math.max(0, Math.round(Number(draft.unitPrice) || 0))
        : autoPrice !== null
          ? autoPrice
          : slot.unitPrice || 0;

    const replenishStr =
      draft.replenishQty !== undefined ? draft.replenishQty : String(saved.supplyQty);
    const dispenseStr =
      draft.dispenseQty !== undefined ? draft.dispenseQty : String(saved.dispenseQty);
    const initialStr =
      draft.initialQty !== undefined ? draft.initialQty : String(saved.initialQty);

    const repNum = Math.max(0, Math.round(Number(replenishStr) || 0));
    const dispNum = Math.max(0, Math.round(Number(dispenseStr) || 0));
    const initNum = Math.max(0, Math.round(Number(initialStr) || 0));
    const slotStock = Math.max(0, Math.round(Number(slot.quantity) || 0));
    // Starting remaining stock prior to today's dispense/supply (fixed reference for physical count)
    const startingStock = Math.max(0, slotStock - saved.supplyQty + saved.dispenseQty);
    const actualCountStr = actualCountInputs[scopeKey] ?? '';

    const deltaInit = initNum - saved.initialQty;
    const deltaRep = repNum - saved.supplyQty;
    const deltaDisp = dispNum - saved.dispenseQty;
    const expectedRemaining = slotStock + deltaInit + deltaRep - deltaDisp;

    const matchedInv = cleanName
      ? inventoryProducts.find(
          (p) => p.productName.toLowerCase() === cleanName.toLowerCase()
        )
      : undefined;

    const oldSlotName = (slot.productName ?? '').trim();
    const netWarehouseDelta = deltaInit + deltaRep;
    const effectiveWarehouseNeed =
      cleanName.toLowerCase() !== oldSlotName.toLowerCase()
        ? initNum + repNum
        : netWarehouseDelta;
    const warehouseInsufficient =
      Boolean(cleanName) &&
      matchedInv !== undefined &&
      effectiveWarehouseNeed > 0 &&
      effectiveWarehouseNeed > matchedInv.warehouseQty;

    const stockAfterSupply = slotStock + deltaInit + deltaRep;
    const dispenseExceeded = deltaDisp > 0 && deltaDisp > stockAfterSupply;

    return {
      scopeKey,
      slot,
      saved,
      productNameVal,
      cleanName,
      autoPrice,
      unitPriceStr,
      unitPriceNum,
      replenishStr,
      dispenseStr,
      initialStr,
      actualCountStr,
      startingStock,
      repNum,
      dispNum,
      initNum,
      slotStock,
      expectedRemaining,
      matchedInv,
      warehouseInsufficient,
      dispenseExceeded,
      replenishAmount: repNum * unitPriceNum,
      dispenseAmount: dispNum * unitPriceNum,
      initialAmount: initNum * unitPriceNum,
      errorMsg: slotErrors[scopeKey],
    };
  };

  const selectedSlot =
    selectedMachine?.slots.find((s) => s.slotIndex === selectedSlotIndex) ??
    selectedMachine?.slots[0];

  const singleComputed =
    !isQuadMachine && selectedMachine && selectedSlot
      ? resolveSlotValues(selectedMachine.id, selectedSlot)
      : null;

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

  const quadSlotsComputed = useMemo(() => {
    if (!isQuadMachine || !selectedMachine) return [];
    return selectedMachine.slots
      .slice(0, 4)
      .map((slot) => resolveSlotValues(selectedMachine.id, slot));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isQuadMachine,
    selectedMachine,
    slotDrafts,
    slotErrors,
    actualCountInputs,
    dayLogsBySlot,
    inventoryProducts,
    state,
    dateStr,
    storeScopeKey,
  ]);

  const quadTotals = useMemo(() => {
    return quadSlotsComputed.reduce(
      (acc, item) => ({
        repQty: acc.repQty + item.repNum,
        repAmt: acc.repAmt + item.replenishAmount,
        dispQty: acc.dispQty + item.dispNum,
        dispAmt: acc.dispAmt + item.dispenseAmount,
        initQty: acc.initQty + item.initNum,
        initAmt: acc.initAmt + item.initialAmount,
        initCount: acc.initCount + (item.initNum > 0 ? 1 : 0),
      }),
      {
        repQty: 0,
        repAmt: 0,
        dispQty: 0,
        dispAmt: 0,
        initQty: 0,
        initAmt: 0,
        initCount: 0,
      }
    );
  }, [quadSlotsComputed]);

  const handleQuickStep = (field: 'replenishQty' | 'dispenseQty', delta: number) => {
    if (!selectedMachine || !selectedSlot || !singleComputed) return;
    if (field === 'dispenseQty') {
      clearActualCountInput(selectedMachine.id, selectedSlot.slotIndex);
    }
    const cur =
      field === 'replenishQty' ? singleComputed.repNum : singleComputed.dispNum;
    const nextVal = Math.max(0, cur + delta);
    scheduleSlotSync(selectedMachine.id, selectedSlot.slotIndex, {
      [field]: String(nextVal),
    });
  };

  const openRecallModal = (
    machineId: number,
    machineLabel: string,
    slot: MachineSlot
  ) => {
    const existingName = slot.productName.trim();
    const existingQty = Math.max(0, Math.round(Number(slot.quantity) || 0));
    const matchedInv = existingName
      ? inventoryProducts.find(
          (p) => p.productName.toLowerCase() === existingName.toLowerCase()
        )
      : undefined;
    setRecallQtyInput(String(existingQty));
    setRecallModal({
      machineId,
      machineLabel,
      slotIndex: slot.slotIndex,
      productName: existingName || `${machineId}번(${slot.slotIndex}칸) 기존 제품`,
      currentSlotQty: existingQty,
      currentWarehouseQty: matchedInv?.warehouseQty ?? 0,
    });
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
      if (log.type === 'dispense' || log.type === 'recall') continue;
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

  const selectedMachineDispense = selectedMachine
    ? (dispensedByMachine.get(selectedMachine.id) ?? 0)
    : 0;
  const selectedMachineSupply = selectedMachine
    ? (supplyByMachine.get(selectedMachine.id)?.replenishQty ?? 0)
    : 0;
  const selectedMachineInitial = selectedMachine
    ? (supplyByMachine.get(selectedMachine.id)?.initialQty ?? 0)
    : 0;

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
            <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
              <h2 className="text-base font-semibold text-slate-900 shrink-0">
                기계 제품 투입 · 배출
              </h2>
              {selectedMachine && (
                <span className="inline-flex items-center px-3 py-1 text-xs sm:text-sm font-bold text-white bg-blue-700 rounded-lg shadow-xs whitespace-nowrap">
                  {selectedMachine.name === `${selectedMachine.id}번`
                    ? `${selectedMachine.id}번 기계 · ${DAILY_MACHINE_TYPE_LABELS[selectedMachine.type]}`
                    : `${selectedMachine.id}번(${selectedMachine.name}) · ${DAILY_MACHINE_TYPE_LABELS[selectedMachine.type]}`}
                </span>
              )}
            </div>
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs bg-slate-50 border border-slate-200/80 rounded-lg px-3 py-2">
              <span className="font-medium text-slate-700">
                {selectedMachine
                  ? `${selectedMachine.id}번 기계 당일 요약`
                  : '선택 기계 당일 요약'}
              </span>
              <div className="flex items-center gap-3 font-mono-num font-semibold">
                <span className="text-rose-700">
                  배출 {selectedMachineDispense > 0 ? `-${formatNumber(selectedMachineDispense)}` : '0'}개
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-amber-700">
                  보충 {selectedMachineSupply > 0 ? `+${formatNumber(selectedMachineSupply)}` : `${formatNumber(selectedMachineSupply)}`}개
                </span>
                <span className="text-slate-300">|</span>
                <span className="text-blue-700">
                  초기 {selectedMachineInitial > 0 ? `+${formatNumber(selectedMachineInitial)}` : '0'}개
                </span>
              </div>
            </div>

            <div className="mt-4 space-y-3.5">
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
                    onClick={() => {
                      flushAllPendingSlotSyncs();
                      setPanelTab('settlement');
                    }}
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
                    onClick={() => {
                      flushAllPendingSlotSyncs();
                      setPanelTab('initial');
                    }}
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
                    ? '수량 정산: 입력 후 0.5초 뒤 자동 저장되며 기존 수량과의 변동분만 반영됩니다.'
                    : '초기 세팅: 입력 후 0.5초 뒤 자동 저장 · 보관 재고 차감 · 일 수익금 원가 미차감'}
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

              {isQuadMachine && selectedMachine ? (
                <>
                  {/* 4종 (quad): 2x2 Grid Layout showing 1번~4번 칸 simultaneously */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {quadSlotsComputed.map((item) => {
                      const {
                        slot,
                        productNameVal,
                        unitPriceStr,
                        unitPriceNum,
                        replenishStr,
                        dispenseStr,
                        initialStr,
                        actualCountStr,
                        startingStock,
                        slotStock,
                        matchedInv,
                        expectedRemaining,
                        warehouseInsufficient,
                        dispenseExceeded,
                        replenishAmount,
                        dispenseAmount,
                        initialAmount,
                        errorMsg,
                      } = item;
                      const slotPar = Math.max(0, Math.round(Number(slot.parLevel) || 0));
                      const parKey = getParDraftKey(selectedMachine.id, slot.slotIndex);

                      return (
                        <div
                          key={slot.slotIndex}
                          className="border border-slate-200 bg-slate-50/50 rounded-xl p-3 space-y-2.5 min-w-0"
                        >
                          {/* Tier 1: Slot Header + Unified [세팅 n개] Pill + Simplified 잔여/보관 + Product Name */}
                          <div className="space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-1.5">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-bold text-slate-900 whitespace-nowrap">
                                  {slot.slotIndex}번 칸
                                </span>
                                {!isSettlementTab && (
                                  <button
                                    type="button"
                                    disabled={
                                      !slot.productName.trim() &&
                                      !productNameVal.trim() &&
                                      slotStock <= 0
                                    }
                                    onClick={() =>
                                      openRecallModal(
                                        selectedMachine.id,
                                        formatMachineLabel(selectedMachine),
                                        slot
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                                  >
                                    <PackagePlus className="w-3 h-3" />
                                    <span>새제품 공급</span>
                                  </button>
                                )}
                              </div>
                              <label className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-mono-num cursor-pointer shrink-0">
                                <span className="text-slate-500 font-sans">세팅</span>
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
                                  onChange={(e) =>
                                    handleParInputChange(
                                      selectedMachine.id,
                                      slot.slotIndex,
                                      e.target.value
                                    )
                                  }
                                  onBlur={() =>
                                    flushParSync(selectedMachine.id, slot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  aria-label={`${slot.slotIndex}번 칸 세팅 수량`}
                                  className="w-10 px-1 py-0.5 text-center text-[11px] font-bold text-slate-900 bg-slate-50 hover:bg-blue-50/50 border border-slate-200 hover:border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white"
                                />
                                <span className="text-slate-500">개</span>
                              </label>
                            </div>

                            <div className="flex items-center justify-between gap-1.5 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200/90 text-[11px] font-mono-num">
                              <div className="flex items-center gap-1 min-w-0">
                                <span className="text-slate-500 shrink-0">잔여</span>
                                <strong className="text-xs text-slate-900">
                                  {formatNumber(slotStock)}개
                                </strong>
                              </div>
                              {matchedInv && (
                                <span className="text-[10px] text-slate-400 shrink-0">
                                  보관 {formatNumber(matchedInv.warehouseQty)}
                                </span>
                              )}
                            </div>

                            <ImeTextInput
                              value={productNameVal}
                              onChangeValue={(val) =>
                                handleSlotProductNameChange(
                                  selectedMachine.id,
                                  slot.slotIndex,
                                  val
                                )
                              }
                              onBlurCommit={() =>
                                flushSlotSync(selectedMachine.id, slot.slotIndex)
                              }
                              suggestions={knownProducts}
                              placeholder="제품명 입력"
                              ariaLabel={`${slot.slotIndex}번 칸 제품명`}
                              className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                            />
                          </div>

                          {/* Tier 2: Auto-Sync Inputs */}
                          {isSettlementTab ? (
                            <div className="space-y-2">
                              {/* Physical Count Input (Unidirectional auto-calc for dispenseQty) */}
                              <div className="flex items-center justify-between gap-2 bg-white border border-slate-200/90 rounded-lg px-2.5 py-1.5">
                                <div className="min-w-0">
                                  <label
                                    htmlFor={`quad-actual-${selectedMachine.id}-${slot.slotIndex}`}
                                    className="block text-[11px] font-semibold text-slate-700 whitespace-nowrap cursor-pointer"
                                  >
                                    현재 수량(실사)
                                  </label>
                                  <span className="block text-[10px] text-slate-400 font-mono-num whitespace-nowrap">
                                    시작 잔여 {formatNumber(startingStock)}개
                                  </span>
                                </div>
                                <input
                                  id={`quad-actual-${selectedMachine.id}-${slot.slotIndex}`}
                                  type="number"
                                  min={0}
                                  value={actualCountStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) =>
                                    handleActualCountChange(
                                      selectedMachine.id,
                                      slot.slotIndex,
                                      startingStock,
                                      e.target.value
                                    )
                                  }
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, slot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  placeholder={String(startingStock)}
                                  aria-label={`${slot.slotIndex}번 칸 현재 수량 실사`}
                                  className="w-[68px] px-2 py-1 text-center text-xs font-bold font-mono-num text-blue-700 bg-blue-50/40 border border-blue-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 focus:bg-white shrink-0"
                                />
                              </div>

                              {/* [배출수량 | 보충수량] Order */}
                              <div className="grid grid-cols-2 gap-2">
                                <div className="min-w-0">
                                  <label className="block text-[11px] font-medium text-rose-800 mb-1 whitespace-nowrap">
                                    배출수량
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={dispenseStr}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      clearActualCountInput(
                                        selectedMachine.id,
                                        slot.slotIndex
                                      );
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        slot.slotIndex,
                                        { dispenseQty: raw },
                                        { skipDebounce: raw === '' }
                                      );
                                    }}
                                    onBlur={() =>
                                      flushSlotSync(selectedMachine.id, slot.slotIndex)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    placeholder="0"
                                    aria-label={`${slot.slotIndex}번 칸 배출수량`}
                                    className="w-[68px] px-2 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                                  />
                                </div>
                                <div className="min-w-0">
                                  <label className="block text-[11px] font-medium text-amber-800 mb-1 whitespace-nowrap">
                                    보충수량
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    value={replenishStr}
                                    onFocus={(e) => e.target.select()}
                                    onChange={(e) => {
                                      const raw = e.target.value;
                                      scheduleSlotSync(
                                        selectedMachine.id,
                                        slot.slotIndex,
                                        { replenishQty: raw },
                                        { skipDebounce: raw === '' }
                                      );
                                    }}
                                    onBlur={() =>
                                      flushSlotSync(selectedMachine.id, slot.slotIndex)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') {
                                        e.preventDefault();
                                        e.currentTarget.blur();
                                      }
                                    }}
                                    placeholder="0"
                                    aria-label={`${slot.slotIndex}번 칸 보충수량`}
                                    className="w-[68px] px-2 py-1 text-center text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600"
                                  />
                                </div>
                              </div>
                              <div className="flex items-center justify-between gap-1.5 text-[11px] font-mono-num text-slate-500">
                                <span>예상 잔여</span>
                                <strong
                                  className={
                                    expectedRemaining < 0
                                      ? 'text-rose-600'
                                      : 'text-emerald-700'
                                  }
                                >
                                  {formatNumber(expectedRemaining)}개
                                </strong>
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
                                  value={initialStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      slot.slotIndex,
                                      { initialQty: raw },
                                      { skipDebounce: raw === '' }
                                    );
                                  }}
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, slot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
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
                                  value={unitPriceStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      slot.slotIndex,
                                      { unitPrice: raw },
                                      { skipDebounce: raw === '' }
                                    );
                                  }}
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, slot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  placeholder={String(unitPriceNum || 0)}
                                  aria-label={`${slot.slotIndex}번 칸 사입 단가`}
                                  className="w-full px-2 py-1 text-right text-xs font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                              </div>
                            </div>
                          )}

                          {/* Tier 3: Unit Price & Total Strip ([배출 | 보충] Order) */}
                          <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between gap-2 text-[11px] font-mono-num">
                            <span className="text-slate-500 whitespace-nowrap">
                              단가 {formatKRW(unitPriceNum)}
                            </span>
                            {isSettlementTab ? (
                              <div className="text-right leading-tight whitespace-nowrap">
                                <span className="block text-rose-700 font-semibold">
                                  배출 {formatKRW(dispenseAmount)}
                                </span>
                                <span className="block text-amber-700 font-semibold">
                                  보충 {formatKRW(replenishAmount)}
                                </span>
                              </div>
                            ) : (
                              <span className="text-blue-700 font-semibold whitespace-nowrap">
                                총합 {formatKRW(initialAmount)}
                              </span>
                            )}
                          </div>

                          {(errorMsg || dispenseExceeded || warehouseInsufficient) && (
                            <p className="text-[11px] font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded px-2 py-1">
                              {errorMsg
                                ? errorMsg
                                : dispenseExceeded
                                  ? '배출수량이 현재 잔여 재고를 초과했습니다.'
                                  : `보관 재고(${formatNumber(matchedInv?.warehouseQty ?? 0)}개)가 부족합니다.`}
                            </p>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  {/* Quad Auto-Sync Summary Strip ([배출 합계 | 보충 합계] Order) */}
                  {isSettlementTab ? (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                      <span className="text-rose-800 font-semibold">
                        배출 합계 -{formatNumber(quadTotals.dispQty)}개 ({formatKRW(quadTotals.dispAmt)})
                      </span>
                      <span className="text-amber-800 font-semibold">
                        보충 합계 +{formatNumber(quadTotals.repQty)}개 ({formatKRW(quadTotals.repAmt)})
                      </span>
                    </div>
                  ) : (
                    <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono-num">
                      <span className="text-slate-600 font-sans">
                        초기 세팅 합계
                      </span>
                      <div>
                        <strong className="text-blue-700">
                          {quadTotals.initCount}칸 · {formatNumber(quadTotals.initQty)}개
                        </strong>
                        <span className="mx-1.5 text-slate-300">·</span>
                        <strong className="text-slate-900">
                          {formatKRW(quadTotals.initAmt)}
                        </strong>
                      </div>
                    </div>
                  )}
                </>
              ) : (
                selectedMachine &&
                selectedSlot &&
                singleComputed && (() => {
                  const {
                    productNameVal,
                    autoPrice,
                    unitPriceStr,
                    unitPriceNum,
                    replenishStr,
                    dispenseStr,
                    initialStr,
                    actualCountStr,
                    startingStock,
                    repNum,
                    dispNum,
                    initNum,
                    slotStock,
                    expectedRemaining,
                    matchedInv,
                    warehouseInsufficient,
                    dispenseExceeded,
                    errorMsg,
                  } = singleComputed;
                  const slotPar = Math.max(0, Math.round(Number(selectedSlot.parLevel) || 0));
                  const parKey = getParDraftKey(selectedMachine.id, selectedSlot.slotIndex);

                  return (
                    <>
                      {/* Single / Rotating / Locker Single-Slot Auto-Sync Form */}
                      <div>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5">
                          <div className="flex items-center gap-2">
                            <label className="block text-xs font-medium text-slate-700">
                              제품명
                            </label>
                            {!isSettlementTab && (
                              <button
                                type="button"
                                disabled={
                                  !selectedSlot.productName.trim() &&
                                  !productNameVal.trim() &&
                                  slotStock <= 0
                                }
                                onClick={() =>
                                  openRecallModal(
                                    selectedMachine.id,
                                    formatMachineLabel(selectedMachine),
                                    selectedSlot
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold text-teal-800 bg-teal-50 hover:bg-teal-100 border border-teal-200 rounded-md transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
                              >
                                <PackagePlus className="w-3.5 h-3.5" />
                                <span>새제품 공급</span>
                              </button>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                            {isBaselineMachine && (
                              <label className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-[11px] font-mono-num cursor-pointer">
                                <span className="text-slate-500 font-sans">세팅</span>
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
                                  onChange={(e) =>
                                    handleParInputChange(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      e.target.value
                                    )
                                  }
                                  onBlur={() =>
                                    flushParSync(selectedMachine.id, selectedSlot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  aria-label="1종 세팅 수량"
                                  className="w-11 px-1 py-0.5 text-center text-xs font-bold text-slate-900 bg-white border border-slate-200 hover:border-blue-300 rounded focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                                <span className="text-slate-500">개</span>
                              </label>
                            )}
                            <span>
                              현재 잔여:{' '}
                              <strong className="text-slate-900">
                                {formatNumber(slotStock)}개
                              </strong>
                            </span>
                            {matchedInv && (
                              <span>
                                · 보관 재고:{' '}
                                <strong
                                  className={
                                    matchedInv.warehouseQty <= 0
                                      ? 'text-rose-600'
                                      : 'text-slate-800'
                                  }
                                >
                                  {formatNumber(matchedInv.warehouseQty)}개
                                </strong>
                              </span>
                            )}
                          </div>
                        </div>
                        <ImeTextInput
                          value={productNameVal}
                          onChangeValue={(val) =>
                            handleSlotProductNameChange(
                              selectedMachine.id,
                              selectedSlot.slotIndex,
                              val
                            )
                          }
                          onBlurCommit={() =>
                            flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                          }
                          suggestions={knownProducts}
                          placeholder="예: 산리오 시나모롤 키링"
                          required
                          ariaLabel="제품명"
                          className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600"
                        />
                      </div>

                      {isSettlementTab ? (
                        <>
                          {/* 현재 수량(실사) - Unidirectional auto-calc for 배출수량 */}
                          <div className="bg-blue-50/40 border border-blue-200/80 rounded-lg px-3 py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <label
                                htmlFor={`single-actual-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                                className="text-xs font-semibold text-blue-900 cursor-pointer"
                              >
                                현재 수량(실사)
                              </label>
                              <span className="block text-[11px] text-slate-500 font-mono-num">
                                시작 잔여 {formatNumber(startingStock)}개 · 입력 시 배출수량 자동 계산
                              </span>
                            </div>
                            <input
                              id={`single-actual-${selectedMachine.id}-${selectedSlot.slotIndex}`}
                              type="number"
                              min={0}
                              value={actualCountStr}
                              onFocus={(e) => e.target.select()}
                              onChange={(e) =>
                                handleActualCountChange(
                                  selectedMachine.id,
                                  selectedSlot.slotIndex,
                                  startingStock,
                                  e.target.value
                                )
                              }
                              onBlur={() =>
                                flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.currentTarget.blur();
                                }
                              }}
                              placeholder={String(startingStock)}
                              aria-label="현재 수량 실사"
                              className="w-[68px] px-2 py-1.5 text-center text-sm font-bold font-mono-num text-blue-700 bg-white border border-blue-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600 shrink-0"
                            />
                          </div>

                          {/* 배출수량 (First: Compact 3-digit input + presets + 사입 단가/총합) */}
                          <div className="bg-rose-50/40 border border-rose-200/70 rounded-lg px-3 py-2.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <label className="text-xs font-semibold text-rose-900 w-14 shrink-0">
                                  배출수량
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={dispenseStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    clearActualCountInput(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex
                                    );
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      { dispenseQty: raw },
                                      { skipDebounce: raw === '' }
                                    );
                                  }}
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  placeholder="0"
                                  aria-label="배출수량"
                                  className="w-[68px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-rose-600"
                                />
                                <div className="flex items-center gap-1">
                                  {[1, 5, 10].map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => handleQuickStep('dispenseQty', preset)}
                                      className="px-2 py-1 text-[11px] font-semibold font-mono-num text-rose-800 bg-white hover:bg-rose-100 border border-rose-200/80 rounded cursor-pointer"
                                    >
                                      +{preset}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="text-right font-mono-num text-xs ml-auto">
                                <span className="text-slate-500">
                                  사입 단가 {formatKRW(unitPriceNum)}
                                </span>
                                <span className="mx-1.5 text-slate-300">·</span>
                                <strong className="text-rose-800">
                                  총합 {formatKRW(dispNum * unitPriceNum)}
                                </strong>
                              </div>
                            </div>
                          </div>

                          {/* 보충수량 (Second: Compact 3-digit input + presets + 사입 단가/총합) */}
                          <div className="bg-amber-50/40 border border-amber-200/70 rounded-lg px-3 py-2.5 space-y-1.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <label className="text-xs font-semibold text-amber-900 w-14 shrink-0">
                                  보충수량
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  value={replenishStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      { replenishQty: raw },
                                      { skipDebounce: raw === '' }
                                    );
                                  }}
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  placeholder="0"
                                  aria-label="보충수량"
                                  className="w-[68px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-amber-600"
                                />
                                <div className="flex items-center gap-1">
                                  {[1, 5, 10].map((preset) => (
                                    <button
                                      key={preset}
                                      type="button"
                                      onMouseDown={(e) => e.preventDefault()}
                                      onClick={() => handleQuickStep('replenishQty', preset)}
                                      className="px-2 py-1 text-[11px] font-semibold font-mono-num text-amber-800 bg-white hover:bg-amber-100 border border-amber-200/80 rounded cursor-pointer"
                                    >
                                      +{preset}
                                    </button>
                                  ))}
                                </div>
                              </div>
                              <div className="text-right font-mono-num text-xs ml-auto">
                                <span className="text-slate-500">
                                  사입 단가 {formatKRW(unitPriceNum)}
                                </span>
                                <span className="mx-1.5 text-slate-300">·</span>
                                <strong className="text-amber-800">
                                  총합 {formatKRW(repNum * unitPriceNum)}
                                </strong>
                              </div>
                            </div>
                          </div>

                          {/* Real-time Remaining Stock Summary */}
                          <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs">
                            <div className="font-mono-num text-slate-600">
                              현재 잔여{' '}
                              <strong className="text-slate-900">
                                {formatNumber(slotStock)}개
                              </strong>
                            </div>
                            <div className="font-mono-num text-right">
                              <span className="text-slate-500 mr-1.5">반영 후 잔여</span>
                              <strong
                                className={`text-sm ${
                                  expectedRemaining < 0
                                    ? 'text-rose-600'
                                    : 'text-emerald-700'
                                }`}
                              >
                                {formatNumber(expectedRemaining)}개
                              </strong>
                            </div>
                          </div>

                          {(errorMsg || warehouseInsufficient || dispenseExceeded) && (
                            <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                              {errorMsg
                                ? errorMsg
                                : warehouseInsufficient && matchedInv
                                  ? `보관 재고(${formatNumber(matchedInv.warehouseQty)}개)가 부족하여 보충할 수 없습니다.`
                                  : '배출수량이 현재 잔여 재고보다 많아 반영할 수 없습니다.'}
                            </p>
                          )}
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
                                  min={0}
                                  value={initialStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      { initialQty: raw },
                                      { skipDebounce: raw === '' }
                                    );
                                  }}
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  className="w-[68px] px-2 py-1.5 text-center text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                              </div>

                              <div>
                                <label className="block text-xs font-medium text-slate-700 mb-1">
                                  사입 단가 {autoPrice !== null ? '(자동)' : ''}
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  step={100}
                                  value={unitPriceStr}
                                  onFocus={(e) => e.target.select()}
                                  onChange={(e) => {
                                    const raw = e.target.value;
                                    scheduleSlotSync(
                                      selectedMachine.id,
                                      selectedSlot.slotIndex,
                                      { unitPrice: raw },
                                      { skipDebounce: raw === '' }
                                    );
                                  }}
                                  onBlur={() =>
                                    flushSlotSync(selectedMachine.id, selectedSlot.slotIndex)
                                  }
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      e.currentTarget.blur();
                                    }
                                  }}
                                  placeholder={autoPrice !== null ? String(autoPrice) : '0'}
                                  className="w-28 px-2.5 py-1.5 text-right text-sm font-mono-num bg-white border border-slate-200 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-600"
                                />
                              </div>
                            </div>

                            <div className="text-right font-mono-num text-xs ml-auto pb-1">
                              <span className="text-slate-500 block text-[11px]">초기 세팅 총합</span>
                              <strong className="text-sm text-blue-700">
                                {formatKRW(initNum * unitPriceNum)}
                              </strong>
                            </div>
                          </div>

                          <div className="bg-slate-50 border border-slate-200/80 rounded-lg px-3.5 py-2 flex items-center justify-between text-xs font-mono-num">
                            <span className="text-slate-500 font-sans">현재 기계 잔여</span>
                            <strong className="text-blue-700">
                              {formatNumber(expectedRemaining)}개
                            </strong>
                          </div>

                          {(errorMsg || warehouseInsufficient) && (
                            <p className="text-xs font-medium text-rose-600 bg-rose-50 border border-rose-200 rounded-lg px-3 py-2">
                              {errorMsg
                                ? errorMsg
                                : `보관 재고(${formatNumber(matchedInv?.warehouseQty ?? 0)}개)가 부족하여 투입할 수 없습니다.`}
                            </p>
                          )}
                        </>
                      )}
                    </>
                  );
                })()
              )}
            </div>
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
                      const isRecall = log.type === 'recall';
                      const isInitial = log.type === 'initial';
                      const isDispense = log.type === 'dispense';
                      return (
                        <tr key={log.id} className="hover:bg-slate-50">
                          <td className="py-2.5 px-4 text-slate-600 whitespace-nowrap font-mono-num">
                            <div className="flex items-center gap-1.5">
                              <span>
                                #{log.machineId} · {log.slotIndex}칸
                              </span>
                              {isRecall ? (
                                <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-teal-50 text-teal-700 border border-teal-200">
                                  [회수]
                                </span>
                              ) : isReturn ? (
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
                              isRecall
                                ? 'text-teal-700'
                                : isReturn
                                  ? 'text-emerald-700'
                                  : isDispense
                                    ? 'text-rose-700'
                                    : isInitial
                                      ? 'text-blue-700'
                                      : 'text-amber-700'
                            }`}
                          >
                            {isRecall
                              ? `창고 복귀 +${formatNumber(log.quantity)}개`
                              : isReturn
                                ? `+${formatNumber(log.quantity)}개(보관)`
                                : isDispense
                                  ? `-${formatNumber(log.quantity)}개`
                                  : `+${formatNumber(log.quantity)}개`}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                clearSlotTimersAndDraft(log.machineId, log.slotIndex);
                                onDeleteSupplyLog(dateStr, log.id);
                              }}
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
                  clearAllPendingDraftsAndTimers();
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
      {/* New Product Replacement / Warehouse Recall Modal */}
      {recallModal && (() => {
        const parsedRecallQty = Math.max(0, Math.round(Number(recallQtyInput) || 0));
        const nextWarehouseQty = recallModal.currentWarehouseQty + parsedRecallQty;
        return (
          <div
            className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="recall-slot-modal-title"
          >
            <div className="bg-white border border-slate-200 rounded-xl shadow-xl max-w-md w-full p-5 space-y-4">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-teal-50 border border-teal-200 flex items-center justify-center shrink-0">
                  <PackagePlus className="w-4 h-4 text-teal-700" />
                </div>
                <div className="space-y-1">
                  <h3 id="recall-slot-modal-title" className="text-sm font-bold text-slate-900">
                    새제품 공급 (기존 제품 창고 회수)
                  </h3>
                  <p className="text-xs text-slate-600 leading-relaxed">
                    현재 기계에 남은{' '}
                    <strong className="text-slate-900">
                      [{recallModal.productName}] {formatNumber(recallModal.currentSlotQty)}개
                    </strong>
                    를 공용 창고 재고로 회수하고,{' '}
                    <span className="font-semibold text-slate-800">
                      {recallModal.machineLabel} · {recallModal.slotIndex}번 칸
                    </span>
                    을 새 제품 입력 상태로 비울까요?
                  </p>
                </div>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-lg p-3.5 space-y-2.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <label
                    htmlFor="recall-qty-input"
                    className="font-semibold text-slate-800 shrink-0"
                  >
                    창고로 회수할 수량
                  </label>
                  <div className="flex items-center gap-1.5">
                    <input
                      id="recall-qty-input"
                      type="number"
                      min={0}
                      value={recallQtyInput}
                      onFocus={(e) => e.target.select()}
                      onChange={(e) => setRecallQtyInput(e.target.value)}
                      className="w-24 px-2.5 py-1.5 text-right text-sm font-bold font-mono-num text-teal-800 bg-white border border-slate-300 rounded-md focus:outline-none focus:ring-2 focus:ring-teal-600"
                    />
                    <span className="text-slate-600 font-medium">개</span>
                  </div>
                </div>

                <div className="pt-2 border-t border-slate-200/80 flex items-center justify-between text-[11px] font-mono-num text-slate-500">
                  <span className="font-sans">공용 창고 보관 재고 변동</span>
                  <span>
                    {formatNumber(recallModal.currentWarehouseQty)}개 →{' '}
                    <strong className="text-teal-700">
                      {formatNumber(nextWarehouseQty)}개 (+{formatNumber(parsedRecallQty)})
                    </strong>
                  </span>
                </div>

                <p className="text-[11px] text-slate-500">
                  단순 재고 이동으로 처리되어 기존 일 수익금(원가)에는 영향을 주지 않습니다.
                </p>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setRecallModal(null)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors cursor-pointer"
                >
                  취소
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const qty = Math.max(0, Math.round(Number(recallQtyInput) || 0));
                    clearSlotTimersAndDraft(recallModal.machineId, recallModal.slotIndex);
                    onRecallSlotToWarehouse(
                      dateStr,
                      recallModal.machineId,
                      recallModal.slotIndex,
                      qty
                    );
                    setRecallModal(null);
                  }}
                  className="px-3.5 py-2 text-xs font-semibold text-white bg-teal-600 hover:bg-teal-700 rounded-lg transition-colors cursor-pointer"
                >
                  확인
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
